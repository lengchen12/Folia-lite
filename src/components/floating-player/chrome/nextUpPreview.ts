import { resolveNextUpTrack } from '../../app/overlays/now-playing-toast/resolveNextUpTrack';
import { isInTrackEndCountdown } from '../../app/overlays/now-playing-toast/trackEndCountdownStore';
import type { SongResult } from '../../../types';
// src/components/floating-player/chrome/nextUpPreview.ts

/**
 * 标题行现在该报哪一首。
 *
 * - `idle`：报当前这首歌；
 * - `blend`：混音自己算好了下一首（比曲末窗口更早，也更准——arm 时 currentSong 已经推进过去了）；
 * - `countdown`：走到曲末最后几秒，报队列里的下一首。
 *
 * 三种情况共用同一份判断，是为了让「标题行换歌」和「描边开始跑」不会各自数一遍时间：
 * 两处各算一次，就会有那么几帧一边说「接下来播放」、另一边还在报当前曲目。
 */
export type NextUpPreviewReason = 'idle' | 'blend' | 'countdown';

export interface NextUpPreview {
    /** 标题行要显示的那一首：预告时是下一首，否则就是当前这首。 */
    song: SongResult | null;
    /** 标题行是否在预告（要加「接下来播放」那行小字、换封面）。 */
    isPreviewing: boolean;
    reason: NextUpPreviewReason;
    /** 曲末倒计时的剩余秒数（十分位）；不在窗口里是 null，用于「还剩几秒」这类文案。 */
    secondsLeft: number | null;
}

export interface NextUpPreviewInput {
    /** 队列本体；不复制，调用方保证它没被就地改。 */
    playQueue: SongResult[];
    /** 基准曲目：普通情况是 currentSong，混音期间是画面上那一首。 */
    song: SongResult | null;
    loopMode: 'off' | 'all' | 'one';
    /** 混音算好的下一首；没有就 null / 不传。 */
    blendNextUp?: SongResult | null;
    /** 曲末预告窗口是否打开（TrackEndCountdownHost 写的那个布尔）。 */
    countdownActive: boolean;
    /** 屏幕上那一首的长度（秒）。 */
    duration: number;
    /** 播放时钟（秒）。 */
    time: number;
    /** 基准曲目不在队列里时是否退回队首，对齐 handleNextTrack 的下标规则。 */
    fallbackToQueueHead?: boolean;
}

const roundTenths = (value: number): number => Math.round(value * 10) / 10;

/** 把三处输入折成一个答案；纯函数，时间由调用方给，不读 store。 */
export const resolveNextUpPreview = ({
    playQueue,
    song,
    loopMode,
    blendNextUp = null,
    countdownActive,
    duration,
    time,
    fallbackToQueueHead = false,
}: NextUpPreviewInput): NextUpPreview => {
    const inCountdown = isInTrackEndCountdown({ enabled: countdownActive, duration, time });
    // 即使这一首后面没有下一首（单曲循环、队尾且 loop off），倒计时本身仍然成立：
    // 调用方要的是「还剩几秒」，有没有下一首是另一件事。
    const secondsLeft = inCountdown ? roundTenths(duration - time) : null;

    if (blendNextUp) {
        return { song: blendNextUp, isPreviewing: true, reason: 'blend', secondsLeft };
    }

    const nextUp = resolveNextUpTrack({ playQueue, song, loopMode, fallbackToQueueHead });

    if (nextUp && inCountdown) {
        return { song: nextUp, isPreviewing: true, reason: 'countdown', secondsLeft };
    }

    return { song, isPreviewing: false, reason: 'idle', secondsLeft };
};
