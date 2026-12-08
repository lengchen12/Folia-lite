import React from 'react';
import { useTranslation } from 'react-i18next';
import { useShallow } from 'zustand/react/shallow';
import { useDesktopSettingsStore } from '../../../../stores/useDesktopSettingsStore';
import { Group, Row, Toggle, option, type SettingsGroupDef, type SettingsOptionDef } from '../kit';

// src/components/modal/settings/pages/RemoteWindowPage.tsx
// 遥控窗 (desktop app only): the second window the app can open, and what it hides, what it lets the
// pointer through, and whether its sleeve grows over the card.

const REMOTE: SettingsGroupDef = { id: 'remoteControl',
    titleKey: 'options.remoteControlGroup', electronOnly: true };

const O = {
    remoteTaskbarIcon: option(REMOTE, 'hideRemoteControlTaskbarIcon', 'options.hideRemoteControlTaskbarIcon'),
    remoteTitlebar: option(REMOTE, 'hideRemoteControlTitlebar', 'options.hideRemoteControlTitlebar'),
    remoteClickThrough: option(REMOTE, 'remoteControlClickThrough', 'options.remoteControlClickThrough'),
    remoteExpandCover: option(REMOTE, 'remoteControlExpandCover', 'options.remoteControlExpandCover'),
    remoteTextShade: option(REMOTE, 'remoteControlTextShade', 'options.remoteControlTextShade'),
};

export const OPTIONS: SettingsOptionDef[] = Object.values(O);

const RemoteWindowPage: React.FC = () => {
    const { t } = useTranslation();
    const desktop = useDesktopSettingsStore(useShallow(state => ({
        remoteTaskbarIcon: state.hideRemoteControlTaskbarIcon,
        remoteTitlebar: state.hideRemoteControlTitlebar,
        remoteClickThrough: state.remoteControlClickThrough,
        remoteExpandCover: state.remoteControlExpandCover,
        remoteTextShade: state.remoteControlTextShade,
        setRemoteTaskbarIcon: state.handleToggleHideRemoteControlTaskbarIcon,
        setRemoteTitlebar: state.handleToggleHideRemoteControlTitlebar,
        setRemoteClickThrough: state.handleToggleRemoteControlClickThrough,
        setRemoteExpandCover: state.handleToggleRemoteControlExpandCover,
        setRemoteTextShade: state.handleToggleRemoteControlTextShade,
    })));

    return (
        <Group def={REMOTE}>
            <Row option={O.remoteTaskbarIcon}>
                <Toggle checked={desktop.remoteTaskbarIcon} onChange={desktop.setRemoteTaskbarIcon} />
            </Row>
            <Row option={O.remoteTitlebar} hint={t('options.hideRemoteControlTitlebarHint')} note={t('options.hideRemoteControlTitlebarDesc')}>
                <Toggle checked={desktop.remoteTitlebar} onChange={desktop.setRemoteTitlebar} />
            </Row>
            <Row option={O.remoteClickThrough} hint={t('options.remoteControlClickThroughHint')} note={t('options.remoteControlClickThroughDesc')}>
                <Toggle checked={desktop.remoteClickThrough} onChange={desktop.setRemoteClickThrough} />
            </Row>
            <Row option={O.remoteExpandCover} hint={t('options.remoteControlExpandCoverHint')}>
                <Toggle checked={desktop.remoteExpandCover} onChange={desktop.setRemoteExpandCover} />
            </Row>
            {/* Not greyed out: the transparent background is chosen in the remote window itself, so this page cannot tell. */}
            <Row option={O.remoteTextShade} hint={t('options.remoteControlTextShadeHint')}>
                <Toggle checked={desktop.remoteTextShade} onChange={desktop.setRemoteTextShade} />
            </Row>
        </Group>
    );
};

export default RemoteWindowPage;
