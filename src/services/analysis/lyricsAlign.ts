import type { AlignLanguage, AlignLineResult, AlignRequestLine } from '../../utils/lyrics/wordTiming';

// src/services/analysis/lyricsAlign.ts
// 渲染端到分析进程的对齐入口（electron/analysis/host.cjs 的 `lyrics-align` /
// `lyrics-align-models`，见 preload.cjs）。模型目录由用户自备（`npm run models:align`），
// 这里只问「在不在」，找不到就返回 unavailable，绝不触发下载。
//
// `samples` 必须是 16kHz 单声道：对齐器自己的重采样只是线性插值，44.1k 直接喂进去会混叠，
// 所以由调用方先用 OfflineAudioContext 重采样（wordTimingRun.ts）。

const ALIGN_RATE = 16000;

export interface LyricsAlignModels {
    align_en: boolean;
    align_zh: boolean;
}

const ABSENT: LyricsAlignModels = { align_en: false, align_zh: false };

/** Which aligner directories exist on disk. Absent in a build without the IPC: reported as both missing. */
export const lyricsAlignModels = async (): Promise<LyricsAlignModels> => {
    const read = window.electron?.getLyricsAlignModels;
    if (!read) return ABSENT;
    try {
        return await read();
    } catch (error) {
        console.warn('[LyricsAlign] could not ask which aligner models exist', error);
        return ABSENT;
    }
};

export type LyricsAlignAnswer =
    | { aligned: AlignLineResult[] }
    | { declined: string };

/**
 * Aligns `lines` against monophonic `samples` at 16kHz. The worker refuses (declined) when the
 * language's model is missing or the request is malformed; a crash in the worker comes back the same
 * way, with the host's reason.
 */
export const alignLyricLines = async (
    language: AlignLanguage,
    samples: Float32Array,
    lines: AlignRequestLine[],
): Promise<LyricsAlignAnswer> => {
    const call = window.electron?.alignLyrics;
    if (!call) return { declined: 'the aligner is not available in this build' };
    const answer = await call({
        language,
        samples: samples as Float32Array<ArrayBuffer>,
        sampleRate: ALIGN_RATE,
        lines,
    });
    if ('declined' in answer) return { declined: answer.declined };
    return { aligned: answer.lines.map(line => ({ words: line.words, coverage: line.coverage, reason: line.reason })) };
};
