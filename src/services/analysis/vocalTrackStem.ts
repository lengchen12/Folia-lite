import { runStemPass, type StemReader } from './stemPass';
import { stemSegmentStarts } from './stemRange';

// src/services/analysis/vocalTrackStem.ts
// 一首歌整轨的人声（htdemucs 的 vocals stem），给逐字歌词的对齐器当输入：对齐要的是「这首歌的
// 人声」，不是播放头附近的一段，所以这个读者从头到尾都在，窗口就是整条 stem。
//
// 和鼓点（drumStem.ts）是同一个做法：stemPass.ts 负责切段、重叠相加、按权重除；这里只提供
// 一个 vocals 读者和一块整轨的 window。区别只有两点：整轨人声比鼓点大得多（4 分钟 44.1k 单声道
// 约 42 MB），所以调用方要自己拿得住这块内存；分离本身仍然走渲染端的 htdemucs GPU
// （stemRange.ts separateStemSegment），没有 CPU 退路。
//
// 单独跑（不经 trackStemRun.ts 的整轨运行）时用 separateVocalTrack；挂在
// runTrackStems 上时用 vocalTrackReader，让同一趟分离还能带上别的读者。

/** The vocal stem's kind on a track's stem run (trackStemRun.ts). */
export const VOCAL_TRACK_STEM_TASK = 'vocal track';

/** Where a whole-track vocal separation is: the stem (a running sum past `divided`), the next segment, how far it is final. */
export interface VocalTrackProgress {
    vocals: Float32Array;
    /** The index of the next segment to separate. */
    next: number;
    /** Samples from the start whose quotient is final (divided). */
    divided: number;
}

/** A fresh progress for a track of `total` samples. */
export const startVocalTrack = (total: number): VocalTrackProgress => ({
    vocals: new Float32Array(total),
    next: 0,
    divided: 0,
});

/**
 * The reader for a whole-track vocal separation: mono, the whole track in its window, `onSegment`
 * hearing each finished segment (its index, the count, and how far the stem is final).
 */
export const vocalTrackReader = (
    progress: VocalTrackProgress,
    onSegment?: (done: number, count: number, vocals: Float32Array, final: number) => void,
): StemReader => {
    const count = stemSegmentStarts(progress.vocals.length).length;
    const reader: StemReader = {
        source: 'vocals',
        next: progress.next,
        divided: progress.divided,
        window: { samples: progress.vocals, base: 0 },
        read: (final) => {
            progress.next = reader.next;
            progress.divided = final;
            onSegment?.(reader.next, count, progress.vocals, final);
            // The whole stem stays: the caller reads it as it likes.
            return 0;
        },
    };
    return reader;
};

/**
 * The vocals of a stereo track at 44.1 kHz, as mono (the two channels averaged), or null when a
 * segment cannot be separated now (htdemucs_gpu not installed, no usable WebGPU) or `keepGoing` says
 * no. `onSegment` hears each finished segment's index and the count, and the stem so far.
 */
export const separateVocalTrack = async (
    left: Float32Array,
    right: Float32Array,
    onSegment?: (done: number, count: number, vocals: Float32Array, final: number) => void,
    keepGoing: () => boolean = () => true,
    progress: VocalTrackProgress = startVocalTrack(left.length),
    /** The track's analysis key: segments shared with automix and the drum hits through stemRange.ts. */
    key?: string,
): Promise<Float32Array | null> => {
    const reader = vocalTrackReader(progress, onSegment);
    const done = await runStemPass({ left, right, readers: () => [reader], keepGoing, key });
    return done ? progress.vocals : null;
};
