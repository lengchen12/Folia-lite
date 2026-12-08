// src/library/suites/bravais/middleBar/MiddleBarRow.tsx
//
// 横板（宽态）：信息条横向时的那一条，宽度由缝给，高度取 --mb-bar-h（默认 380，两格高）。
//
// 同样是四个容器，只是排成一横排：
//   容器 1 封面 + 问候 + 弧线 + 引言（左）｜容器 2 控制盘｜容器 3 导航｜容器 4 搜索 + 设置/更多
//
// 宽度不够时由 CSS 容器查询接手：导航从「一行四个」塌成「两行两列」再塌成「一列」，
// 容器 4 从「胶囊 + 图标」收成「三个图标一列」，封面让位、圆盘缩水——组件不参与算宽度。

import { ICON } from '../../../../components/shared/iconTokens';
import { SeamToggle } from './SeamToggle';
import { GreetingHero } from './GreetingHero';
import { MiddleBarNav } from './MiddleBarNav';
import { RadialDial } from './RadialDial';
import { useModeSelection } from './middleBarStore';
import type { MiddleBarProps } from './middleBarTypes';
// 横条的定位与菜单朝向都在这一份里：换了组件也必须把它引上，否则内容层会收缩成内容宽度。
import '../bravaisSeamRow.css';
import './middleBar.css';

export function MiddleBarRow({ hero, moreDock, nav, activeNav, playing, labels, actions, timerMinutes, seamClear, seamStyle, seamBlur }: MiddleBarProps) {
    const { mode, select } = useModeSelection(actions);

    return (
        <div className="mb-root mb-bar"
            data-mb-clear={seamClear ? 'true' : 'false'}
            data-mb-material={seamStyle}
            data-mb-blur={seamBlur ? 'true' : 'false'}>
            <section className="mb-c mb-c1">
                <GreetingHero hero={hero} variant="bar" />

            </section>

            <section className="mb-c mb-c2">
                <RadialDial
                    mode={mode}
                    playing={playing}
                    labels={labels}
                    size="sm"
                    hideLabels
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

export default MiddleBarRow;
