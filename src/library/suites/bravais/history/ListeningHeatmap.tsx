import { useMemo, useRef, useState } from 'react';
import type { CSSProperties, PointerEvent as ReactPointerEvent } from 'react';
import { useTranslation } from 'react-i18next';
import {
    heatmapDayToDate,
    type HistoryHeatCell,
    type HistoryHeatmap,
} from '../../../../services/history/historyHeatmap';

// src/library/suites/bravais/history/ListeningHeatmap.tsx
// 收听热力图：最近 36 周，一列一周、一行一天，周一在最上面。
//
// 只画格子，不画任何坐标：月份标题、星期标签、图例全部去掉（用户 2026-11-21 定稿），
// 读者要的是「哪一段密、哪一段断」的整体质感，具体日期由 tooltip 回答。
//
// 三条硬约束：
// 1) 只建一个 tooltip。悬停走事件委托（一个 `pointermove` 挂在网格上），位置用 ref 直接改
//    `transform`，不 setState —— 鼠标划过 50 个格子不该触发 50 次 React 渲染；
// 2) 格子尺寸按容器宽度算（`--hb-heat-cell` 用 `cqw` 推，36 列正好铺满，不横向滚动）；
// 3) 色阶（levels 1..4）来自海报的封面色变量，所以热力图和右侧卡墙同色系。

type ListeningHeatmapProps = {
    heatmap: HistoryHeatmap;
    locale: string;
    /** 点某一天：交给上层决定去哪儿（现在是打开播放面板的历史页）。 */
    onOpenDay?: (day: number) => void;
    /** 容器底部的「年度盘点」入口；不传就不画这一行。 */
    onOpenYearReview?: () => void;
};

const ListeningHeatmap = ({ heatmap, locale, onOpenDay, onOpenYearReview }: ListeningHeatmapProps) => {
    const { t } = useTranslation();
    const hostRef = useRef<HTMLElement | null>(null);
    const tooltipRef = useRef<HTMLDivElement | null>(null);
    const hoveredDay = useRef<number | null>(null);
    const [hovered, setHovered] = useState<HistoryHeatCell | null>(null);

    const dateFormat = useMemo(
        () => new Intl.DateTimeFormat(locale, { year: 'numeric', month: '2-digit', day: '2-digit', timeZone: 'UTC' }),
        [locale],
    );

    const style = { ['--hb-weeks' as string]: heatmap.weeks } as CSSProperties;

    const cellAt = (day: number): HistoryHeatCell | null => heatmap.cells[day - heatmap.startDay] ?? null;

    // 悬停：位置走 ref，内容只在「换了一格」时才进 state。
    const handlePointerMove = (event: ReactPointerEvent<HTMLDivElement>) => {
        const cell = (event.target as HTMLElement).closest<HTMLElement>('[data-day]');
        const host = hostRef.current;
        if (!cell || !host) return;
        const day = Number(cell.dataset.day);
        const hostRect = host.getBoundingClientRect();
        const tooltip = tooltipRef.current;
        if (tooltip && Number.isFinite(day)) {
            const left = Math.min(event.clientX - hostRect.left + 12, hostRect.width - 168);
            const top = Math.max(0, event.clientY - hostRect.top - 46);
            tooltip.style.transform = `translate(${Math.max(0, left)}px, ${top}px)`;
            tooltip.dataset.visible = 'true';
        }
        if (day === hoveredDay.current) return;
        hoveredDay.current = day;
        setHovered(cellAt(day));
    };

    const handlePointerLeave = () => {
        hoveredDay.current = null;
        setHovered(null);
        if (tooltipRef.current) tooltipRef.current.dataset.visible = 'false';
    };

    const handleClick = (event: ReactPointerEvent<HTMLDivElement>) => {
        if (!onOpenDay) return;
        const cell = (event.target as HTMLElement).closest<HTMLElement>('[data-day]');
        if (!cell) return;
        const day = Number(cell.dataset.day);
        if (Number.isFinite(day)) onOpenDay(day);
    };

    const minutes = hovered ? Math.round(hovered.heardMs / 60000) : 0;

    return (
        <section className="hb-heat" ref={hostRef} style={style}>
            <div
                className="hb-heat__grid"
                role="presentation"
                onPointerMove={handlePointerMove}
                onPointerLeave={handlePointerLeave}
                onClick={handleClick}
            >
                {heatmap.cells.map((cell, index) => (
                    <span
                        key={cell.day}
                        className="hb-heat__cell"
                        data-day={cell.day}
                        data-level={cell.level}
                        data-empty={cell.level === 0 ? 'true' : undefined}
                        style={{ ['--hb-index']: index } as CSSProperties}
                    />
                ))}
            </div>

            <div className="hb-heat__tip" ref={tooltipRef} data-visible="false" role="status">
                {hovered ? (
                    <>
                        <b>{dateFormat.format(heatmapDayToDate(hovered.day))}</b>
                        <span>
                            {hovered.plays > 0
                                ? t('historyBoard.poster.heatTip', { plays: hovered.plays, minutes })
                                : t('historyBoard.poster.heatQuiet')}
                        </span>
                    </>
                ) : null}
            </div>

            {onOpenYearReview ? (
                <button
                    type="button"
                    className="hb-heat__review"
                    data-hb-year-review=""
                    onClick={onOpenYearReview}
                >
                    <span>{t('yearReview.entry')}</span>
                    <span className="hb-heat__review-arrow" aria-hidden="true">›</span>
                </button>
            ) : null}
        </section>
    );
};

export default ListeningHeatmap;
