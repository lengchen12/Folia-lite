import { describe, it, expect } from 'vitest';
import { PREV_RESTART_SECONDS, shouldRestartTrackOnPrev } from '../../../src/utils/prevTrackRestart';

// test/unit/playback/prevTrackRestart.test.ts
// 「上一首」是切到上一首，还是回到本曲开头。规则在 src/utils/prevTrackRestart.ts，
// 播放器只把位置、设置项和队列算出来的 hasPrevious 交给它。
// 四种组合都要锁住，因为 2026-11-19 之前这条判断是内联在 usePlayerCore 里的，
// 只有 e2e 在它上面，改一个括号没人挡得住。

describe('shouldRestartTrackOnPrev', () => {
    it('默认手感：队列里有上一首时，过不过三秒都切歌', () => {
        expect(shouldRestartTrackOnPrev(0, false, true)).toBe(false);
        expect(shouldRestartTrackOnPrev(3, false, true)).toBe(false);
        expect(shouldRestartTrackOnPrev(3.001, false, true)).toBe(false);
        expect(shouldRestartTrackOnPrev(120, false, true)).toBe(false);
    });

    it('队列里没有上一首：过了三秒回本曲开头', () => {
        expect(shouldRestartTrackOnPrev(0, false, false)).toBe(false);
        expect(shouldRestartTrackOnPrev(3, false, false)).toBe(false);
        expect(shouldRestartTrackOnPrev(3.001, false, false)).toBe(true);
        expect(shouldRestartTrackOnPrev(42, false, false)).toBe(true);
    });

    it('设置项打开：过了三秒回本曲开头，即便队里有上一首', () => {
        expect(shouldRestartTrackOnPrev(0, true, true)).toBe(false);
        expect(shouldRestartTrackOnPrev(3, true, true)).toBe(false);
        expect(shouldRestartTrackOnPrev(3.001, true, true)).toBe(true);
        expect(shouldRestartTrackOnPrev(42, true, true)).toBe(true);
    });

    it('三秒以内一律切歌，和设置项、有没有上一首无关', () => {
        for (const restartsTrack of [false, true]) {
            for (const hasPrevious of [false, true]) {
                expect(shouldRestartTrackOnPrev(0, restartsTrack, hasPrevious)).toBe(false);
                expect(shouldRestartTrackOnPrev(2.999, restartsTrack, hasPrevious)).toBe(false);
                expect(shouldRestartTrackOnPrev(PREV_RESTART_SECONDS, restartsTrack, hasPrevious)).toBe(false);
            }
        }
    });

    it('第三秒整不算过线，第三秒零一毫秒才算', () => {
        expect(shouldRestartTrackOnPrev(PREV_RESTART_SECONDS, true, false)).toBe(false);
        expect(shouldRestartTrackOnPrev(PREV_RESTART_SECONDS + 0.001, true, false)).toBe(true);
    });

    it('三这个数写进了设置项的说明文字，改动要一起改文案', () => {
        expect(PREV_RESTART_SECONDS).toBe(3);
    });
});
