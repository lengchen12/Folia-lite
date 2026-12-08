import type { SongResult, StatusMessage } from '../../../types';
import { queueIndexOf } from '../../../utils/playbackNeighbors';
import { applyQueueBatchOperation as transformQueueBatch } from '../../../utils/queueBatchOperations';
import { moveQueueItem, moveQueueItemToNext } from '../../../utils/queueReorder';
import type { QueueBatchAction } from '../../command-palette/queueQuery';
import { setStatusMessage as setStatusMsg } from '../../../stores/useStatusMessageStore';
import { setPlayQueue } from '../../../stores/usePlaybackStore';

// src/components/app/player-panel/createQueueMutations.ts

type CreateQueueMutationsParams = {
    currentSong: SongResult | null;
    playQueue: SongResult[];
    persistLastPlaybackCache: (song: SongResult | null, queue: SongResult[]) => Promise<void>;
    t: (key: string) => string;
};

// Creates queue mutations that are triggered from app-level panel and home surfaces.
export const createQueueMutations = ({
    currentSong,
    playQueue,
    persistLastPlaybackCache,
    t,
}: CreateQueueMutationsParams) => {
    // 所有就地编辑（播放页队列页、命令面板、墙面工具的队列浮岛）都经这里：写 store、持久化。
    const updateQueueOrder = (nextQueue: SongResult[]) => {
        setPlayQueue(nextQueue);
        void persistLastPlaybackCache(currentSong, nextQueue);
    };

    const removeQueueSong = (index: number) => {
        updateQueueOrder(playQueue.filter((_, songIndex) => songIndex !== index));
    };

    const moveQueueSongToEnd = (index: number) => {
        if (index < 0 || index >= playQueue.length - 1) return;
        const nextQueue = [...playQueue];
        const [song] = nextQueue.splice(index, 1);
        nextQueue.push(song);
        updateQueueOrder(nextQueue);
    };

    const moveQueueSongToNext = (index: number) => {
        const nextQueue = moveQueueItemToNext(playQueue, index, queueIndexOf(playQueue, currentSong));
        if (nextQueue === playQueue) return;
        updateQueueOrder(nextQueue);
    };

    // 把 from 的那首移到 to（拖拽排序）；没变或越界时什么都不做。
    const moveQueueSong = (from: number, to: number) => {
        const nextQueue = moveQueueItem(playQueue, from, to);
        if (nextQueue === playQueue) return;
        updateQueueOrder(nextQueue);
    };

    const applyQueueBatchOperation = (action: QueueBatchAction, targetIndices: number[]) => {
        const result = transformQueueBatch({
            queue: playQueue,
            targetIndices,
            currentSong,
            action,
        });
        if (result.affectedCount === 0) {
            return false;
        }

        if (result.changed) {
            updateQueueOrder(result.nextQueue);
        }
        const statusKey = action === 'remove'
            ? 'status.queueBatchRemoved'
            : action === 'next'
                ? 'status.queueBatchMovedNext'
                : 'status.queueBatchMovedEnd';
        setStatusMsg({
            type: 'success',
            text: t(statusKey).replace('{{count}}', String(result.affectedCount)),
            nonce: Date.now(),
            durationMs: 1600,
        } satisfies StatusMessage);
        return true;
    };

    return {
        /** 整个换成这个顺序（拖动排序与批量操作）：和其余就地编辑同一条路。 */
        setQueueOrder: updateQueueOrder,
        applyQueueBatchOperation,
        removeQueueSong,
        moveQueueSongToEnd,
        moveQueueSongToNext,
        moveQueueSong,
    };
};
