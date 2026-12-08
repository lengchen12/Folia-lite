import { useCallback, useEffect, useMemo, useRef } from 'react';
import type { MouseEvent as ReactMouseEvent, PointerEvent as ReactPointerEvent } from 'react';
import { animate, useMotionValue } from 'framer-motion';
import type { MotionValue } from 'framer-motion';
import { useTransitionBorderCue } from '../../app/overlays/now-playing-toast/useTransitionBorderCue';
import { AUTOMIX_PROGRESS_DONE, resolveAutomixProgress } from './automixProgress';
import {
    COVER_LONG_PRESS_MS,
    COVER_PRESS_SLOP_PX,
    createCoverPressGesture,
} from './coverPress';
import type { CoverPressGesture } from './coverPress';
// src/components/floating-player/chrome/useCapsuleChrome.ts
// 合并后的胶囊要的两件「活数据」：混音进度（逐帧，不进 React state）与封面键的长按。
// 只出值、不画界面：接线在 FloatingPlayerControls 里做。

/**
 * 正在跑的这一次混音的进度，0–1；没有混音时 null。
 *
 * 返回 MotionValue 而不是数字：这条进度每帧都在变，走 state 会把整个播放层重渲染一遍。
 * 封面环和描边各取所需——环用 `useTransform(progress, v => v)`，描边直接喂 uniform。
 */
export const useAutomixProgress = (): MotionValue<number> | null => {
    const cue = useTransitionBorderCue();
    const progress = useMotionValue(AUTOMIX_PROGRESS_DONE);

    useEffect(() => {
        if (!cue) {
            progress.set(0);
            return;
        }

        const { fromRatio, remainingSec } = resolveAutomixProgress(cue.cue.seconds, cue.startAtMs);
        progress.set(fromRatio);

        if (remainingSec <= 0) return;

        // 线性：这条进度就是这次混音的时钟。
        const controls = animate(progress, AUTOMIX_PROGRESS_DONE, { duration: remainingSec, ease: 'linear' });
        return () => controls.stop();
    }, [cue, progress]);

    return cue ? progress : null;
};

export interface CoverPressHandlers {
    onPointerDown: (event: ReactPointerEvent<HTMLElement>) => void;
    onPointerMove: (event: ReactPointerEvent<HTMLElement>) => void;
    onPointerUp: (event: ReactPointerEvent<HTMLElement>) => void;
    onPointerCancel: (event: ReactPointerEvent<HTMLElement>) => void;
    onClick: (event: ReactMouseEvent<HTMLElement>) => void;
}

export interface UseCoverPressOptions {
    onTap?: () => void;
    onLongPress?: () => void;
    longPressMs?: number;
    slopPx?: number;
    disabled?: boolean;
}

/**
 * 封面键：短按播放/暂停，按住 500 ms 开封面页。
 *
 * 打开封面页之后那次 click 必须吞掉——否则一次长按会先展开面板、紧接着被补上的
 * click 顺手暂停一下。键盘回车/空格没有指针事件，走 'passthrough' 分支当普通点击。
 */
export const useCoverPress = ({
    onTap,
    onLongPress,
    longPressMs = COVER_LONG_PRESS_MS,
    slopPx = COVER_PRESS_SLOP_PX,
    disabled = false,
}: UseCoverPressOptions = {}): CoverPressHandlers => {
    // 回调每次渲染都可能是新的，状态机本身只建一次，回调从 ref 里取最新的。
    const callbacksRef = useRef({ onTap, onLongPress });
    callbacksRef.current = { onTap, onLongPress };

    const gestureRef = useRef<CoverPressGesture | null>(null);
    if (!gestureRef.current) {
        gestureRef.current = createCoverPressGesture({
            longPressMs,
            slopPx,
            onTap: () => callbacksRef.current.onTap?.(),
            onLongPress: () => callbacksRef.current.onLongPress?.(),
        });
    }
    const gesture = gestureRef.current;

    const timerRef = useRef<number | null>(null);
    const clearTimer = useCallback(() => {
        if (timerRef.current !== null) {
            window.clearTimeout(timerRef.current);
            timerRef.current = null;
        }
    }, []);

    // 卸载时把还挂着的计时器收掉：它持有着这次手势的回调。
    useEffect(() => clearTimer, [clearTimer]);

    const onPointerDown = useCallback((event: ReactPointerEvent<HTMLElement>) => {
        if (disabled) return;
        clearTimer();
        gesture.down({ x: event.clientX, y: event.clientY }, performance.now());
        event.currentTarget.setPointerCapture(event.pointerId);
        timerRef.current = window.setTimeout(() => {
            timerRef.current = null;
            gesture.elapse(performance.now());
        }, longPressMs);
    }, [clearTimer, disabled, gesture, longPressMs]);

    const onPointerMove = useCallback((event: ReactPointerEvent<HTMLElement>) => {
        if (gesture.move({ x: event.clientX, y: event.clientY })) clearTimer();
    }, [clearTimer, gesture]);

    const onPointerUp = useCallback((event: ReactPointerEvent<HTMLElement>) => {
        clearTimer();
        event.currentTarget.releasePointerCapture(event.pointerId);
        gesture.up(performance.now());
    }, [clearTimer, gesture]);

    const onPointerCancel = useCallback(() => {
        clearTimer();
        gesture.cancel();
    }, [clearTimer, gesture]);

    const onClick = useCallback((event: ReactMouseEvent<HTMLElement>) => {
        const verdict = gesture.takeClick();
        if (verdict === 'tap') return;
        if (verdict === 'swallow') {
            event.preventDefault();
            event.stopPropagation();
            return;
        }
        // 没有指针事件的激活（回车/空格）：照常当一次点击。
        callbacksRef.current.onTap?.();
    }, [gesture]);

    return useMemo(() => ({
        onPointerDown,
        onPointerMove,
        onPointerUp,
        onPointerCancel,
        onClick,
    }), [onClick, onPointerCancel, onPointerDown, onPointerMove, onPointerUp]);
};
