import React, { useEffect, useMemo, useState } from 'react';
import { Group, Row, Toggle, option, type SettingsGroupDef } from '../../src/components/modal/settings/kit';
import { SettingsKitThemeContext, settingsTokens } from '../../src/components/modal/settings/kit/kitTheme';
import { SettingsAnchorProvider, useSettingsAnchorStore } from '../../src/components/modal/settings/navigation/SettingsAnchorContext';
import { DesktopLyricModeRow } from '../../src/components/modal/settings/pages/desktop/DesktopLyricModeRow';
import { DAYLIGHT_THEME, DEFAULT_THEME } from '../../src/services/baseThemes';
import { kitMotionTokens } from '../../src/components/modal/settings/kit/motion';
import type { ProbeDefinition } from './definition';

// dev/probes/desktopLyricModeRow.probe.tsx
// 设置「桌面」页里「桌面歌词」那一行：真的 DesktopLyricModeRow，放在一张和设置窗口一样的卡片里，
// 前后各一行代表邻居。主进程换成这里的假桥（window.electron 的三个函数）：
// 假桥记着 active / wallpaperActive / supported，并把每次变化推给订阅者，
// 卡片角上那颗按钮代表托盘——按它翻转一次并推送，用来验「设置行跟着托盘走」。
//
// 假桥是**页面级单例**：挂载时 install 一次，卸载时不拆。组件套的 mount 会在 StrictMode 下把
// effect 跑两遍（setup → cleanup → setup），如果每遍都新建一份桥、cleanup 又把 window.electron
// 删掉，先挂载的订阅者就会留在被清空的那份里，托盘的推送永远到不了它。

type ProbeState = 'off' | 'active' | 'wallpaper' | 'unsupported';

interface FakeBridge {
    current: ElectronDesktopLyricModeState;
    listeners: Set<(next: ElectronDesktopLyricModeState) => void>;
    calls: number;
    onState?: (next: ElectronDesktopLyricModeState) => void;
}

const BRIDGE_KEY = '__probeDesktopLyricBridge';

const readState = (probeState: ProbeState): ElectronDesktopLyricModeState => ({
    active: probeState === 'active',
    wallpaperActive: probeState === 'wallpaper',
    supported: probeState !== 'unsupported',
});

interface FakeBridgeHandlers {
    onCalls: (calls: number) => void;
    onState: (next: ElectronDesktopLyricModeState) => void;
}

/** 装一次假桥；已有就沿用（并把初值刷新成这一次要的状态）。 */
const installFakeBridge = (probeState: ProbeState, dev: boolean, handlers: FakeBridgeHandlers): FakeBridge => {
    const host = window as unknown as { [BRIDGE_KEY]?: FakeBridge; electron?: unknown };
    const existing = host[BRIDGE_KEY];
    const bridge: FakeBridge = existing ?? { current: readState(probeState), listeners: new Set(), calls: 0 };
    bridge.current = readState(probeState);
    bridge.calls = 0;
    host[BRIDGE_KEY] = bridge;
    // 镜像给探针自己的 data-probe-* 属性用：这一行发的 set 调用也会走到这里。
    bridge.onState = handlers.onState;

    const publish = (next: ElectronDesktopLyricModeState) => {
        bridge.current = next;
        bridge.onState?.(next);
        for (const listener of bridge.listeners) listener(next);
    };

    host.electron = {
        platform: 'win32',
        isLinuxX11: false,
        getDesktopLyricModeState: () => Promise.resolve(bridge.current),
        setDesktopLyricMode: (enabled: boolean) => {
            bridge.calls += 1;
            handlers.onCalls(bridge.calls);
            if (enabled && bridge.current.wallpaperActive) {
                return Promise.resolve({ applied: false, reason: 'wallpaper', state: bridge.current } as ElectronDesktopLyricModeResult);
            }
            // 开发版主进程会这样拒掉：什么都没变，只说原因。
            if (enabled && dev) {
                return Promise.resolve({ applied: false, reason: 'dev', state: bridge.current } as ElectronDesktopLyricModeResult);
            }
            publish({ ...bridge.current, active: enabled });
            return Promise.resolve({ applied: true, state: bridge.current } as ElectronDesktopLyricModeResult);
        },
        onDesktopLyricModeChanged: (callback: (next: ElectronDesktopLyricModeState) => void) => {
            bridge.listeners.add(callback);
            return () => {
                bridge.listeners.delete(callback);
            };
        },
        // 托盘那一侧：翻转 active 并推送（真实程序里 tray 走 applyDesktopLyricMode 后广播）。
        pushFromTray: () => {
            if (bridge.current.wallpaperActive) return;
            publish({ ...bridge.current, active: !bridge.current.active });
        },
    };

    return bridge;
};

const WINDOW: SettingsGroupDef = { id: 'desktopTrayBehavior', titleKey: 'options.desktopTrayBehavior', electronOnly: true };
const PREV_ROW = option(WINDOW, 'transparentPlayerBackground', 'options.transparentPlayerBackground');
const LYRIC_ROW = option(WINDOW, 'desktopLyricMode', 'options.desktopLyricMode');
const NEXT_ROW = option(WINDOW, 'hideFullscreenButton', 'options.hideFullscreenButton');

interface DesktopLyricModeRowProbeProps {
    state?: ProbeState;
    theme?: 'dark' | 'light';
    width?: number;
    /** 模拟未打包的开发版：主进程拒掉进入，返回 reason: 'dev'。 */
    dev?: boolean;
}

/** 参数既可以从 URL 给，也可以从 mount 的 props 给（组件套走后者）。 */
const DesktopLyricModeRowProbe: React.FC<DesktopLyricModeRowProbeProps> = (props) => {
    const params = useMemo(() => new URLSearchParams(window.location.search), []);
    const initial = props.state ?? (params.get('state') as ProbeState | null) ?? 'off';
    const dev = props.dev ?? params.get('dev') === '1';
    const isDaylight = (props.theme ?? params.get('theme')) === 'light';
    const theme = isDaylight ? DAYLIGHT_THEME : DEFAULT_THEME;
    // Number(null) 是 0，不是 NaN——直接 ?? 兜底会让卡片塌成 padding 宽。
    const widthParam = params.get('width');
    const width = props.width ?? (widthParam === null ? 760 : Number(widthParam) || 760);
    const store = useSettingsAnchorStore();
    const kitTheme = useMemo(() => ({ isDaylight, theme }), [isDaylight, theme]);
    const [ready, setReady] = useState(false);
    const [state, setState] = useState<ElectronDesktopLyricModeState>(readState(initial));
    const [setCalls, setSetCalls] = useState(0);

    useEffect(() => {
        const bridge = installFakeBridge(initial, dev, { onCalls: setSetCalls, onState: setState });
        setState(bridge.current);
        setReady(true);
        // 桥不拆：见文件头的说明。
    }, [initial, dev]);

    return (
        <div
            className={`min-h-screen p-6 ${isDaylight ? 'bg-zinc-200' : 'bg-zinc-950'}`}
            style={{ '--text-primary': theme.primaryColor, '--text-secondary': theme.secondaryColor } as React.CSSProperties}
            data-probe-desktop-lyric-row={ready ? 'ready' : 'booting'}
            data-probe-desktop-lyric-state={state.active ? 'active' : state.wallpaperActive ? 'wallpaper' : 'off'}
            data-probe-set-calls={setCalls}
        >
            <div
                data-probe-window
                className="st-window mx-auto rounded-2xl bg-[var(--st-win)] px-4 pb-6 pt-1 text-[color:var(--st-t1)]"
                style={{ ...settingsTokens(isDaylight, theme), ...kitMotionTokens(false), width, maxWidth: '100%' }}
            >
                <SettingsKitThemeContext.Provider value={kitTheme}>
                    <SettingsAnchorProvider store={store} section="app">
                        <Group def={WINDOW}>
                            <Row option={PREV_ROW} hint="Stand-in for the transparent player background">
                                <Toggle checked={false} onChange={() => {}} />
                            </Row>
                            {ready && <DesktopLyricModeRow option={LYRIC_ROW} />}
                            <Row option={NEXT_ROW}>
                                <Toggle checked={false} onChange={() => {}} />
                            </Row>
                        </Group>
                    </SettingsAnchorProvider>
                </SettingsKitThemeContext.Provider>
                <button
                    type="button"
                    data-probe-tray-toggle
                    className="mx-auto mt-3 block rounded-full px-3 py-1 text-xs"
                    onClick={() => {
                        (window as unknown as { electron?: { pushFromTray?: () => void } }).electron?.pushFromTray?.();
                    }}
                >
                    tray
                </button>
            </div>
        </div>
    );
};

const probe: ProbeDefinition = {
    id: 'desktopLyricModeRow',
    title: '设置·桌面页：桌面歌词',
    description: '四个窗口开关凑成的组合：未开启可点；已开启勾选并禁用；壁纸开着禁用并说明；托盘改了行跟着变。',
    Component: DesktopLyricModeRowProbe,
};

export default probe;
