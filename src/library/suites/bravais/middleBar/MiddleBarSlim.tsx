// src/library/suites/bravais/middleBar/MiddleBarSlim.tsx
//
// 横条最窄的那一档（信息条横向 + 缝收成书脊，高度 52）：一整行，没有封面、没有圆盘。
//   播放 / 四向模式 · 四个导航 · 搜索 设置 更多 · 收起展开
// 和宽条共用同一份 store，所以模式在宽窄之间是同一个人。

import { Pause, Play, type LucideIcon } from 'lucide-react';
import { ICON } from '../../../../components/shared/iconTokens';
import { SeamToggle } from './SeamToggle';
import { MiddleBarNav } from './MiddleBarNav';
import { useModeSelection } from './middleBarStore';
import { useModeNodePress } from '../useModeNodePress';
import type { MiddleBarLabels, MiddleBarMode, MiddleBarProps } from './middleBarTypes';
// 横条的定位与菜单朝向都在这一份里：换了组件也必须把它引上，否则内容层会收缩成内容宽度。
import '../bravaisSeamRow.css';
import './middleBar.css';

// 队列已经挪进导航那一组（目录/歌手/专辑/歌单/队列），细条上只留三个播放模式。
const ORDER: readonly MiddleBarMode[] = ['familiar', 'stranger', 'shuffle'];

const MODE_ICONS: Record<MiddleBarMode, LucideIcon> = {
    familiar: ICON.modeFamiliar,
    queue: ICON.queue,
    stranger: ICON.modeStranger,
    shuffle: ICON.shuffle,
};

export function MiddleBarSlim({ hero, moreDock, nav, activeNav, playing, labels, actions, seamClear, seamStyle, seamBlur }: MiddleBarProps) {
    const { mode, queueOpen, select } = useModeSelection(actions);
    const { pressProps } = useModeNodePress({ onDiscover: actions.onDiscover });
    const playLabel = playing ? labels.pause : labels.play;

    return (
        <div className="mb-root mb-slim"
            data-mb-clear={seamClear ? 'true' : 'false'}
            data-mb-material={seamStyle}
            data-mb-blur={seamBlur ? 'true' : 'false'}>
            {hero.coverUrl
                ? <img className="mb-slim__cover" src={hero.coverUrl} alt="" draggable={false} />
                : null}
            <span className="mb-slim__scrim" aria-hidden="true" />

            <section className="mb-c mb-c1 mb-slim__greet">
                <p className="mb-slim__greet-text">{hero.greeting}</p>
            </section>

            <section className="mb-c mb-slim__lead">
                <button
                    type="button"
                    className="mb-slim__play"
                    onClick={actions.onPlayPause}
                    data-tip={playLabel}
                    aria-label={playLabel}
                >
                    {playing
                        ? <Pause size={14} fill="currentColor" strokeWidth={0} aria-hidden />
                        : <Play size={14} fill="currentColor" strokeWidth={0} aria-hidden />}
                </button>

                {ORDER.map((key) => {
                    const Icon = MODE_ICONS[key];
                    const active = mode === key && !queueOpen;
                    const label = labels.modes[key];
                    return (
                        <button
                            key={key}
                            type="button"
                            className={`mb-slim__mode${active ? ' is-active' : ''}`}
                            {...pressProps(key, () => select(key))}
                            data-tip={label}
                            aria-label={label}
                            aria-pressed={active}
                        >
                            <Icon size={16} strokeWidth={1.7} aria-hidden />
                        </button>
                    );
                })}
            </section>

            <section className="mb-c mb-slim__nav">
                <MiddleBarNav items={nav} active={activeNav} onNavigate={actions.onNavigate}
                    onOpenSmartPlaylists={actions.onOpenSmartPlaylists} />
            </section>

            <section className="mb-c mb-slim__tail">
                <button type="button" className="mb-slim__icon" onClick={actions.onSearch} data-tip={labels.search} aria-label={labels.search}>
                    <ICON.search size={16} strokeWidth={1.7} aria-hidden />
                </button>
                <button type="button" className="mb-slim__icon" onClick={actions.onOpenSettings} data-tip={labels.settings} aria-label={labels.settings}>
                    <ICON.settings size={16} strokeWidth={1.7} aria-hidden />
                </button>
                <button type="button" className="mb-slim__icon" onClick={actions.onOpenMore} data-tip={labels.more} aria-label={labels.more}>
                    <ICON.more size={16} strokeWidth={1.7} aria-hidden />
                </button>
                {moreDock}

                {actions.onCollapse && actions.onExpand ? (
                    <SeamToggle
                        mode="expand"
                        onCollapse={actions.onCollapse}
                        onExpand={actions.onExpand}
                        labels={labels}
                        size={14}
                    />
                ) : null}
            </section>
        </div>
    );
}

// labels 的类型在这里只是给 IDE 提示用：MiddleBarProps 里已经带上了。
export type { MiddleBarLabels };

export default MiddleBarSlim;
