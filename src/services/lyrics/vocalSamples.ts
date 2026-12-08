import type { SongResult } from '../../types';
import type { getPlaybackAnalysisTarget } from '../playbackRecovery/representationRegistry';
import { readTrackBytes } from '../beatFx/beatFxSource';
import { runTrackStems, type StemClaimant } from '../analysis/trackStemRun';
import { VOCAL_TRACK_STEM_TASK, startVocalTrack, vocalTrackReader } from '../analysis/vocalTrackStem';

// src/services/lyrics/vocalSamples.ts
// 两套歌词流水线（逐字歌词 M3-04、听写 M3-23）都要同一份输入：这首歌的整轨人声，44.1 kHz 单声道，
// 或者重采样到 16 kHz 后喂给分析进程里的模型。把它放在一处，两边只关心「拿到的样本怎么用」。
//
// 人声分离本来就独占 GPU stem 通道：调用方先 claimStemTrack(claimant, key)，取消就是让 claimant 走开，
// 运行器自己会停下来并 resolve(null)。

/** 44.1 kHz: the rate trackStemRun.ts decodes at. */
export const STEM_RATE = 44100;
/** 16 kHz: what both the aligner and the transcriber were trained on; their own resampling is linear. */
export const MODEL_RATE = 16000;

export type AnalysisRepresentation = ReturnType<typeof getPlaybackAnalysisTarget>['representation'];

/** A linear (OfflineAudioContext) resample of a stem to the rate the models want. */
export const resampleToModelRate = async (samples: Float32Array): Promise<Float32Array> => {
    const length = Math.ceil(samples.length * MODEL_RATE / STEM_RATE);
    const context = new OfflineAudioContext(1, length, MODEL_RATE);
    const input = context.createBuffer(1, samples.length, STEM_RATE);
    input.copyToChannel(samples as Float32Array<ArrayBuffer>, 0);
    const source = context.createBufferSource();
    source.buffer = input;
    source.connect(context.destination);
    source.start();
    return (await context.startRendering()).getChannelData(0);
};

/**
 * The whole vocal stem of a local song at 44.1 kHz mono, or null when the run is let go (cancelled).
 * `onProgress` reports finished / total segments of the separation.
 */
export const separateVocalSamples = async (
    song: SongResult,
    key: string,
    representation: AnalysisRepresentation,
    claimant: StemClaimant,
    onProgress: (done: number, count: number) => void,
): Promise<Float32Array | null> => {
    const readBytes = async () => (await readTrackBytes(song, key, representation)).bytes;
    let progress = startVocalTrack(0);
    return runTrackStems<Float32Array | null>(key, readBytes, {
        kind: VOCAL_TRACK_STEM_TASK,
        claimant,
        open: ({ left }) => {
            progress = startVocalTrack(left.length);
            const reader = vocalTrackReader(progress, (done, count) => {
                onProgress(done, count);
            });
            return {
                readers: [reader],
                finish: () => Promise.resolve(progress.vocals),
                stop: () => Promise.resolve(null),
            };
        },
    });
};
