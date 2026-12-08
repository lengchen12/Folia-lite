import React from 'react';
import VisualizerSubtitleOverlay from '../../src/components/visualizer/VisualizerSubtitleOverlay';
import { PlayerCapsuleHeightContext } from '../../src/components/floating-player/PlayerBottomBarLayoutContext';
import { DEFAULT_THEME } from '../../src/services/baseThemes';
import { capsuleHeightPx, type PlayerCapsuleState } from '../../src/utils/playerSafeAreas';
import { resolveSubtitleFontSizes } from '../../src/components/visualizer/subtitleFontSizes';
import type { Line, SubtitleOverlayLayout } from '../../src/types';
import type { ProbeDefinition } from './definition';

// dev/probes/playerSubtitleSafeArea.probe.tsx
//
// 播放页字幕的上下安全区：真实字幕层 + 一颗按安全区几何画出来的假胶囊。
// 布局层（PlayerPageLayout）在真机上只发布一颗高度，这里用同一颗数直接喂 context，
// 好在四种窗宽下量「字幕底边 vs 胶囊顶边」「字幕顶边 vs 标题栏」两条契约。
//
// host=off 是预览路径（VisPlayground / Theme Park / OBS）：不给 context，字幕保持原样。

const LINE: Line = {
    startTime: 1,
    endTime: 2,
    fullText: '夜空中最亮的星',
    translation: 'The brightest star in the night sky',
    romanization: 'ye kong zhong zui liang de xing',
    words: [],
};

const NEXT_LINES: Line[] = [
    { startTime: 2, endTime: 3, fullText: '能否听清', translation: 'Can you hear it clearly', words: [] },
    { startTime: 3, endTime: 4, fullText: '那仰望的人', translation: 'The one who looks up', words: [] },
];

const LAYOUTS: SubtitleOverlayLayout[] = ['current', 'current+translation', 'current+romanization+translation', 'current+next+next'];

const CAPSULE_STATES: PlayerCapsuleState[] = ['none', 'rest', 'expanded', 'quick'];

interface ProbeProps {
    capsule?: PlayerCapsuleState;
    host?: 'on' | 'off';
    layout?: SubtitleOverlayLayout;
}

const PlayerSubtitleSafeAreaProbe: React.FC<ProbeProps> = ({ capsule = 'expanded', host = 'on', layout = 'current+romanization+translation' }) => {
    const [state, setState] = React.useState<PlayerCapsuleState>(capsule);
    const [hosted, setHosted] = React.useState(host === 'on');
    const [rows, setRows] = React.useState<SubtitleOverlayLayout>(layout);
    const capsuleHeight = capsuleHeightPx(state);

    const overlay = (
        <VisualizerSubtitleOverlay
            showText
            activeLine={LINE}
            recentCompletedLine={null}
            nextLines={NEXT_LINES}
            theme={DEFAULT_THEME}
            {...resolveSubtitleFontSizes(1)}
            subtitleOverlayLayout={rows}
        />
    );

    return (
        <div className="flex min-h-screen flex-col gap-3 p-4 text-zinc-200" style={{ background: DEFAULT_THEME.backgroundColor }}>
            <div className="flex flex-wrap gap-2 text-xs">
                {CAPSULE_STATES.map(value => (
                    <button
                        key={value}
                        type="button"
                        data-probe-capsule-state={value}
                        className="rounded-lg border border-white/15 bg-white/5 px-3 py-1.5"
                        onClick={() => setState(value)}
                    >
                        {value}
                    </button>
                ))}
                <button
                    type="button"
                    data-probe-host="toggle"
                    className="rounded-lg border border-white/15 bg-white/5 px-3 py-1.5"
                    onClick={() => setHosted(value => !value)}
                >
                    host: {hosted ? 'on' : 'off'}
                </button>
                {LAYOUTS.map(value => (
                    <button
                        key={value}
                        type="button"
                        data-probe-layout={value}
                        className="rounded-lg border border-white/15 bg-white/5 px-3 py-1.5"
                        onClick={() => setRows(value)}
                    >
                        {value}
                    </button>
                ))}
            </div>
            <div
                data-probe-safe-stage
                data-probe-host={hosted ? 'on' : 'off'}
                data-probe-capsule-height={capsuleHeight}
                className="relative flex-1 overflow-hidden rounded-xl border border-white/10"
                style={{ minHeight: '80vh' }}
            >
                {hosted ? (
                    <PlayerCapsuleHeightContext.Provider value={capsuleHeight}>
                        {overlay}
                    </PlayerCapsuleHeightContext.Provider>
                ) : overlay}
                <div
                    data-probe-capsule
                    data-probe-capsule-state={state}
                    className="absolute left-1/2 -translate-x-1/2 rounded-full bg-white/25"
                    style={{ bottom: 32, height: capsuleHeight, width: 'min(512px, 92%)' }}
                />
            </div>
        </div>
    );
};

const definition: ProbeDefinition = {
    id: 'playerSubtitleSafeArea',
    title: '播放页字幕的上下安全区',
    description: '真实字幕层 + 按安全区几何画出来的假胶囊：量字幕底边是否越过胶囊顶边 + 净空、顶边是否越过 96。host=off 是预览路径。',
    Component: PlayerSubtitleSafeAreaProbe,
};

export default definition;
