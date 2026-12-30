// src/services/analysis/keyBpmAnalysis.ts
//
// 每首歌的 BPM 与调性（Camelot 记法）分析。
//
// 检测本身在 src/utils/analysis/tempoDetect.ts 与 src/utils/analysis/keyDetect.ts，这里只做三件事：
// 走现有「取 PCM」链路拿到 16 kHz 单声道样本、跑两个检测器、把结果按歌聚合进 localStorage。
// 结果缓存是一张表（键 `key_bpm_cache_v1`），不是每首歌一个 IndexedDB 条目：曲库列表一次读完
// 就能给元数据工作台整列显示，不必为每行各查一次存储。登记在 dev/dedicatus/storageKeys.mjs。
//
// 局限：单个检测器要 30 s / 20 s 以上的音频；取不到字节或解码失败的歌返回 null（不写缓存，
// 下次还会再试），解码成功但没有把握的歌写 null 结果（避免每次都重算）。分析是纯 CPU 同步计算，
// 每首约 1–3 s，批量入口在每首之间让出主线程。

import type { LocalSong, SongResult } from '../../types';
import { getStoredJson, setStoredJson } from '../../stores/storagePrimitives';
import { getPlaybackAnalysisTarget } from '../playbackRecovery/representationRegistry';
import { getLocalSongs } from '../db';
import { getLocalSongArrayBuffer, requestLocalLibraryReadAccess } from '../localMusicService';
import { decodeAtRate, readLocalTrackBytes, toMidSide } from './trackAudio';
import { detectTempo } from '../../utils/analysis/tempoDetect';
import { detectKey } from '../../utils/analysis/keyDetect';

/** 检测器的输入采样率：16 kHz 单声道，与其它整曲分析一致。 */
export const KEY_BPM_ANALYSIS_RATE = 16000;

/** 低于这个长度的歌不分析：检测器自己也会因为样本不足返回 null。 */
export const KEY_BPM_MIN_SECONDS = 20;

const KEY_BPM_CACHE = 'key_bpm_cache_v1';

export interface KeyBpmRecord {
    /** 估计 BPM；没把握或太短时为 null。 */
    bpm: number | null;
    /** 调名，如 `C major`、`F# minor`。 */
    key: string | null;
    /** Camelot 记法，如 `8B`；与 key 同时有或同时为 null。 */
    camelot: string | null;
    /** BPM 的置信度 0–1（自相关峰值的归一化得分），供 UI 判「不可信」。 */
    bpmConfidence: number | null;
    /** 调性的置信度 0–1（Krumhansl 最高相关 − 次高相关），低于 ~0.05 通常不可信。 */
    keyConfidence: number | null;
    /** 分析时刻（毫秒时间戳），UI 用来显示「多久前算的」。 */
    analyzedAt: number;
}

/** 缓存键 → 结果；`undefined` 表示这首歌还没算过（UI 用它判断要不要补算）。 */
export type KeyBpmCache = Record<string, KeyBpmRecord | undefined>;

/** 缓存键：本地歌是 `local:<id>`；有播放转码 representation 的歌带 `@` 后缀。 */
export const keyBpmCacheKey = (song: LocalSong | SongResult): string => (
    isLocalSong(song) ? `local:${song.id}` : getPlaybackAnalysisTarget(song).key
);

const isLocalSong = (song: LocalSong | SongResult): song is LocalSong => 'filePath' in song;

/** 读整张结果表；存储缺失、损坏或条目结构不对时只丢坏条目，不影响其它歌。 */
export const readKeyBpmCache = (): KeyBpmCache => {
    const raw = getStoredJson<unknown>(KEY_BPM_CACHE, null);
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return {};
    const cache: KeyBpmCache = {};
    for (const [songKey, value] of Object.entries(raw as Record<string, unknown>)) {
        const record = readRecord(value);
        if (record) cache[songKey] = record;
    }
    return cache;
};

/** 清空整张表（改算法或调试时用）。 */
export const clearKeyBpmCache = (): void => {
    setStoredJson(KEY_BPM_CACHE, {});
};

/** 没有缓存条目的歌；UI 也可以自己用 readKeyBpmCache 过滤。 */
export const findSongsMissingKeyBpm = async (): Promise<LocalSong[]> => {
    const cache = readKeyBpmCache();
    const songs = await getLocalSongs();
    return songs.filter(song => !cache[keyBpmCacheKey(song)]);
};

export type KeyBpmProgress = (done: number, total: number) => void;

export interface KeyBpmAttempt {
    song: LocalSong;
    /** null when the file could not be read/decoded; an all-null record is a completed "no result". */
    record: KeyBpmRecord | null;
}

/**
 * 分析一首歌并写缓存。
 *
 * 已经算过就直接返回缓存；传 `force` 强制重算。取不到字节、解码失败等「环境问题」返回 null
 * 且不写缓存，这样下次还会再试；解码成功只是没把握时照写 null 结果。
 */
export const analyzeSongKeyBpm = async (
    song: LocalSong | SongResult,
    options: { force?: boolean } = {},
): Promise<KeyBpmRecord | null> => {
    const songKey = keyBpmCacheKey(song);
    if (!options.force) {
        const cached = readKeyBpmCache()[songKey];
        if (cached) return cached;
    }

    const samples = await readSongSamples(song);
    if (!samples) return null;

    const seconds = samples.length / KEY_BPM_ANALYSIS_RATE;
    let record: KeyBpmRecord = emptyRecord();
    if (seconds >= KEY_BPM_MIN_SECONDS) {
        record = analyzeSamples(samples);
    }
    writeRecord(songKey, record);
    return record;
};

/**
 * 批量补齐缓存里还没有的歌：按曲库顺序取前 `limit` 首，逐首分析并让出主线程。
 * 不做自动全库扫描，由 UI 显式调用。
 */
export const analyzeMissingKeyBpm = async (
    limit = 20,
    onProgress?: KeyBpmProgress,
): Promise<KeyBpmAttempt[]> => {
    // Called from the toolbar button (a user gesture), so this is the one place allowed to ask for
    // directory read permission after a restart.
    await requestLocalLibraryReadAccess();
    const cache = readKeyBpmCache();
    const missing = (await getLocalSongs())
        .filter(song => !cache[keyBpmCacheKey(song)])
        .slice(0, Math.max(0, limit));

    const attempts: KeyBpmAttempt[] = [];
    for (let index = 0; index < missing.length; index += 1) {
        const song = missing[index];
        const record = await analyzeSongKeyBpm(song);
        attempts.push({ song, record });
        onProgress?.(index + 1, missing.length);
        await new Promise<void>((resolve) => { setTimeout(resolve, 0); });
    }
    return attempts;
};

/** 取一首歌的 16 kHz 单声道 PCM；两条来源都失败时返回 null。 */
const readSongSamples = async (song: LocalSong | SongResult): Promise<Float32Array | null> => {
    const bytes = await readSongBytes(song);
    if (!bytes) return null;
    const buffer = await decodeAtRate(bytes, KEY_BPM_ANALYSIS_RATE);
    if (!buffer) return null;
    const mono = toMidSide(buffer).mid;
    return mono.length > 0 ? mono : null;
};

const readSongBytes = async (song: LocalSong | SongResult): Promise<ArrayBuffer | null> => {
    if (isLocalSong(song)) {
        try {
            return await getLocalSongArrayBuffer(song);
        } catch (error) {
            console.warn('[Analysis] could not read a local song for key/bpm', error);
            return null;
        }
    }
    try {
        const target = getPlaybackAnalysisTarget(song);
        const found = await readLocalTrackBytes(song, { representation: target.representation });
        return found && 'bytes' in found ? found.bytes : null;
    } catch (error) {
        console.warn('[Analysis] could not read a played song for key/bpm', error);
        return null;
    }
};

const analyzeSamples = (samples: Float32Array): KeyBpmRecord => {
    const tempo = detectTempo(samples, KEY_BPM_ANALYSIS_RATE);
    const key = detectKey(samples, KEY_BPM_ANALYSIS_RATE);
    return {
        bpm: tempo ? tempo.bpm : null,
        key: key ? key.key : null,
        camelot: key ? key.camelot : null,
        bpmConfidence: tempo ? tempo.confidence : null,
        keyConfidence: key ? key.confidence : null,
        analyzedAt: Date.now(),
    };
};

const emptyRecord = (): KeyBpmRecord => ({
    bpm: null,
    key: null,
    camelot: null,
    bpmConfidence: null,
    keyConfidence: null,
    analyzedAt: Date.now(),
});

const writeRecord = (songKey: string, record: KeyBpmRecord): void => {
    const cache = readKeyBpmCache();
    cache[songKey] = record;
    setStoredJson(KEY_BPM_CACHE, cache);
};

const readRecord = (value: unknown): KeyBpmRecord | null => {
    if (!value || typeof value !== 'object' || Array.isArray(value)) return null;
    const entry = value as Record<string, unknown>;
    const analyzedAt = entry.analyzedAt;
    if (typeof analyzedAt !== 'number' || !Number.isFinite(analyzedAt)) return null;
    return {
        bpm: finiteOrNull(entry.bpm),
        key: typeof entry.key === 'string' ? entry.key : null,
        camelot: typeof entry.camelot === 'string' ? entry.camelot : null,
        bpmConfidence: finiteOrNull(entry.bpmConfidence),
        keyConfidence: finiteOrNull(entry.keyConfidence),
        analyzedAt,
    };
};

const finiteOrNull = (value: unknown): number | null => (
    typeof value === 'number' && Number.isFinite(value) ? value : null
);
