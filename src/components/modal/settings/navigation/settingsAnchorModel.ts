import type { SettingsSubviewId } from '../../../../stores/useSettingsModalStore';

// src/components/modal/settings/navigation/settingsAnchorModel.ts
// The places inside the settings that other code names: commands and links open the
// dialog on one of these. Each entry says which category's page the place is on, which a caller has
// to know before that page exists. The id itself is carried by a group or a row of the page:
// settingsAnchorCoverage.test.ts holds this table against the options the pages declare. The
// settings search finds a place by that group or row, under the page's name for it, and leaves it
// out where the page does not draw it (kit/options.ts); the table says nothing about either.

export const SETTINGS_ANCHOR_DEFINITIONS = {
    // pages/AppearancePage
    lyricsRenderer: { section: 'lyrics' },
    themePresets: { section: 'appearance' },
    electronSettings: { section: 'ai' },

    // pages/PlayerPage
    playbackEntryView: { section: 'player' },
    latticeSettings: { section: 'player' },
    bottomUiSettings: { section: 'player' },
    videoLayer: { section: 'player' },

    // pages/HomePage; the library UI is drawn only where there is more than one to choose from, and
    // the Bravais group only while bravais is the one in effect.
    // The card wall page is one card; its rows are landed on by option id.
    libraryWall: { section: 'home' },
    librarySuiteChoice: { section: 'home' },
    rememberHomeCardPosition: { section: 'home' },
    gridViewFullBleedCover: { section: 'home' },

    // pages/LyricsPage; the lyric animation moved here with its two rows.
    localLyricFormatOrder: { section: 'lyrics' },
    subtitleSettings: { section: 'lyrics' },

    // pages/PlaybackPage: the taste model and the board's window share 收听偏好.
    tasteSettings: { section: 'taste' },
    historyWindowDays: { section: 'taste' },

    // pages/PlaybackPage and pages/LyricsPage
    queueSettings: { section: 'behavior' },
    transitionSettings: { section: 'behavior' },
    replayGainSettings: { section: 'engine' },
    audioOutputSettings: { section: 'engine' },
    lyrics: { section: 'lyrics' },

    // pages/hifi/ on pages/PlaybackPage (desktop app only); the mpv output group only while mpv is the engine.
    hifiEngine: { section: 'engine' },
    hifiOutput: { section: 'engine' },

    // pages/GeneralPage, and the pinned commands on pages/ShortcutsPage
    languageSettings: { section: 'app' },
    // pages/AssetsPage: the path of a program the user installed (MusicTag), next to mpv.
    assetsSettings: { section: 'assets' },
    pinnedCommands: { section: 'shortcuts' },

    // pages/GeneralPage (start-up and window)

    // pages/ShortcutsPage
    gridActionButton: { section: 'shortcuts' },
    gridPaletteHotkey: { section: 'shortcuts' },
    customShortcut: { section: 'shortcuts' },
    globalShortcuts: { section: 'shortcuts' },

    // pages/StoragePage
    cacheDetails: { section: 'storage' },
    userData: { section: 'storage' },
    builtinPlaylists: { section: 'playlists' },
    myPlaylists: { section: 'playlists' },
    localLibraryWatch: { section: 'storage' },

    // pages/BackupPage
    importExportTitle: { section: 'backup' },

    // pages/DesktopPage
    desktopTrayBehavior: { section: 'app' },
    // The Windows system media controls group (desktop/SystemMediaControlsGroup.tsx).
    systemMediaControls: { section: 'app' },
    // The LAN remote phone page group (pages/LanRemoteGroup.tsx).
    lanRemote: { section: 'app' },

    // pages/WallpaperPage
    wallpaperMode: { section: 'wallpaper' },

    // pages/WallpaperPage (the desktop-lyrics group)
    remoteControl: { section: 'wallpaper' },

    // pages/GraphicsPage; the render GPU row only in the Windows desktop app.
    graphicsPerformance: { section: 'graphics' },
    graphicsMotion: { section: 'graphics' },
    gpuPreference: { section: 'graphics' },
    lyricRenderScale: { section: 'graphics' },

} as const satisfies Record<string, { section: SettingsSubviewId }>;

export type SettingsAnchorId = keyof typeof SETTINGS_ANCHOR_DEFINITIONS;

export const SETTINGS_ANCHOR_SECTION = Object.fromEntries(
    Object.entries(SETTINGS_ANCHOR_DEFINITIONS).map(([id, definition]) => [id, definition.section]),
) as Record<SettingsAnchorId, SettingsSubviewId>;

export const settingsAnchorSubview = (anchorId: SettingsAnchorId): SettingsSubviewId => (
    SETTINGS_ANCHOR_SECTION[anchorId]
);
