import { nextQueueIndex, queueIndexOf } from '../../../../utils/playbackNeighbors';
import type { SongResult } from '../../../../types';
// src/components/app/overlays/now-playing-toast/resolveNextUpTrack.ts

type ResolveNextUpTrackParams = {
    playQueue: SongResult[];
    /**
     * 以哪一首为基准找后继：普通倒计时预览用 currentSong，混合期间用画面上那一首
     * （即将淡出的），因为 currentSong 在 arm 时就已经异步推进过去了。
     */
    song: SongResult | null;
    loopMode: 'off' | 'all' | 'one';
    /** 基准曲目不在队列里时是否退回队首，对齐 handleNextTrack 的下标规则 */
    fallbackToQueueHead?: boolean;
};

/**
 * 一次自然结束的切歌会推进到的那一首，推不出来就是 null。
 * 只喂「接下来播放」这类预览，所以宁可返回 null 也不猜 —— 卡片报错一首歌
 * 比不报要难看得多。
 */
export const resolveNextUpTrack = ({
    playQueue,
    song,
    loopMode,
    fallbackToQueueHead = false,
}: ResolveNextUpTrackParams): SongResult | null => {
    // 单曲循环原地重播，没有「下一首」
    if (!song || playQueue.length === 0 || loopMode === 'one') {
        return null;
    }

    const currentIndex = queueIndexOf(playQueue, song);
    if (currentIndex < 0 && !fallbackToQueueHead) {
        return null;
    }
    const nextIndex = nextQueueIndex(playQueue.length, currentIndex, loopMode);
    return nextIndex >= 0 ? playQueue[nextIndex] ?? null : null;
};
