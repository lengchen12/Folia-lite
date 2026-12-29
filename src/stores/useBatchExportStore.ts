import { create } from 'zustand';
import type { LocalPlaylist, LocalSong } from '../types';
import type { SongRating } from '../services/songRating';
import type { PlayEvent } from '../types/localHistory';
import { LYRIC_EXPORT_FORMATS, type ExportableLyric, type LyricExportFormat, type SkippedLyric } from '../services/lyricExport/types';
import { collectSelectedLyrics } from '../services/lyricExport/collectSelectedLyrics';
import {
    buildSidecarExportPlan,
    probeSidecarExport,
    runSidecarExport,
    type SidecarExportFailure,
    type SidecarExportPlan,
    type SidecarProbeResult,
} from '../services/lyricExport/batchSidecarExport';
import {
    BATCH_RECENT_WINDOW_MS,
    summarizeBatchExportSongs,
    type BatchExportReadiness,
    type BatchExportScope,
} from '../services/lyricExport/batchExportFilters';
import { buildLyricExportArchive } from '../services/lyricExport/buildLyricExportArchive';
import { triggerBlobDownload } from '../services/lyricExport/lyricExportFiles';
import { readStoredLocalLyricsPriority } from '../services/lyrics/lyricsSelectionSettings';
import { errorMessage } from '../utils/errorText';

// src/stores/useBatchExportStore.ts
// Session-only state for the lyrics batch export panel. Nothing here is persisted.

export type BatchExportTab = 'select' | 'export';
export type BatchExportOutputMode = 'sidecar' | 'zip';
export type BatchExportConflictPolicy = 'skip' | 'overwrite';
export type BatchExportPhase =
    | 'idle'
    | 'collecting'
    | 'checking'
    | 'awaiting-confirm'
    | 'writing'
    | 'refreshing'
    | 'done'
    | 'cancelled'
    | 'error';

export interface BatchExportResult {
    kind: BatchExportOutputMode;
    totalSelected: number;
    created: number;
    overwritten: number;
    skippedExisting: number;
    skippedDuplicates: number;
    failed: number;
    skippedNoLyrics: number;
    skippedPureMusic: number;
    failures: SidecarExportFailure[];
    resyncedFolders: number;
    resyncFailures: Array<{ folderName: string; message?: string }>;
    fileCount: number;
    totalTargets: number;
    archiveName?: string;
    sourceCounts: Record<string, number>;
    cancelled: boolean;
}

export interface OverwritePrompt {
    count: number;
    total: number;
    paths: string[];
}

interface PendingSidecarJob {
    plan: SidecarExportPlan;
    probe: SidecarProbeResult;
    skipped: SkippedLyric[];
    entriesSource: Record<string, number>;
    totalSelected: number;
    signal: AbortSignal;
    deps: { permissionCache: WeakSet<FileSystemDirectoryHandle> };
}

interface BatchExportState {
    tab: BatchExportTab;
    librarySongs: LocalSong[];
    playlists: LocalPlaylist[];
    ratings: Map<string, SongRating>;
    recentEvents: PlayEvent[];
    libraryLoading: boolean;
    libraryError?: string;
    query: string;
    playlistId: string | null;
    scope: BatchExportScope;
    selectedIds: string[];
    formats: LyricExportFormat[];
    includeTranslation: boolean;
    includeRomanization: boolean;
    outputMode: BatchExportOutputMode;
    conflictPolicy: BatchExportConflictPolicy;
    running: boolean;
    phase: BatchExportPhase;
    progress: { done: number; total: number };
    result: BatchExportResult | null;
    error?: string;
    overwritePrompt: OverwritePrompt | null;

    loadLibrary: () => Promise<void>;
    resetSession: () => void;
    setTab: (tab: BatchExportTab) => void;
    setQuery: (query: string) => void;
    setPlaylistId: (playlistId: string | null) => void;
    setScope: (scope: BatchExportScope) => void;
    toggleSong: (songId: string, selected?: boolean) => void;
    selectVisible: (songIds: readonly string[], selected: boolean) => void;
    clearSelection: () => void;
    toggleFormat: (format: LyricExportFormat) => void;
    setIncludeTranslation: (value: boolean) => void;
    setIncludeRomanization: (value: boolean) => void;
    setOutputMode: (mode: BatchExportOutputMode) => void;
    setConflictPolicy: (policy: BatchExportConflictPolicy) => void;
    startExport: () => Promise<void>;
    confirmOverwrite: () => Promise<void>;
    cancelOverwrite: () => void;
    cancelExport: () => void;
}

let pendingJob: PendingSidecarJob | null = null;
let activeAbort: AbortController | null = null;
let sessionToken = 0;

const errorText = (error: unknown): string => (
    error === null || error === undefined ? 'unknown error' : errorMessage(error) || 'unknown error'
);

const isAbort = (error: unknown): boolean => (
    error instanceof DOMException && error.name === 'AbortError'
) || (error instanceof Error && error.name === 'AbortError');

type SourceCountEntry = Pick<ExportableLyric, 'source' | 'localSongId'> & { songKey?: string };

const sourceBucket = (entry: SourceCountEntry, song: LocalSong | undefined): string => {
    if (entry.source === 'embedded') return 'embedded';
    if (entry.source === 'local') return song?.localLyricsOrigin === 'sidecar' ? 'sidecar' : 'database';
    return entry.source;
};

const countSources = (
    entries: readonly SourceCountEntry[],
    songsById?: ReadonlyMap<string, LocalSong>,
): Record<string, number> => {
    const counts: Record<string, number> = {};
    for (const entry of entries) {
        const song = entry.localSongId ? songsById?.get(entry.localSongId) : undefined;
        const bucket = sourceBucket(entry, song);
        counts[bucket] = (counts[bucket] ?? 0) + 1;
    }
    return counts;
};

const skippedCounts = (skipped: readonly SkippedLyric[]): { noLyrics: number; pureMusic: number } => {
    let noLyrics = 0;
    let pureMusic = 0;
    for (const item of skipped) {
        if (item.reason === 'noLyrics' || item.reason === 'parseFailed') noLyrics += 1;
        else pureMusic += 1;
    }
    return { noLyrics, pureMusic };
};

const emptyResult = (
    kind: BatchExportOutputMode,
    totalSelected: number,
    skipped: readonly SkippedLyric[] = [],
    cancelled = false,
): BatchExportResult => {
    const skips = skippedCounts(skipped);
    return {
        kind,
        totalSelected,
        created: 0,
        overwritten: 0,
        skippedExisting: 0,
        skippedDuplicates: 0,
        failed: 0,
        skippedNoLyrics: skips.noLyrics,
        skippedPureMusic: skips.pureMusic,
        failures: [],
        resyncedFolders: 0,
        resyncFailures: [],
        fileCount: 0,
        totalTargets: 0,
        sourceCounts: {},
        cancelled,
    };
};

const initialData = {
    tab: 'select' as BatchExportTab,
    librarySongs: [] as LocalSong[],
    playlists: [] as LocalPlaylist[],
    ratings: new Map<string, SongRating>(),
    recentEvents: [] as PlayEvent[],
    libraryLoading: false,
    libraryError: undefined as string | undefined,
    query: '',
    playlistId: null as string | null,
    scope: 'all' as BatchExportScope,
    selectedIds: [] as string[],
    formats: ['lrc'] as LyricExportFormat[],
    includeTranslation: true,
    includeRomanization: false,
    outputMode: 'sidecar' as BatchExportOutputMode,
    conflictPolicy: 'skip' as BatchExportConflictPolicy,
    running: false,
    phase: 'idle' as BatchExportPhase,
    progress: { done: 0, total: 0 },
    result: null as BatchExportResult | null,
    error: undefined as string | undefined,
    overwritePrompt: null as OverwritePrompt | null,
};

const clearSettledResult = () => ({ result: null, error: undefined });

const executeSidecarJob = async (
    job: PendingSidecarJob,
    overwriteExisting: boolean,
    set: (partial: Partial<BatchExportState>) => void,
    get: () => BatchExportState,
    token: number,
): Promise<void> => {
    set({ phase: 'writing', running: true, overwritePrompt: null, error: undefined, result: null, progress: { done: 0, total: job.plan.targets.length } });
    try {
        const summary = await runSidecarExport(job.plan, {
            overwriteExisting,
            probe: job.probe,
            deps: job.deps,
            signal: job.signal,
            onProgress: (progress) => {
                if (token !== sessionToken) return;
                set({
                    phase: progress.phase === 'resync' ? 'refreshing' : progress.phase === 'done' ? 'writing' : 'writing',
                    progress: { done: progress.done, total: progress.total },
                });
            },
        });
        if (token !== sessionToken) return;
        const skips = skippedCounts(job.skipped);
        const result: BatchExportResult = {
            kind: 'sidecar',
            totalSelected: job.totalSelected,
            created: summary.created,
            overwritten: summary.overwritten,
            skippedExisting: summary.skippedExisting,
            skippedDuplicates: summary.skippedDuplicates,
            failed: summary.failed,
            skippedNoLyrics: skips.noLyrics,
            skippedPureMusic: skips.pureMusic,
            failures: summary.failures,
            resyncedFolders: summary.resyncedFolders.length,
            resyncFailures: summary.resyncFailures,
            fileCount: summary.created + summary.overwritten,
            totalTargets: summary.total,
            sourceCounts: job.entriesSource,
            cancelled: summary.cancelled,
        };
        pendingJob = null;
        set({
            running: false,
            result,
            phase: summary.cancelled ? 'cancelled' : 'done',
            progress: { done: summary.processed, total: summary.total },
        });
    } catch (error) {
        if (token !== sessionToken) return;
        pendingJob = null;
        if (isAbort(error)) {
            set({
                running: false,
                phase: 'cancelled',
                result: emptyResult('sidecar', job.totalSelected, job.skipped, true),
            });
        } else {
            set({ running: false, phase: 'error', error: errorText(error) });
        }
    }
};

export const useBatchExportStore = create<BatchExportState>((set, get) => ({
    ...initialData,

    loadLibrary: async () => {
        const token = sessionToken;
        set({ libraryLoading: true, libraryError: undefined });
        try {
            const [songs, playlists] = await Promise.all([
                import('../services/db').then(db => db.getLocalSongsWithLyrics()),
                import('../services/localPlaylistService').then(service => service.getLocalPlaylists()),
            ]);
            const ratings = (await import('../services/songRating')).collectSongRatings(playlists);
            let recentEvents: PlayEvent[] = [];
            try {
                const history = await import('../services/history/historyStats');
                recentEvents = await history.loadPlayEventsSince(Date.now() - BATCH_RECENT_WINDOW_MS);
            } catch {
                recentEvents = [];
            }
            if (token !== sessionToken) return;
            const knownIds = new Set(songs.map(song => song.id));
            const selectedIds = get().selectedIds.filter(id => knownIds.has(id));
            const currentPlaylistId = get().playlistId;
            const playlistId = currentPlaylistId && playlists.some(item => item.id === currentPlaylistId)
                ? currentPlaylistId
                : null;
            set({
                librarySongs: songs,
                playlists,
                ratings,
                recentEvents,
                selectedIds,
                playlistId,
                libraryLoading: false,
            });
        } catch (error) {
            if (token !== sessionToken) return;
            set({ libraryLoading: false, libraryError: errorText(error) });
        }
    },

    resetSession: () => {
        activeAbort?.abort();
        activeAbort = null;
        pendingJob = null;
        sessionToken += 1;
        set({ ...initialData, ratings: new Map(), selectedIds: [], formats: ['lrc'] });
    },

    setTab: (tab) => set({ tab }),
    setQuery: (query) => set({ query }),
    setPlaylistId: (playlistId) => set({ playlistId }),
    setScope: (scope) => set({ scope }),

    toggleSong: (songId, selected) => set((state) => {
        const has = state.selectedIds.includes(songId);
        const shouldSelect = selected ?? !has;
        if (shouldSelect === has) return state;
        return {
            ...clearSettledResult(),
            selectedIds: shouldSelect
                ? [...state.selectedIds, songId]
                : state.selectedIds.filter(id => id !== songId),
        };
    }),

    selectVisible: (songIds, selected) => set((state) => {
        const next = new Set(state.selectedIds);
        for (const id of songIds) {
            if (selected) next.add(id);
            else next.delete(id);
        }
        return { ...clearSettledResult(), selectedIds: [...next] };
    }),

    clearSelection: () => set({ selectedIds: [], ...clearSettledResult() }),

    toggleFormat: (format) => set((state) => {
        const has = state.formats.includes(format);
        if (has && state.formats.length <= 1) return state;
        const next = new Set(state.formats);
        if (has) next.delete(format);
        else next.add(format);
        return {
            ...clearSettledResult(),
            formats: LYRIC_EXPORT_FORMATS.filter(item => next.has(item)),
        };
    }),

    setIncludeTranslation: (value) => set({ includeTranslation: value, ...clearSettledResult() }),
    setIncludeRomanization: (value) => set({ includeRomanization: value, ...clearSettledResult() }),
    setOutputMode: (mode) => set({ outputMode: mode, ...clearSettledResult() }),
    setConflictPolicy: (policy) => set({ conflictPolicy: policy, ...clearSettledResult() }),

    cancelOverwrite: () => {
        activeAbort?.abort();
        activeAbort = null;
        pendingJob = null;
        set({ overwritePrompt: null, running: false, phase: 'idle', error: undefined, result: null });
    },

    confirmOverwrite: async () => {
        if (!pendingJob || get().phase !== 'awaiting-confirm') return;
        const token = sessionToken;
        const job = pendingJob;
        await executeSidecarJob(job, true, set, get, token);
    },

    cancelExport: () => {
        if (!get().running && !pendingJob) return;
        activeAbort?.abort();
        if (pendingJob && get().phase === 'awaiting-confirm') {
            pendingJob = null;
            activeAbort = null;
            set({ overwritePrompt: null, running: false, phase: 'idle' });
        }
    },

    startExport: async () => {
        const state = get();
        if (state.running || state.phase === 'awaiting-confirm') return;
        if (state.selectedIds.length === 0) {
            set({ error: 'no-selection' });
            return;
        }
        const songById = new Map(state.librarySongs.map(song => [song.id, song]));
        const songs = state.selectedIds
            .map(id => songById.get(id))
            .filter((song): song is LocalSong => Boolean(song));
        if (songs.length === 0) {
            set({ error: 'no-selection' });
            return;
        }
        if (state.formats.length === 0) {
            set({ error: 'no-format' });
            return;
        }
        const token = ++sessionToken;
        const controller = new AbortController();
        activeAbort = controller;
        const songsById = new Map(songs.map(song => [song.id, song]));
        const formats = [...state.formats];
        const options = {
            includeTranslation: state.includeTranslation,
            includeRomanization: state.includeRomanization,
        };
        pendingJob = null;
        set({
            running: true,
            tab: 'export',
            phase: 'collecting',
            progress: { done: 0, total: songs.length },
            result: null,
            error: undefined,
            overwritePrompt: null,
        });

        try {
            const priority = readStoredLocalLyricsPriority();
            const collected = await collectSelectedLyrics(songs, priority, {
                signal: controller.signal,
                onProgress: (progress) => {
                    if (token !== sessionToken) return;
                    set({ phase: 'collecting', progress: { done: progress.done, total: progress.total } });
                },
            });
            if (token !== sessionToken) return;
            if (state.outputMode === 'zip') {
                set({ phase: 'writing', progress: { done: 0, total: formats.length } });
                const archive = await buildLyricExportArchive(
                    collected.entries,
                    collected.skipped,
                    formats,
                    options,
                    new Date(),
                );
                if (token !== sessionToken) return;
                if (controller.signal.aborted) {
                    set({
                        running: false,
                        phase: 'cancelled',
                        result: emptyResult('zip', songs.length, collected.skipped, true),
                    });
                    return;
                }
                triggerBlobDownload(archive.blob, archive.fileName);
                const sourceCounts = countSources(collected.entries, songsById);
                const fileCount = archive.manifest.exported.reduce((total, entry) => total + entry.files.length, 0);
                const result: BatchExportResult = {
                    ...emptyResult('zip', songs.length, collected.skipped),
                    created: archive.manifest.exported.length,
                    fileCount,
                    totalTargets: fileCount,
                    archiveName: archive.fileName,
                    sourceCounts,
                };
                set({ running: false, phase: 'done', result, progress: { done: songs.length, total: songs.length } });
                return;
            }

            const plan = buildSidecarExportPlan(collected.entries, songsById, formats, options);
            set({ phase: 'checking', progress: { done: 0, total: plan.targets.length } });
            const sidecarDeps = { permissionCache: new WeakSet<FileSystemDirectoryHandle>() };
            const probe = await probeSidecarExport(plan, sidecarDeps, controller.signal, (done, total) => {
                if (token !== sessionToken) return;
                set({ progress: { done, total } });
            });
            if (token !== sessionToken) return;
            if (probe.cancelled) {
                set({
                    running: false,
                    phase: 'cancelled',
                    result: emptyResult('sidecar', songs.length, collected.skipped, true),
                });
                return;
            }
            const entriesSource = countSources(collected.entries, songsById);
            const job: PendingSidecarJob = {
                plan,
                probe,
                skipped: collected.skipped,
                entriesSource,
                totalSelected: songs.length,
                signal: controller.signal,
                deps: sidecarDeps,
            };
            const existingTargets = plan.targets.filter(target => (
                probe.existingKeys.has(`${target.songId}\u0000${target.ext}`)
            ));
            if (state.conflictPolicy === 'overwrite' && existingTargets.length > 0) {
                pendingJob = job;
                set({
                    phase: 'awaiting-confirm',
                    running: false,
                    overwritePrompt: {
                        count: existingTargets.length,
                        total: plan.targets.length,
                        paths: existingTargets.slice(0, 10).map(target => target.targetPath),
                    },
                    progress: { done: probe.done, total: probe.total },
                });
                return;
            }
            await executeSidecarJob(job, false, set, get, token);
        } catch (error) {
            if (token !== sessionToken) return;
            pendingJob = null;
            if (isAbort(error)) {
                set({
                    running: false,
                    phase: 'cancelled',
                    result: emptyResult(state.outputMode, songs.length, [], true),
                });
            } else {
                set({ running: false, phase: 'error', error: errorText(error) });
            }
        }
    },
}));

export const selectBatchExportPreview = (state: BatchExportState): Record<BatchExportReadiness, number> => {
    const selected = new Set(state.selectedIds);
    return summarizeBatchExportSongs(state.librarySongs.filter(song => selected.has(song.id)));
};
