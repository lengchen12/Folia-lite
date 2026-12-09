import { useRef, type ReactNode } from 'react';
import { useGlassSurface } from '../../glass/useGlassSurface';
import { useGlassDaylight } from '../../glass/useGlassDaylight';
import './LatticeChromeBar.css';

// src/components/app/lattice/LatticeChromeBar.tsx
//
// 探索墙左上角那一条玻璃：里面放几个 40px 的钮，整条只开一块折射面。
//
// 为什么是"一条"而不是"每个钮一块"：墙的折射预算只有四块（glassBudget），
// 而这一页想开玻璃的有胶囊、工具坞、两个下拉、五颗板块、返回、刷新——七块。
// 按优先级排，Chrome 级（round-button，priority 5）永远排在 overlay 之后，
// 返回 / 刷新就一直拿不到（日志原文：`priority 5, 1600px² stays on the fallback`）。
// 把同一行的钮并到一条底板上，七块变三块，每个钮都在玻璃里，而且边缘是一整条，
// 不再是一排各自圆角的洞——这面墙的按钮本来就是一条线上的东西。
//
// 孩子里的按钮要传 `bare`：它们不能再各开一块，只能把底纹与定位让给这条。

type LatticeChromeBarProps = {
    children: ReactNode;
    /** 一条里再分组时用的附加类（例如把「菜单」那一段和「板块」那一段分开）。 */
    className?: string;
};

export default function LatticeChromeBar({ children, className = '' }: LatticeChromeBarProps) {
    const daylight = useGlassDaylight();
    const barRef = useRef<HTMLDivElement | null>(null);
    const glass = useGlassSurface({ preset: 'overlay-panel', targetRef: barRef, daylight });

    return (
        <div
            ref={barRef}
            className={`lattice-chrome-bar ${className}`.trim()}
            data-glass={glass.on ? 'on' : 'off'}
            data-daylight={daylight ? 'true' : 'false'}
            style={{ ...glass.style, borderRadius: 999 }}
        >
            {glass.defs}
            {children}
        </div>
    );
}
