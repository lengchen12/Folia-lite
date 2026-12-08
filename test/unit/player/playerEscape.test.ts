import { describe, expect, it } from 'vitest';
import { resolvePlayerEscapeStep } from '@/components/app/player-page/playerEscape';
import type { PlayerEscapeInput } from '@/components/app/player-page/playerEscape';

// test/unit/player/playerEscape.test.ts

const step = (overrides: Partial<PlayerEscapeInput> = {}) => resolvePlayerEscapeStep({
    onPlayerPage: true,
    paletteOpen: false,
    panelOpen: false,
    canLeave: true,
    isFullscreen: false,
    isRepeat: false,
    ...overrides,
});

describe('player Escape steps', () => {
    it('walks out one layer at a time: palette, then panel, then the page', () => {
        expect(step({ paletteOpen: true, panelOpen: true })).toBe('close-palette');
        expect(step({ panelOpen: true })).toBe('close-panel');
        expect(step()).toBe('leave');
    });

    it('keeps the palette in charge whenever it is up, whatever is under it', () => {
        for (const panelOpen of [true, false]) {
            for (const canLeave of [true, false]) {
                expect(step({ paletteOpen: true, panelOpen, canLeave })).toBe('close-palette');
            }
        }
    });

    it('closes the panel before leaving, and only leaves when there is a page behind', () => {
        for (const canLeave of [true, false]) {
            expect(step({ panelOpen: true, canLeave })).toBe('close-panel');
        }
        expect(step({ canLeave: true })).toBe('leave');
        expect(step({ canLeave: false })).toBe('ignore');
    });

    it('never traps the user in fullscreen, even with layers stacked above the page', () => {
        for (const paletteOpen of [true, false]) {
            for (const panelOpen of [true, false]) {
                expect(step({ isFullscreen: true, paletteOpen, panelOpen })).toBe('allow-fullscreen-exit');
            }
        }
    });

    it('counts one press as one step', () => {
        expect(step({ isRepeat: true })).toBe('ignore');
        expect(step({ isRepeat: true, paletteOpen: true })).toBe('ignore');
        expect(step({ isRepeat: true, isFullscreen: true })).toBe('ignore');
    });

    it('stays out of the way on every other page', () => {
        expect(step({ onPlayerPage: false })).toBe('ignore');
        expect(step({ onPlayerPage: false, paletteOpen: true })).toBe('ignore');
        expect(step({ onPlayerPage: false, panelOpen: true })).toBe('ignore');
    });
});
