import React, { useCallback, useEffect, useRef } from 'react';
import { useGlassSurface } from '../glass/useGlassSurface';
import { useFloatingLayerStore } from '../../stores/useFloatingLayerStore';
import type { FloatingLayerId } from '../../stores/useFloatingLayerStore';
import { useFloatingPanelHost } from './useFloatingPanelHost';
import './floatingPanelFrame.css';

// src/components/floating-base/FloatingPanelFrame.tsx
//
// 临时浮层的「基类」：位置（居中）、幕布、玻璃、Esc 关闭、点幕布关闭这些一律由它提供，
// 面板只负责里面的内容。配合 useFloatingPanelHost 使用，就同时拿到「最多开一个」的语义。
//
// 为什么 Esc 放在这里而不是 host：只有容器知道「这一层是不是最上面」，
// 也只有容器能保证 stopPropagation 之后不会连带关掉下面的东西。
type Props = {
    id: FloatingLayerId;
    open: boolean;
    onClose: () => void;
    isDaylight: boolean;
    /** 用于 dialog 的无障碍名字；不传就只标 role，不出名字。 */
    label?: string;
    /** 宽度、内边距、圆角这些「这一层长什么样」仍归面板自己，基类不硬编码。 */
    className?: string;
    /** 幕布强度：面板自带底色时可关掉，免得两层压得太黑。 */
    scrim?: 'dim' | 'none';
    /** 玻璃预设：默认 overlay-panel（≤900px 宽）；比它更宽的工作面板传 work-window。 */
    glassPreset?: 'overlay-panel' | 'work-window';
    testId?: string;
    children: React.ReactNode;
};

export const FloatingPanelFrame: React.FC<Props> = ({
    id,
    open,
    onClose,
    isDaylight,
    label,
    className,
    scrim = 'dim',
    glassPreset = 'overlay-panel',
    testId,
    children,
}) => {
    const panelRef = useRef<HTMLElement>(null);
    // 玻璃从第一帧就画。原先这里有一段「进出场 420 ms 内先别画玻璃」的闸门，
    // 但这一层的进出场没有任何位移/缩放动画（`.fpf` 只有 translate 居中），
    // 采样基准是稳的，闸门只会造成「先闪一块普通底色，再切成玻璃」。
    const isActive = useFloatingLayerStore(state => state.active === id);
    const glass = useGlassSurface({ preset: glassPreset, targetRef: panelRef, daylight: isDaylight });
    useFloatingPanelHost({ id, open, onClose });

    const onCloseRef = useRef(onClose);
    onCloseRef.current = onClose;

    const handleKeyDown = useCallback((event: KeyboardEvent) => {
        if (event.key !== 'Escape' || event.defaultPrevented) return;
        if (!isActive) return;
        event.preventDefault();
        event.stopPropagation();
        onCloseRef.current();
    }, [isActive]);

    useEffect(() => {
        if (!open) return undefined;
        window.addEventListener('keydown', handleKeyDown, true);
        return () => window.removeEventListener('keydown', handleKeyDown, true);
    }, [open, handleKeyDown]);

    if (!open) return null;

    return (
        <>
            {scrim === 'dim' && (
                <div
                    className="fpf__scrim"
                    data-glass={glass.on ? 'on' : 'off'}
                    onClick={onClose}
                    aria-hidden="true"
                />
            )}
            <section
                ref={panelRef}
                className={className ? `fpf ${className}` : 'fpf'}
                data-fpf-id={id}
                data-fpf-scrim={scrim}
                data-daylight={isDaylight ? 'true' : 'false'}
                data-glass={glass.on ? 'on' : 'off'}
                style={glass.style}
                role="dialog"
                aria-modal="true"
                aria-label={label}
                data-testid={testId}
            >
                {glass.defs}
                {children}
            </section>
        </>
    );
};

/** 浮层里的标题行，让各面板的 header 长得一样。 */
export const FloatingPanelHeader: React.FC<{
    title: React.ReactNode;
    subtitle?: React.ReactNode;
    onClose: () => void;
    closeLabel: string;
}> = ({ title, subtitle, onClose, closeLabel }) => (
    <header className="fpf__head">
        <div className="fpf__titles">
            <h2 className="fpf__title">{title}</h2>
            {subtitle !== undefined && subtitle !== null && <p className="fpf__summary">{subtitle}</p>}
        </div>
        <button type="button" className="fpf__close" onClick={onClose} aria-label={closeLabel} title={closeLabel}>
            <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden="true">
                <path d="M18 6 6 18M6 6l12 12" />
            </svg>
        </button>
    </header>
);

/** 临时浮层的统一名字：S2 的三种容器里，这是 overlay 那一支。 */
export const OverlaySurface = FloatingPanelFrame;
export type OverlaySurfaceProps = Props;
