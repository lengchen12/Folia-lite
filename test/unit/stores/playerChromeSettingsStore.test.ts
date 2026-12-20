import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

// test/unit/stores/playerChromeSettingsStore.test.ts

describe('player chrome settings store', () => {
    it.each([['win32'], ['web']])('defaults controls on %s to right', async (runtime) => {
        vi.stubGlobal('window', runtime === 'web' ? { localStorage } : { electron: { platform: runtime }, localStorage });
        const { usePlayerChromeSettingsStore } = await import('@/stores/usePlayerChromeSettingsStore');
        expect(usePlayerChromeSettingsStore.getState().titlebarSide).toBe('right');
        usePlayerChromeSettingsStore.getState().handleSetTitlebarSide('left');
        expect(values.get('window_titlebar_side')).toBe('left');
    });

    it('falls back to the right for a malformed saved side', async () => {
        values.set('window_titlebar_side', 'invalid');
        vi.stubGlobal('window', { electron: { platform: 'win32' }, localStorage });
        const { usePlayerChromeSettingsStore } = await import('@/stores/usePlayerChromeSettingsStore');
        expect(usePlayerChromeSettingsStore.getState().titlebarSide).toBe('right');
    });

    it('restores an explicit left side over the default', async () => {
        values.set('window_titlebar_side', 'left');
        vi.stubGlobal('window', { electron: { platform: 'win32' }, localStorage });
        const { usePlayerChromeSettingsStore } = await import('@/stores/usePlayerChromeSettingsStore');
        expect(usePlayerChromeSettingsStore.getState().titlebarSide).toBe('left');
    });

    let values: Map<string, string>;

    beforeEach(() => {
        values = new Map();
        const storage = {
            getItem: (key: string) => values.get(key) ?? null,
            setItem: (key: string, value: string) => values.set(key, value),
        };
        vi.stubGlobal('localStorage', storage);
        vi.stubGlobal('window', { localStorage: storage });
        vi.resetModules();
    });

    afterEach(() => {
        vi.unstubAllGlobals();
        vi.resetModules();
    });

    it('keeps the idle cursor hide off by default', async () => {
        const { usePlayerChromeSettingsStore } = await import('@/stores/usePlayerChromeSettingsStore');

        expect(usePlayerChromeSettingsStore.getState().hideCursorWhenIdle).toBe(false);
    });

    it('persists the idle cursor hide toggle', async () => {
        const { usePlayerChromeSettingsStore } = await import('@/stores/usePlayerChromeSettingsStore');

        usePlayerChromeSettingsStore.getState().handleToggleHideCursorWhenIdle(true);
        expect(usePlayerChromeSettingsStore.getState().hideCursorWhenIdle).toBe(true);
        expect(localStorage.getItem('hide_cursor_when_idle')).toBe('true');

        usePlayerChromeSettingsStore.getState().handleToggleHideCursorWhenIdle(false);
        expect(usePlayerChromeSettingsStore.getState().hideCursorWhenIdle).toBe(false);
        expect(localStorage.getItem('hide_cursor_when_idle')).toBe('false');
    });

    it('restores the persisted idle cursor hide choice', async () => {
        values.set('hide_cursor_when_idle', 'true');
        const { usePlayerChromeSettingsStore } = await import('@/stores/usePlayerChromeSettingsStore');

        expect(usePlayerChromeSettingsStore.getState().hideCursorWhenIdle).toBe(true);
    });
});
