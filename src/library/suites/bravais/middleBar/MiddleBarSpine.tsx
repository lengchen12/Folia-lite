import type { ReactNode } from 'react';
// src/library/suites/bravais/middleBar/MiddleBarSpine.tsx
//
// 书脊（窄态，64px 宽）。同一套四个容器，但每一个都竖着排：
//   容器 1  封面（整条做底）+ 收起/展开
//   容器 2  播放 + 四向模式
//   容器 3  四个导航（一列，文字竖排）
//   容器 4  搜索 / 设置 / 更多（一列图标）
//
// 与宽版共用同一个 store（middleBarStore.mode），拉宽窗口、圆盘长回来时选中的模式原样跟过去。

import { Pause, Play, type LucideIcon } from 'lucide-react';
import { ICON } from '../../../../components/shared/iconTokens';
import { SeamToggle } from './SeamToggle';
import { MiddleBarNav } from './MiddleBarNav';
import { useModeSelection } from './middleBarStore';
import { useModeNodePress } from '../useModeNodePress';
import type { MiddleBarLabels, MiddleBarMode, MiddleBarNavItem, MiddleBarNavKey } from './middleBarTypes';

/** 与圆盘同序：0° 熟悉、90° 列表、180° 陌生、270° 随机。 */
// 队列已经挪进导航那一组（目录/歌手/专辑/歌单/队列），细条上只留三个播放模式。
const ORDER: readonly MiddleBarMode[] = ['familiar', 'stranger', 'shuffle'];

const MODE_ICONS: Record<MiddleBarMode, LucideIcon> = {
    familiar: ICON.modeFamiliar,
    queue: ICON.queue,
    stranger: ICON.modeStranger,
    shuffle: ICON.shuffle,
};

type MiddleBarSpineProps = {
    /** 「更多」弹层锚点，由接线层注入。 */
    moreDock?: ReactNode;
    heroCover: string | null;
    greeting: string;
    playing: boolean;
    nav: readonly MiddleBarNavItem[];
    activeNav: MiddleBarNavKey | null;
    labels: MiddleBarLabels;
    onTogglePlayback: () => void;
    onOpenQueue: () => void;
    /** 长按 / 右键 / Shift+Enter：模式节点上的第二入口（随机探索页）。 */
    onDiscover?: (mode: MiddleBarMode) => void;
    onNavigate: (key: MiddleBarNavKey) => void;
    onOpenSmartPlaylists?: () => void;
    onSearch: () => void;
    onOpenSettings: () => void;
    onOpenMore: () => void;
    onCollapse?: () => void;
    onExpand?: () => void;
};

export function MiddleBarSpine({
    moreDock,
    heroCover,
    greeting,
    playing,
    nav,
    activeNav,
    labels,
    onTogglePlayback,
    onOpenQueue,
    onDiscover,
    onNavigate,
    onOpenSmartPlaylists,
    onSearch,
    onOpenSettings,
    onOpenMore,
    onCollapse,
    onExpand,
    seamClear = true,
    seamStyle = 'paper',
    seamBlur = false,
}: MiddleBarSpineProps & { seamClear?: boolean; seamStyle?: string; seamBlur?: boolean }) {
    const { mode, queueOpen, select } = useModeSelection({ onOpenQueue });
    const { pressProps } = useModeNodePress({ onDiscover });
    const playLabel = playing ? labels.pause : labels.play;

    return (
        <div className="mb-root mb-spine"
            data-mb-clear={seamClear ? 'true' : 'false'}
            data-mb-material={seamStyle}
            data-mb-blur={seamBlur ? 'true' : 'false'}>
            {heroCover ? <img className="mb-spine__cover" src={heroCover} alt="" draggable={false} /> : null}
            <span className="mb-spine__scrim" aria-hidden="true" />

            <section className="mb-c mb-c1">

                <p className="mb-spine__greet">{greeting}</p>
            </section>

            <section className="mb-c mb-c2">
                <button
                    type="button"
                    className="mb-spine__play"
                    onClick={onTogglePlayback}
                    aria-label={playLabel}
                    title={playLabel}
                >
                    {playing
                        ? <Pause size={16} fill="currentColor" strokeWidth={0} aria-hidden />
                        : <Play size={16} fill="currentColor" strokeWidth={0} aria-hidden />}
                </button>

                {ORDER.map((key) => {
                    const Icon = MODE_ICONS[key];
                    const selected = mode === key && !queueOpen;
                    return (
                        <button
                            key={key}
                            type="button"
                            className={`mb-spine__mode${selected ? ' is-active' : ''}`}
                            {...pressProps(key, () => select(key))}
                            aria-pressed={selected}
                            aria-label={labels.modes[key]}
                            title={labels.modes[key]}
                        >
                            <Icon size={16} strokeWidth={1.7} aria-hidden />
                        </button>
                    );
                })}
            </section>

            <section className="mb-c mb-c3">
                <MiddleBarNav items={nav} active={activeNav} onNavigate={onNavigate}
                    onOpenSmartPlaylists={onOpenSmartPlaylists} />
            </section>

            <section className="mb-c mb-c4">
                <button type="button" className="mb-icon" onClick={onSearch} data-tip={labels.search} aria-label={labels.search}>
                    <ICON.search size={16} strokeWidth={1.7} aria-hidden />
                </button>
                <button type="button" className="mb-icon" onClick={onOpenSettings} data-tip={labels.settings} aria-label={labels.settings}>
                    <ICON.settings size={16} strokeWidth={1.7} aria-hidden />
                </button>
                <button type="button" className="mb-icon" onClick={onOpenMore} data-tip={labels.more} aria-label={labels.more}>
                    <ICON.more size={16} strokeWidth={1.7} aria-hidden />
                </button>
                {moreDock}
                {onCollapse && onExpand ? (
                    <SeamToggle mode="expand" onCollapse={onCollapse} onExpand={onExpand} labels={labels} size={16} />
                ) : null}
            </section>
        </div>
    );
}

export default MiddleBarSpine;
