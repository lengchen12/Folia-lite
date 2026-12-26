// 歌词工作台「AMLL 在线获取」浮窗的会话 store（zustand，不持久化）。
// 关闭浮窗调用 reset()：中止当前批次/请求并清空内存中的候选、解析、写入与侧车状态。
import { create } from 'zustand';
import type { LocalSong, LocalPlaylist } from '../types';
import type { AmllErrorKind, AmllPlatform, AmllSearchCandidate } from '../services/amll/amllApi';
import {
    amllBatchController,
    type AmllBatchAbortReason,
    type AmllBatchSong,
    type AmllBatchState,
    type AmllSongStatus,
} from '../services/amll/amllBatchRun';
import { parseAmllRawLyrics } from '../services/amll/amllLyricsImport';
import { toSimplifiedChineseTtml } from '../services/amll/chineseScript';
import {
    writeAmllLyricsToLibrary,
    saveAmllRawLyricsSidecar,
    type AmllLibraryWriteDeps,
    type AmllSidecarDeps,
    type SaveAmllSidecarResult,
    type WriteAmllLyricsToLibraryResult,
} from '../services/lyrics/lyricsLibraryWrite';
import { searchLocalLibrary } from '../library/search/searchLocalLibrary';

export type AmllSourceTab = 'select' | 'fetch';

export type AmllSourceRowStatus = AmllSongStatus | 'idle';

export interface AmllParsedLyricsInfo {
    fia: string;
    lines: number;
    chars: number;
}

export interface AmllSourceCandidate {
    key: string;
    sourceLabel: string;
    platform: AmllPlatform;
    platformId: string;
    meta: AmllSearchCandidate;
    raw: string;
    parsed?: AmllParsedLyricsInfo;
    parseError?: string;
    written: boolean;
    sidecarSaved: boolean;
}

export interface AmllSourceRow {
    status: AmllSourceRowStatus;
    error?: string;
    errorKind?: AmllErrorKind;
    candidates: AmllSourceCandidate[];
    fetchProgress?: { index: number; total: number };
}

export interface AmllSnapshotRow {
    songId: string;
    title: string;
    artist: string;
    album: string;
}

const snapshotToAmllMeta = (snapshot: AmllSnapshotRow) => ({
    key: snapshot.songId,
    title: snapshot.title,
    artist: snapshot.artist,
    album: snapshot.album,
});

export interface AmllSourceActiveCandidate {
    songId: string;
    candidateKey: string;
}

export interface AmllSourceRunState {
    active: boolean;
    done: number;
    total: number;
    requests: number;
    aborted: AmllBatchAbortReason | null;
    message?: string;
}

export interface AmllSourceState {
    tab: AmllSourceTab;
    query: string;
    playlistId: string | null;
    selectedSongIds: string[];
    snapshotRows: AmllSnapshotRow[];
    rows: Record<string, AmllSourceRow>;
    active: AmllSourceActiveCandidate | null;
    run: AmllSourceRunState;
    librarySongs: LocalSong[];
    playlists: LocalPlaylist[];
    libraryLoading: boolean;
    libraryError?: string;
    loadLibrary: () => Promise<void>;
    setTab: (tab: AmllSourceTab) => void;
    nextStep: () => void;
    setQuery: (query: string) => void;
    setPlaylistId: (playlistId: string | null) => void;
    toggleSongSelection: (songId: string) => void;
    selectAllVisible: (songIds: readonly string[]) => void;
    deselectSongs: (songIds: readonly string[]) => void;
    clearSelection: () => void;
    startBatch: () => void;
    abortBatch: () => void;
    retrySong: (songId: string) => void;
    selectCandidate: (songId: string, candidateKey: string | null) => void;
    writeCandidate: (
        songId: string,
        candidateKey: string,
        options?: { overwriteExisting?: boolean; simplify?: boolean; deps?: AmllLibraryWriteDeps },
    ) => Promise<WriteAmllLyricsToLibraryResult>;
    saveSidecar: (
        songId: string,
        candidateKey: string,
        options?: { overwrite?: boolean; simplify?: boolean; deps?: AmllSidecarDeps },
    ) => Promise<SaveAmllSidecarResult>;
    reset: () => void;
    applyBatchState: (batch: AmllBatchState) => void;
}

const initialRun: AmllSourceRunState = {
    active: false,
    done: 0,
    total: 0,
    requests: 0,
    aborted: null,
};

const initialSession = {
    tab: 'select' as AmllSourceTab,
    query: '',
    playlistId: null as string | null,
    selectedSongIds: [] as string[],
    snapshotRows: [] as AmllSnapshotRow[],
    rows: {} as Record<string, AmllSourceRow>,
    active: null as AmllSourceActiveCandidate | null,
    run: initialRun,
    librarySongs: [] as LocalSong[],
    playlists: [] as LocalPlaylist[],
    libraryLoading: false,
    libraryError: undefined as string | undefined,
};

export const localSongArtistText = (song: LocalSong): string => {
    const imported = Array.isArray(song.importedMetadata.artistNames)
        ? song.importedMetadata.artistNames.filter((name): name is string => typeof name === 'string' && name.trim().length > 0)
        : [];
    if (song.titleOrigin === 'import') return imported.join(' / ');
    const online = Array.isArray(song.onlineMetadata?.artists)
        ? song.onlineMetadata.artists
            .map(artist => artist.name)
            .filter((name): name is string => typeof name === 'string' && name.trim().length > 0)
        : [];
    if (online.length > 0) return online.join(' / ');
    return imported.join(' / ');
};

export const localSongAlbumText = (song: LocalSong): string => {
    const imported = song.importedMetadata.albumName;
    const online = song.onlineMetadata?.album?.name;
    if (song.titleOrigin === 'import') return (imported || online || '').trim();
    return (online || imported || '').trim();
};

/** 4a 的可见歌曲列表：先按歌单限定范围，再走现有本地曲库搜索（空查询返回全部）。 */
export const filterAmllLibrarySongs = (
    songs: readonly LocalSong[],
    playlists: readonly LocalPlaylist[],
    playlistId: string | null,
    query: string,
): LocalSong[] => {
    let scoped: readonly LocalSong[] = songs;
    if (playlistId) {
        const playlist = playlists.find(item => item.id === playlistId);
        if (!playlist) return [];
        const byId = new Map(songs.map(song => [song.id, song]));
        scoped = playlist.songIds
            .map(songId => byId.get(songId))
            .filter((song): song is LocalSong => Boolean(song));
    }
    const trimmed = query.trim();
    if (!trimmed) return [...scoped];
    const results = searchLocalLibrary({ songs: scoped, query: trimmed, mode: 'track' });
    return results.tracks.map(track => track.song);
};

/**
 * 刷新曲库时只换每首歌的最新数据，保留当前列表的顺序；
 * 新出现的歌按库里的顺序追加到末尾，已不在库里的歌移除。
 */
export const mergeAmllLibrarySongs = (
    previous: readonly LocalSong[],
    latest: readonly LocalSong[],
): LocalSong[] => {
    const latestById = new Map(latest.map(song => [song.id, song]));
    const previousIds = new Set(previous.map(song => song.id));
    const merged = previous
        .map(song => latestById.get(song.id))
        .filter((song): song is LocalSong => Boolean(song));
    for (const song of latest) {
        if (!previousIds.has(song.id)) merged.push(song);
    }
    return merged;
};

const snapshotRowFromSong = (song: LocalSong): AmllSnapshotRow => ({
    songId: song.id,
    title: song.title || song.fileName || '',
    artist: localSongArtistText(song),
    album: localSongAlbumText(song),
});

const snapshotRowToBatchSong = (row: AmllSnapshotRow): AmllBatchSong => ({
    songId: row.songId,
    title: row.title,
    ...(row.artist ? { artist: row.artist } : {}),
    ...(row.album ? { album: row.album } : {}),
});

let batchSubscriptionStarted = false;
let libraryLoadInFlight: Promise<void> | null = null;
let libraryLoadToken: object | null = null;
let libraryGeneration = 0;
const readAmllRow = (rows: Record<string, AmllSourceRow>, songId: string): AmllSourceRow | undefined => (
    Object.prototype.hasOwnProperty.call(rows, songId) ? rows[songId] : undefined
);
const rowWithTransientAbort = (row: AmllSourceRow): AmllSourceRow => {
    if (row.status !== 'queued' && row.status !== 'searching' && row.status !== 'fetching') return row;
    const next: AmllSourceRow = { ...row, status: 'aborted' };
    delete next.fetchProgress;
    return next;
};
const ensureBatchSubscription = (): void => {
    if (batchSubscriptionStarted) return;
    batchSubscriptionStarted = true;
    amllBatchController.subscribe(batch => {
        useAmllSourceStore.getState().applyBatchState(batch);
    });
};

const mergeCandidates = (
    batchState: AmllBatchState,
    rows: Record<string, AmllSourceRow>,
    snapshotRows: readonly AmllSnapshotRow[],
): Record<string, AmllSourceRow> => {
    const nextRows: Record<string, AmllSourceRow> = { ...rows };
    const snapshotById = new Map(snapshotRows.map(row => [row.songId, row]));
    for (const [songId, batchSong] of Object.entries(batchState.songs)) {
        const snapshot = snapshotById.get(songId);
        if (!snapshot) continue;
        const previousRow = readAmllRow(rows, songId);
        const previousByKey = new Map((previousRow?.candidates ?? []).map(candidate => [candidate.key, candidate]));
        const candidates: AmllSourceCandidate[] = batchSong.candidates.map(candidate => {
            const previous = previousByKey.get(candidate.key);
            const sameRaw = Boolean(previous && previous.raw === candidate.raw);
            const preserved = sameRaw && previous
                ? {
                    ...(previous.parsed ? { parsed: previous.parsed } : {}),
                    ...(previous.parseError ? { parseError: previous.parseError } : {}),
                }
                : null;
            let parsed = preserved?.parsed;
            let parseError = preserved?.parseError;
            if (!preserved) {
                const result = parseAmllRawLyrics(candidate.raw, snapshotToAmllMeta(snapshot));
                if (result.ok) {
                    parsed = {
                        fia: result.data.fia,
                        lines: result.data.lines,
                        chars: result.data.chars,
                    };
                    parseError = undefined;
                } else {
                    parsed = undefined;
                    parseError = result.reason;
                }
            }
            return {
                key: candidate.key,
                sourceLabel: candidate.sourceLabel,
                platform: candidate.platform,
                platformId: candidate.platformId,
                meta: candidate.meta,
                raw: candidate.raw,
                ...(parsed ? { parsed } : {}),
                ...(parseError ? { parseError } : {}),
                written: sameRaw ? (previous?.written ?? false) : false,
                sidecarSaved: sameRaw ? (previous?.sidecarSaved ?? false) : false,
            };
        });
        nextRows[songId] = {
            status: batchSong.status,
            ...(batchSong.error ? { error: batchSong.error } : {}),
            ...(batchSong.errorKind ? { errorKind: batchSong.errorKind } : {}),
            candidates,
            ...(batchSong.fetchProgress ? { fetchProgress: batchSong.fetchProgress } : {}),
        };
    }
    return nextRows;
};

export const useAmllSourceStore = create<AmllSourceState>((set, get) => ({
    ...initialSession,

    loadLibrary: async () => {
        if (libraryLoadInFlight) return libraryLoadInFlight;
        const generation = libraryGeneration;
        const token = {};
        libraryLoadToken = token;
        set({ libraryLoading: true, libraryError: undefined });
        const load = (async () => {
            try {
                const [dbModule, playlistModule] = await Promise.all([
                    import('../services/db'),
                    import('../services/localPlaylistService'),
                ]);
                const [songs, playlists] = await Promise.all([
                    dbModule.getLocalSongs(),
                    playlistModule.getLocalPlaylists(),
                ]);
                if (generation !== libraryGeneration) return;
                set(state => {
                    const validIds = new Set(songs.map(song => song.id));
                    return {
                        librarySongs: mergeAmllLibrarySongs(state.librarySongs, songs),
                        playlists,
                        selectedSongIds: state.selectedSongIds.filter(id => validIds.has(id)),
                        libraryLoading: false,
                        libraryError: undefined,
                    };
                });
            } catch (error) {
                if (generation !== libraryGeneration) return;
                set({
                    libraryLoading: false,
                    libraryError: error instanceof Error ? error.message : 'load-failed',
                });
            } finally {
                if (libraryLoadToken === token) {
                    libraryLoadToken = null;
                    libraryLoadInFlight = null;
                }
            }
        })();
        libraryLoadInFlight = load;
        return load;
    },

    setTab: (tab) => {
        const state = get();
        if (tab === state.tab) return;
        if (tab === 'select') {
            set({ tab });
            return;
        }
        const byId = new Map(state.librarySongs.map(song => [song.id, song]));
        const snapshotRows: AmllSnapshotRow[] = [];
        const seen = new Set<string>();
        for (const songId of state.selectedSongIds) {
            if (seen.has(songId)) continue;
            const song = byId.get(songId);
            if (!song) continue;
            seen.add(songId);
            snapshotRows.push(snapshotRowFromSong(song));
        }
        const previousIds = state.snapshotRows.map(row => row.songId);
        const sameSnapshot = previousIds.length === snapshotRows.length
            && previousIds.every((id, index) => snapshotRows[index]?.songId === id);
        const cancelPrevious = state.run.active && !sameSnapshot;
        if (cancelPrevious) {
            // 选曲变了：先中止旧批次，避免它继续更新已移除/新增的行。
            void amllBatchController.cancel();
        }
        const rows: Record<string, AmllSourceRow> = {};
        for (const row of snapshotRows) {
            const previous = readAmllRow(state.rows, row.songId);
            rows[row.songId] = previous
                ? (cancelPrevious ? rowWithTransientAbort(previous) : previous)
                : { status: 'idle', candidates: [] };
        }
        const active = state.active && readAmllRow(rows, state.active.songId) ? state.active : null;
        set({
            tab: 'fetch',
            snapshotRows,
            rows,
            active,
        });
    },

    nextStep: () => {
        get().setTab('fetch');
    },

    setQuery: (query) => {
        set({ query });
    },

    setPlaylistId: (playlistId) => {
        if (get().playlistId === playlistId) return;
        // 换歌单后旧的勾选不在当前范围内，直接清空，避免「看不见却仍被选中」。
        set({ playlistId, selectedSongIds: [] });
    },

    toggleSongSelection: (songId) => {
        const selected = get().selectedSongIds;
        set({
            selectedSongIds: selected.includes(songId)
                ? selected.filter(id => id !== songId)
                : [...selected, songId],
        });
    },

    selectAllVisible: (songIds) => {
        const selected = get().selectedSongIds;
        const next = [...selected];
        for (const songId of songIds) {
            if (!next.includes(songId)) next.push(songId);
        }
        set({ selectedSongIds: next });
    },

    deselectSongs: (songIds) => {
        if (songIds.length === 0) return;
        const remove = new Set(songIds);
        set({ selectedSongIds: get().selectedSongIds.filter(id => !remove.has(id)) });
    },

    clearSelection: () => {
        set({ selectedSongIds: [] });
    },

    startBatch: () => {
        const state = get();
        if (state.run.active || state.snapshotRows.length === 0) return;
        ensureBatchSubscription();
        const songs = state.snapshotRows.map(snapshotRowToBatchSong);
        void amllBatchController.start(songs);
    },

    abortBatch: () => {
        if (!get().run.active) return;
        void amllBatchController.cancel();
    },

    retrySong: (songId) => {
        const state = get();
        if (state.run.active) return;
        const row = state.snapshotRows.find(item => item.songId === songId);
        if (!row) return;
        ensureBatchSubscription();
        void amllBatchController.retrySong(snapshotRowToBatchSong(row));
    },

    selectCandidate: (songId, candidateKey) => {
        if (candidateKey === null) {
            set({ active: null });
            return;
        }
        const row = readAmllRow(get().rows, songId);
        if (!row || !row.candidates.some(candidate => candidate.key === candidateKey)) return;
        set({ active: { songId, candidateKey } });
    },

    writeCandidate: async (songId, candidateKey, options) => {
        const row = readAmllRow(get().rows, songId);
        const candidate = row?.candidates.find(item => item.key === candidateKey);
        if (!candidate) {
            return { ok: false, code: 'unreadable', songId };
        }
        if (!candidate.parsed) {
            return {
                ok: false,
                code: 'unreadable',
                songId,
                ...(candidate.parseError ? { message: candidate.parseError } : {}),
            };
        }
        let fia = candidate.parsed.fia;
        if (options?.simplify) {
            const snapshot = get().snapshotRows.find(row => row.songId === songId);
            if (!snapshot) {
                return { ok: false, code: 'unreadable', songId };
            }
            const converted = parseAmllRawLyrics(
                toSimplifiedChineseTtml(candidate.raw),
                snapshotToAmllMeta(snapshot),
            );
            if (!converted.ok) {
                return {
                    ok: false,
                    code: 'unreadable',
                    songId,
                    ...(converted.message ? { message: converted.message } : {}),
                };
            }
            fia = converted.data.fia;
        }
        const result = await writeAmllLyricsToLibrary({
            songId,
            fia,
            overwriteExisting: Boolean(options?.overwriteExisting),
        }, options?.deps);
        if (result.ok) {
            const latestRow = readAmllRow(get().rows, songId);
            if (latestRow) {
                set({
                    rows: {
                        ...get().rows,
                        [songId]: {
                            ...latestRow,
                            candidates: latestRow.candidates.map(item => (
                                item.key === candidateKey ? { ...item, written: true } : item
                            )),
                        },
                    },
                });
            }
        }
        return result;
    },

    saveSidecar: async (songId, candidateKey, options) => {
        const row = readAmllRow(get().rows, songId);
        const candidate = row?.candidates.find(item => item.key === candidateKey);
        if (!candidate) {
            return { ok: false, code: 'unreadable', songId };
        }
        const result = await saveAmllRawLyricsSidecar({
            songId,
            raw: options?.simplify ? toSimplifiedChineseTtml(candidate.raw) : candidate.raw,
            overwrite: Boolean(options?.overwrite),
        }, options?.deps);
        if (result.ok) {
            const latestRow = readAmllRow(get().rows, songId);
            if (latestRow) {
                set({
                    rows: {
                        ...get().rows,
                        [songId]: {
                            ...latestRow,
                            candidates: latestRow.candidates.map(item => (
                                item.key === candidateKey ? { ...item, sidecarSaved: true } : item
                            )),
                        },
                    },
                });
            }
        }
        return result;
    },

    reset: () => {
        libraryGeneration += 1;
        libraryLoadToken = null;
        libraryLoadInFlight = null;
        if (amllBatchController.getState().active) {
            void amllBatchController.cancel();
        }
        set({
            ...initialSession,
            rows: {},
            snapshotRows: [],
            selectedSongIds: [],
            librarySongs: [],
            playlists: [],
            run: { ...initialRun },
        });
    },

    applyBatchState: (batch) => {
        const state = get();
        if (state.snapshotRows.length === 0) {
            // 关闭/清空之后迟到的批次通知（例如 reset 触发的取消回执）不得写回旧会话。
            return;
        }
        const rows = mergeCandidates(batch, state.rows, state.snapshotRows);
        const previousActive = state.active;
        const activeRow = previousActive ? readAmllRow(rows, previousActive.songId) : undefined;
        const active = previousActive
            && activeRow?.candidates.some(candidate => candidate.key === previousActive.candidateKey)
            ? previousActive
            : null;
        set({
            rows,
            active,
            run: {
                active: batch.active,
                done: batch.done,
                total: batch.total,
                requests: batch.requests,
                aborted: batch.aborted,
                ...(batch.message ? { message: batch.message } : {}),
            },
        });
    },
}));
