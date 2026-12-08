import React, { useCallback, useEffect, useRef } from 'react';
import { motion, type MotionProps } from 'framer-motion';
import { useGlassSurface } from '../glass/useGlassSurface';
import type { GlassPresetName } from '../glass/glassMaterial';

// src/components/floating-base/WindowSurface.tsx
//
// 大窗（设置窗、工作窗）共用的壳。它只管三件事：
//   1. 幕布——把背后的页面压暗一层；按下去与抬起都在幕布上才算「点外面」；
//   2. 语义与键盘——role="dialog" / aria-modal，以及把 Esc 上报给窗口自己（窗口各有阶梯，
//      这里不替它决定关哪一层）；
//   3. 材质——用 glass 的 settings-window / work-window 预设，退回时就是普通模糊底。
//
// 它不管动画、焦点陷阱、内容布局：设置窗与工作窗的入场曲线、Tab 循环、键盘层级都不一样，
// 硬塞进来只会变成「基类里全是特例」。动画由调用方传 frameMotion / panelMotion，
// 焦点与键盘都由面板自己接（panelProps）。
//
// 为什么不是 FloatingPanelFrame：那个是「临时居中浮层」（队列/特效/历史），只有一两百像素高、
// 可以被下一块顶掉；大窗是用户要在里面干活的，不该参与「最多开一个」。

export type WindowSurfacePreset = Extract<GlassPresetName, 'settings-window' | 'work-window'>;

// 面板与外壳都是 motion.div，属性因此按 motion 的 props 取，才能把 onAnimationStart 这类
// 帧动画回调一起透传（React 的 HTMLAttributes 与 motion 的签名不同，混用会报错）。
type MotionDivProps = React.ComponentProps<typeof motion.div>;
type DataAttributes = Record<`data-${string}`, unknown>;
export type WindowSurfaceFrameProps = MotionDivProps & DataAttributes;
export type WindowSurfacePanelProps = MotionDivProps & DataAttributes & { inert?: boolean };

export interface WindowSurfaceProps {
    preset: WindowSurfacePreset;
    isDaylight: boolean;
    /** 无障碍名字；不用 aria-labelledby 的窗口（设置有标题、工作窗有 h2）传这个即可。 */
    label?: string;
    /** 'dim' 画出默认幕布；'none' 表示窗口自己已经铺了底色（设置窗就是这样）。 */
    scrim?: 'dim' | 'none';
    zIndex?: number;
    frameClassName?: string;
    panelClassName?: string;
    frameStyle?: React.CSSProperties;
    panelStyle?: React.CSSProperties;
    /** 额外挂在最外层容器上的属性（data-*、onMouseDown 等）。 */
    frameProps?: WindowSurfaceFrameProps;
    /** 额外挂在面板上的属性（aria-labelledby、inert、onKeyDown、data-* 等）。 */
    panelProps?: WindowSurfacePanelProps;
    frameMotion?: MotionProps;
    panelMotion?: MotionProps;
    panelRef?: React.RefObject<HTMLDivElement | null>;
    /**
     * 点幕布（按下与抬起都在幕布上）时调用。不传就完全交给 frameProps 自己的处理，
     * 需要嵌套对话框守卫的设置窗就是这种情况。
     */
    onScrimClick?: () => void;
    /** Esc 上报：由窗口决定阶梯。默认不接管，窗口自己的键盘层负责。 */
    onEscape?: () => void;
    escapeEnabled?: boolean;
    /** 入场/形变期间暂停折射，避免采到正在动的基。 */
    paused?: boolean;
    children: React.ReactNode;
}

const DIM_CLASS_NIGHT = 'bg-[rgba(0,0,0,0.52)]';
const DIM_CLASS_DAY = 'bg-[rgba(24,18,12,0.36)]';

export const WindowSurface: React.FC<WindowSurfaceProps> = ({
    preset,
    isDaylight,
    label,
    scrim = 'dim',
    zIndex = 140,
    frameClassName = '',
    panelClassName = '',
    frameStyle,
    panelStyle,
    frameProps,
    panelProps,
    frameMotion,
    panelMotion,
    panelRef,
    onScrimClick,
    onEscape,
    escapeEnabled = false,
    paused = false,
    children,
}) => {
    const localRef = useRef<HTMLDivElement>(null);
    const targetRef = panelRef ?? localRef;
    const glass = useGlassSurface({ preset, targetRef, daylight: isDaylight, paused });

    // 只有「按在幕布上、也在幕布上抬起」才算点外面：拖滑块时手滑出窗外不该关窗。
    const pressedOutside = useRef(false);
    const handleMouseDown = useCallback((event: React.MouseEvent<HTMLDivElement>) => {
        pressedOutside.current = event.target === event.currentTarget;
        frameProps?.onMouseDown?.(event);
    }, [frameProps]);
    const handleClick = useCallback((event: React.MouseEvent<HTMLDivElement>) => {
        if (onScrimClick && event.target === event.currentTarget && pressedOutside.current) {
            onScrimClick();
        }
        frameProps?.onClick?.(event);
    }, [frameProps, onScrimClick]);

    // Esc 上报：窗口自己接的键盘层优先，这里只在窗口明确要求时接管。
    useEffect(() => {
        if (!escapeEnabled) return undefined;
        const onKeyDown = (event: KeyboardEvent) => {
            if (event.key !== 'Escape' || event.defaultPrevented || event.isComposing) return;
            event.preventDefault();
            event.stopPropagation();
            (onEscape ?? onScrimClick)?.();
        };
        window.addEventListener('keydown', onKeyDown, true);
        return () => window.removeEventListener('keydown', onKeyDown, true);
    }, [escapeEnabled, onEscape, onScrimClick]);

    return (
        <motion.div
            {...frameProps}
            {...frameMotion}
            data-window-surface={preset}
            className={`fixed inset-0 flex ${frameClassName}`}
            style={{ zIndex, ...frameStyle }}
            onMouseDown={handleMouseDown}
            onClick={handleClick}
        >
            {scrim === 'dim' && (
                <motion.div
                    aria-hidden
                    data-glass={glass.on ? 'on' : 'off'}
                    className={`pointer-events-none absolute inset-0 backdrop-blur-xl ${isDaylight ? DIM_CLASS_DAY : DIM_CLASS_NIGHT}`}
                />
            )}
            <motion.div
                {...panelProps}
                {...panelMotion}
                ref={targetRef}
                role="dialog"
                aria-modal="true"
                aria-label={label}
                data-glass={glass.on ? 'on' : 'off'}
                className={`relative ${panelClassName}`}
                // 玻璃开着时它自己的底色（半透明 + 模糊）要盖过类名里的实色底。
                style={{ ...panelStyle, ...(glass.on ? glass.style : null) }}
            >
                {children}
            </motion.div>
        </motion.div>
    );
};

export default WindowSurface;
