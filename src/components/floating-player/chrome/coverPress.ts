// src/components/floating-player/chrome/coverPress.ts

/** 按住多久算长按。和播放键一致：500 ms 之内抬起就是一次普通点击。 */
export const COVER_LONG_PRESS_MS = 500;

/** 手指/鼠标移动超过这个距离就不再算「按着」，改判成拖拽。 */
export const COVER_PRESS_SLOP_PX = 6;

export type CoverPressPhase = 'idle' | 'pending' | 'released' | 'long-pressed' | 'cancelled';

/** 一次 click 该怎么处理：算点击、吞掉（长按之后浏览器还会补一次）、还是不管。 */
export type CoverPressClickVerdict = 'tap' | 'swallow' | 'passthrough';

export interface CoverPressPoint {
    x: number;
    y: number;
}

export interface CoverPressCallbacks {
    onTap?: () => void;
    onLongPress?: () => void;
}

export interface CoverPressOptions extends CoverPressCallbacks {
    longPressMs?: number;
    slopPx?: number;
}

export interface CoverPressGesture {
    readonly phase: CoverPressPhase;
    /** 指针按下。已经按着时重复的 down 会被忽略（触屏会补发一次）。 */
    down: (point: CoverPressPoint, at: number) => void;
    /** 指针移动。返回 true 表示这次手势已经作废（当成拖拽）。 */
    move: (point: CoverPressPoint) => boolean;
    /** 时间走到了。返回 true 表示刚刚触发长按。 */
    elapse: (at: number) => boolean;
    /** 指针抬起。到点才抬也算长按（计时器被节流的那一帧）。 */
    up: (at: number) => void;
    /** 手势被打断（pointercancel、窗口失焦）。 */
    cancel: () => void;
    /** 收到 click 时问一句该怎么办；返回 'tap' 时 onTap 已经调用过了。 */
    takeClick: () => CoverPressClickVerdict;
}

/**
 * 封面键的两个动作：短按播放/暂停、长按开封面页。
 *
 * 时间由调用方传进来（不读 `Date.now`），所以这里是一条能直接断言的状态机；
 * 「长按之后浏览器还会补一次 click，得把它吞掉」这件事也归它管——不然一次长按会
 * 先开封面页、再被那次 click 顺手暂停一下。
 */
export const createCoverPressGesture = ({
    longPressMs = COVER_LONG_PRESS_MS,
    slopPx = COVER_PRESS_SLOP_PX,
    onTap,
    onLongPress,
}: CoverPressOptions = {}): CoverPressGesture => {
    let phase: CoverPressPhase = 'idle';
    let origin: CoverPressPoint | null = null;
    let startedAt = 0;

    const settle = () => {
        origin = null;
    };

    const fireLongPress = () => {
        phase = 'long-pressed';
        settle();
        onLongPress?.();
    };

    return {
        get phase() {
            return phase;
        },
        down(point, at) {
            if (phase === 'pending') return;
            phase = 'pending';
            origin = point;
            startedAt = at;
        },
        move(point) {
            if (phase !== 'pending' || !origin) return false;

            const dx = Math.abs(point.x - origin.x);
            const dy = Math.abs(point.y - origin.y);
            if (dx <= slopPx && dy <= slopPx) return false;

            phase = 'cancelled';
            settle();
            return true;
        },
        elapse(at) {
            if (phase !== 'pending') return false;
            if (at - startedAt < longPressMs) return false;
            fireLongPress();
            return true;
        },
        up(at) {
            if (phase === 'pending') {
                // 计时器可能被后台节流，所以抬手的这一刻也判一次到点。
                if (at - startedAt >= longPressMs) {
                    fireLongPress();
                    return;
                }
                phase = 'released';
                settle();
                return;
            }
            // 长按已经报过、或者手势已经作废：什么都不用做，等 click 来问。
        },
        cancel() {
            if (phase === 'pending' || phase === 'released') {
                phase = 'cancelled';
            }
            settle();
        },
        takeClick() {
            if (phase === 'released') {
                phase = 'idle';
                onTap?.();
                return 'tap';
            }
            if (phase === 'long-pressed') {
                phase = 'idle';
                return 'swallow';
            }
            return 'passthrough';
        },
    };
};
