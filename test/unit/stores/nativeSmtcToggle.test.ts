import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

// test/unit/stores/nativeSmtcToggle.test.ts
// The native SMTC switch in useDesktopSettingsStore updates local state at once and asks main to persist it;
// if main refuses the save, the switch goes back and the notice says so.

describe('native SMTC switch (store behaviour)', () => {
    let values: Map<string, string>;
    let saveSettings: ReturnType<typeof vi.fn>;

    beforeEach(() => {
        values = new Map();
        saveSettings = vi.fn().mockResolvedValue(undefined);
        const storage = {
            getItem: (key: string) => values.get(key) ?? null,
            setItem: (key: string, value: string) => values.set(key, value),
            removeItem: (key: string) => values.delete(key),
        };
        vi.stubGlobal('localStorage', storage);
        vi.stubGlobal('window', { localStorage: storage, electron: { saveSettings } });
        vi.resetModules();
    });

    afterEach(() => {
        vi.restoreAllMocks();
        vi.unstubAllGlobals();
        vi.resetModules();
    });

    const load = async () => {
        const storeModule = await import('@/stores/useDesktopSettingsStore');
        const statusModule = await import('@/stores/useStatusMessageStore');
        return {
            store: storeModule.useDesktopSettingsStore,
            status: statusModule.useStatusMessageStore,
            key: storeModule.NATIVE_SMTC_STORAGE_KEY,
        };
    };

    it('turns the switch on and asks main to persist it', async () => {
        const { store, status, key } = await load();

        store.getState().handleToggleNativeSmtc(true);

        expect(store.getState().nativeSmtc).toBe(true);
        expect(values.get(key)).toBe('true');
        expect(saveSettings).toHaveBeenCalledWith('NATIVE_SMTC', true);
        expect(status.getState().message).toMatchObject({ type: 'info' });
    });

    it('puts the switch back when main refuses the save', async () => {
        vi.spyOn(console, 'warn').mockImplementation(() => {});
        saveSettings.mockRejectedValueOnce(new Error('disk full'));
        const { store, status, key } = await load();

        store.getState().handleToggleNativeSmtc(true);
        await new Promise(resolve => setTimeout(resolve, 0));

        expect(store.getState().nativeSmtc).toBe(false);
        expect(values.get(key)).toBe('false');
        expect(status.getState().message).toMatchObject({ type: 'error' });
    });
});
