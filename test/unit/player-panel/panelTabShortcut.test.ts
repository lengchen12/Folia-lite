import { describe, expect, it } from 'vitest';
import { resolveCycledPanelTab } from '../../../src/hooks/usePlayerPanelTabShortcut';

// test/unit/player-panel/panelTabShortcut.test.ts
// Covers forward, reverse, wraparound, and stale-tab recovery for panel keyboard navigation.

const tabs = ['cover', 'params', 'history', 'lyrics'] as const;

describe('player panel tab shortcut', () => {
    it('cycles forward and wraps to the first tab', () => {
        expect(resolveCycledPanelTab('params', [...tabs], 1)).toBe('history');
        expect(resolveCycledPanelTab('lyrics', [...tabs], 1)).toBe('cover');
    });

    it('cycles backward and wraps to the last tab', () => {
        expect(resolveCycledPanelTab('history', [...tabs], -1)).toBe('params');
        expect(resolveCycledPanelTab('cover', [...tabs], -1)).toBe('lyrics');
    });

    it('recovers when the current tab is no longer available', () => {
        const stale = 'account' as unknown as (typeof tabs)[number];
        expect(resolveCycledPanelTab(stale, [...tabs], 1)).toBe('cover');
        expect(resolveCycledPanelTab(stale, [...tabs], -1)).toBe('lyrics');
    });

    it('returns null when there are no available tabs', () => {
        expect(resolveCycledPanelTab('cover', [], 1)).toBeNull();
    });
});
