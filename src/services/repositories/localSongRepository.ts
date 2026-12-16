import type { LocalSong } from '../../types';
import { isBlob } from '../../utils/blobGuards';
import { getLocalSongAlbumContextKey } from '../../utils/localLibraryNames';
import { migrateLocalSongsRenderHints, migrateMatchedLyricsCarrierRenderHints } from '../../utils/lyrics/storageMigration';
import { appDatabase } from '../appDatabase';
import { stripSongPayloads } from '../localSongSummary';
import { putCacheEntry, readCacheEntry } from './cacheRepository';

// src/services/repositories/localSongRepository.ts
// Stores sanitized local-song records while retaining the existing read-time lyric migrations.

export const sanitizeLocalSongForStorage = (song: LocalSong): LocalSong => {
    const normalizedSong = migrateMatchedLyricsCarrierRenderHints(song).value ?? song;
    const { fileHandle, embeddedCover: _legacyCover, albumContextKey: _staleKey, ...persistedSong } = normalizedSong as LocalSong & {
        embeddedCover?: unknown;
    };
    // Recomputed on every write: the imported album or the path may have changed since the key was read.
    // A record missing those fields still saves, only without the key (as the v1 upgrade treats it).
    let albumContextKey: string | undefined;
    try {
        albumContextKey = getLocalSongAlbumContextKey(persistedSong);
    } catch {
        albumContextKey = undefined;
    }
    return albumContextKey ? { ...persistedSong, albumContextKey } : persistedSong;
};

const normalizeLocalSongFromStorage = (song: LocalSong): { value: LocalSong; changed: boolean } => {
    const legacySong = song as LocalSong & { embeddedCover?: unknown };
    if (legacySong.embeddedCover === undefined) return { value: song, changed: false };
    const { embeddedCover, ...normalizedSong } = legacySong;
    // A valid legacy Blob remains in IndexedDB until the background migrator commits external storage.
    return { value: normalizedSong, changed: !isBlob(embeddedCover) };
};

// 歌词正文是重载荷：首屏列表拿到的是剥掉正文的摘要（stripSongPayloads），任何一处「把摘要当
// 整行写回」都会把正文擦掉而标志位还留着，症状就是「这首歌以前有歌词，放过几次就没了」。
// 这一层兜底：标志位说「有」而入参没带正文时，沿用库里那一份。真正删除歌词的路径会先把标志位
// 改成 false，所以这条规则不会把用户删掉的歌词复活。
const HEAVY_PAYLOAD_FIELDS: ReadonlyArray<readonly [keyof LocalSong, keyof LocalSong]> = [
    ['localLyricsContent', 'hasLocalLyrics'],
    ['localSidecarLyricsContent', 'hasLocalSidecarLyrics'],
    ['localTranslationLyricsContent', 'hasLocalLyrics'],
    ['embeddedLyricsContent', 'hasEmbeddedLyrics'],
    ['embeddedTranslationLyricsContent', 'hasEmbeddedTranslationLyrics'],
];

/** 只补正文，不碰其它字段：入参缺正文而库里有时，把库里的正文带过来。 */
export const carryStoredLyricPayloads = (song: LocalSong, stored: LocalSong | undefined): LocalSong => {
    if (!stored) return song;
    const writable = { ...song } as unknown as Record<string, unknown>;
    const storedFields = stored as unknown as Record<string, unknown>;
    let carried = false;
    for (const [payloadKey, flagKey] of HEAVY_PAYLOAD_FIELDS) {
        if (writable[payloadKey] === undefined && storedFields[payloadKey] !== undefined && writable[flagKey] !== false) {
            writable[payloadKey] = storedFields[payloadKey];
            carried = true;
        }
    }
    return carried ? (writable as unknown as LocalSong) : song;
};

export const preserveStoredLyricPayloads = async (songs: LocalSong[]): Promise<LocalSong[]> => {
    const storedSongs = await appDatabase.local_music.bulkGet(songs.map(song => song.id));
    return songs.map((song, index) => carryStoredLyricPayloads(song, storedSongs[index]));
};

export const putLocalSongs = async (songs: LocalSong[]): Promise<void> => {
    if (songs.length > 0) {
        const complete = await preserveStoredLyricPayloads(songs);
        await appDatabase.local_music.bulkPut(complete.map(sanitizeLocalSongForStorage));
    }
};

// 读时迁移的规则版本号：normalizeLocalSongFromStorage / migrateLocalSongsRenderHints 的判定变化时 +1。
// 版本一致就跳过整表遍历——启动期最贵的一段纯计算（每首都要重新规范一遍并算歌词渲染提示）。
const STORAGE_RULES_VERSION = 1;
const STORAGE_RULES_VERSION_KEY = 'local_music_storage_rules_version';

const readStorageRulesVersion = async (): Promise<number | null> => {
    try {
        const stored = await readCacheEntry<number>(STORAGE_RULES_VERSION_KEY);
        return typeof stored === 'number' ? stored : null;
    } catch {
        return null;
    }
};

const markStorageRulesVersion = async (): Promise<void> => {
    try {
        await putCacheEntry(STORAGE_RULES_VERSION_KEY, STORAGE_RULES_VERSION);
    } catch (error) {
        console.warn('[DB] Failed to record the local song storage version', error);
    }
};

// Applies the read-time cover sanitization and lyric render-hint migration, writing changed records back before returning.
// 写回完成之后才允许记版本：写回失败就保持旧版本，下次启动整段再跑一遍。
const migrateStoredLocalSongs = async (storedSongs: LocalSong[]): Promise<LocalSong[]> => {
    const normalized = storedSongs.map(normalizeLocalSongFromStorage);
    const sanitizedSongs = normalized.filter(item => item.changed).map(item => item.value);
    if (sanitizedSongs.length > 0) {
        try {
            await putLocalSongs(sanitizedSongs);
        } catch (error) {
            console.warn('[DB] Failed to write back sanitized local song covers', error);
        }
    }

    const migration = migrateLocalSongsRenderHints(normalized.map(item => item.value));
    if (migration.changedSongs.length > 0) {
        try {
            await putLocalSongs(migration.changedSongs);
        } catch (error) {
            console.warn('[DB] Failed to write back migrated local song lyrics', error);
        }
    }
    return migration.value;
};

export const readLocalSongs = async (): Promise<LocalSong[]> => {
    const storedSongs = await appDatabase.local_music.toArray();
    if ((await readStorageRulesVersion()) === STORAGE_RULES_VERSION) return storedSongs;
    const migrated = await migrateStoredLocalSongs(storedSongs);
    await markStorageRulesVersion();
    return migrated;
};

// 按主键读一条记录，读时迁移与 readLocalSongs 一致；播放和匹配路径只关心一首歌时用它，不读整张表。
export const readLocalSong = async (id: string): Promise<LocalSong | undefined> => {
    const storedSong = await appDatabase.local_music.get(id);
    if (!storedSong) return undefined;
    if ((await readStorageRulesVersion()) === STORAGE_RULES_VERSION) return storedSong;
    return (await migrateStoredLocalSongs([storedSong]))[0];
};

const rebuildLocalSongSummaries = async (): Promise<void> => {
    await appDatabase.transaction('rw', [appDatabase.local_music, appDatabase.local_music_summaries], async () => {
        const songs = await appDatabase.local_music.toArray();
        await appDatabase.local_music_summaries.clear();
        if (songs.length > 0) await appDatabase.local_music_summaries.bulkPut(songs.map(stripSongPayloads));
    });
};

// 首屏只需要「列表能画出来」的字段：读摘要表（不含歌词正文），别再整表克隆 local_music。
// 摘要由 appDatabase 的钩子在同一写事务里维护；行数对不上（clear() 这类不逐行触发钩子的操作，
// 或异常中断）就整表重建一次。
export const readLocalSongSummaries = async (): Promise<LocalSong[]> => {
    if ((await readStorageRulesVersion()) !== STORAGE_RULES_VERSION) {
        await readLocalSongs();
    }
    const [storedCount, summaryCount] = await Promise.all([
        appDatabase.local_music.count(),
        appDatabase.local_music_summaries.count(),
    ]);
    if (storedCount !== summaryCount) await rebuildLocalSongSummaries();
    return appDatabase.local_music_summaries.toArray();
};

export const removeLocalSongs = async (ids: string[]): Promise<void> => {
    if (ids.length > 0) {
        await appDatabase.local_music.bulkDelete(ids);
    }
};
