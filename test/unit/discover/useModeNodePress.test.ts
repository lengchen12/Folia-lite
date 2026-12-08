// @vitest-environment jsdom
import { act, createElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { MODE_NODE_LONG_PRESS_MS, useModeNodePress } from '@/library/suites/bravais/useModeNodePress';
import type { MiddleBarMode } from '@/library/suites/bravais/middleBar/middleBarTypes';

// test/unit/discover/useModeNodePress.test.ts
// 模式节点的长按入口：500ms 触发一次、松手后的 click 被吞掉；短按仍是普通点击；
// 右键与 Shift+Enter 是无指针替代；没有 onDiscover 时按钮退化成普通按钮。

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let container: HTMLDivElement;
let root: Root;

type HarnessProps = {
    onDiscover?: (mode: MiddleBarMode) => void;
    onClick: () => void;
};

const Harness = ({ onDiscover, onClick }: HarnessProps) => {
    const { pressProps } = useModeNodePress({ onDiscover });
    return createElement('button', { type: 'button', ...pressProps('familiar', onClick) });
};

const mount = (props: HarnessProps) => act(() => root.render(createElement(Harness, props)));

const button = (): HTMLButtonElement => {
    const element = container.querySelector('button');
    if (!(element instanceof HTMLButtonElement)) throw new Error('no button');
    return element;
};

const pointer = (type: 'pointerdown' | 'pointerup' | 'pointercancel') => {
    const event = new MouseEvent(type, { bubbles: true, cancelable: true, button: 0 });
    act(() => { button().dispatchEvent(event); });
    return event;
};

const contextMenu = () => {
    const event = new MouseEvent('contextmenu', { bubbles: true, cancelable: true });
    act(() => { button().dispatchEvent(event); });
    return event;
};

const keyDown = (init: KeyboardEventInit) => {
    const event = new KeyboardEvent('keydown', { bubbles: true, cancelable: true, ...init });
    act(() => { button().dispatchEvent(event); });
    return event;
};

const click = () => act(() => { button().click(); });

beforeEach(() => {
    vi.useFakeTimers();
    container = document.createElement('div');
    document.body.appendChild(container);
    root = createRoot(container);
});

afterEach(() => {
    act(() => root.unmount());
    container.remove();
    vi.useRealTimers();
});

describe('useModeNodePress', () => {
    it('long-presses into discovery once, then swallows the click that follows', () => {
        const onDiscover = vi.fn();
        const onClick = vi.fn();
        mount({ onDiscover, onClick });

        pointer('pointerdown');
        act(() => { vi.advanceTimersByTime(MODE_NODE_LONG_PRESS_MS - 1); });
        expect(onDiscover).not.toHaveBeenCalled();

        act(() => { vi.advanceTimersByTime(1); });
        expect(onDiscover).toHaveBeenCalledTimes(1);
        expect(onDiscover).toHaveBeenCalledWith('familiar');

        pointer('pointerup');
        click();
        expect(onClick).not.toHaveBeenCalled();
    });

    it('keeps a short press a plain click', () => {
        const onDiscover = vi.fn();
        const onClick = vi.fn();
        mount({ onDiscover, onClick });

        pointer('pointerdown');
        act(() => { vi.advanceTimersByTime(200); });
        pointer('pointerup');
        act(() => { vi.advanceTimersByTime(1_000); });
        expect(onDiscover).not.toHaveBeenCalled();

        click();
        expect(onClick).toHaveBeenCalledTimes(1);
    });

    it('cancels the long press when the pointer leaves or the press is cancelled', () => {
        const onDiscover = vi.fn();
        mount({ onDiscover, onClick: vi.fn() });

        pointer('pointerdown');
        pointer('pointercancel');
        act(() => { vi.advanceTimersByTime(1_000); });
        expect(onDiscover).not.toHaveBeenCalled();
        act(() => { button().click(); });

        pointer('pointerdown');
        // React 的 onPointerLeave 由 pointerout 合成（jsdom 里没有 PointerEvent 构造器）。
        act(() => { button().dispatchEvent(new MouseEvent('pointerout', { bubbles: true, relatedTarget: document.body })); });
        act(() => { vi.advanceTimersByTime(1_000); });
        expect(onDiscover).not.toHaveBeenCalled();
    });

    it('offers right-click and Shift+Enter as the pointer-free way in', () => {
        const onDiscover = vi.fn();
        mount({ onDiscover, onClick: vi.fn() });

        const menu = contextMenu();
        expect(menu.defaultPrevented).toBe(true);
        expect(onDiscover).toHaveBeenCalledWith('familiar');

        onDiscover.mockClear();
        const shiftEnter = keyDown({ key: 'Enter', shiftKey: true });
        expect(shiftEnter.defaultPrevented).toBe(true);
        expect(onDiscover).toHaveBeenCalledWith('familiar');

        onDiscover.mockClear();
        // 普通 Enter 仍是单击，不该借道打开探索页。
        keyDown({ key: 'Enter' });
        expect(onDiscover).not.toHaveBeenCalled();
    });

    it('is an ordinary button when no discovery callback is given', () => {
        const onClick = vi.fn();
        mount({ onClick });

        pointer('pointerdown');
        act(() => { vi.advanceTimersByTime(1_000); });
        expect(contextMenu().defaultPrevented).toBe(false);
        expect(keyDown({ key: 'Enter', shiftKey: true }).defaultPrevented).toBe(false);

        click();
        expect(onClick).toHaveBeenCalledTimes(1);
    });
});
