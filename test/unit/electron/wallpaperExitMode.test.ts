import { readFileSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it, vi } from 'vitest';

// test/unit/electron/wallpaperExitMode.test.ts
// The tray "exit wallpaper mode" item and the single exit path live in main.cjs, which cannot be
// required (it starts the whole app). The exit helpers are taken from the source as they are and
// run with stand-ins for the names they use, like windowRebuildHandoff.test.ts does.

const rootDir = path.resolve(__dirname, '../../../');
const mainCjs = readFileSync(path.join(rootDir, 'electron/main.cjs'), 'utf8');

const exitSource = mainCjs.slice(
    mainCjs.indexOf('const WALLPAPER_HELPER_DETACH_TIMEOUT_MS'),
    mainCjs.indexOf('// Coalesce rapid UI toggles into one relaunch.'),
);

type Timer = { id: number; cb: () => void; ms: number; cleared: boolean };

type ExitDeps = {
    enabled?: boolean;
    mainWindow?: { isDestroyed: () => boolean; webContents: { send: (channel: string, payload: unknown) => void } } | null;
    handoff?: () => Promise<unknown>;
    detach?: (options?: { onDetached?: () => void }) => boolean;
    detachThrows?: boolean;
    recreate?: (enabled: boolean, handoff: unknown) => void;
    recreateThrows?: boolean;
};

const compileExit = (opts: ExitDeps = {}) => {
    const order: string[] = [];
    const sets: Array<[string, unknown]> = [];
    const values = new Map<string, unknown>([['wallpaper_mode', opts.enabled ?? true]]);
    const store = {
        get: (key: string) => values.get(key),
        set: (key: string, value: unknown) => {
            values.set(key, value);
            sets.push([key, value]);
            if (key === 'wallpaper_mode') order.push(`store:${String(value)}`);
        },
    };
    const mainWindow = opts.mainWindow === undefined
        ? {
            isDestroyed: () => false,
            webContents: {
                send: (channel: string, payload: unknown) => {
                    order.push(`send:${channel}:${(payload as { wallpaper_mode?: unknown } | null)?.wallpaper_mode}`);
                },
            },
        }
        : opts.mainWindow;
    const timers: Timer[] = [];
    let nextTimerId = 1;
    const fakeSetTimeout = (cb: () => void, ms: number) => {
        const timer = { id: nextTimerId++, cb, ms, cleared: false };
        timers.push(timer);
        return { id: timer.id, unref: () => {} };
    };
    const fakeClearTimeout = (handle: unknown) => {
        const id = (handle as { id?: number } | null)?.id;
        const timer = timers.find(t => t.id === id);
        if (timer) timer.cleared = true;
    };
    const recreate = vi.fn((enabled: boolean, handoff: unknown) => {
        order.push(`recreate:${String(handoff)}`);
        if (opts.recreateThrows) throw new Error('recreate failed');
        opts.recreate?.(enabled, handoff);
    });
    const detach = vi.fn((options?: { onDetached?: () => void }) => {
        order.push('detach');
        if (opts.detachThrows) throw new Error('detach failed');
        if (opts.detach) return opts.detach(options);
        return false;
    });
    const handoff = vi.fn(() => {
        order.push('handoff');
        return opts.handoff ? opts.handoff() : Promise.resolve({ version: 1 });
    });
    const refreshTrayMenu = vi.fn(() => { order.push('tray'); });
    const clearTarget = vi.fn(() => { order.push('clearTarget'); });
    const pendingTimer = { id: 0, cb: () => {}, ms: 300, cleared: false };

    const factory = new Function(
        'store',
        'mainWindow',
        'getPublicSettings',
        'refreshTrayMenu',
        'requestWindowPlaybackHandoff',
        'windowsWallpaper',
        'windowsWallpaperTarget',
        'recreateMainWindowWithTransparencyMode',
        'isTransparentPlayerBackgroundEnabled',
        'console',
        'setTimeout',
        'clearTimeout',
        'pendingTimer',
        `
        const WALLPAPER_MODE_SETTING_KEY = 'wallpaper_mode';
        const WALLPAPER_ENTRY_CONFIRMED_SETTING_KEY = 'wallpaper_entry_confirmed';
        let wallpaperModeRelaunchGeneration = 3;
        let wallpaperModeRelaunchTimer = pendingTimer;
        let wallpaperDisplayApplyGeneration = 7;
        let isAppQuitting = false;
        ${exitSource}
        return {
            exitWallpaperMode,
            detachWindowsWallpaperHelper,
            setQuitting: (value) => { isAppQuitting = value; },
            state: () => ({
                generation: wallpaperModeRelaunchGeneration,
                timer: wallpaperModeRelaunchTimer,
                displayGeneration: wallpaperDisplayApplyGeneration,
            }),
        };
        `,
    );
    const api = factory(
        store,
        mainWindow,
        () => ({ wallpaper_mode: values.get('wallpaper_mode') }),
        refreshTrayMenu,
        handoff,
        { detach },
        { clear: clearTarget },
        recreate,
        () => false,
        { warn: () => {}, log: () => {} },
        fakeSetTimeout,
        fakeClearTimeout,
        pendingTimer,
    ) as {
        exitWallpaperMode: () => Promise<boolean>;
        detachWindowsWallpaperHelper: () => Promise<void>;
        setQuitting: (value: boolean) => void;
        state: () => { generation: number; timer: unknown; displayGeneration: number };
    };
    return { api, order, sets, values, recreate, detach, handoff, refreshTrayMenu, clearTarget, timers, pendingTimer };
};

describe('wallpaper mode exit path', () => {
    it('finds the pieces it checks in main.cjs', () => {
        expect(exitSource).toContain('async function exitWallpaperMode()');
        expect(exitSource).toContain('function detachWindowsWallpaperHelper()');
        expect(exitSource).toContain('function cancelScheduledWallpaperModeRelaunch()');
        expect(exitSource).toMatch(/async function relaunchForWallpaperModeChange[\s\S]*await exitWallpaperMode\(\)/);
    });

    it('clears the mode, cancels the pending relaunch and tray state first, then hands off, detaches and rebuilds', async () => {
        const h = compileExit();
        await expect(h.api.exitWallpaperMode()).resolves.toBe(true);
        expect(h.order).toEqual(['store:false', 'send:wallpaper-mode-changed:false', 'tray', 'handoff', 'detach', 'clearTarget', 'recreate:[object Object]', 'tray']);
        expect(h.values.get('wallpaper_mode')).toBe(false);
        expect(h.api.state().generation).toBe(4);
        expect(h.api.state().timer).toBeNull();
        expect(h.api.state().displayGeneration).toBe(8);
        expect(h.recreate).toHaveBeenCalledWith(false, { version: 1 });
        expect(h.order.filter(item => item === 'recreate:[object Object]').length).toBe(1);
    });

    it('shares one in-flight exit between repeated clicks', async () => {
        let resolveHandoff: (value: unknown) => void = () => {};
        let firstCall = true;
        const h = compileExit({ handoff: () => {
            if (!firstCall) return Promise.resolve({ version: 1 });
            firstCall = false;
            return new Promise(resolve => { resolveHandoff = resolve; });
        } });
        const first = h.api.exitWallpaperMode();
        const second = h.api.exitWallpaperMode();
        resolveHandoff({ version: 1 });
        await expect(Promise.all([first, second])).resolves.toEqual([true, true]);
        expect(h.handoff).toHaveBeenCalledTimes(1);
        expect(h.detach).toHaveBeenCalledTimes(1);
        expect(h.recreate).toHaveBeenCalledTimes(1);

        // A later exit after the first settled starts a fresh one.
        await expect(h.api.exitWallpaperMode()).resolves.toBe(true);
        expect(h.recreate).toHaveBeenCalledTimes(2);
    });

    it('still rebuilds a normal window when the helper never answers detach (500ms fallback)', async () => {
        const h = compileExit({ detach: () => true });
        const pending = h.api.exitWallpaperMode();
        await Promise.resolve();
        await Promise.resolve();
        const detachTimer = h.timers.find(t => t.ms === 500);
        expect(detachTimer).toBeTruthy();
        expect(h.recreate).not.toHaveBeenCalled();
        detachTimer!.cb();
        await expect(pending).resolves.toBe(true);
        expect(h.recreate).toHaveBeenCalledWith(false, { version: 1 });
        expect(h.clearTarget).toHaveBeenCalledTimes(1);
    });

    it('does not block on a helper that answers detach', async () => {
        const h = compileExit({ detach: options => { options?.onDetached?.(); return true; } });
        await expect(h.api.exitWallpaperMode()).resolves.toBe(true);
        const detachTimer = h.timers.find(t => t.ms === 500);
        expect(detachTimer?.cleared).toBe(true);
        expect(h.recreate).toHaveBeenCalledTimes(1);
    });

    it('keeps exiting when the playback handoff rejects or the helper detach throws', async () => {
        const handoffFailure = compileExit({ handoff: () => Promise.reject(new Error('no page')) });
        await expect(handoffFailure.api.exitWallpaperMode()).resolves.toBe(true);
        expect(handoffFailure.detach).toHaveBeenCalledTimes(1);
        expect(handoffFailure.recreate).toHaveBeenCalledWith(false, null);

        const detachFailure = compileExit({ detachThrows: true });
        await expect(detachFailure.api.exitWallpaperMode()).resolves.toBe(true);
        expect(detachFailure.recreate).toHaveBeenCalledWith(false, { version: 1 });
        expect(detachFailure.clearTarget).toHaveBeenCalledTimes(1);
    });

    it('falls back to clearing the key and rebuilding the ordinary window when the rebuild fails', async () => {
        const h = compileExit({ recreateThrows: true });
        await expect(h.api.exitWallpaperMode()).resolves.toBe(true);
        expect(h.recreate).toHaveBeenCalledTimes(2);
        expect(h.recreate).toHaveBeenNthCalledWith(1, false, { version: 1 });
        expect(h.recreate).toHaveBeenNthCalledWith(2, false, { version: 1 });
        expect(h.values.get('wallpaper_mode')).toBe(false);
    });

    it('does not touch a destroyed main window and still asks to rebuild one', async () => {
        const h = compileExit({ mainWindow: null });
        await expect(h.api.exitWallpaperMode()).resolves.toBe(true);
        expect(h.order).not.toContain('send:wallpaper-mode-changed:false');
        expect(h.recreate).toHaveBeenCalledWith(false, { version: 1 });
    });

    it('stops before rebuilding when the app is quitting after the handoff', async () => {
        let resolveHandoff: (value: unknown) => void = () => {};
        const h = compileExit({ handoff: () => new Promise(resolve => { resolveHandoff = resolve; }) });
        const pending = h.api.exitWallpaperMode();
        h.api.setQuitting(true);
        resolveHandoff({ version: 1 });
        await expect(pending).resolves.toBe(false);
        expect(h.recreate).not.toHaveBeenCalled();
    });

    it('keeps the tray checkbox consistent and adds the explicit exit item only while wallpaper mode is on', () => {
        const tray = mainCjs.slice(mainCjs.indexOf('label: locale.trayToggleWallpaperMode'), mainCjs.indexOf('label: locale.trayTransparentBackground'));
        expect(tray).toContain('void exitWallpaperMode();');
        expect(tray).toMatch(/\.\.\.\(wallpaperOn \? \[\{\s*label: locale\.trayExitWallpaperMode,/);
        expect(tray).toContain('scheduleWallpaperModeRelaunch(true)');

        const exitLocales = [...mainCjs.matchAll(/trayExitWallpaperMode:\s*'([^']+)'/g)].map(match => match[1]);
        expect(exitLocales).toEqual(['退出壁纸模式', '退出桌布模式', 'Exit Wallpaper Mode', 'Keluar Mode Wallpaper']);

        // §G: the four standalone window switches and the reset entry stay in the tray.
        const fullTray = mainCjs.slice(mainCjs.indexOf('const menu = Menu.buildFromTemplate(['), mainCjs.indexOf('appTray = new Tray'));
        for (const label of [
            'locale.trayTransparentBackground',
            'locale.trayToggleClickThrough',
            'locale.trayAlwaysOnTop',
            'locale.trayHideTaskbar',
            'locale.trayResetWindow',
            'locale.trayShowWindow',
            'locale.trayOpenRemote',
            'locale.trayQuit',
        ]) {
            expect(fullTray, label).toContain(label);
        }
    });
});
