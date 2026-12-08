// src/services/lyrics/transcriptWindowPreference.ts
// 听写窗口偏好：`standard` = 25 s（历史默认，速度基准），`fine` = 5 s（每首歌更慢约 5 倍）。
//
// P0 逐曲复核的结论是「不是普适更优」：20 首里改善 8、变差 8、持平 4，聚合 MAE 的改善主要来自
// 少数被大幅修正的歌（例：摩天动物园 37.2 s → 2.8 s），也有一首从 2.7 s 变差到 8.1 s。所以
// **单曲与批量的默认都是 `standard`**，`fine` 只在用户明确勾选时用；批量尤其不能默认 ×5，
// 否则 20 首的等待时间从约一小时变成五小时，而收益只在部分歌上。
//
// 两处的偏好分开存：单曲是「这一首我想多等两分钟」，批量是「一整轮都要这样」，用户对两者的
// 容忍度完全不同。键名各自独立，互不影响。

import { readStoredString, setStoredString } from '../../stores/storagePrimitives';

export type TranscriptWindow = 'standard' | 'fine';

export const DEFAULT_SINGLE_TRANSCRIPT_WINDOW: TranscriptWindow = 'standard';
export const DEFAULT_BATCH_TRANSCRIPT_WINDOW: TranscriptWindow = 'standard';

const SINGLE_TRANSCRIPT_WINDOW_KEY = 'lyrics_transcript_window_v1';
const BATCH_TRANSCRIPT_WINDOW_KEY = 'lyrics_transcript_window_batch_v1';

// The panel is a browser window; unit tests and the analysis process run without one.
export const isTranscriptWindow = (value: unknown): value is TranscriptWindow => (
    value === 'standard' || value === 'fine'
);

const readWindow = (key: string, fallback: TranscriptWindow): TranscriptWindow => {
    try {
        const stored = readStoredString(key);
        // 坏值（手改、旧版本、被清掉一半）一律回落到默认，不猜。
        return isTranscriptWindow(stored) ? stored : fallback;
    } catch {
        // localStorage 在隐私模式/配额满时可能直接抛；偏好读不到不能挡住生成。
        return fallback;
    }
};

const writeWindow = (key: string, value: TranscriptWindow): void => {
    try {
        setStoredString(key, value);
    } catch {
        // 同上：存不下只是下次回到默认，不影响这次运行。
    }
};

/** 单曲「生成逐字稿」用的窗口偏好；默认 `standard`。 */
export const readSingleTranscriptWindow = (): TranscriptWindow => (
    readWindow(SINGLE_TRANSCRIPT_WINDOW_KEY, DEFAULT_SINGLE_TRANSCRIPT_WINDOW)
);

export const saveSingleTranscriptWindow = (value: TranscriptWindow): void => {
    writeWindow(SINGLE_TRANSCRIPT_WINDOW_KEY, value);
};

/** 批量「跑歌词」用的窗口偏好；默认 `standard`（不让整轮等待时间 ×5）。 */
export const readBatchTranscriptWindow = (): TranscriptWindow => (
    readWindow(BATCH_TRANSCRIPT_WINDOW_KEY, DEFAULT_BATCH_TRANSCRIPT_WINDOW)
);

export const saveBatchTranscriptWindow = (value: TranscriptWindow): void => {
    writeWindow(BATCH_TRANSCRIPT_WINDOW_KEY, value);
};
