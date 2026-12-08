import type { AsrChunk } from '../../utils/lyrics/asrLyrics';

// src/services/analysis/lyricsTranscribe.ts
// 渲染端到分析进程的听写入口（electron/analysis/host.cjs 的 `lyrics-transcribe` /
// `lyrics-transcribe-models`，见 preload.cjs）。模型目录由用户自备（`npm run models:asr`，
// 或 M3-22 的组件页），这里只问「在不在」，找不到就返回 declined，绝不触发下载。
//
// `samples` 必须是 16 kHz 单声道：分析进程里的 sherpa 识别器按 16 kHz 训练，自己只做线性重采样，
// 所以由调用方先用 OfflineAudioContext 重采样（asrLyricsRun.ts）。

const ASR_RATE = 16000;

export type TranscribeKind = 'auto' | 'sensevoice' | 'qwen3-asr';

export interface LyricsTranscribeModels {
    sensevoice: boolean;
    qwen3_asr: boolean;
}

const ABSENT: LyricsTranscribeModels = { sensevoice: false, qwen3_asr: false };

/** Which transcriber directories exist on disk. Absent in a build without the IPC: both missing. */
export const lyricsTranscribeModels = async (): Promise<LyricsTranscribeModels> => {
    const read = window.electron?.getLyricsTranscribeModels;
    if (!read) return ABSENT;
    try {
        return await read();
    } catch (error) {
        console.warn('[LyricsTranscribe] could not ask which transcriber models exist', error);
        return ABSENT;
    }
};

export type LyricsTranscribeAnswer =
    | {
        kind: Exclude<TranscribeKind, 'auto'>;
        sampleRate: number;
        loadMs: number;
        chunks: AsrChunk[];
        chars: number;
    }
    | { declined: string };

/**
 * Transcribes monophonic `samples` at 16 kHz. `auto` lets the worker pick: SenseVoice when it is
 * installed, Qwen3-ASR otherwise. The worker declines when no model is installed or the request is
 * malformed; a worker crash comes back the same way, with the host's reason.
 */
export interface LyricsTranscribeOptions {
    /** Window length in seconds. Defaults to the worker's 25 s, which is tuned for text accuracy. */
    chunkSeconds?: number;
}

export const transcribeLyricAudio = async (
    kind: TranscribeKind,
    samples: Float32Array,
    options: LyricsTranscribeOptions = {},
): Promise<LyricsTranscribeAnswer> => {
    const call = window.electron?.transcribeLyrics;
    if (!call) return { declined: 'the transcriber is not available in this build' };
    const answer = await call({
        kind,
        samples: samples as Float32Array<ArrayBuffer>,
        sampleRate: ASR_RATE,
        ...(options.chunkSeconds ? { chunkSeconds: options.chunkSeconds } : {}),
    });
    if ('declined' in answer) return { declined: answer.declined };
    return {
        kind: answer.kind,
        sampleRate: answer.sampleRate,
        loadMs: answer.loadMs,
        chunks: answer.chunks.map(chunk => ({ startSec: chunk.startSec, endSec: chunk.endSec, text: chunk.text })),
        chars: answer.chars,
    };
};
