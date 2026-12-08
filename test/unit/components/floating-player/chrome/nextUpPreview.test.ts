import { describe, it, expect } from 'vitest';
import { resolveNextUpPreview } from '../../../../../src/components/floating-player/chrome/nextUpPreview';
import type { NextUpPreviewInput } from '../../../../../src/components/floating-player/chrome/nextUpPreview';
import type { SongResult } from '../../../../../src/types';

// test/unit/components/floating-player/chrome/nextUpPreview.test.ts
// 标题行换歌的判据：混音自报 > 曲末窗口 > 报当前曲目。三种情况共用一份判断，
// 免得「标题行」和「描边」各自数一遍时间而在几帧里互相打架。

const song = (id: string, name: string): SongResult => ({
    id,
    name,
    artists: [],
    album: {} as SongResult['album'],
    durationMs: 1000,
} as SongResult);

const queue = [song('a', 'Alpha'), song('b', 'Bravo'), song('c', 'Charlie')];

const resolve = (overrides: Partial<NextUpPreviewInput> = {}) => resolveNextUpPreview({
    playQueue: queue,
    song: queue[1],
    loopMode: 'off',
    countdownActive: false,
    duration: 200,
    time: 100,
    ...overrides,
});

describe('resolveNextUpPreview', () => {
    it('reports the current track while the track still has a way to go', () => {
        expect(resolve()).toEqual({
            song: queue[1],
            isPreviewing: false,
            reason: 'idle',
            secondsLeft: null,
        });
    });

    it('previews the queue\'s next track inside the last five seconds', () => {
        const preview = resolve({ countdownActive: true, time: 196 });

        expect(preview.song?.name).toBe('Charlie');
        expect(preview.isPreviewing).toBe(true);
        expect(preview.reason).toBe('countdown');
        expect(preview.secondsLeft).toBe(4);
    });

    it('counts exactly five seconds left as inside the window and six as outside', () => {
        expect(resolve({ countdownActive: true, time: 195 }).reason).toBe('countdown');
        expect(resolve({ countdownActive: true, time: 195.1 }).reason).toBe('countdown');
        expect(resolve({ countdownActive: true, time: 194 }).reason).toBe('idle');
        // 到点了（剩余 0）就不在窗口里：那一首已经结束，没有「还剩几秒」可说。
        expect(resolve({ countdownActive: true, time: 200 }).reason).toBe('idle');
    });

    it('stays on the current track when the window is off, however little is left', () => {
        const preview = resolve({ countdownActive: false, time: 199.5 });

        expect(preview.isPreviewing).toBe(false);
        expect(preview.secondsLeft).toBeNull();
    });

    it('still reports the seconds left when there is no next track to preview', () => {
        // 单曲循环没有「下一首」，倒计时本身照旧成立：调用方要的是还剩几秒。
        const preview = resolve({ countdownActive: true, time: 196, loopMode: 'one' });

        expect(preview.isPreviewing).toBe(false);
        expect(preview.reason).toBe('idle');
        expect(preview.secondsLeft).toBe(4);
    });

    it('lets a blend win over the countdown, and over no next track at all', () => {
        const blend = song('zzz', 'Blend Target');

        expect(resolve({ countdownActive: true, time: 198, blendNextUp: blend })).toEqual({
            song: blend,
            isPreviewing: true,
            reason: 'blend',
            secondsLeft: 2,
        });
        expect(resolve({ blendNextUp: blend, loopMode: 'one' }).reason).toBe('blend');
    });

    it('does not preview a blend target that is empty', () => {
        expect(resolve({ blendNextUp: null, countdownActive: true, time: 198 }).reason).toBe('countdown');
    });

    it('follows the queue rules for the tail and for off-queue songs', () => {
        // 队尾 + loop off：没有下一首 → 报当前曲目，倒计时照样给出秒数。
        expect(resolve({ song: queue[2], countdownActive: true, time: 198 })).toEqual({
            song: queue[2],
            isPreviewing: false,
            reason: 'idle',
            secondsLeft: 2,
        });

        // 队尾 + loop all：回到队首。
        expect(resolve({ song: queue[2], loopMode: 'all', countdownActive: true, time: 198 }).song?.name).toBe('Alpha');

        // 基准曲目不在队列里：默认不猜，给了 fallback 才退到队首。
        const outsider = song('yyy', 'Outsider');
        expect(resolve({ song: outsider, countdownActive: true, time: 198 }).song).toBe(outsider);
        expect(resolve({
            song: outsider,
            countdownActive: true,
            time: 198,
            fallbackToQueueHead: true,
        }).song?.name).toBe('Alpha');
    });

    it('does nothing without a current song', () => {
        expect(resolve({ song: null, countdownActive: true, time: 198 })).toEqual({
            song: null,
            isPreviewing: false,
            reason: 'idle',
            secondsLeft: 2,
        });
    });
});
