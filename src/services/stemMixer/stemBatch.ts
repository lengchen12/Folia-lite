import type { LocalPlaylist, LocalSong, SongResult } from '../../types';
import { getLocalSong, getLocalSongs } from '../db';
import { getLocalPlaylists } from '../localPlaylistService';
import { buildUnifiedLocalSong } from '../playbackAdapters';
import { readTrackBytes } from '../beatFx/beatFxSource';
import { getPlaybackAnalysisTarget } from '../playbackRecovery/representationRegistry';
import { decodeTrackAtRate } from '../analysis/trackBytes';
import { decodeAtRate } from '../analysis/trackAudio';
import { runStemPass } from '../analysis/stemPass';
import type { StemReader } from '../analysis/stemPass';
import { gpuStemsUsable } from '../analysis/beatThisGpu';
import { modelsPresent } from '../analysis/modelAvailability';
import {
    buildWav,
    STEM_EXPORT_MAX_SAMPLES,
    STEM_EXPORT_SAMPLE_RATE,
    stemExportFileName,
} from './stemExport';

// src/services/stemMixer/stemBatch.ts
// 「批量生成伴奏」：按歌单顺序把每首歌整轨分离人声，再按与分轨调音台导出同一套算法
// （原曲 − 人声，立体声 16-bit、44.1 kHz WAV）写入用户的数据目录。不经过播放头，不依赖
// 当前播放的是哪首、也不依赖 Web/HiFi 引擎；整个过程只有连续的 GPU 分离与最终一次保存。
//
// 状态放在模块级 store 里而不是组件里：切到别的分区、关掉音频工作台再回来，这一批还在跑，
// 回来时还能看到进度与结果。每次开始前按歌单快照生成行，结束后保留记录直到用户清空或再点开始。

export type StemBatchSkipReason =
    | 'tooLong'
    | 'noBytes'
    | 'decode'
    | 'noSeparation'
    | 'save'
    | 'missingSong';

export type StemBatchOutcome = 'pending' | 'running' | 'done' | 'skipped' | 'failed' | 'cancelled';

export interface StemBatchRow {
    songId: string;
    title: string;
    outcome: StemBatchOutcome;
    /** 0–100，当前歌曲的分离进度。 */
    progress: number;
    reason?: StemBatchSkipReason;
    outputPath?: string;
}

export interface StemBatchState {
    running: boolean;
    cancelling: boolean;
    playlistId: string | null;
    playlistName: string;
    total: number;
    completed: number;
    cancelled: number;
    rows: StemBatchRow[];
    error: 'unavailable' | 'loadPlaylists' | 'loadSongs' | 'missingPlaylist' | null;
}

const EMPTY: StemBatchState = {
    running: false,
    cancelling: false,
    playlistId: null,
    playlistName: '',
    total: 0,
    completed: 0,
    cancelled: 0,
    rows: [],
    error: null,
};

let state: StemBatchState = EMPTY;
const listeners = new Set<() => void>();
let cancelRequested = false;
let starting = false;
const isCancelled = (): boolean => cancelRequested;

export const subscribeStemBatch = (listener: () => void): (() => void) => {
    listeners.add(listener);
    return () => { listeners.delete(listener); };
};

export const getStemBatchState = (): StemBatchState => state;

const emit = (next: StemBatchState) => {
    state = next;
    for (const listener of listeners) listener();
};

/** htdemucs_gpu 在不在盘上、这台机器的 WebGPU 还能不能跑。 */
export const canSeparateStemsForBatch = (): boolean => modelsPresent().htdemucs_gpu && gpuStemsUsable();

export const resetStemBatch = (): void => {
    if (state.running) return;
    emit(EMPTY);
};

export const cancelStemBatch = (): void => {
    if (!state.running || state.cancelling) return;
    cancelRequested = true;
    emit({ ...state, cancelling: true });
};

const updateRow = (songId: string, patch: Partial<StemBatchRow>, extra: Partial<StemBatchState> = {}) => {
    const rows = state.rows.map(row => (row.songId === songId ? { ...row, ...patch } : row));
    emit({ ...state, rows, ...extra });
};

type BatchRowsResult =
    | { ok: true; playlist: LocalPlaylist; rows: StemBatchRow[]; pendingCount: number }
    | { ok: false; error: 'loadPlaylists' | 'missingPlaylist' | 'loadSongs' };

const loadBatchRows = async (playlistId: string): Promise<BatchRowsResult> => {
    let playlists: LocalPlaylist[];
    try {
        playlists = await getLocalPlaylists();
    } catch (error) {
        console.warn('[StemBatch] could not read playlists', error);
        return { ok: false, error: 'loadPlaylists' };
    }
    const playlist = playlists.find(entry => entry.id === playlistId);
    if (!playlist) return { ok: false, error: 'missingPlaylist' };

    let localSongs: Awaited<ReturnType<typeof getLocalSongs>>;
    try {
        // Include missing rows so a playlist entry whose file is gone keeps its readable metadata
        // instead of falling back to the database id in the list.
        localSongs = await getLocalSongs({ includeMissing: true });
    } catch (error) {
        console.warn('[StemBatch] could not read the library', error);
        return { ok: false, error: 'loadSongs' };
    }
    const byId = new Map(localSongs.map(song => [song.id, song]));
    const rows: StemBatchRow[] = playlist.songIds.map(songId => {
        const local = byId.get(songId);
        if (!local || local.availability === 'missing') {
            return { songId, title: local ? readableSongTitle(local) : '', outcome: 'skipped', progress: 100, reason: 'missingSong' };
        }
        return { songId, title: readableSongTitle(local), outcome: 'pending', progress: 0 };
    });
    return { ok: true, playlist, rows, pendingCount: rows.filter(row => row.outcome === 'pending').length };
};

const readableSongTitle = (song: LocalSong): string => {
    const fromFile = song.fileName.replace(/\.[^.\\/]+$/, '').trim();
    return (song.title || song.importedMetadata.title || fromFile).trim();
};

const finishRemainingPending = (patch: Partial<StemBatchRow>, extra: () => Partial<StemBatchState>) => {
    for (const rest of state.rows) {
        if (rest.outcome !== 'pending') continue;
        updateRow(rest.songId, patch, extra());
    }
};

const runBatchSong = async (row: StemBatchRow): Promise<Partial<StemBatchRow>> => {
    try {
        const localSong = await getLocalSong(row.songId);
        if (!localSong || localSong.availability === 'missing') {
            return { outcome: 'skipped', reason: 'missingSong', progress: 100 };
        }
        const song = buildUnifiedLocalSong({
            localSong,
            matchedSong: null,
            coverUrl: null,
            preferOnlineMetadata: false,
        });
        return await processOneSong(song, row.songId);
    } catch (error) {
        console.warn('[StemBatch] could not generate the instrumental', row.songId, error);
        return { outcome: 'failed', progress: 100 };
    }
};

/** 一首歌的立体声伴奏：原曲减去人声（逐样本），夹到 ±1 后转 Int16 交错。 */
export const stereoInstrumental = (
    left: Float32Array,
    right: Float32Array,
    vocalsLeft: Float32Array,
    vocalsRight: Float32Array,
): Int16Array => {
    const total = left.length;
    const out = new Int16Array(total * 2);
    const toSample = (value: number): number => {
        const clamped = value > 1 ? 1 : value < -1 ? -1 : value;
        return Math.round(clamped * 32767);
    };
    for (let index = 0; index < total; index += 1) {
        out[index * 2] = toSample(left[index] - (vocalsLeft[index] ?? 0));
        out[index * 2 + 1] = toSample(right[index] - (vocalsRight[index] ?? 0));
    }
    return out;
};

const createProgressReporter = (songId: string) => {
    let lastPercent = -1;
    return {
        report: (final: number, total: number): void => {
            const percent = Math.min(100, Math.round(((final / total) * 100)));
            if (percent <= lastPercent) return;
            lastPercent = percent;
            updateRow(songId, { progress: percent });
        },
        current: (): number => (lastPercent < 0 ? 0 : lastPercent),
    };
};

const createVocalsReader = (
    channel: 'left' | 'right',
    samples: Float32Array,
    read: (final: number, end: boolean) => void = () => undefined,
): StemReader => ({
    source: 'vocals',
    channel,
    next: 0,
    divided: 0,
    window: { samples, base: 0 },
    read,
});

const decodeBatchTrack = async (song: SongResult): Promise<
    | { ok: true; key: string; buffer: AudioBuffer }
    | { ok: false; patch: Partial<StemBatchRow> }
> => {
    const target = getPlaybackAnalysisTarget(song);
    const read = await readTrackBytes(song, target.key, target.representation);
    if (isCancelled()) return { ok: false, patch: { outcome: 'cancelled', progress: 0 } };
    if (!read.bytes) return { ok: false, patch: { outcome: 'skipped', reason: 'noBytes', progress: 100 } };
    const buffer = await decodeTrackAtRate(
        target.key,
        STEM_EXPORT_SAMPLE_RATE,
        read.bytes,
        decodeAtRate,
        'stem-batch',
        read.source,
    );
    if (isCancelled()) return { ok: false, patch: { outcome: 'cancelled', progress: 0 } };
    if (!buffer || buffer.length === 0) return { ok: false, patch: { outcome: 'skipped', reason: 'decode', progress: 100 } };
    if (buffer.length > STEM_EXPORT_MAX_SAMPLES) return { ok: false, patch: { outcome: 'skipped', reason: 'tooLong', progress: 100 } };
    return { ok: true, key: target.key, buffer };
};

const separateBatchVocals = async (
    songId: string,
    key: string,
    left: Float32Array,
    right: Float32Array,
    vocalsLeft: Float32Array,
    vocalsRight: Float32Array,
): Promise<{ status: 'ok' | 'cancelled' | 'noSeparation'; progress: number }> => {
    const progress = createProgressReporter(songId);
    const leftReader = createVocalsReader('left', vocalsLeft, (final) => progress.report(final, left.length));
    const rightReader = createVocalsReader('right', vocalsRight);
    updateRow(songId, { progress: 0 });
    const ok = await runStemPass({
        left,
        right,
        readers: () => [leftReader, rightReader],
        keepGoing: () => !isCancelled(),
        key,
        urgency: 'background',
    });
    if (!ok) {
        if (isCancelled()) return { status: 'cancelled', progress: progress.current() };
        return { status: 'noSeparation', progress: 100 };
    }
    return { status: isCancelled() ? 'cancelled' : 'ok', progress: progress.current() };
};

const processOneSong = async (song: SongResult, songId: string): Promise<Partial<StemBatchRow>> => {
    const decoded = await decodeBatchTrack(song);
    if (!decoded.ok) return decoded.patch;
    const { buffer, key } = decoded;
    const left = buffer.getChannelData(0);
    const right = buffer.numberOfChannels > 1 ? buffer.getChannelData(1) : left;
    const vocalsLeft = new Float32Array(left.length);
    const vocalsRight = new Float32Array(left.length);
    const separated = await separateBatchVocals(songId, key, left, right, vocalsLeft, vocalsRight);
    if (separated.status === 'cancelled') return { outcome: 'cancelled', reason: undefined, progress: separated.progress };
    if (separated.status === 'noSeparation') return { outcome: 'skipped', reason: 'noSeparation', progress: 100 };
    const interleaved = stereoInstrumental(left, right, vocalsLeft, vocalsRight);
    const wav = buildWav(interleaved, STEM_EXPORT_SAMPLE_RATE);
    const title = state.rows.find(row => row.songId === songId)?.title || '';
    const saved = await window.electron?.saveStemArtifact(wav, stemExportFileName(title, 'instrumental'));
    if (!saved?.path) return { outcome: 'skipped', reason: 'save', progress: 100 };
    return { outcome: 'done', outputPath: saved.path, progress: 100 };
};

const loadStartRows = async (playlistId: string): Promise<{ rows: StemBatchRow[]; pendingCount: number } | null> => {
    const loaded = await loadBatchRows(playlistId);
    if (!loaded.ok) {
        // Keep the previous batch records: a transient read failure should not erase them.
        emit({ ...state, running: false, cancelling: false, error: loaded.error });
        return null;
    }
    const { playlist, rows, pendingCount } = loaded;
    if (!canSeparateStemsForBatch()) {
        emit({
            running: false,
            cancelling: false,
            playlistId: playlist.id,
            playlistName: playlist.name,
            total: pendingCount,
            completed: 0,
            cancelled: 0,
            rows: rows.map(row => (row.outcome === 'pending'
                ? { ...row, outcome: 'skipped', progress: 100, reason: 'noSeparation' }
                : row)),
            error: 'unavailable',
        });
        return null;
    }
    emit({
        running: pendingCount > 0,
        cancelling: false,
        playlistId: playlist.id,
        playlistName: playlist.name,
        total: pendingCount,
        completed: 0,
        cancelled: 0,
        rows,
        error: null,
    });
    return { rows, pendingCount };
};

const runBatchRows = async (rows: StemBatchRow[]): Promise<void> => {
    try {
        for (const row of rows) {
            if (row.outcome !== 'pending') continue;
            if (isCancelled()) {
                finishRemainingPending({ outcome: 'cancelled', reason: undefined }, () => ({ cancelled: state.cancelled + 1 }));
                break;
            }
            updateRow(row.songId, { outcome: 'running', progress: 0 });
            const patch = await runBatchSong(row);
            const cancelled = patch.outcome === 'cancelled';
            const finished = cancelled || patch.outcome === 'done' || patch.outcome === 'skipped' || patch.outcome === 'failed';
            updateRow(row.songId, patch, cancelled
                ? { cancelled: state.cancelled + 1 }
                : finished ? { completed: state.completed + 1 } : {});
            if (isCancelled()) {
                finishRemainingPending({ outcome: 'cancelled', reason: undefined }, () => ({ cancelled: state.cancelled + 1 }));
                break;
            }
            if (patch.reason === 'noSeparation') {
                finishRemainingPending({ outcome: 'skipped', reason: 'noSeparation', progress: 100 }, () => ({ completed: state.completed + 1 }));
                break;
            }
        }
    } finally {
        emit({ ...state, running: false, cancelling: false });
        cancelRequested = false;
    }
};

/** 按歌单开始一轮批量生成；正在跑时忽略重复开始。 */
export const startStemBatch = async (playlistId: string): Promise<void> => {
    if (state.running || starting) return;
    starting = true;
    cancelRequested = false;
    try {
        const started = await loadStartRows(playlistId);
        if (!started || started.pendingCount === 0) return;
        await runBatchRows(started.rows);
    } finally {
        cancelRequested = false;
        starting = false;
    }
};

export const stemBatchAvailable = (): boolean => typeof window !== 'undefined' && typeof window.electron?.saveStemArtifact === 'function';
