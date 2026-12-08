import { describe, expect, it } from 'vitest';
import { ALL_COMMAND_PALETTE_COMMANDS } from '@/components/command-palette/commands';
import { SETTINGS_ANCHOR_DEFINITIONS, settingsAnchorSubview } from '@/components/modal/settings/navigation/settingsAnchorModel';
import { sectionForSettingsSubview } from '@/components/modal/settings/navigation/settingsLastSection';

// test/unit/command-palette/commandLandings.test.ts
// A settings command carries a settingsTarget: the page (subview) and optionally the anchor it
// lands on. Neither half is type-checked against the settings tree — a stale anchor id compiles
// fine and the command simply runs into nothing, and an anchor that moved to another page lands
// on the wrong one. This holds the registry against the tree.

const ANCHOR_IDS = new Set(Object.keys(SETTINGS_ANCHOR_DEFINITIONS));
// The settings dialog also hosts the overlay workbenches and the two secondary lyric panels. They
// have no sidebar section of their own, so sectionForSettingsSubview is null for them by design;
// SettingsSubviewId in useSettingsModalStore is what declares them.
const OVERLAY_SUBVIEWS = new Set(['integration', 'mods', 'visualizer', 'themePark', 'scene', 'lyricFilter', 'globalLyricOffset']);
const targeted = ALL_COMMAND_PALETTE_COMMANDS.filter(command => command.settingsTarget);

describe('command landings', () => {
    it('lands every settings command on a page that exists', () => {
        const strays = targeted
            .filter(command => !sectionForSettingsSubview(command.settingsTarget!.subview)
                && !OVERLAY_SUBVIEWS.has(command.settingsTarget!.subview))
            .map(command => command.id + ' -> ' + command.settingsTarget!.subview);
        expect(strays).toEqual([]);
    });

    it('names only anchors the settings tree declares', () => {
        const strays = targeted
            .filter(command => command.settingsTarget!.anchorId)
            .filter(command => !ANCHOR_IDS.has(command.settingsTarget!.anchorId as string))
            .map(command => command.id + ' -> ' + command.settingsTarget!.anchorId);
        expect(strays).toEqual([]);
    });

    it('lands the nine top-level settings commands on a row, not just on a page', () => {
        // These used to open the dialog on a page and leave the user to scroll. Two of them opened
        // the wrong page outright (storage on `app`, folder watch on `app`).
        const expected: Record<string, string> = {
            'settings-storage': 'cacheDetails',
            'settings-local-library-watch': 'localLibraryWatch',
            'settings-desktop': 'desktopTrayBehavior',
            'settings-wallpaper-mode': 'wallpaperMode',
            'settings-appearance': 'themePresets',
            'settings-playback': 'queueSettings',
            'settings-general': 'languageSettings',
            'settings-interaction': 'gridActionButton',
            'settings-graphics': 'graphicsPerformance',
        };
        const wrong = Object.entries(expected)
            .map(([id, anchorId]) => {
                const command = ALL_COMMAND_PALETTE_COMMANDS.find(entry => entry.id === id);
                if (!command) return id + ' is missing';
                if (command.settingsTarget?.anchorId !== anchorId) {
                    return id + ' -> ' + String(command.settingsTarget?.anchorId) + ', expected ' + anchorId;
                }
                if (command.settingsTarget.subview !== settingsAnchorSubview(anchorId as never)) {
                    return id + ' opens ' + command.settingsTarget.subview + ', anchor lives on ' + settingsAnchorSubview(anchorId as never);
                }
                return null;
            })
            .filter((entry): entry is string => entry !== null);
        expect(wrong).toEqual([]);
    });

    it('keeps an anchor and its page on the same page', () => {
        const drifted = targeted
            .filter(command => command.settingsTarget!.anchorId)
            .filter(command => sectionForSettingsSubview(settingsAnchorSubview(command.settingsTarget!.anchorId!))
                !== sectionForSettingsSubview(command.settingsTarget!.subview))
            .filter(command => sectionForSettingsSubview(command.settingsTarget!.subview) !== null)
            .map(command => command.id + ' -> ' + command.settingsTarget!.anchorId + ' on ' + command.settingsTarget!.subview);
        expect(drifted).toEqual([]);
    });
});
