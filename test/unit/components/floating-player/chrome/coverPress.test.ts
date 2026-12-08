import { describe, it, expect, vi } from 'vitest';
import {
    COVER_LONG_PRESS_MS,
    COVER_PRESS_SLOP_PX,
    createCoverPressGesture,
} from '../../../../../src/components/floating-player/chrome/coverPress';

// test/unit/components/floating-player/chrome/coverPress.test.ts
// 封面键的两个动作：短按播放/暂停，按住 500 ms 开封面页。
// 长按之后浏览器还会补一次 click，那次必须被吞掉——否则一次长按会先开面板、
// 再被补上的 click 顺手暂停。

const makeGesture = () => {
    const onTap = vi.fn();
    const onLongPress = vi.fn();
    const gesture = createCoverPressGesture({ onTap, onLongPress });

    return { gesture, onTap, onLongPress };
};

describe('createCoverPressGesture', () => {
    it('turns a short press into one tap and nothing else', () => {
        const { gesture, onTap, onLongPress } = makeGesture();

        gesture.down({ x: 10, y: 10 }, 1_000);
        gesture.up(1_120);

        expect(gesture.phase).toBe('released');
        expect(gesture.takeClick()).toBe('tap');
        expect(onTap).toHaveBeenCalledTimes(1);
        expect(onLongPress).not.toHaveBeenCalled();
        expect(gesture.phase).toBe('idle');
    });

    it('fires the long press when the hold runs out, then swallows the click', () => {
        const { gesture, onTap, onLongPress } = makeGesture();

        gesture.down({ x: 10, y: 10 }, 1_000);
        expect(gesture.elapse(1_000 + COVER_LONG_PRESS_MS - 1)).toBe(false);
        expect(onLongPress).not.toHaveBeenCalled();

        expect(gesture.elapse(1_000 + COVER_LONG_PRESS_MS)).toBe(true);
        expect(onLongPress).toHaveBeenCalledTimes(1);
        expect(gesture.phase).toBe('long-pressed');

        gesture.up(1_000 + COVER_LONG_PRESS_MS + 40);
        expect(gesture.takeClick()).toBe('swallow');
        expect(onTap).not.toHaveBeenCalled();
    });

    it('counts a release past the threshold as a long press when the timer was throttled', () => {
        const { gesture, onTap, onLongPress } = makeGesture();

        gesture.down({ x: 4, y: 4 }, 2_000);
        gesture.up(2_000 + COVER_LONG_PRESS_MS + 300);

        expect(onLongPress).toHaveBeenCalledTimes(1);
        expect(onTap).not.toHaveBeenCalled();
        expect(gesture.takeClick()).toBe('swallow');
    });

    it('gives up on the press once the pointer travels past the slop', () => {
        const { gesture, onTap, onLongPress } = makeGesture();

        gesture.down({ x: 10, y: 10 }, 1_000);
        expect(gesture.move({ x: 10 + COVER_PRESS_SLOP_PX, y: 10 })).toBe(false);
        expect(gesture.move({ x: 10 + COVER_PRESS_SLOP_PX + 1, y: 10 })).toBe(true);
        expect(gesture.phase).toBe('cancelled');

        gesture.up(1_100);
        expect(gesture.takeClick()).toBe('passthrough');
        expect(gesture.elapse(9_999)).toBe(false);
        expect(onTap).not.toHaveBeenCalled();
        expect(onLongPress).not.toHaveBeenCalled();
    });

    it('keeps counting while the pointer wanders inside the slop', () => {
        const { gesture, onTap } = makeGesture();

        gesture.down({ x: 10, y: 10 }, 1_000);
        gesture.move({ x: 13, y: 12 });
        gesture.up(1_080);

        expect(gesture.takeClick()).toBe('tap');
        expect(onTap).toHaveBeenCalledTimes(1);
    });

    it('drops the press when it is cancelled and reports nothing afterwards', () => {
        const { gesture, onTap, onLongPress } = makeGesture();

        gesture.down({ x: 0, y: 0 }, 1_000);
        gesture.cancel();

        expect(gesture.phase).toBe('cancelled');
        expect(gesture.takeClick()).toBe('passthrough');
        expect(gesture.elapse(5_000)).toBe(false);
        expect(onTap).not.toHaveBeenCalled();
        expect(onLongPress).not.toHaveBeenCalled();
    });

    it('answers only the first click', () => {
        const { gesture, onTap } = makeGesture();

        gesture.down({ x: 0, y: 0 }, 1_000);
        gesture.up(1_050);

        expect(gesture.takeClick()).toBe('tap');
        expect(gesture.takeClick()).toBe('passthrough');
        expect(onTap).toHaveBeenCalledTimes(1);
    });

    it('ignores the duplicate pointerdown a touch screen may add', () => {
        const { gesture, onTap } = makeGesture();

        gesture.down({ x: 0, y: 0 }, 1_000);
        gesture.down({ x: 400, y: 400 }, 1_200);
        gesture.up(1_250);

        // 起点仍是最初那一次，所以位移判断不会被第二次 down 打乱。
        expect(gesture.takeClick()).toBe('tap');
        expect(onTap).toHaveBeenCalledTimes(1);
    });
});
