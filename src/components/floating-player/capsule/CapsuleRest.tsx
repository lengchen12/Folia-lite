// src/components/floating-player/capsule/CapsuleRest.tsx
// 收起态：一条 3px 轨道 + 一颗「封面珠」。
//
// 珠子就是滑钮本身：圆形封面 + 一圈 3px 强调色描边（和已播放段同色，连成一条）。
// 位置跟着 currentTime 的 MotionValue 走（不进 React state，逐帧不重渲染），
// 真正的拖拽/键盘交给铺在下面的 <input type="range">，和 ProgressBar 是同一套办法。
import { useCallback, useEffect, useRef, useState } from 'react';
import { motion, useMotionValueEvent, useTransform } from 'framer-motion';
import type { MotionValue } from 'framer-motion';
import { Music } from 'lucide-react';
import { CAPSULE_BEAD_SIZE_PX, CAPSULE_COVER_LAYOUT_ID } from './capsuleMetrics';
import './capsule.css';

export interface CapsuleRestProps {
    /** 当前播放位置（秒）。必须是 MotionValue：逐帧值不进 React state。 */
    currentTime: MotionValue<number>;
    /** 总时长（秒）。<= 0 时视为不可拖。 */
    duration: number;
    /** 拖动/点击后的落点（秒）。 */
    onSeek: (time: number) => void;
    coverUrl?: string | null;
    disabled?: boolean;
    /** 封面珠上那颗小图加载失败时的兜底。 */
    onCoverError?: () => void;
    /** 与展开态的 48 封面共用，才能看到「长出来」的位移；不传就各自独立挂载。 */
    layoutId?: string;
    onSeekStart?: () => void;
    onSeekEnd?: () => void;
    /** 正在播放：封面珠子绕自己的圆心转。 */
    isPlaying?: boolean;
    /** 点珠子（不是拖）＝播放 / 暂停。 */
    onTogglePlay?: () => void;
    /** 队列里上一首的封面：缩成一颗更小的珠子，顶在轨道左端外面。 */
    prevCoverUrl?: string | null;
    /** 队列里下一首的封面：缩成一颗更小的珠子，顶在轨道右端外面。 */
    nextCoverUrl?: string | null;
    /** 点左边的珠子＝上一首。不传就只当装饰（按钮禁用、退不出热区）。 */
    onPrev?: () => void;
    /** 点右边的珠子＝下一首。 */
    onNext?: () => void;
    prevLabel?: string;
    nextLabel?: string;
    /** 无障碍名称（「播放进度」）。 */
    label: string;
}

const clampRatio = (time: number, duration: number): number => {
    if (!Number.isFinite(duration) || duration <= 0) return 0;
    if (!Number.isFinite(time)) return 0;
    return Math.min(1, Math.max(0, time / duration));
};

export const CapsuleRest: React.FC<CapsuleRestProps> = ({
    currentTime,
    duration,
    onSeek,
    coverUrl,
    disabled = false,
    onCoverError,
    layoutId = CAPSULE_COVER_LAYOUT_ID,
    onSeekStart,
    onSeekEnd,
    isPlaying = false,
    onTogglePlay,
    prevCoverUrl = null,
    nextCoverUrl = null,
    onPrev,
    onNext,
    prevLabel = 'Previous track',
    nextLabel = 'Next track',
    label,
}) => {
    const inputRef = useRef<HTMLInputElement | null>(null);
    const beadRef = useRef<HTMLSpanElement | null>(null);
    const draggingRef = useRef(false);
    /** 这次按下有没有真的拖动过：没动就是「点了一下」，切成播放/暂停。 */
    const beadDraggingRef = useRef(false);
    const beadMovedRef = useRef(false);

    // 两端要放队列邻居的珠子，所以轨道的两端是「顶」在珠子上的：主珠得夹在轨道内部，
    // 否则走到 0% / 100% 时半个球会压住邻居。位置按像素算，比例仍是一条直线。
    const railRef = useRef<HTMLDivElement | null>(null);
    const [railWidth, setRailWidth] = useState(0);
    /** 上一次量到的宽度：ResizeObserver 在拖拽时每帧回调，值没变就别写 state。 */
    const railWidthRef = useRef(0);

    useEffect(() => {
        const rail = railRef.current;
        if (!rail) return;
        const measure = () => {
            const width = rail.getBoundingClientRect().width;
            if (width === railWidthRef.current) return;
            railWidthRef.current = width;
            setRailWidth(width);
        };
        measure();
        const observer = new ResizeObserver(measure);
        observer.observe(rail);
        return () => observer.disconnect();
    }, []);

    const beadHalf = CAPSULE_BEAD_SIZE_PX / 2;
    const beadLeft = useTransform(currentTime, (time) => {
        const ratio = clampRatio(time, duration);
        if (railWidth <= CAPSULE_BEAD_SIZE_PX) return `${ratio * 100}%`;
        return `${beadHalf + (railWidth - CAPSULE_BEAD_SIZE_PX) * ratio}px`;
    });
    const fillScale = useTransform(currentTime, (time) => clampRatio(time, duration));

    // 只在「没在拖」时把位置写回 input，拖动中让指针自己说了算。
    const syncInput = useCallback(
        (time: number) => {
            const input = inputRef.current;
            if (!input || draggingRef.current) return;
            input.value = String(Number.isFinite(time) ? time : 0);
        },
        [],
    );

    useMotionValueEvent(currentTime, 'change', syncInput);

    useEffect(() => {
        syncInput(currentTime.get());
    }, [currentTime, duration, syncInput]);

    const handleInput = useCallback(
        (event: React.SyntheticEvent<HTMLInputElement>) => {
            if (disabled) return;
            const value = Number(event.currentTarget.value);
            // iOS Safari 的 pointerup 早于 input，拖拽标记还是 false，这里补偿一次
            if (!draggingRef.current) onSeek(value);
        },
        [disabled, onSeek],
    );


    /** 屏幕 x → 时间：竹签就是时间轴，所以按比例算。 */
    const seekToClientX = useCallback(
        (clientX: number) => {
            const rail = beadRef.current?.parentElement;
            if (!rail || !(duration > 0)) return;
            const rect = rail.getBoundingClientRect();
            if (rect.width <= 0) return;
            const ratio = Math.min(1, Math.max(0, (clientX - rect.left) / rect.width));
            onSeek(ratio * duration);
        },
        [duration, onSeek],
    );

    const handleBeadDown = useCallback(
        (event: React.PointerEvent<HTMLSpanElement>) => {
            if (disabled || !(duration > 0)) return;
            event.stopPropagation();
            event.preventDefault();
            beadDraggingRef.current = true;
            beadMovedRef.current = false;
            try {
                event.currentTarget.setPointerCapture(event.pointerId);
            } catch {
                // 合成事件没有真实 pointerId 时会抛，忽略
            }
            onSeekStart?.();
            seekToClientX(event.clientX);
        },
        [disabled, duration, onSeekStart, seekToClientX],
    );

    const handleBeadMove = useCallback(
        (event: React.PointerEvent<HTMLSpanElement>) => {
            if (!beadDraggingRef.current) return;
            event.preventDefault();
            beadMovedRef.current = true;
            seekToClientX(event.clientX);
        },
        [seekToClientX],
    );

    const handleBeadUp = useCallback(
        (event: React.PointerEvent<HTMLSpanElement>) => {
            if (!beadDraggingRef.current) return;
            beadDraggingRef.current = false;
            try {
                if (event.currentTarget.hasPointerCapture(event.pointerId)) {
                    event.currentTarget.releasePointerCapture(event.pointerId);
                }
            } catch {
                // 同上
            }
            if (!beadMovedRef.current && !disabled && onTogglePlay) {
                onTogglePlay();
            }
            onSeekEnd?.();
        },
        [disabled, onSeekEnd, onTogglePlay],
    );

    const handlePointerDown = useCallback(
        (event: React.PointerEvent<HTMLInputElement>) => {
            if (disabled) return;
            draggingRef.current = true;
            event.currentTarget.setPointerCapture(event.pointerId);
            onSeekStart?.();
        },
        [disabled, onSeekStart],
    );

    const handlePointerUp = useCallback(
        (event: React.PointerEvent<HTMLInputElement>) => {
            if (disabled) return;
            draggingRef.current = false;
            onSeek(Number(event.currentTarget.value));
            onSeekEnd?.();
        },
        [disabled, onSeek, onSeekEnd],
    );

    const handlePointerCancel = useCallback(() => {
        draggingRef.current = false;
        onSeekEnd?.();
    }, [onSeekEnd]);

    return (
        <div className="capsule__rest">
            <div className="capsule__rail" ref={railRef}>
                <motion.span className="capsule__fill" style={{ scaleX: fillScale }} />
                <motion.span
                    ref={beadRef}
                    layoutId={layoutId}
                    className="capsule__bead"
                    data-empty={coverUrl ? 'false' : 'true'}
                    data-playing={isPlaying ? 'true' : 'false'}
                    style={{ left: beadLeft }}
                    onPointerDown={handleBeadDown}
                    onPointerMove={handleBeadMove}
                    onPointerUp={handleBeadUp}
                    onPointerCancel={handleBeadUp}
                >
                    {coverUrl ? (
                        <img
                            src={coverUrl}
                            alt=""
                            aria-hidden
                            decoding="async"
                            draggable={false}
                            onError={onCoverError}
                        />
                    ) : (
                        <Music size={14} strokeWidth={1.7} />
                    )}
                </motion.span>
            </div>
            {/* 轨道两端「顶」着两颗更小的珠子（队列里的上一首 / 下一首封面）。
                轨道自己两头内缩，珠子坐在轨道外面，所以这里的热区不会抢走轨道的拖拽；
                点它就是切歌，指针事件就地截住，别冒到外面那颗「点胶囊开面板」的 onClick。 */}
            {prevCoverUrl ? (
                <button
                    type="button"
                    className="capsule__peek capsule__peek--prev"
                    aria-label={prevLabel}
                    tabIndex={onPrev ? 0 : -1}
                    disabled={!onPrev}
                    onClick={(event) => {
                        event.stopPropagation();
                        onPrev?.();
                    }}
                >
                    <img src={prevCoverUrl} alt="" decoding="async" draggable={false} />
                </button>
            ) : null}
            {nextCoverUrl ? (
                <button
                    type="button"
                    className="capsule__peek capsule__peek--next"
                    aria-label={nextLabel}
                    tabIndex={onNext ? 0 : -1}
                    disabled={!onNext}
                    onClick={(event) => {
                        event.stopPropagation();
                        onNext?.();
                    }}
                >
                    <img src={nextCoverUrl} alt="" decoding="async" draggable={false} />
                </button>
            ) : null}
            <input
                ref={inputRef}
                className="capsule__range"
                type="range"
                min={0}
                max={duration > 0 ? duration : 1}
                step={0.1}
                defaultValue={0}
                disabled={disabled || !(duration > 0)}
                aria-label={label}
                aria-valuetext={undefined}
                onInput={handleInput}
                onPointerDown={handlePointerDown}
                onPointerUp={handlePointerUp}
                onPointerCancel={handlePointerCancel}
            />
        </div>
    );
};

export default CapsuleRest;
