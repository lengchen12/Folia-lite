import { describe, it, expect } from 'vitest';
import { resolvePlaybackNeighbors } from '../../../src/utils/playbackNeighbors';
import { getPlaybackSongKey } from '../../../src/utils/appPlaybackGuards';
import type { SongResult } from '../../../src/types';

// test/unit/playback/playbackNeighbors.test.ts
// 这些用例锁定「浮动播放条箭头」的邻居。它和 usePlaybackQueueController 现在调的是同一组下标规则
// （playbackNeighbors.ts 的 nextQueueIndex / prevQueueIndex / queueLoopMode），不用再靠手动让两侧保持一致。
// 邻居还带着艺术家/封面，遥控窗口靠它预读下一首，字段缺了过渡就会退化成硬切；
// 这两项要走 provider 元数据，所以只在 withMetadata 时解析。

const song = (id: string, name: string): SongResult => ({
    id,
    name,
    artists: [],
    album: {} as SongResult['album'],
    durationMs: 1000,
} as SongResult);

const queue = [song('a', 'Alpha'), song('b', 'Bravo'), song('c', 'Charlie')];
const keyOf = (target: SongResult) => getPlaybackSongKey(target);

const resolve = (overrides: Partial<Parameters<typeof resolvePlaybackNeighbors>[0]> = {}) =>
    resolvePlaybackNeighbors({
        playQueue: queue,
        currentSong: queue[1],
        loopMode: 'off',
        ...overrides,
    });

describe('resolvePlaybackNeighbors', () => {
    it('returns both neighbours in the middle of the queue', () => {
        expect(resolve()).toEqual({
            prev: { canGo: true, key: keyOf(queue[0]), title: 'Alpha', artist: null, coverUrl: null, comment: null },
            next: { canGo: true, key: keyOf(queue[2]), title: 'Charlie', artist: null, coverUrl: null, comment: null },
            atStart: false,
            atEnd: false,
        });
    });

    it('blocks prev at the head and next at the tail when loop is off', () => {
        expect(resolve({ currentSong: queue[0] }).prev).toEqual({ canGo: false, key: null, title: null, artist: null, coverUrl: null, comment: null });
        expect(resolve({ currentSong: queue[2] }).next).toEqual({ canGo: false, key: null, title: null, artist: null, coverUrl: null, comment: null });
    });

    it('wraps around both ends when loopMode is all', () => {
        expect(resolve({ currentSong: queue[0], loopMode: 'all' }).prev)
            .toEqual({ canGo: true, key: keyOf(queue[2]), title: 'Charlie', artist: null, coverUrl: null, comment: null });
        expect(resolve({ currentSong: queue[2], loopMode: 'all' }).next)
            .toEqual({ canGo: true, key: keyOf(queue[0]), title: 'Alpha', artist: null, coverUrl: null, comment: null });
    });

    it('does not wrap when loopMode is one — handleNextTrack leaves nextIndex at -1', () => {
        expect(resolve({ currentSong: queue[2], loopMode: 'one' }).next)
            .toEqual({ canGo: false, key: null, title: null, artist: null, coverUrl: null, comment: null });
    });

    it('carries the neighbour artist and cover for prefetching', () => {
        const detailedQueue = [
            song('a', 'Alpha'),
            queue[1],
            {
                ...song('c', 'Charlie'),
                artists: [{ id: 1, name: 'Charlie Artist' }],
                album: { id: 1, name: 'Charlie Album', coverUrl: 'https://example.com/charlie.jpg' },
            } as SongResult,
        ];

        expect(resolve({ playQueue: detailedQueue, withMetadata: true }).next).toEqual({
            canGo: true,
            key: keyOf(detailedQueue[2]),
            title: 'Charlie',
            artist: 'Charlie Artist',
            coverUrl: 'https://example.com/charlie.jpg',
            comment: null,
        });
    });

    it('skips provider metadata unless the caller asks for it', () => {
        const detailedQueue = [
            song('a', 'Alpha'),
            queue[1],
            {
                ...song('c', 'Charlie'),
                artists: [{ id: 1, name: 'Charlie Artist' }],
                album: { id: 1, name: 'Charlie Album', coverUrl: 'https://example.com/charlie.jpg' },
            } as SongResult,
        ];

        expect(resolve({ playQueue: detailedQueue }).next).toEqual({
            canGo: true,
            key: keyOf(detailedQueue[2]),
            title: 'Charlie',
            artist: null,
            coverUrl: null,
            comment: null,
        });
    });

    it('blocks both directions without a current song or with an empty queue', () => {
        expect(resolve({ currentSong: null }).next.canGo).toBe(false);
        expect(resolve({ playQueue: [] }).next.canGo).toBe(false);
    });

    it('falls back to the queue head when the current song is not in the queue', () => {
        expect(resolve({ currentSong: song('zzz', 'Outsider') })).toEqual({
            prev: { canGo: false, key: null, title: null, artist: null, coverUrl: null, comment: null },
            next: { canGo: true, key: keyOf(queue[0]), title: 'Alpha', artist: null, coverUrl: null, comment: null },
            atStart: false,
            atEnd: false,
        });
    });

    it('says which end of the queue the current song is on, independently of wrapping', () => {
        // 端点与「有没有相邻曲目」是两个问题：列表循环时末尾的下一首是队首，canGo 为真，
        // 但标题区要念的是「已经是最后一首」，不是另一端的曲名。
        expect(resolve({ currentSong: queue[0] })).toMatchObject({ atStart: true, atEnd: false });
        expect(resolve({ currentSong: queue[2] })).toMatchObject({ atStart: false, atEnd: true });
        expect(resolve({ currentSong: queue[2], loopMode: 'all' }))
            .toMatchObject({ atEnd: true, next: { canGo: true, title: 'Alpha' } });
        expect(resolve({ currentSong: queue[0], loopMode: 'all' }))
            .toMatchObject({ atStart: true, prev: { canGo: true, title: 'Charlie' } });
    });

    it('reports both ends for a one-track queue, and neither for a song outside it', () => {
        const only = [queue[0]];
        expect(resolve({ playQueue: only, currentSong: only[0], loopMode: 'all' }))
            .toMatchObject({ atStart: true, atEnd: true });
        expect(resolve({ currentSong: song('zzz', 'Outsider') }))
            .toMatchObject({ atStart: false, atEnd: false });
        expect(resolve({ currentSong: null })).toMatchObject({ atStart: false, atEnd: false });
    });

    it('lets both arrows replay the only track of a one-track queue in repeat-all', () => {
        const only = [queue[0]];
        const result = resolve({ playQueue: only, currentSong: only[0], loopMode: 'all' });
        expect(result.prev).toMatchObject({ canGo: true, title: 'Alpha' });
        expect(result.next).toMatchObject({ canGo: true, title: 'Alpha' });
    });

});

// canGo 为 true 即按下去 handler 会去试。下面两个判断式照本地播放核的 handleNextTrack /
// handlePrevTrack 抄：早退在前，其余看有没有下标可去。
// 下标规则在这里重写了一遍，没有调模块里的 nextQueueIndex / prevQueueIndex：两边调同一个函数的话，
// 函数写错了这条也照过。这两个判断式是抄的，不是 handler 本身：handler 改了规则，这里要跟着改。
describe('canGo against what the handlers do', () => {
    const tracks = [song('a', 'Alpha'), song('b', 'Bravo'), song('c', 'Charlie'), song('d', 'Delta')];
    const outsider = song('zzz', 'Outsider');
    const indexIn = (playQueue: SongResult[], current: SongResult) =>
        playQueue.findIndex(item => keyOf(item) === keyOf(current));
    // 只有列表循环会从队列一头绕到另一头。
    const goesRound = (loopMode: 'off' | 'all' | 'one') => loopMode === 'all';

    const nextDoesSomething = (
        playQueue: SongResult[],
        current: SongResult | null,
        loopMode: 'off' | 'all' | 'one',
    ): boolean => {
        if (!current || playQueue.length === 0) return false;
        const index = indexIn(playQueue, current);
        // 不在队列里的曲目去队首；队列里的去后一首；最后一首只有绕回才有地方去。
        return index < playQueue.length - 1 || goesRound(loopMode);
    };

    const prevDoesSomething = (
        playQueue: SongResult[],
        current: SongResult | null,
        loopMode: 'off' | 'all' | 'one',
    ): boolean => {
        if (!current || playQueue.length === 0) return false;
        // 第一首和不在队列里的曲目，只有绕到队尾才有地方去。
        return indexIn(playQueue, current) > 0 || goesRound(loopMode);
    };

    it('agrees on every queue of up to four tracks, current song and repeat mode', () => {
        for (let length = 0; length <= tracks.length; length += 1) {
            const playQueue = tracks.slice(0, length);
            for (const currentSong of [null, outsider, ...playQueue]) {
                for (const loopMode of ['off', 'all', 'one'] as const) {
                    const label = `${length} tracks, on ${currentSong?.name ?? 'nothing'}, ${loopMode}`;
                    const result = resolvePlaybackNeighbors({ playQueue, currentSong, loopMode });
                    expect(result.next.canGo, `next: ${label}`)
                        .toBe(nextDoesSomething(playQueue, currentSong, loopMode));
                    expect(result.prev.canGo, `prev: ${label}`)
                        .toBe(prevDoesSomething(playQueue, currentSong, loopMode));
                }
            }
        }
    });
});
