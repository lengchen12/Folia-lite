// src/library/suites/bravais/middleBar/MiddleBarPanel.tsx
//
// 竖版中间控制栏（宽态）：380 × 900，宽度由 seam 给，内部按 100% 走。
//
// 结构是四个容器，不是一条流水：
//   容器 1  问候 + 分割线 + 一言 + 封面 + 遮罩 + 收起/展开
//   容器 2  控制盘（四向模式 + 圆心播放）
//   容器 3  四个导航（流式：一行四个 / 两行两列 / 一列四个）
//   容器 4  搜索（胶囊）+ 设置 / 更多（只留图标）
//
// 这个文件只管排版：状态在 middleBarStore，业务动作全部往 actions 里交。

import { useEffect, useRef } from 'react';
import { ICON } from '../../../../components/shared/iconTokens';
import { SeamToggle } from './SeamToggle';
import { GreetingHero } from './GreetingHero';
import { MiddleBarNav } from './MiddleBarNav';
import { RadialDial } from './RadialDial';
import { useModeSelection } from './middleBarStore';
import type { MiddleBarProps } from './middleBarTypes';
import './middleBar.css';

/** 高度分档：够高用整套，矮一档收 hero 藏引文，再矮一档只留问候语。 */
function densityFor(height: number) {
    if (height < 700) return 'mini';
    if (height < 820) return 'compact';
    return 'full';
}

export function MiddleBarPanel({ hero, moreDock, nav, activeNav, playing, labels, actions, timerMinutes, seamClear, seamStyle, seamBlur }: MiddleBarProps) {
    const { mode, select } = useModeSelection(actions);
    const rootRef = useRef<HTMLDivElement | null>(null);

    // 量自己的高度写档位（拖窗口时实时生效）：只写 data 属性，不碰业务状态。
    useEffect(() => {
        const el = rootRef.current;
        if (!el) return;
        let last = '';
        const apply = () => {
            const next = densityFor(el.clientHeight);
            if (next === last) return;
            last = next;
            el.setAttribute('data-mb-density', next);
        };
        apply();
        const observer = new ResizeObserver(apply);
        observer.observe(el);
        return () => observer.disconnect();
    }, []);

    return (
        <div ref={rootRef} className="mb-root mb-panel"
            data-mb-clear={seamClear ? 'true' : 'false'}
            data-mb-material={seamStyle}
            data-mb-blur={seamBlur ? 'true' : 'false'}>
            <section className="mb-c mb-c1">
                <GreetingHero hero={hero} variant="panel" />
            </section>

            <section className="mb-c mb-c2">
                <RadialDial
                    mode={mode}
                    playing={playing}
                    labels={labels}
                    size="lg"
                    onMode={select}
                    onDiscover={actions.onDiscover}
                    onPlayPause={actions.onPlayPause}
                    onPrev={actions.onPrev}
                    onNext={actions.onNext}
                    timerMinutes={timerMinutes}
                    onTimer={actions.onTimer}
                />
            </section>

            <section className="mb-c mb-c3">
                <MiddleBarNav items={nav} active={activeNav} onNavigate={actions.onNavigate}
                    onOpenSmartPlaylists={actions.onOpenSmartPlaylists} />
            </section>

            <section className="mb-c mb-c4">
                <button
                    type="button"
                    className="mb-search"
                    onClick={actions.onSearch}
                    data-tip={labels.search}
                    aria-label={labels.search}
                >
                    <ICON.search size={16} strokeWidth={1.7} aria-hidden />
                    <span className="mb-search__label">{labels.search}</span>
                </button>

                <div className="mb-c4__icons">
                    <button
                        type="button"
                        className="mb-icon"
                        onClick={actions.onOpenSettings}
                        data-tip={labels.settings}
                        aria-label={labels.settings}
                    >
                        <ICON.settings size={16} strokeWidth={1.7} aria-hidden />
                    </button>
                    <button
                        type="button"
                        className="mb-icon"
                        onClick={actions.onOpenMore}
                        data-tip={labels.more}
                        aria-label={labels.more}
                    >
                        <ICON.more size={16} strokeWidth={1.7} aria-hidden />
                    </button>
                    {moreDock}
                    <SeamToggle
                        mode="collapse"
                        onCollapse={actions.onCollapse}
                        onExpand={actions.onExpand}
                        labels={labels}
                        size={16}
                    />
                </div>

            </section>
        </div>
    );
}
