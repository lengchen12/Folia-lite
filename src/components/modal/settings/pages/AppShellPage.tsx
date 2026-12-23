import React from 'react';
import type { SettingsOptionDef } from '../kit';
import DesktopPage, { OPTIONS as DESKTOP_OPTIONS } from './DesktopPage';
import GeneralPage, { OPTIONS as GENERAL_OPTIONS } from './GeneralPage';
import LanRemoteGroup, { OPTIONS as LAN_REMOTE_OPTIONS } from './LanRemoteGroup';

// src/components/modal/settings/pages/AppShellPage.tsx
// The app around the music: language and startup, then the window and the tray. The shortcuts
// have a page of their own next door, and so do the wallpaper, the remote window and the data.

export const OPTIONS: SettingsOptionDef[] = [
    ...GENERAL_OPTIONS,
    ...DESKTOP_OPTIONS,
    ...LAN_REMOTE_OPTIONS,
];

const AppShellPage: React.FC = () => (
    <>
        <GeneralPage />
        <DesktopPage />
        <LanRemoteGroup />
    </>
);

export default AppShellPage;
