import { describe, expect, it } from 'vitest';
import { ALL_COMMAND_PALETTE_COMMANDS } from '@/components/command-palette/commands';
import { MENU_LEAF_LIMIT, PALETTE_MENUS, PALETTE_MENU_IDS, commandIdsInMenu, menuIdForCommand, paletteMenuLeaves } from '@/components/command-palette/menus/paletteMenus';

describe('paletteMenus', () => {
    it('offers the eight menus in the documented order', () => {
        expect(PALETTE_MENU_IDS).toEqual([
            'playback', 'queue', 'library', 'lyrics', 'audio', 'appearance', 'data', 'settings',
        ]);
    });

    it('gives every menu at least one leaf', () => {
        for (const menu of PALETTE_MENUS) {
            expect(menu.items.length, menu.id).toBeGreaterThan(0);
        }
    });

    // The menus are the door, not the index: a list you have to scroll reads as a wall, and the
    // search box already covers all two hundred commands. Twelve is the size a menu can be taken
    // in at a glance.
    it('keeps every menu to a single screenful', () => {
        for (const menu of PALETTE_MENUS) {
            expect(menu.items.length, menu.id).toBeLessThanOrEqual(MENU_LEAF_LIMIT);
        }
    });

    it('lists each leaf under the menu it belongs to', () => {
        const registered = new Set(ALL_COMMAND_PALETTE_COMMANDS.map(command => command.id));
        for (const menu of PALETTE_MENUS) {
            for (const leaf of menu.items) {
                expect(registered.has(leaf.commandId), leaf.commandId).toBe(true);
                expect(menuIdForCommand(leaf.commandId), leaf.commandId).toBe(menu.id);
            }
        }
        const placed = paletteMenuLeaves();
        expect(new Set(placed).size).toBe(placed.length);
    });

    it('gives every registered command exactly one home', () => {
        // Not every command is listed (that is the point of the picks), but every command has a
        // family: typing inside a menu searches the whole family, so nothing is unreachable.
        const registered = ALL_COMMAND_PALETTE_COMMANDS.map(command => command.id);
        const homes = registered.map(commandId => menuIdForCommand(commandId));
        expect(homes.every(id => PALETTE_MENU_IDS.includes(id))).toBe(true);
        for (const id of PALETTE_MENU_IDS) {
            expect(commandIdsInMenu(id).length, id).toBeGreaterThan(0);
        }
        const totalInMenus = PALETTE_MENU_IDS.reduce((sum, id) => sum + commandIdsInMenu(id).length, 0);
        expect(totalInMenus).toBe(registered.length);
    });

    it('keeps the menus two levels deep', () => {
        for (const menu of PALETTE_MENUS) {
            expect(menu.kind).toBe('menu');
            for (const leaf of menu.items) {
                expect(leaf.kind).toBe('command');
                expect(typeof leaf.commandId).toBe('string');
            }
        }
    });

    it('routes the obvious families to the menu they belong to', () => {
        expect(menuIdForCommand('playback-next')).toBe('playback');
        expect(menuIdForCommand('playback-volume-up')).toBe('playback');
        expect(menuIdForCommand('queue')).toBe('queue');
        expect(menuIdForCommand('panel-queue')).toBe('queue');
        expect(menuIdForCommand('grid-sort-album-track')).toBe('library');
        expect(menuIdForCommand('visualizer-picker')).toBe('appearance');
        expect(menuIdForCommand('lyric-staff-policy-cycle')).toBe('lyrics');
        expect(menuIdForCommand('hifi-toggle')).toBe('audio');
        expect(menuIdForCommand('settings-storage')).toBe('data');
        expect(menuIdForCommand('settings-graphics')).toBe('settings');
        // 没登记过的名字也得有家可回，不能从面板上消失。
        expect(menuIdForCommand('a-command-nobody-registered')).toBe('settings');
    });
});
