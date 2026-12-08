import type React from 'react';
import type { SettingsOptionDef } from '../kit';
import type { SettingsSectionId } from '../navigation/settingsNavModel';
import * as assets from './AssetsPage';
import * as ai from './AiPage';
import * as backup from './BackupPage';
import * as app from './AppShellPage';
import * as shortcuts from './ShortcutsPage';
import * as appearance from './AppearancePage';
import * as developer from './DeveloperPage';
import * as graphics from './GraphicsPage';
import * as home from './HomePage';
import * as lyrics from './LyricsPage';
import * as behavior from './PlaybackBehaviorPage';
import * as engine from './PlaybackEnginePage';
import * as player from './PlayerPage';
import * as remote from './RemoteWindowPage';
import * as storage from './StoragePage';
import * as taste from './TastePage';
import * as playlists from './PlaylistsPage';
import * as transition from './TransitionPage';
import * as wallpaper from './WallpaperPage';

// src/components/modal/settings/pages/index.ts
// The page of every settings category. A category in settingsNavModel without an entry here does
// not compile.

type PageModule = { default: React.FC; OPTIONS: readonly SettingsOptionDef[] };

/** Each category's page file. Its component and its options are read from the one file, so the two cannot be paired wrongly. */
const PAGE_MODULES: Record<SettingsSectionId, PageModule> = {
    appearance,
    player,
    home,
    graphics,
    engine,
    transition,
    behavior,
    taste,
    playlists,
    lyrics,
    app,
    shortcuts,
    wallpaper,
    remote,
    storage,
    backup,
    assets,
    ai,
    developer,
};

const fromPages = <T>(read: (page: PageModule) => T) => (
    Object.fromEntries(Object.entries(PAGE_MODULES).map(([section, page]) => [section, read(page)])) as Record<SettingsSectionId, T>
);

/** What the dialog draws for a category. */
export const SETTINGS_PAGES: Record<SettingsSectionId, React.FC> = fromPages(page => page.default);

/** The options each page declares, which is what the settings search can find on it. */
export const SETTINGS_PAGE_OPTIONS: Record<SettingsSectionId, readonly SettingsOptionDef[]> = fromPages(page => page.OPTIONS);
