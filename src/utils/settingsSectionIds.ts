// src/utils/settingsSectionIds.ts
// The page ids and the old-id aliases, with no React and no icons: both the nav model and the
// settings store need them, and the store must not reach into the component tree.

export type SettingsSectionId =
    | 'appearance'
    | 'player'
    | 'home'
    | 'graphics'
    | 'engine'
    | 'transition'
    | 'behavior'
    | 'taste'
    | 'playlists'
    | 'lyrics'
    | 'app'
    | 'shortcuts'
    | 'wallpaper'
    | 'remote'
    | 'storage'
    | 'backup'
    | 'assets'
    | 'ai'
    | 'developer';

/** Pages that used to exist and where their readers should land now. */
export const LEGACY_SECTION_IDS: Record<string, SettingsSectionId> = {
    interface: 'appearance',
    audio: 'engine',
    playback: 'engine',
    advanced: 'developer',
};

export const SETTINGS_SECTION_IDS: SettingsSectionId[] = [
    'appearance',
    'player',
    'home',
    'graphics',
    'engine',
    'transition',
    'behavior',
    'taste',
    'playlists',
    'lyrics',
    'app',
    'shortcuts',
    'wallpaper',
    'remote',
    'storage',
    'backup',
    'assets',
    'ai',
    'developer',
];

export const isSettingsSectionId = (id: string): id is SettingsSectionId =>
    (SETTINGS_SECTION_IDS as string[]).includes(id);

/** Old ids resolve to their new page; unknown ids resolve to undefined. */
export const resolveSettingsSectionId = (id: string): SettingsSectionId | undefined => {
    if (id in LEGACY_SECTION_IDS) return LEGACY_SECTION_IDS[id];
    return isSettingsSectionId(id) ? id : undefined;
};
