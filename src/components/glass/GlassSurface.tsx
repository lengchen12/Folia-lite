import { useRef, type CSSProperties, type ReactNode } from 'react';
import { useGlassSurface } from './useGlassSurface';
import type { GlassPresetName } from './glassMaterial';

export interface GlassSurfaceProps {
    preset: GlassPresetName;
    children?: ReactNode;
    className?: string;
    style?: CSSProperties;
    paused?: boolean;
    daylight?: boolean;
    id?: string;
}

/** 通用玻璃容器：自己量自己、自己挂 defs、自己决定开还是回退。 */
export function GlassSurface({ preset, children, className, style, paused, daylight, id }: GlassSurfaceProps) {
    const ref = useRef<HTMLDivElement>(null);
    const glass = useGlassSurface({ preset, targetRef: ref, paused, daylight });
    return (
        <div
            ref={ref}
            id={id}
            className={className}
            style={{ ...style, ...glass.style }}
            data-glass={glass.on ? 'on' : 'off'}
            data-glass-reason={glass.reason}
        >
            {glass.defs}
            {children}
        </div>
    );
}
