import React from 'react';
import type { CSSProperties } from 'react';
import { useTranslation } from 'react-i18next';
import { FloatingPanelFrame, FloatingPanelHeader } from '../floating-base/FloatingPanelFrame';
import { SettingsKitThemeContext, settingsTokens } from '../modal/settings/kit/kitTheme';
import LanRemoteGroup from '../modal/settings/pages/LanRemoteGroup';
import { useLanRemotePanelStore } from '../../stores/useLanRemotePanelStore';
import type { Theme } from '../../types';
import './lanRemotePanel.css';

// src/components/lan-remote/LanRemotePanel.tsx
// 标题栏右上角手机入口的专用玻璃面板：内容直接复用设置页的 LanRemoteGroup，
// 但壳是 FloatingPanelFrame，玻璃、居中、Esc、点幕布关闭都由它提供。

type LanRemotePanelProps = {
    isDaylight: boolean;
    theme?: Theme;
};

const FALLBACK_PRIMARY = { light: '#18181b', dark: '#f4f4f5' };

const LanRemotePanel: React.FC<LanRemotePanelProps> = ({ isDaylight, theme }) => {
    const { t } = useTranslation();
    const open = useLanRemotePanelStore(state => state.open);
    const close = useLanRemotePanelStore(state => state.closeLanRemotePanel);
    const title = t('options.lanRemoteTitle');
    const kitTheme = React.useMemo(() => ({ isDaylight, theme }), [isDaylight, theme]);
    const style = React.useMemo<CSSProperties>(() => ({
        '--text-primary': theme?.primaryColor ?? (isDaylight ? FALLBACK_PRIMARY.light : FALLBACK_PRIMARY.dark),
        ...settingsTokens(isDaylight, theme),
        // 玻璃面板上不能落实色卡片：用面板自身在玻璃上的 fill。
        '--st-card': 'var(--st-fill)',
    } as CSSProperties), [isDaylight, theme]);

    return (
        <FloatingPanelFrame
            id="lan-remote"
            open={open}
            onClose={close}
            isDaylight={isDaylight}
            label={title}
            testId="lan-remote-panel"
            scrim="none"
            className="lan-remote-panel w-[560px] max-w-[92vw] h-[620px] max-h-[82vh]"
        >
            <div className="st-window flex h-full min-h-0 flex-col gap-1.5 p-2.5" style={style} data-lan-remote-surface="">
                <FloatingPanelHeader
                    title={title}
                    onClose={close}
                    closeLabel={t('ui.close')}
                />
                <SettingsKitThemeContext.Provider value={kitTheme}>
                    <div className="min-h-0 flex-1 overflow-y-auto px-0.5 pb-0.5">
                        <LanRemoteGroup bare compact />
                    </div>
                </SettingsKitThemeContext.Provider>
            </div>
        </FloatingPanelFrame>
    );
};

export default LanRemotePanel;
