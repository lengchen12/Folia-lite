import { describe, expect, it, vi } from 'vitest';
import { COMMAND_PALETTE_COMMANDS } from '@/components/command-palette/commandRegistry';
import type { CommandPaletteContext } from '@/components/command-palette/types';
import type { LibraryWallLook } from '@/utils/libraryWallLook';

// test/unit/command-palette/libraryWallLookCommands.test.ts
// The wall's own commands only switch things on and off and jump to the group now: the four
// pickers that made the listener choose a look, a window count or a strip direction from inside the
// palette are gone, because the wall group on the home page draws the same choices with previews.
// What is left has to stay behind the same gate the group hides behind (bravais in effect).

type Settings = {
    available: boolean;
    look: LibraryWallLook;
    windows: number;
    seamClear?: boolean;
};

const createContext = (state: Settings) => {
    const toggleLibraryWallStackEdges = vi.fn();
    const toggleLibraryWallHomeFinite = vi.fn();
    const toggleLibraryWallSeamClear = vi.fn();
    const toggleLibraryWallBackdropLyrics = vi.fn();
    const toggleLibraryWallBackdropBlur = vi.fn();
    const openSettings = vi.fn();
    const context = {
        shared: { t: (_key: string, fallback?: string) => fallback ?? '' },
        settings: {
            toggleLibraryWallStackEdges,
            toggleLibraryWallHomeFinite,
            toggleLibraryWallSeamClear,
            toggleLibraryWallBackdropLyrics,
            toggleLibraryWallBackdropBlur,
            libraryWallSeamClear: () => state.seamClear ?? false,
            openSettings,
            isLibraryWallLookAvailable: () => state.available,
            libraryWallLook: () => state.look,
            libraryWallWindowsPerBlock: () => state.windows,
        },
    } as unknown as CommandPaletteContext;
    return {
        context,
        toggleLibraryWallStackEdges,
        toggleLibraryWallHomeFinite,
        toggleLibraryWallSeamClear,
        toggleLibraryWallBackdropLyrics,
        toggleLibraryWallBackdropBlur,
        openSettings,
    };
};

const command = (id: string) => {
    const found = COMMAND_PALETTE_COMMANDS.find(candidate => candidate.id === id);
    if (!found) throw new Error(`missing command ${id}`);
    return found;
};

const WALL_COMMANDS = [
    'library-wall-stack-edges-toggle',
    'library-wall-seam-clear-toggle',
    'library-wall-backdrop-lyrics-toggle',
    'library-wall-backdrop-blur-toggle',
    'settings-bravais',
];

describe('library wall commands', () => {
    it('are the toggles and the anchor, with no palette surface left among them', () => {
        for (const id of WALL_COMMANDS) {
            const entry = command(id);
            expect(entry.group).toBe('settings');
            expect(entry.surface).toBeUndefined();
            expect(entry.requiresInput).toBeUndefined();
        }
        for (const id of ['library-wall-look-picker', 'library-wall-windows-picker', 'library-wall-seam-direction-picker', 'library-wall-seam-style-picker']) {
            expect(COMMAND_PALETTE_COMMANDS.some(candidate => candidate.id === id)).toBe(false);
        }
    });

    it('are offered only while bravais is the effective suite', () => {
        for (const id of WALL_COMMANDS) {
            const entry = command(id);
            expect(entry.isAvailable?.(createContext({ available: true, look: 'partial', windows: 3 }).context)).toBe(true);
            expect(entry.isAvailable?.(createContext({ available: false, look: 'partial', windows: 3 }).context)).toBe(false);
        }
    });

    it('stay listable without a context (contract checks, the all-commands list)', () => {
        for (const id of WALL_COMMANDS) expect(command(id).isAvailable?.()).toBe(true);
    });

    it('flip the strip, the backdrop and the stack edges', async () => {
        const spies = createContext({ available: true, look: 'partial', windows: 3 });
        for (const id of WALL_COMMANDS.slice(0, 4)) await command(id).execute('', spies.context);
        expect(spies.toggleLibraryWallStackEdges).toHaveBeenCalledOnce();
        expect(spies.toggleLibraryWallSeamClear).toHaveBeenCalledOnce();
        expect(spies.toggleLibraryWallBackdropLyrics).toHaveBeenCalledOnce();
        expect(spies.toggleLibraryWallBackdropBlur).toHaveBeenCalledOnce();
        expect(spies.openSettings).not.toHaveBeenCalled();
    });

    it('jump to the wall group on the home page instead of opening an editor', async () => {
        const { context, openSettings } = createContext({ available: true, look: 'partial', windows: 3 });
        const anchor = command('settings-bravais');
        expect(anchor.settingsTarget).toEqual({ subview: 'home', anchorId: 'libraryWall' });
        expect(await anchor.execute('', context)).toBe(true);
        expect(openSettings).toHaveBeenCalledWith('options', 'home', null, 'libraryWall');
    });

    it('toggles the finite home wall only while bravais is the effective suite', () => {
        const toggle = command('library-wall-home-finite-toggle');
        expect(toggle.group).toBe('settings');
        expect(toggle.executeShortcut).toBeUndefined();
        expect(toggle.isAvailable?.(createContext({ available: false, look: 'solid', windows: 3 }).context)).toBe(false);
        const { context, toggleLibraryWallHomeFinite } = createContext({ available: true, look: 'solid', windows: 3 });
        expect(toggle.execute('', context)).toBe(true);
        expect(toggleLibraryWallHomeFinite).toHaveBeenCalledTimes(1);
    });
});
