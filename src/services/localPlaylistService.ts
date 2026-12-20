import { type LocalPlaylist, type LocalPlaylistKind, type LocalPlaylistUnresolvedEntry, type LocalSong } from '../types';
import { ratingOfShelf } from './ratingNames';
import { appDatabase } from './appDatabase';
import { getFromCache, getLocalSongs, readLocalLibrary } from './db';
import { recordManualEvidence } from './taste/affinityStore';

/**
 * Where playlists used to live: one array inside `api_cache`, sharing the fate of covers and
 * lyric caches. Read once on the way past (see `ensureLocalPlaylistsMigrated`), then never again.
 */
const LEGACY_PLAYLISTS_CACHE_KEY = 'local_playlists';
const FAVORITE_PLAYLIST_NAME = 'Liked Songs';
const UNNAMED_PLAYLIST_NAME = 'Untitled Playlist';

/**
 * A playlist write that did not reach the disk. The callers let it out so the UI can say so:
 * before, a failed `saveToCache` was swallowed and the playlist simply was not there next launch.
 */
export class PlaylistStorageError extends Error {
    readonly operation: 'migrate' | 'save';

    constructor(operation: 'migrate' | 'save', cause: unknown) {
        super(`Playlist storage ${operation} failed`);
        this.name = 'PlaylistStorageError';
        this.operation = operation;
        this.cause = cause;
    }
}

export const createPlaylistId = () => `local_playlist_${Date.now()}_${Math.random().toString(36).slice(2, 10)}`;

/** 歌单（隐藏、改名、删除、成员）变化后广播：只让歌单视图重读，不触发曲库重扫。 */
export const LOCAL_PLAYLISTS_UPDATED_EVENT = 'folia-local-playlists-updated';

type LegacyPlaylistSongRef = string | Pick<LocalSong, 'id'> | null | undefined;
type LegacyLocalPlaylist = Partial<LocalPlaylist> & {
    songs?: LegacyPlaylistSongRef[];
    tracks?: LegacyPlaylistSongRef[];
    trackIds?: string[];
};

const dedupeSongIds = (songIds: string[]) => {
    const seen = new Set<string>();
    const deduped: string[] = [];

    songIds.forEach(songId => {
        if (!songId || seen.has(songId)) {
            return;
        }

        seen.add(songId);
        deduped.push(songId);
    });

    return deduped;
};

const DUPLICATE_IMPORT_ROOT_SUFFIX = /\s\(\d+\)$/;

const getRootFolderName = (song: LocalSong): string => {
    const pathLike = song.filePath || song.folderName || '';
    return pathLike.split('/')[0] || '';
};

const getDuplicateImportRootBase = (rootFolderName: string): string => (
    rootFolderName.replace(DUPLICATE_IMPORT_ROOT_SUFFIX, '')
);

const getRelativePathWithoutRoot = (song: LocalSong): string | null => {
    if (!song.filePath) {
        return null;
    }

    const rootFolderName = getRootFolderName(song);
    return rootFolderName && song.filePath.startsWith(`${rootFolderName}/`)
        ? song.filePath.slice(rootFolderName.length + 1)
        : song.filePath;
};

const getDuplicateImportSongKey = (song: LocalSong): string | null => {
    const relativePath = getRelativePathWithoutRoot(song);
    if (!relativePath || typeof song.fileSize !== 'number' || typeof song.fileLastModified !== 'number') {
        return null;
    }

    return `${getDuplicateImportRootBase(getRootFolderName(song))}::${relativePath}::${song.fileSize}::${song.fileLastModified}`;
};

const isPreferredDuplicateImportCanonical = (candidate: LocalSong, current: LocalSong): boolean => {
    const candidateRoot = getRootFolderName(candidate);
    const currentRoot = getRootFolderName(current);
    const candidateLooksDuplicated = DUPLICATE_IMPORT_ROOT_SUFFIX.test(candidateRoot);
    const currentLooksDuplicated = DUPLICATE_IMPORT_ROOT_SUFFIX.test(currentRoot);

    if (candidateLooksDuplicated !== currentLooksDuplicated) {
        return !candidateLooksDuplicated;
    }

    if ((candidate.addedAt || 0) !== (current.addedAt || 0)) {
        return (candidate.addedAt || 0) < (current.addedAt || 0);
    }

    return candidate.id.localeCompare(current.id) < 0;
};

const buildDuplicateImportCanonicalSongIds = (songs: LocalSong[]): Map<string, string> => {
    const canonicalSongs = new Map<string, LocalSong>();

    songs.forEach(song => {
        const duplicateKey = getDuplicateImportSongKey(song);
        if (!duplicateKey) {
            return;
        }

        const currentCanonical = canonicalSongs.get(duplicateKey);
        if (!currentCanonical || isPreferredDuplicateImportCanonical(song, currentCanonical)) {
            canonicalSongs.set(duplicateKey, song);
        }
    });

    return new Map(Array.from(canonicalSongs.entries()).map(([duplicateKey, song]) => [duplicateKey, song.id]));
};

/**
 * 歌单里存的是"重复导入组"的 canonical id（见 repairPlaylistSongIds），而正在播放的可能是同一文件
 * 的另一份副本。判断收藏和写入收藏都必须先换算到同一把尺子，否则写进去的 id 和读出来的对不上。
 */
export const buildCanonicalLocalSongIdIndex = (songs: LocalSong[]): Map<string, string> => {
    const canonicalByDuplicateKey = buildDuplicateImportCanonicalSongIds(songs);
    const index = new Map<string, string>();

    songs.forEach(song => {
        const duplicateKey = getDuplicateImportSongKey(song);
        const canonicalSongId = duplicateKey ? canonicalByDuplicateKey.get(duplicateKey) : undefined;
        if (canonicalSongId && canonicalSongId !== song.id) {
            index.set(song.id, canonicalSongId);
        }
    });

    return index;
};

export const resolveCanonicalLocalSongId = (songId: string, songs: LocalSong[]): string => {
    const song = songs.find(candidate => candidate.id === songId);
    if (!song) {
        return songId;
    }

    const duplicateKey = getDuplicateImportSongKey(song);
    if (!duplicateKey) {
        return songId;
    }

    return buildDuplicateImportCanonicalSongIds(songs).get(duplicateKey) || songId;
};

const repairPlaylistSongIds = (
    songIds: string[],
    validSongById: Map<string, LocalSong>,
    duplicateCanonicalSongIds: Map<string, string>
): { songIds: string[]; changed: boolean; } => {
    const seen = new Set<string>();
    const repairedSongIds: string[] = [];
    let changed = false;

    songIds.forEach(songId => {
        const song = validSongById.get(songId);
        if (!song) {
            changed = true;
            return;
        }

        const duplicateKey = getDuplicateImportSongKey(song);
        const canonicalSongId = duplicateKey ? duplicateCanonicalSongIds.get(duplicateKey) || songId : songId;
        if (canonicalSongId !== songId) {
            changed = true;
        }

        if (seen.has(canonicalSongId)) {
            changed = true;
            return;
        }

        seen.add(canonicalSongId);
        repairedSongIds.push(canonicalSongId);
    });

    return { songIds: repairedSongIds, changed };
};

const normalizeSongIdRef = (value: LegacyPlaylistSongRef): string | null => {
    if (typeof value === 'string') {
        return value;
    }

    if (value && typeof value === 'object' && typeof value.id === 'string') {
        return value.id;
    }

    return null;
};

// Reads legacy playlist payloads and converts them into the current song-id-only shape.
const resolvePlaylistSongIds = (playlist: LegacyLocalPlaylist): string[] => {
    const candidateCollections: LegacyPlaylistSongRef[][] = [];

    if (Array.isArray(playlist.songIds)) {
        candidateCollections.push(playlist.songIds);
    }

    if (Array.isArray(playlist.trackIds)) {
        candidateCollections.push(playlist.trackIds);
    }

    if (Array.isArray(playlist.songs)) {
        candidateCollections.push(playlist.songs);
    }

    if (Array.isArray(playlist.tracks)) {
        candidateCollections.push(playlist.tracks);
    }

    for (const collection of candidateCollections) {
        const normalized = dedupeSongIds(
            collection
                .map(normalizeSongIdRef)
                .filter((songId): songId is string => Boolean(songId))
        );

        if (normalized.length > 0) {
            return normalized;
        }
    }

    return [];
};

const kindOf = (playlist: Partial<LocalPlaylist>): LocalPlaylistKind => {
    if (playlist.kind === 'favorite' || playlist.kind === 'manual') return playlist.kind;
    return playlist.isFavorite ? 'favorite' : 'manual';
};

/**
 * Unresolved rows are user data that came off a file somebody edited by hand, so every field is
 * re-checked on the way in. A row without a path is meaningless (there is nothing left to show), and
 * it is better to drop that single row than to fail the whole playlist read.
 */
const sanitizeUnresolvedEntry = (value: unknown): LocalPlaylistUnresolvedEntry | null => {
    if (!value || typeof value !== 'object') return null;
    const entry = value as Partial<LocalPlaylistUnresolvedEntry>;
    const path = typeof entry.path === 'string' ? entry.path.trim() : '';
    if (!path) return null;

    const candidates = Array.isArray(entry.candidates)
        ? Array.from(new Set(entry.candidates.filter(
            (candidate): candidate is string => typeof candidate === 'string' && Boolean(candidate)
        ))).slice(0, 3)
        : [];

    return {
        path,
        durationSec: typeof entry.durationSec === 'number' && Number.isFinite(entry.durationSec) && entry.durationSec >= 0
            ? entry.durationSec
            : null,
        artist: typeof entry.artist === 'string' && entry.artist ? entry.artist : null,
        title: typeof entry.title === 'string' && entry.title ? entry.title : null,
        addedAt: typeof entry.addedAt === 'number' && Number.isFinite(entry.addedAt) ? entry.addedAt : Date.now(),
        ...(candidates.length > 0 ? { candidates } : {}),
    };
};

const sanitizeUnresolvedEntries = (value: unknown): LocalPlaylistUnresolvedEntry[] => (
    Array.isArray(value)
        ? value
            .map(sanitizeUnresolvedEntry)
            .filter((entry): entry is LocalPlaylistUnresolvedEntry => Boolean(entry))
        : []
);

const normalizePlaylist = (playlist: LegacyLocalPlaylist): LocalPlaylist => {
    const kind = kindOf(playlist);
    const unresolved = kind === 'favorite' ? [] : sanitizeUnresolvedEntries(playlist.unresolved);
    return {
        id: typeof playlist.id === 'string' && playlist.id ? playlist.id : createPlaylistId(),
        name: typeof playlist.name === 'string' && playlist.name
            ? playlist.name
            : (kind === 'favorite' ? FAVORITE_PLAYLIST_NAME : UNNAMED_PLAYLIST_NAME),
        songIds: resolvePlaylistSongIds(playlist),
        createdAt: typeof playlist.createdAt === 'number' ? playlist.createdAt : Date.now(),
        updatedAt: typeof playlist.updatedAt === 'number' ? playlist.updatedAt : Date.now(),
        kind,
        isFavorite: kind === 'favorite',
        ...(playlist.builtin ? { builtin: true } : {}),
        ...(playlist.hidden ? { hidden: true } : {}),
        ...(typeof playlist.builtinStars === 'number' ? { builtinStars: playlist.builtinStars } : {}),
        ...(unresolved.length > 0 ? { unresolved } : {}),
    };
};

/** Rows on disk carry `kind` only; `isFavorite` is what older call sites read, so it is derived on the way out. */
const toStoredRow = (playlist: LocalPlaylist): LocalPlaylist => {
    const { isFavorite: _isFavorite, ...rest } = normalizePlaylist(playlist);
    return rest;
};

const withDerivedKind = (row: LocalPlaylist): LocalPlaylist => {
    const kind = kindOf(row);
    return { ...row, kind, isFavorite: kind === 'favorite' };
};

const playlistNeedsNormalization = (playlist: LegacyLocalPlaylist): boolean => {
    if (!Array.isArray(playlist.songIds)) {
        return true;
    }

    if (Array.isArray(playlist.songs) || Array.isArray(playlist.tracks) || Array.isArray(playlist.trackIds)) {
        return true;
    }

    if (playlist.unresolved !== undefined && !Array.isArray(playlist.unresolved)) {
        return true;
    }

    const normalizedSongIds = resolvePlaylistSongIds(playlist);
    if (normalizedSongIds.length !== playlist.songIds.length) {
        return true;
    }

    if (normalizedSongIds.some((songId, index) => songId !== playlist.songIds?.[index])) {
        return true;
    }

    return typeof playlist.createdAt !== 'number' || typeof playlist.updatedAt !== 'number';
};

const persistPlaylists = async (playlists: LocalPlaylist[]) => {
    const rows = playlists.map(toStoredRow);
    try {
        // One transaction for the whole set: an interrupted write leaves the previous set in place
        // instead of a playlist list that is half new and half deleted.
        await appDatabase.transaction('rw', appDatabase.local_playlists, async () => {
            await appDatabase.local_playlists.clear();
            await appDatabase.local_playlists.bulkPut(rows);
        });
    } catch (error) {
        console.error('[Playlists] could not write the playlist table', error);
        throw new PlaylistStorageError('save', error);
    }
};

let migrationPromise: Promise<void> | null = null;

const migrateLegacyPlaylists = async (): Promise<void> => {
    const rows = await appDatabase.local_playlists.count();
    if (rows > 0) return;

    const legacy = await getFromCache<LegacyLocalPlaylist[]>(LEGACY_PLAYLISTS_CACHE_KEY);
    if (!Array.isArray(legacy) || legacy.length === 0) return;

    const migrated = legacy.map(playlist => toStoredRow(normalizePlaylist(playlist)));
    try {
        await appDatabase.transaction('rw', appDatabase.local_playlists, appDatabase.api_cache, async () => {
            await appDatabase.local_playlists.bulkPut(migrated);
            // Only after the rows are in: a crash between the two leaves the cache key behind, and
            // the next run finds the table non-empty and skips this whole step.
            await appDatabase.api_cache.delete(LEGACY_PLAYLISTS_CACHE_KEY);
        });
    } catch (error) {
        console.error('[Playlists] could not move the legacy cache into the table', error);
        throw new PlaylistStorageError('migrate', error);
    }
};

/**
 * Moves the old `api_cache` array into its own table the first time anything asks for playlists.
 *
 * Not a Dexie upgrade on purpose: an upgrade runs when the database is opened, before the app has
 * decided to look at playlists at all, and a failure there would refuse to open the whole database.
 */
export const ensureLocalPlaylistsMigrated = (): Promise<void> => {
    if (!migrationPromise) {
        migrationPromise = migrateLegacyPlaylists().catch((error: unknown) => {
            // Let the next attempt retry: the legacy rows are still in the cache.
            migrationPromise = null;
            throw error;
        });
    }
    return migrationPromise;
};

const readPlaylistRows = async (): Promise<LocalPlaylist[]> => {
    await ensureLocalPlaylistsMigrated();
    const rows = await appDatabase.local_playlists.toArray();
    return rows.map(withDerivedKind);
};

export const getLocalPlaylists = async (): Promise<LocalPlaylist[]> => {
    const cachedPlaylists = await readPlaylistRows();
    const library = await readLocalLibrary();
    const validSongById = new Map(library.songs.map(song => [song.id, song]));
    const duplicateCanonicalSongIds = buildDuplicateImportCanonicalSongIds(library.songs);
    let shouldPersist = cachedPlaylists.some(playlistNeedsNormalization);
    // A failed library read answers with an empty list, and repairing against that would drop every
    // song id in every playlist and then save it — the whole collection gone because a read failed.
    // So the repair only runs when the read says it succeeded.
    const playlists = library.ok
        ? cachedPlaylists.map(normalizePlaylist).map(playlist => {
            const repaired = repairPlaylistSongIds(playlist.songIds, validSongById, duplicateCanonicalSongIds);
            if (repaired.changed) {
                shouldPersist = true;
                return {
                    ...playlist,
                    songIds: repaired.songIds,
                };
            }

            return playlist;
        })
        : cachedPlaylists.map(normalizePlaylist);

    // The favourite list is a singleton by definition, but an import can bring a second one in.
    // Fold the extras into the first instead of letting "which one you get" depend on row order.
    const favorites = playlists.filter(playlist => playlist.kind === 'favorite');
    const favoritePlaylist: LocalPlaylist | undefined = favorites[0];
    const extraFavorites = favorites.slice(1);
    const dedupedPlaylists = extraFavorites.length > 0 && favoritePlaylist
        ? playlists
            .filter(playlist => !extraFavorites.includes(playlist))
            .map(playlist => (playlist === favoritePlaylist
                ? {
                    ...playlist,
                    songIds: dedupeSongIds([
                        ...playlist.songIds,
                        ...extraFavorites.flatMap(extra => extra.songIds),
                    ]),
                    updatedAt: Date.now(),
                }
                : playlist))
        : playlists;
    if (extraFavorites.length > 0) shouldPersist = true;

    if (!favoritePlaylist) {
        const now = Date.now();
        const nextPlaylists: LocalPlaylist[] = [
            {
                id: createPlaylistId(),
                name: FAVORITE_PLAYLIST_NAME,
                songIds: [],
                createdAt: now,
                updatedAt: now,
                kind: 'favorite',
                isFavorite: true,
            },
            ...dedupedPlaylists,
        ];
        await persistPlaylists(nextPlaylists);
        return nextPlaylists;
    }

    if (shouldPersist) {
        await persistPlaylists(dedupedPlaylists);
    }

    return dedupedPlaylists;
};

export const saveLocalPlaylists = async (playlists: LocalPlaylist[]): Promise<LocalPlaylist[]> => {
    const normalized = playlists.map(normalizePlaylist);
    await persistPlaylists(normalized);
    return normalized;
};

/**
 * 新建歌单。`unresolved` 是导入时认不出的条目（见 M3-09）：它们随歌单一起落盘，但从不进 `songIds`，
 * 所以播放、排序、计数都不把它们当曲目。
 */
export const createLocalPlaylist = async (
    name: string,
    songs: LocalSong[] = [],
    unresolved: LocalPlaylistUnresolvedEntry[] = [],
    options: { builtin?: boolean; builtinStars?: number } = {}
): Promise<LocalPlaylist> => {
    const playlists = await getLocalPlaylists();
    const now = Date.now();
    const playlist: LocalPlaylist = {
        id: createPlaylistId(),
        name: name.trim(),
        songIds: dedupeSongIds(songs.map(song => song.id)),
        createdAt: now,
        updatedAt: now,
        kind: 'manual',
        ...(options.builtin ? { builtin: true } : {}),
        ...(typeof options.builtinStars === 'number' ? { builtinStars: options.builtinStars } : {}),
        ...(unresolved.length > 0 ? { unresolved } : {}),
    };

    await persistPlaylists([...playlists, playlist]);
    return playlist;
};

export const updateLocalPlaylist = async (
    playlistId: string,
    updater: (playlist: LocalPlaylist) => LocalPlaylist
): Promise<LocalPlaylist | null> => {
    const playlists = await getLocalPlaylists();
    const current = playlists.find(playlist => playlist.id === playlistId);
    if (!current) {
        return null;
    }

    const updatedPlaylist = normalizePlaylist({
        ...updater(current),
        updatedAt: Date.now(),
    });
    const nextPlaylists = playlists.map(playlist => (playlist.id === playlistId ? updatedPlaylist : playlist));

    await persistPlaylists(nextPlaylists);
    return updatedPlaylist;
};

export const deleteLocalPlaylist = async (playlistId: string): Promise<void> => {
    const playlists = await getLocalPlaylists();
    const target = playlists.find(playlist => playlist.id === playlistId);
    if (!target || target.isFavorite || target.builtin) {
        return;
    }

    await persistPlaylists(playlists.filter(playlist => playlist.id !== playlistId));
};

/**
 * 删掉一条未解析条目（M3-09）。只按 `path` 认行——同一份文件里重复的路径在导入时已经合成一条。
 */
export const removeUnresolvedPlaylistEntry = async (
    playlistId: string,
    entryPath: string
): Promise<LocalPlaylist | null> => updateLocalPlaylist(playlistId, playlist => {
    const unresolved = playlist.unresolved ?? [];
    const next = unresolved.filter(entry => entry.path !== entryPath);
    if (next.length === unresolved.length) {
        return playlist;
    }

    return { ...playlist, unresolved: next };
});

/**
 * 把一条未解析条目换成用户确认的那首歌（M3-09 结果面板「点一首确认」）：条目从 `unresolved` 挪进 `songIds`。
 * 已经选进歌单的歌不重复加，但条目照样消失——用户已经表态了。
 */
export const acceptUnresolvedPlaylistEntry = async (
    playlistId: string,
    entryPath: string,
    songId: string
): Promise<LocalPlaylist | null> => updateLocalPlaylist(playlistId, playlist => {
    const unresolved = playlist.unresolved ?? [];
    if (!unresolved.some(entry => entry.path === entryPath)) {
        return playlist;
    }

    return {
        ...playlist,
        songIds: dedupeSongIds(songId ? [...playlist.songIds, songId] : playlist.songIds),
        unresolved: unresolved.filter(entry => entry.path !== entryPath),
    };
});

/** 只认 id 的加法：评级那一层手里没有整条曲库记录，只有 songId。 */
export const addSongIdsToLocalPlaylist = async (playlistId: string, songIds: string[]): Promise<LocalPlaylist | null> => {
    const target = await updateLocalPlaylist(playlistId, playlist => ({
        ...playlist,
        songIds: dedupeSongIds([...playlist.songIds, ...songIds]),
    }));
    if (!target) return null;

    // 五个心货架是评级本身，不是「收歌的地方」：从哪里加进去的歌都要从别的档摘掉，
    // 否则一首歌可以同时站在两档上——互斥只在一个入口成立等于没做。
    if (ratingOfShelf(target) === null) return target;
    const playlists = await getLocalPlaylists();
    for (const playlist of playlists) {
        if (playlist.id === target.id || ratingOfShelf(playlist) === null) continue;
        const moving = songIds.filter(songId => playlist.songIds.includes(songId));
        if (moving.length > 0) await removeSongsFromLocalPlaylist(playlist.id, moving);
    }
    return target;
};
export const addSongsToLocalPlaylist = async (playlistId: string, songs: LocalSong[]): Promise<LocalPlaylist | null> => (
    addSongIdsToLocalPlaylist(playlistId, songs.map(song => song.id))
);

/**
 * 把歌单的曲目顺序改成给定顺序（M2-09 刀 B：列表里上下移之后落盘）。
 *
 * 只认「同一个集合的另一种排法」：传进来的 id 里没有的、原来在歌单里的，按原相对顺序补在末尾——
 * 那些是曲库里已经找不到的条目，列表上看不见它们，但也不该因为一次排序把它们删掉。
 * 收藏视图（isFavorite）的顺序不归用户管，原样返回 null。
 */
export const reorderLocalPlaylistSongs = async (playlistId: string, orderedSongIds: readonly string[]): Promise<LocalPlaylist | null> => {
    const playlists = await getLocalPlaylists();
    const target = playlists.find(playlist => playlist.id === playlistId);
    if (!target || target.isFavorite) {
        return null;
    }

    const seen = new Set<string>();
    const next: string[] = [];
    for (const id of orderedSongIds) {
        if (!target.songIds.includes(id) || seen.has(id)) continue;
        seen.add(id);
        next.push(id);
    }
    for (const id of target.songIds) {
        if (!seen.has(id)) next.push(id);
    }

    if (next.length === target.songIds.length && next.every((id, index) => id === target.songIds[index])) {
        return target;
    }

    return updateLocalPlaylist(playlistId, playlist => ({ ...playlist, songIds: next }));
};

export const removeSongsFromLocalPlaylist = async (playlistId: string, songIds: string[]): Promise<LocalPlaylist | null> => {
    const removingIds = new Set(songIds);
    return updateLocalPlaylist(playlistId, playlist => ({
        ...playlist,
        songIds: playlist.songIds.filter(songId => !removingIds.has(songId)),
    }));
};

export const getFavoriteLocalPlaylist = async (): Promise<LocalPlaylist> => {
    const playlists = await getLocalPlaylists();
    const favoritePlaylist = playlists.find(playlist => playlist.kind === 'favorite');

    if (!favoritePlaylist) {
        // Written as a favorite row, not made as a manual one and relabelled in memory: the old
        // shape left a playlist on disk that the next launch would treat as user-made.
        const now = Date.now();
        const created: LocalPlaylist = {
            id: createPlaylistId(),
            name: FAVORITE_PLAYLIST_NAME,
            songIds: [],
            createdAt: now,
            updatedAt: now,
            kind: 'favorite',
            isFavorite: true,
        };
        await persistPlaylists([created, ...playlists]);
        return created;
    }

    return favoritePlaylist;
};

/**
 * 按 songId 取消收藏（M2-09 刀 C：收藏视图里「从歌单移除」）。
 * 与 setLocalSongFavorite(song, false) 同一条路，只是入口手里只有 id：
 * 先解析 canonical id（旧库里同一首歌可能有两个 id），再从收藏歌单里摘掉。
 */
export const unfavoriteLocalSongs = async (songIds: readonly string[]): Promise<LocalPlaylist | null> => {
    const favoritePlaylist = await getFavoriteLocalPlaylist();
    const librarySongs = await getLocalSongs();
    const canonicalIds = [...new Set(songIds.map(id => resolveCanonicalLocalSongId(id, librarySongs)))];
    const updated = await removeSongsFromLocalPlaylist(favoritePlaylist.id, canonicalIds);
    notifyFavoriteSongsChanged();
    return updated;
};

/** 收藏变了就广播一次：列表视图那边的红心靠它跟播放器里那颗保持同步。 */
const notifyFavoriteSongsChanged = () => {
    // 单测跑在 node 环境里（没有 window）：广播是纯 UI 的事，缺了不影响写盘结果。
    if (typeof window === 'undefined') return;
    window.dispatchEvent(new Event('folia-local-favorites-changed'));
};

export const setLocalSongFavorite = async (song: LocalSong, shouldFavorite: boolean): Promise<LocalPlaylist | null> => {
    const favoritePlaylist = await getFavoriteLocalPlaylist();
    const canonicalSongId = resolveCanonicalLocalSongId(song.id, await getLocalSongs());

    const updated = shouldFavorite
        ? await addSongIdsToLocalPlaylist(favoritePlaylist.id, [canonicalSongId])
        : await removeSongsFromLocalPlaylist(favoritePlaylist.id, [canonicalSongId]);
    notifyFavoriteSongsChanged();
    // 收藏是最强的手动证据（±20），但它是「顺手一下」而不是口味评定，所以不进每日配额。
    void recordManualEvidence(canonicalSongId, shouldFavorite ? 'favorite-on' : 'favorite-off');
    return updated;
};
