import type { ReactElement } from 'react';
// src/library/suites/bravais/middleBar/RadialDial.tsx
//
// 圆形控制盘（规格里的「重点」）。纯粹的受控组件：
// - 模式互斥由 store 的单个字段保证，这里只画；
// - 圆心按钮执行的是「当前模式对应的动作」，由调用方解释，这里只报 onPlayPause；
// - 队列节点点两次是「开/关」，所以点击先问 store 的 queueOpen，再决定是切模式还是关面板。
//
// 尺寸只有一个变量 `--mb-dial`，节点半径/圆心直径全部按 340 的 viewBox 等比推：
// 节点落点 r = dial * 118/340，圆心 r = dial * 96/340。
//
// 方位：顶部=熟悉、右侧=陌生、左侧=随机；底部 90° 让给「播放定时」的四个扇区，
// 所以底部没有节点。
//
// `--mb-dial` 不是写死的：下面那个 ResizeObserver 量「装圆盘的那块槽」，
// 取 min(上限, 槽宽, 槽高) 写回变量。所以拖窗口把面板压矮、或信息条变矮时，
// 圆盘会等比缩小，而不是顶着固定的 280 往外溢。写的是布局用的自定义属性，不是业务状态。

import { useEffect, useRef, type CSSProperties } from 'react';
import { Pause, Play, SkipBack, SkipForward } from 'lucide-react';
import { useTransportControls } from '../../../../player/useTransportControls';
import { MODE_DEGREES } from './middleBarStore';
import { useModeNodePress } from '../useModeNodePress';
import { useMemo } from 'react';
import { DialArcGlyph, DialAuraGlyph, DialRingGlyph, DialTimerGlyph, HeartSolid, ShuffleSolid, StrangerSolid, TIMER_STEPS, makeDialAura } from './art';
import type { MiddleBarLabels, MiddleBarMode } from './middleBarTypes';

type RadialDialProps = {
    mode: MiddleBarMode;
    playing: boolean;
    labels: MiddleBarLabels;
    size: 'lg' | 'sm';
    /** 横条里放不下四个标签：只留图标 + tooltip。 */
    hideLabels?: boolean;
    /** 队列节点：调用方决定「已开 → 关」还是「切到队列模式并开」。 */
    onMode: (mode: MiddleBarMode) => void;
    /** 长按 / 右键 / Shift+Enter：同一节点上的第二入口（随机探索页）。 */
    onDiscover?: (mode: MiddleBarMode) => void;
    onPlayPause: () => void;
    /** 两翼的小圆球：上一曲 / 下一曲。传 undefined 表示当前没有可跳的目标。 */
    onPrev?: () => void;
    onNext?: () => void;
    /** 底部四个定时扇区：与设置里的睡眠定时器同一份状态。 */
    timerMinutes: number | null;
    onTimer: (minutes: number) => void;
    /** 队列为空：三个模式没有可播的东西，节点与模式弧都不该点亮。 */
    modesIdle?: boolean;
};

const NODES: ReadonlyArray<{
    mode: Exclude<MiddleBarMode, 'queue'>;
    Icon: (props: { size?: number }) => ReactElement;
}> = [
    { mode: 'familiar', Icon: HeartSolid },
    { mode: 'stranger', Icon: StrangerSolid },
    { mode: 'shuffle', Icon: ShuffleSolid },
];

/** 方位只由这三个方向类决定，坐标全在 CSS 里用 50% ± r 算。 */
const POSITIONS: Record<Exclude<MiddleBarMode, 'queue'>, 'top' | 'right' | 'left'> = {
    familiar: 'top',
    stranger: 'right',
    shuffle: 'left',
};

const MAX_SIZE = { lg: 236, sm: 208 } as const;

export function RadialDial({
    mode,
    playing,
    labels,
    size,
    onMode,
    onDiscover,
    onPlayPause,
    onPrev,
    onNext,
    timerMinutes,
    onTimer,
    modesIdle = false,
}: RadialDialProps) {
    const arcStyle: CSSProperties = { '--mb-deg': `${MODE_DEGREES[mode]}deg` } as CSSProperties;
    // 装饰圆弧只在挂载时随机一次：每次启动长得不一样，但运行期间不重算（逐帧的东西一律不进 React）。
    const aura = useMemo(() => makeDialAura(Math.random), []);
    // 传输控制走 playerCommands 注册表：不在组件里起第二份 player。
    const transport = useTransportControls();
    const { pressProps } = useModeNodePress({ onDiscover });
    const dialRef = useRef<HTMLDivElement | null>(null);

    /**
     * 定时扇区的命中一律走这里，不再依赖 SVG 每个 path 的命中区。
     *
     * 原因：`polar()` 用的是「12 点起、顺时针」的极坐标，而浏览器对 `fill="rgba(0,0,0,0)"`
     * 的环形扇区做命中测试极不稳定（合成的 pointerdown 能进、真实鼠标进不去）。
     * 改成在整层上收一次指针事件、用像素坐标反算角度，几何只有一个来源。
     */
    const handleTimerPointer = (event: React.PointerEvent<HTMLSpanElement>) => {
        const box = event.currentTarget.getBoundingClientRect();
        if (!box.width) return;
        const scale = box.width / 340;
        const dx = event.clientX - box.left - box.width / 2;
        const dy = event.clientY - box.top - box.height / 2;
        const radius = Math.hypot(dx, dy) / scale;
        if (radius < 114 || radius > 174) return; // 只认环带，圆心与外侧装饰不响应
        // polar() = (170 + r·sin, 170 − r·cos)，所以角度用 atan2(dx, −dy)
        let deg = (Math.atan2(dx, -dy) * 180) / Math.PI;
        if (deg < 0) deg += 360;
        if (deg < 135 || deg > 225) return; // 底部 90° 以外不是定时盘
        const span = 90 / TIMER_STEPS.length;
        const index = Math.max(0, Math.min(TIMER_STEPS.length - 1, Math.floor((225 - deg) / span)));
        onTimer(TIMER_STEPS[index]);
    };

    useEffect(() => {
        const dial = dialRef.current;
        const host = dial?.parentElement;
        if (!dial || !host) return;

        const cap = MAX_SIZE[size];
        let last = 0;
        const apply = () => {
            const room = Math.min(host.clientWidth, host.clientHeight);
            const next = Math.round(Math.max(96, Math.min(cap, room || cap)));
            if (next === last) return;
            last = next;
            dial.style.setProperty('--mb-dial', `${next}px`);
            // 圆盘小到放不下文字时只留三角，靠 CSS 读这个标记。
            dial.dataset.compact = next < 150 ? 'true' : 'false';
        };

        apply();
        const observer = new ResizeObserver(apply);
        observer.observe(host);
        return () => observer.disconnect();
    }, [size]);

    return (
        <div ref={dialRef} className={`mb-dial mb-dial--${size}`}
            data-spinning={playing ? 'true' : undefined}
            data-idle={modesIdle ? 'true' : undefined}>
            <span className="mb-dial__disc" aria-hidden="true">
                <svg viewBox="0 0 340 340" className="mb-dial__aura-svg">
                    <DialAuraGlyph arcs={aura} />
                </svg>
            </span>
            <DialRingGlyph />
            <span className="mb-dial__timer-wrap" onPointerDown={handleTimerPointer}>
                <DialTimerGlyph activeMinutes={timerMinutes} onPick={onTimer} labelOf={minutes => `${minutes} 分钟`} />
            </span>
            <span className="mb-dial__arc-wrap" style={arcStyle} aria-hidden="true">
                <DialArcGlyph />
            </span>

            {NODES.map(({ mode: nodeMode, Icon }) => {
                const active = !modesIdle && nodeMode === mode;
                // 定位只靠「圆心 + 半径」：方向类写 left/top = 50% ± r，再用 translate 居中。
                // 不要用 rotate + translateY 去算，那个一旦和别的位移叠加就会整体偏。
                return (
                    <button
                        key={nodeMode}
                        type="button"
                        className={`mb-dial__node mb-dial__node--${POSITIONS[nodeMode]}${active ? ' is-active' : ''}`}
                        {...pressProps(nodeMode, () => onMode(nodeMode))}
                        aria-pressed={active}
                        data-tip={labels.modeHints[nodeMode]}
                    >
                        <span className="mb-dial__icon">
                            <Icon size={size === 'lg' ? 45 : 38} />
                        </span>
                    </button>
                );
            })}

            <button
                type="button"
                className="mb-dial__skip mb-dial__skip--prev"
                onClick={onPrev ?? transport.previous}
                data-tip={labels.prev}
                aria-label={labels.prev}
            >
                <SkipBack size={14} strokeWidth={1.7} fill="currentColor" />
            </button>
            <button
                type="button"
                className="mb-dial__skip mb-dial__skip--next"
                onClick={onNext ?? transport.next}
                data-tip={labels.next}
                aria-label={labels.next}
            >
                <SkipForward size={14} strokeWidth={1.7} fill="currentColor" />
            </button>
            <button
                type="button"
                className="mb-dial__hub"
                onClick={onPlayPause}
                data-tip={playing ? labels.pause : labels.play}
                aria-label={playing ? labels.pause : labels.play}
            >
                <span className="mb-dial__hub-ripple" aria-hidden="true" />
                <span className="mb-dial__hub-glyph">
                    {playing ? (
                        <Pause size={19} strokeWidth={1.7} fill="currentColor" />
                    ) : (
                        <Play size={19} strokeWidth={1.7} fill="currentColor" />
                    )}
                </span>
                <span className="mb-dial__hub-timer">{timerMinutes ? `${timerMinutes}min` : ' '}</span>
            </button>
        </div>
    );
}
