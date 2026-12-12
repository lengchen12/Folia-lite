import React from 'react';
import { useTranslation } from 'react-i18next';
import { useShallow } from 'zustand/react/shallow';
import { useDesktopSettingsStore } from '../../../../stores/useDesktopSettingsStore';
import { usePlayerChromeSettingsStore } from '../../../../stores/usePlayerChromeSettingsStore';
import { useWindowLayoutStore } from '../../../../stores/useWindowLayoutStore';
import { useSettingsPage } from './settingsPageContext';
import { Group, Row, Toggle, Segmented, option, type SettingsGroupDef, type SettingsOptionDef } from '../kit';

// src/components/modal/settings/pages/DesktopPage.tsx
// 窗口与托盘 (desktop app only): what the window does with its title bar and fullscreen button, and
// what it does with the tray. The wallpaper and the desktop lyric overlay are their own page, and so
// is the Remote Control window: one page, one question.

const WINDOW: SettingsGroupDef = { id: 'windowChrome',
    titleKey: 'options.windowChrome', electronOnly: true };
const TRAY: SettingsGroupDef = { id: 'desktopTrayBehavior',
    titleKey: 'options.desktopTrayBehavior', electronOnly: true };

const O = {
    minimizeToTray: option(TRAY, 'minimizeToTray', 'options.minimizeToTray'),
    closeToTray: option(TRAY, 'closeToTray', 'options.closeToTray'),
    voiceInputPause: option(TRAY, 'voiceInputPause', 'options.voiceInputPause'),
    titlebarSide: option(WINDOW, 'titlebarSide', 'options.titlebarSide'),
    hideFullscreenButton: option(WINDOW, 'hideFullscreenButton', 'options.hideFullscreenButton'),
    nativeMacFullscreen: option(WINDOW, 'useNativeMacFullscreenButton', 'options.useNativeMacFullscreenButton'),
    nativeMacTrafficLights: option(WINDOW, 'useNativeMacTrafficLights', 'options.useNativeMacTrafficLights'),
    transparentBackground: option(WINDOW, 'transparentPlayerBackground', 'options.transparentPlayerBackground'),
    titlebarButtons: option(WINDOW, 'alwaysShowMainWindowTitlebar', 'options.alwaysShowMainWindowTitlebar'),
    rememberWindowSize: option(WINDOW, 'rememberWindowSize', 'options.rememberWindowSize'),
    rememberWindowPosition: option(WINDOW, 'rememberWindowPosition', 'options.rememberWindowPosition'),
    freeWindowLayout: option(WINDOW, 'freeWindowLayout', 'options.freeWindowLayout'),
};

const PLATFORM = typeof window === 'undefined' ? undefined : window.electron?.platform;
const IS_MAC = PLATFORM === 'darwin';
const MAC_ONLY: SettingsOptionDef[] = [O.nativeMacFullscreen, O.nativeMacTrafficLights];

// The search lists the two macOS rows only on macOS.
export const OPTIONS: SettingsOptionDef[] = Object.values(O).filter(row => IS_MAC || !MAC_ONLY.includes(row));

const DesktopPage: React.FC = () => {
    const { t } = useTranslation();
    const desktop = useDesktopSettingsStore(useShallow(state => ({
        minimizeToTray: state.minimizeToTray,
        closeToTray: state.closeToTray,
        voiceInputPause: state.voiceInputPause,
        setMinimizeToTray: state.handleToggleMinimizeToTray,
        setCloseToTray: state.handleToggleCloseToTray,
        setVoiceInputPause: state.handleToggleVoiceInputPause,
    })));
    const chrome = usePlayerChromeSettingsStore(useShallow(state => ({
        titlebarSide: state.titlebarSide,
        setTitlebarSide: state.handleSetTitlebarSide,
        hideFullscreenButton: state.hideFullscreenButton,
        nativeMacFullscreen: state.useNativeMacFullscreenButton,
        trafficLights: state.useNativeMacTrafficLights,
        setHideFullscreenButton: state.handleToggleHideFullscreenButton,
        setNativeMacFullscreen: state.handleToggleNativeMacFullscreenButton,
        setTrafficLights: state.handleToggleNativeMacTrafficLights,
        transparentPlayerBackground: state.transparentPlayerBackground,
        titlebarButtons: state.alwaysShowMainWindowTitlebar,
        setTitlebarButtons: state.handleToggleAlwaysShowMainWindowTitlebar,
    })));
    const { onToggleTransparentPlayerBackground } = useSettingsPage();
    const windowLayout = useWindowLayoutStore(useShallow(state => ({
        freeLayout: state.freeLayout,
        rememberSize: state.rememberSize,
        rememberPosition: state.rememberPosition,
        toggleFreeLayout: state.toggle,
        toggleRememberSize: state.toggleRememberSize,
        toggleRememberPosition: state.toggleRememberPosition,
    })));

    return (
        <>
            <Group def={WINDOW}>
                <Row option={O.titlebarSide} hint={t('options.titlebarSideDesc')}>
                    <Segmented value={chrome.titlebarSide} onChange={chrome.setTitlebarSide}
                        options={[{ value: 'left', label: t('options.titlebarSideLeft') }, { value: 'right', label: t('options.titlebarSideRight') }]} />
                </Row>
                <Row option={O.hideFullscreenButton} hint={t('options.hideFullscreenButtonDesc')}>
                    <Toggle checked={chrome.hideFullscreenButton} onChange={chrome.setHideFullscreenButton} />
                </Row>
                {IS_MAC && (
                    <Row option={O.nativeMacFullscreen} hint={t('options.useNativeMacFullscreenButtonDesc')}>
                        <Toggle checked={chrome.nativeMacFullscreen} onChange={chrome.setNativeMacFullscreen} />
                    </Row>
                )}
                {IS_MAC && (
                    <Row
                        option={O.nativeMacTrafficLights}
                        hint={t('options.useNativeMacTrafficLightsDesc')}
                        note={t('options.useNativeMacTrafficLightsNotice')}
                    >
                        <Toggle checked={chrome.trafficLights} onChange={chrome.setTrafficLights} />
                    </Row>
                )}
                <Row option={O.titlebarButtons} hint={t('options.alwaysShowMainWindowTitlebarDesc')}>
                    <Toggle checked={chrome.titlebarButtons} onChange={chrome.setTitlebarButtons} />
                </Row>
                <Row option={O.transparentBackground} hint={t('options.transparentPlayerBackgroundDesc')}>
                    <Toggle checked={chrome.transparentPlayerBackground} onChange={onToggleTransparentPlayerBackground} />
                </Row>
                {/* How the window is sized: the same question as the title bar above, so the same card. */}
                <Row notice={t('options.windowLayoutNote')} />
                <Row option={O.rememberWindowSize} hint={t('options.rememberWindowSizeDesc')}>
                    <Toggle checked={windowLayout.rememberSize} onChange={windowLayout.toggleRememberSize} />
                </Row>
                <Row option={O.rememberWindowPosition} hint={t('options.rememberWindowPositionDesc')}>
                    <Toggle checked={windowLayout.rememberPosition} onChange={windowLayout.toggleRememberPosition} />
                </Row>
                <Row option={O.freeWindowLayout} hint={t('options.freeWindowLayoutDesc')}>
                    <Toggle checked={windowLayout.freeLayout} onChange={windowLayout.toggleFreeLayout} />
                </Row>
            </Group>

            <Group def={TRAY}>
                <Row option={O.minimizeToTray}>
                    <Toggle checked={desktop.minimizeToTray} onChange={desktop.setMinimizeToTray} />
                </Row>
                <Row option={O.closeToTray} hint={t('options.closeToTrayDesc')}>
                    <Toggle checked={desktop.closeToTray} onChange={desktop.setCloseToTray} />
                </Row>
                <Row option={O.voiceInputPause} hint={t('options.voiceInputPauseDesc')}>
                    <Toggle checked={desktop.voiceInputPause} onChange={desktop.setVoiceInputPause} />
                </Row>
            </Group>
        </>
    );
};

export default DesktopPage;
