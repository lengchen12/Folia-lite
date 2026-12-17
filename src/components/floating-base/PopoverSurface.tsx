import React, { forwardRef, useImperativeHandle, useRef } from 'react';
import { createPortal } from 'react-dom';
import { useGlassSurface } from '../glass/useGlassSurface';
import type { GlassPresetName } from '../glass/glassMaterial';
import { capsuleGlassClass, capsuleGlassStyle } from '../floating-player/capsuleGlass';

// src/components/floating-base/PopoverSurface.tsx
// 锚在某个控件旁边的临时浮层（音量条、槽位选择器这一类）。
//
// 它接管的只有三件事：材质、层级、定位方式。内容、键盘、拖拽都留给调用方——
// 那些逻辑每个浮层都不一样，硬塞进来就会变成「基类里全是特例」。
//
// 三种定位：
//   - 'attached'：位置由父级决定（比如挂在胶囊兄弟节点上的音量条），这里只画皮，
//     不 portal，否则会丢掉父级的定位上下文；
//   - 'anchored'：自己算位置（fixed + 锚点矩形），portal 到 body；
//   - 'centered'：屏幕居中，portal 到 body。
export type PopoverPlacement = 'attached' | 'anchored' | 'centered';

export interface PopoverAnchor {
    /** 锚点矩形（视口坐标），来自 getBoundingClientRect()。 */
    left: number;
    top: number;
    right: number;
    bottom: number;
    width: number;
    height: number;
}

export interface PopoverSurfaceProps
    extends Omit<React.HTMLAttributes<HTMLDivElement>, 'className' | 'style' | 'children' | 'role'> {
    /** 默认 'attached'：挂在父级布局里，absolute 由调用方的 className 决定。 */
    placement?: PopoverPlacement;
    /** placement='anchored' 时必填。 */
    anchor?: PopoverAnchor | null;
    /** 相对锚点的垂直偏移（px），'anchored' 用。 */
    offset?: number;
    /** 层级；临时浮层统一 140，压过胶囊与右侧面板。 */
    zIndex?: number;
    preset?: GlassPresetName;
    isDaylight?: boolean;
    /** 形变/拖动期间暂停折射（退回普通模糊），和面板的 settling 一样。 */
    paused?: boolean;
    className?: string;
    style?: React.CSSProperties;
    children: React.ReactNode;
    testId?: string;
    role?: string;
    onPointerDownCapture?: React.PointerEventHandler<HTMLDivElement>;
}

export const PopoverSurface = forwardRef<HTMLDivElement, PopoverSurfaceProps>((props, forwardedRef) => {
    const {
        placement = 'attached',
        anchor = null,
        offset = 10,
        zIndex = 140,
        preset = 'overlay-panel',
        isDaylight = false,
        paused = false,
        className = '',
        style,
        children,
        testId,
        role = 'dialog',
        onPointerDownCapture,
        ...rest
    } = props;

    const surfaceRef = useRef<HTMLDivElement | null>(null);
    useImperativeHandle(forwardedRef, () => surfaceRef.current as HTMLDivElement, []);

    // 玻璃本身：开关、能力、预算、尺寸、位移图都在这一个 hook 里；off 时退回旧材质。
    const glass = useGlassSurface({ preset, targetRef: surfaceRef, paused, daylight: isDaylight });
    const materialClass = glass.on ? '' : capsuleGlassClass(isDaylight);
    const materialStyle = { ...glass.style, ...(glass.on ? null : capsuleGlassStyle(isDaylight)) };

    const position: React.CSSProperties =
        placement === 'anchored' && anchor
            ? {
                position: 'fixed',
                left: anchor.left + anchor.width / 2,
                top: anchor.bottom + offset,
                transform: 'translateX(-50%)',
                zIndex,
            }
            : placement === 'centered'
                ? { position: 'fixed', left: '50%', top: '50%', transform: 'translate(-50%, -50%)', zIndex }
                : { zIndex };

    const surface = (
        <div
            ref={surfaceRef}
            role={role}
            data-testid={testId}
            data-glass={glass.on ? 'on' : 'off'}
            data-glass-reason={glass.reason}
            className={`${className} ${materialClass}`.trim()}
            style={{ ...position, ...materialStyle, ...style }}
            onPointerDownCapture={onPointerDownCapture}
            {...rest}
        >
            {glass.defs}
            {children}
        </div>
    );

    return placement === 'attached' ? surface : createPortal(surface, document.body);
});

PopoverSurface.displayName = 'PopoverSurface';
