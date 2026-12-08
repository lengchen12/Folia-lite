// src/library/suites/bravais/useModeNodePress.ts
//
// 模式节点上的「长按」入口（随机探索页）。
//
// 单击的含义不变：仍旧交给 useModePress 去仲裁（点亮 / 再点清空 / 换一支）。
// 这里只补一个第二入口：按住 500ms 打开探索页，并吞掉松手后那一次 click，
// 免得「长按」顺带又抽了一批队列。键盘与右键是同一件事的无指针替代：
//   - 焦点在节点上时 Shift+Enter（普通 Enter 仍是单击）；
//   - 右键 / 长按菜单键。
//
// 不重写交互框架：hook 只返回一组要摊在按钮上的 handler，组件照旧画自己的按钮。

import { useCallback, useEffect, useRef } from 'react';
import type { KeyboardEvent as ReactKeyboardEvent, MouseEvent as ReactMouseEvent, PointerEvent as ReactPointerEvent } from 'react';
import type { MiddleBarMode } from './middleBar/middleBarTypes';

/** 长按判定：与计划里定的 500ms 一致。 */
export const MODE_NODE_LONG_PRESS_MS = 500;

export type ModeNodeHandlers = {
    onClick: (event: ReactMouseEvent<HTMLButtonElement>) => void;
    onPointerDown: (event: ReactPointerEvent<HTMLButtonElement>) => void;
    onPointerUp: () => void;
    onPointerCancel: () => void;
    onPointerLeave: () => void;
    onContextMenu: (event: ReactMouseEvent<HTMLButtonElement>) => void;
    onKeyDown: (event: ReactKeyboardEvent<HTMLButtonElement>) => void;
};

type ModeNodePressOptions = {
    /** 长按 / 右键 / Shift+Enter 命中后调用；不传时节点只是一个普通单击按钮。 */
    onDiscover?: (mode: MiddleBarMode) => void;
};

export function useModeNodePress({ onDiscover }: ModeNodePressOptions): {
    pressProps: (mode: MiddleBarMode, onClick: () => void) => ModeNodeHandlers;
} {
    const timerRef = useRef<number | null>(null);
    // 长按已经触发：紧跟其后的 pointerup → click 要当作没发生。
    // 每次 pointerdown 先清掉，所以右键留下的旧标记不会吞掉下一次正常点击。
    const firedRef = useRef(false);

    const clearTimer = useCallback(() => {
        if (timerRef.current !== null) {
            window.clearTimeout(timerRef.current);
            timerRef.current = null;
        }
    }, []);

    useEffect(() => clearTimer, [clearTimer]);

    const fireDiscover = useCallback((mode: MiddleBarMode) => {
        firedRef.current = true;
        onDiscover?.(mode);
    }, [onDiscover]);

    const pressProps = useCallback((mode: MiddleBarMode, onClick: () => void): ModeNodeHandlers => ({
        onClick: () => {
            if (firedRef.current) {
                firedRef.current = false;
                return;
            }
            onClick();
        },
        onPointerDown: event => {
            if (!onDiscover || event.button !== 0) return;
            clearTimer();
            firedRef.current = false;
            timerRef.current = window.setTimeout(() => {
                timerRef.current = null;
                fireDiscover(mode);
            }, MODE_NODE_LONG_PRESS_MS);
        },
        onPointerUp: clearTimer,
        onPointerCancel: clearTimer,
        onPointerLeave: clearTimer,
        onContextMenu: event => {
            if (!onDiscover) return;
            // 右键是长按的指针替代；不产生 click，所以标记留给下一次 pointerdown 清。
            event.preventDefault();
            clearTimer();
            fireDiscover(mode);
        },
        onKeyDown: event => {
            if (!onDiscover) return;
            if (event.key !== 'Enter' || !event.shiftKey) return;
            // 键盘替代。preventDefault 挡掉浏览器随后合成的 click，单击语义不受影响。
            event.preventDefault();
            clearTimer();
            fireDiscover(mode);
        },
    }), [clearTimer, fireDiscover, onDiscover]);

    return { pressProps };
}
