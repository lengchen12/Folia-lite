import type { SettingsGroupDef } from './settings/kit';

// src/components/modal/helpContent.ts
// Every key this build answers to, grouped by where you are standing when you press it. The help
// page renders this as it is, so a key that no handler reads must not be listed here: 按 F6 切页签
// went away with the page tabs it cycled, and the list is the only place a reader would find out.

/** One chord. `primary` stands for the platform's Ctrl or Command; the rest are printed as they are. */
export type HelpChord = ReadonlyArray<'primary' | 'shift' | 'alt' | (string & {})>;

export type HelpShortcut = {
    id: string;
    labelKey: string;
    chord: HelpChord;
};

export type HelpKeySection = {
    def: SettingsGroupDef;
    rows: ReadonlyArray<HelpShortcut>;
};

const section = (id: string, titleKey: string): SettingsGroupDef => ({ id, titleKey });

export const HELP_KEY_SECTIONS: ReadonlyArray<HelpKeySection> = [
    {
        def: section('helpKeysAnywhere', 'help.keysAnywhere'),
        rows: [
            { id: 'palette', labelKey: 'help.openCommandPalette', chord: ['primary', 'K'] },
            { id: 'search-box', labelKey: 'help.searchBoxDoubleTab', chord: ['Tab', 'Tab'] },
            { id: 'escape', labelKey: 'help.escapeBack', chord: ['Esc'] },
        ],
    },
    {
        def: section('helpKeysPlayer', 'help.keysPlayer'),
        rows: [
            { id: 'play-pause', labelKey: 'help.playPause', chord: ['Space'] },
            { id: 'previous', labelKey: 'help.previousTrack', chord: ['primary', '←'] },
            { id: 'next', labelKey: 'help.nextTrack', chord: ['primary', '→'] },
            { id: 'seek-back', labelKey: 'help.seekBackward', chord: ['←'] },
            { id: 'seek-forward', labelKey: 'help.seekForward', chord: ['→'] },
            { id: 'panel-tabs', labelKey: 'help.panelTabs', chord: ['Tab'] },
            { id: 'panel', labelKey: 'help.toggleInfoPanel', chord: ['P'] },
            { id: 'chrome', labelKey: 'help.hidePlayerChrome', chord: ['H'] },
        ],
    },
    {
        def: section('helpKeysWall', 'help.keysWall'),
        rows: [
            { id: 'move', labelKey: 'help.wallMove', chord: ['↑', '↓', '←', '→'] },
            { id: 'sections', labelKey: 'help.wallSections', chord: ['PgUp', 'PgDn'] },
            { id: 'open', labelKey: 'help.wallOpen', chord: ['Enter'] },
            { id: 'back', labelKey: 'help.wallBack', chord: ['Esc'] },
            { id: 'search', labelKey: 'help.wallSearch', chord: ['/'] },
            { id: 'select', labelKey: 'help.wallSelect', chord: ['Insert'] },
            { id: 'select-all', labelKey: 'help.wallSelectAll', chord: ['primary', 'A'] },
            { id: 'play-selected', labelKey: 'help.wallPlaySelected', chord: ['primary', 'Enter'] },
            { id: 'enqueue-selected', labelKey: 'help.wallEnqueueSelected', chord: ['primary', 'shift', 'Enter'] },
            { id: 'leave-queue', labelKey: 'help.queueCollageBack', chord: ['primary', 'B'] },
        ],
    },
    {
        def: section('helpKeysDiagnostics', 'help.keysDiagnostics'),
        rows: [
            { id: 'debug-overlay', labelKey: 'help.devtoolsOverlay', chord: ['alt', 'shift', 'D'] },
            { id: 'memory', labelKey: 'help.memoryMonitor', chord: ['alt', 'shift', 'M'] },
        ],
    },
];
