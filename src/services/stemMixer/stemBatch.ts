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
    normalizeStemVocalPercent,
    STEM_EXPORT_MAX_SAMPLES,
    STEM_EXPORT_SAMPLE_RATE,
    stemExportFileName,
    type StemVocalPercent,
} from './stemExport';

// src/services/stemMixer/stemBatch.ts
// 「批量生成伴奏」：按歌单顺序把每首歌整轨分离人声，再按与分轨调音台导出同一套算法
// （原曲 − 按比例保留的人声，立体声 16-bit、44.1 kHz WAV）写入用户的数据目录。
// 不经过播放头，不依赖当前播放的是哪首、也不依赖 Web/HiFi 引擎；整个过程只有连续的 GPU 分离与最终一次保存。
//
// 状态放在模块级 store 里而不是组件里：切到别的分区、关掉音频工作台再回来，这一批还在跑，
// 回来时还能看到进度与结果。开始前会按歌单快照生成行并查一次已落盘的成品（同歌同人声比例跳过）。

export type StemBatchSkipReason =
    | 'tooLong'
    | 'noBytes'
    | 'decode'
    | 'noSeparation'
    | 'save'
    | 'missingSong';

export type StemBatchOutcome = 'pending' | 'running' | 'existing' | 'done' | 'skipped' | 'failed' | 'cancelled';

export interface StemBatchRow {
    songId: string;
    title: string;
    artist: string;
    outcome: StemBatchOutcome;
    /** 0–100，当前歌曲的分离进度。 */
    progress: number;
    reason?: StemBatchSkipReason;
    outputPath?: string;
}

export interface StemBatchState {
    running: boolean;
    cancelling: boolean;
    loading: boolean;
    playlistId: string | null;
    playlistName: string;
    /** 批量导出的目标人声保留比例（0/25/50/75）。 */
    vocalPercent: StemVocalPercent;
    total: number;
    completed: number;
    cancelled: number;
    rows: StemBatchRow[];
    error: 'unavailable' | 'loadPlaylists' | 'loadSongs' | 'missingPlaylist' | null;
}

const EMPTY: StemBatchState = {
    running: false,
    cancelling: false,
    loading: false,
    playlistId: null,
    playlistName: '',
    vocalPercent: 0,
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
let previewSeq = 0;
const isCancelled = (): boolean => cancelRequested;
const batchBusy = (): boolean => state.running || starting;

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
    previewSeq += 1;
    emit(EMPTY);
};

export const cancelStemBatch = (): void => {
    if (!state.running || state.cancelling) return;
    cancelRequested = true;
    emit({ ...state, cancelling: true });
};

const countsFor = (rows: StemBatchRow[]): Pick<StemBatchState, 'total' | 'completed' | 'cancelled'> => {
    const active = rows.filter(row => row.reason !== 'missingSong');
    return {
        total: active.length,
        completed: active.filter(row => row.outcome === 'existing' || row.outcome === 'done'
            || row.outcome === 'skipped' || row.outcome === 'failed').length,
        cancelled: rows.filter(row => row.outcome === 'cancelled').length,
    };
};

const updateRow = (songId: string, patch: Partial<StemBatchRow>, extra: Partial<StemBatchState> = {}) => {
    const rows = state.rows.map(row => (row.songId === songId ? { ...row, ...patch } : row));
    emit({ ...state, ...extra, ...countsFor(rows), rows });
};

type BatchRowsResult =
    | { ok: true; playlist: LocalPlaylist; rows: StemBatchRow[]; pendingCount: number }
    | { ok: false; error: 'loadPlaylists' | 'missingPlaylist' | 'loadSongs' };

const readableSongTitle = (song: LocalSong): string => {
    const fromFile = song.fileName.replace(/\.[^.\\/]+$/, '').trim();
    const metadata = song.importedMetadata as Partial<LocalSong['importedMetadata']> | undefined;
    return (song.title || metadata?.title || fromFile).trim();
};

const readableSongArtist = (song: LocalSong): string => {
    const metadata = song.importedMetadata as Partial<LocalSong['importedMetadata']> | undefined;
    const names = (metadata?.artistNames ?? [])
        .map(name => name.trim())
        .filter(Boolean);
    return Array.from(new Set(names)).join(' / ');
};

/** 主进程按歌查已经落盘的伴奏；每首歌只保留一份，不再按人声比例区分。 */
const listExistingBatchArtifacts = async (
    songIds: string[],
): Promise<Map<string, { path: string; bytes: number }>> => {
    const found = new Map<string, { path: string; bytes: number }>();
    const list = typeof window !== 'undefined' ? window.electron?.listStemArtifacts : undefined;
    if (typeof list !== 'function' || songIds.length === 0) return found;
    try {
        const listed = await list(songIds);
        for (const songId of songIds) {
            const entries = Array.isArray(listed[songId]) ? listed[songId] : [];
            const existing = entries.find(entry => !/\(vocals \d+%\)/i.test(entry.name)) ?? entries.at(0);
            if (existing) found.set(songId, { path: existing.path, bytes: existing.bytes });
        }
    } catch (error) {
        console.warn('[StemBatch] could not list existing instrumentals', error);
    }
    return found;
};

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
    const readableIds = playlist.songIds.filter((songId) => {
        const local = byId.get(songId);
        return Boolean(local && local.availability !== 'missing');
    });
    const existing = await listExistingBatchArtifacts(readableIds);
    const rows: StemBatchRow[] = playlist.songIds.map((songId) => {
        const local = byId.get(songId);
        const title = local ? readableSongTitle(local) : '';
        const artist = local ? readableSongArtist(local) : '';
        if (!local || local.availability === 'missing') {
            return { songId, title, artist, outcome: 'skipped', progress: 100, reason: 'missingSong' };
        }
        const artifact = existing.get(songId);
        if (artifact) {
            return { songId, title, artist, outcome: 'existing', progress: 100, outputPath: artifact.path };
        }
        return { songId, title, artist, outcome: 'pending', progress: 0 };
    });
    return {
        ok: true,
        playlist,
        rows,
        pendingCount: rows.filter(row => row.outcome === 'pending').length,
    };
};

/** 预览歌单：算出哪些已有成品、哪些缺歌，并显示可读的歌名/歌手。不发 GPU 任务。 */
export const previewStemBatch = async (
    playlistId: string,
    vocalPercent: number = state.vocalPercent,
): Promise<void> => {
    if (batchBusy()) return;
    const level = normalizeStemVocalPercent(vocalPercent);
    const seq = ++previewSeq;
    emit({
        running: false,
        cancelling: false,
        loading: true,
        playlistId,
        playlistName: '',
        vocalPercent: level,
        total: 0,
        completed: 0,
        cancelled: 0,
        rows: [],
        error: null,
    });
    const loaded = await loadBatchRows(playlistId);
    if (seq !== previewSeq || batchBusy()) return;
    if (!loaded.ok) {
        emit({ ...state, loading: false, error: loaded.error });
        return;
    }
    const { playlist, rows } = loaded;
    emit({
        running: false,
        cancelling: false,
        loading: false,
        playlistId: playlist.id,
        playlistName: playlist.name,
        vocalPercent: level,
        ...countsFor(rows),
        rows,
        error: null,
    });
};

const runBatchSong = async (row: StemBatchRow, localSong: LocalSong): Promise<Partial<StemBatchRow>> => {
    try {
        const song = buildUnifiedLocalSong({
            localSong,
            matchedSong: null,
            coverUrl: null,
            preferOnlineMetadata: false,
        });
        return await processOneSong(song, row.songId, localSong);
    } catch (error) {
        console.warn('[StemBatch] could not generate the instrumental', row.songId, error);
        return { outcome: 'failed', progress: 100 };
    }
};

/** 一首歌的立体声伴奏：原曲减去（1 − 人声保留比例）× 人声，夹到 ±1 后转 Int16 交错。 */
export const stereoInstrumental = (
    left: Float32Array,
    right: Float32Array,
    vocalsLeft: Float32Array,
    vocalsRight: Float32Array,
    vocalPercent = 0,
): Int16Array => {
    const total = left.length;
    const out = new Int16Array(total * 2);
    const keepVocal = normalizeStemVocalPercent(vocalPercent) / 100;
    const removeVocal = 1 - keepVocal;
    const toSample = (value: number): number => {
        const clamped = value > 1 ? 1 : value < -1 ? -1 : value;
        return Math.round(clamped * 32767);
    };
    for (let index = 0; index < total; index += 1) {
        out[index * 2] = toSample(left[index] - (vocalsLeft[index] ?? 0) * removeVocal);
        out[index * 2 + 1] = toSample(right[index] - (vocalsRight[index] ?? 0) * removeVocal);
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

const processOneSong = async (song: SongResult, songId: string, localSong: LocalSong): Promise<Partial<StemBatchRow>> => {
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
    const vocalPercent = state.vocalPercent;
    const interleaved = stereoInstrumental(left, right, vocalsLeft, vocalsRight, vocalPercent);
    const wav = buildWav(interleaved, STEM_EXPORT_SAMPLE_RATE);
    const title = readableSongTitle(localSong) || state.rows.find(row => row.songId === songId)?.title || '';
    const artist = readableSongArtist(localSong);
    const fileName = stemExportFileName(title, 'instrumental', { artist });
    const saved = await window.electron?.saveStemArtifact(wav, fileName, songId);
    if (!saved?.path) return { outcome: 'skipped', reason: 'save', progress: 100 };
    return { outcome: 'done', outputPath: saved.path, progress: 100 };
};

const finishRemainingPending = (patch: Partial<StemBatchRow>) => {
    for (const initial of state.rows) {
        if (initial.outcome !== 'pending') continue;
        const rows = state.rows.map(row => (row.songId === initial.songId ? { ...row, ...patch } : row));
        emit({ ...state, ...countsFor(rows), rows });
    }
};

const runBatchRows = async (rows: StemBatchRow[]): Promise<void> => {
    try {
        for (const row of rows) {
            if (row.outcome !== 'pending') continue;
            if (isCancelled()) {
                finishRemainingPending({ outcome: 'cancelled', reason: undefined });
                break;
            }
            let localSong: LocalSong | undefined;
            try {
                localSong = await getLocalSong(row.songId);
            } catch (error) {
                console.warn('[StemBatch] could not read the song', row.songId, error);
                localSong = undefined;
            }
            if (!localSong || localSong.availability === 'missing') {
                updateRow(row.songId, { outcome: 'skipped', reason: 'missingSong', progress: 100 });
                continue;
            }
            updateRow(row.songId, { outcome: 'running', progress: 0, reason: undefined });
            const patch = await runBatchSong(row, localSong);
            updateRow(row.songId, patch);
            if (isCancelled()) {
                finishRemainingPending({ outcome: 'cancelled', reason: undefined });
                break;
            }
            if (patch.reason === 'noSeparation') {
                finishRemainingPending({ outcome: 'skipped', reason: 'noSeparation', progress: 100 });
                break;
            }
        }
    } finally {
        emit({ ...state, running: false, cancelling: false });
        cancelRequested = false;
    }
};

const loadStartRows = async (
    playlistId: string,
    vocalPercent: StemVocalPercent,
): Promise<{ rows: StemBatchRow[]; pendingCount: number } | null> => {
    const loaded = await loadBatchRows(playlistId);
    if (!loaded.ok) {
        // Keep the previous batch records: a transient read failure should not erase them.
        emit({ ...state, running: false, cancelling: false, loading: false, error: loaded.error });
        return null;
    }
    const { playlist, rows, pendingCount } = loaded;
    if (!canSeparateStemsForBatch()) {
        const stamped = rows.map(row => (row.outcome === 'pending'
            ? { ...row, outcome: 'skipped' as const, progress: 100, reason: 'noSeparation' as const }
            : row));
        emit({
            running: false,
            cancelling: false,
            loading: false,
            playlistId: playlist.id,
            playlistName: playlist.name,
            vocalPercent,
            ...countsFor(stamped),
            rows: stamped,
            error: 'unavailable',
        });
        return null;
    }
    emit({
        running: pendingCount > 0,
        cancelling: false,
        loading: false,
        playlistId: playlist.id,
        playlistName: playlist.name,
        vocalPercent,
        ...countsFor(rows),
        rows,
        error: null,
    });
    return { rows, pendingCount };
};

/** 按歌单开始一轮批量生成；正在跑时忽略重复开始。已有成品的歌直接算完成跳过。 */
export const startStemBatch = async (
    playlistId: string,
    vocalPercent: number = state.vocalPercent,
): Promise<void> => {
    if (state.running || starting) return;
    starting = true;
    cancelRequested = false;
    previewSeq += 1;
    const level = normalizeStemVocalPercent(vocalPercent);
    try {
        const started = await loadStartRows(playlistId, level);
        if (!started || started.pendingCount === 0) return;
        await runBatchRows(started.rows);
    } finally {
        cancelRequested = false;
        starting = false;
    }
};

/** 重新生成某一首：删掉它当前的结果并只让这一首排队跑一遍（不重跑其它歌）。 */
export const regenerateStemBatchSong = async (songId: string): Promise<void> => {
    if (state.running || starting) return;
    if (!canSeparateStemsForBatch()) {
        emit({ ...state, error: 'unavailable' });
        return;
    }
    const target = state.rows.find(row => row.songId === songId);
    if (!target || target.outcome === 'pending' || target.outcome === 'running' || target.reason === 'missingSong') return;
    starting = true;
    cancelRequested = false;
    previewSeq += 1;
    const nextRow: StemBatchRow = { ...target, outcome: 'pending', progress: 0 };
    delete nextRow.reason;
    delete nextRow.outputPath;
    try {
        const rows = state.rows.map(row => (row.songId === songId ? nextRow : row));
        emit({ ...state, ...countsFor(rows), rows, running: true, cancelling: false, loading: false, error: null });
        await runBatchRows([nextRow]);
    } finally {
        cancelRequested = false;
        starting = false;
    }
};

export const stemBatchAvailable = (): boolean => typeof window !== 'undefined' && typeof window.electron?.saveStemArtifact === 'function';
