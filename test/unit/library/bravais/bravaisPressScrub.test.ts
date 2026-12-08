// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { startPressScrub } from '@/library/suites/bravais/bravaisPressScrub';

// M2-23 的探针（docs/plans/m2-23-24-probes.md）量出来两件事故，这里钉住它们：
//   1. 抬起量必须是「在 1 之上加」，漏掉 1 就成了缩到 2% 的塌缩；
//   2. 磁贴面上那条 300 ms 的 transform 过渡必须在 scrub 期间关掉，否则每帧都在追自己。
// 另外把探针量到的「第一帧在 8px 认领门，不在 12px 进度原点」也钉下来。

const makeElement = () => {
    const element = document.createElement('div');
    Object.defineProperty(element, 'animate', {
        value: vi.fn(() => ({
            cancel: vi.fn(),
            set onfinish(_: unknown) {},
            get onfinish() { return null; },
        })),
    });
    document.body.appendChild(element);
    return element;
};

const press = (element: HTMLElement) => startPressScrub(
    element,
    { x: 0, y: 0, pointerId: 1 },
    { onCommit: vi.fn(), markDragged: vi.fn() },
);

// jsdom 没有 PointerEvent：造一个带指针字段的普通事件，模块只读这几个属性。
const pointerEvent = (type: 'pointermove' | 'pointerup', clientY: number) => {
    const event = new Event(type, { bubbles: true });
    Object.defineProperties(event, {
        clientY: { value: clientY },
        clientX: { value: 0 },
        pointerId: { value: 1 },
        timeStamp: { value: performance.now() },
    });
    return event;
};

const moveTo = (clientY: number) => window.dispatchEvent(pointerEvent('pointermove', clientY));
const releaseAt = (clientY: number) => window.dispatchEvent(pointerEvent('pointerup', clientY));

describe('press scrub lift', () => {
    afterEach(() => {
        // 兜底：上一个用例失败时别把模块级 press 留给下一个。
        releaseAt(0);
        document.body.replaceChildren();
    });

    it('lifts above 1 instead of collapsing the tile to its depth', () => {
        const element = makeElement();
        press(element);
        // 8px 的认领门一过就画第一帧：12px 只是进度公式的原点。
        moveTo(9);
        expect(element.style.transform).toBe('scale(1.0200)');
        expect(element.style.transition).toBe('none');
        // 走过 12px：progress = (40 - 12) / 240 = 0.1167 → 1.02 + 0.06 × 0.1167。
        moveTo(40);
        expect(element.style.transform).toBe('scale(1.0270)');
        releaseAt(40);
    });

    it('goes up to the full lift and never below 1', () => {
        const element = makeElement();
        press(element);
        moveTo(400);
        expect(element.style.transform).toBe('scale(1.0800)');
        releaseAt(400);
    });
});
