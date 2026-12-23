import { readFileSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it, vi } from 'vitest';

// 钉住 main.cjs 的退出清理：关 mpv、关旁路频谱子进程、清暂存文件、停定时器、收托盘、
// 关本地 HTTP 服务与壁纸 helper。main.cjs 不能 require，所以把处理函数原文取出来，
// 用假依赖执行，测的是产品代码本身的分支。

const rootDir = path.resolve(__dirname, '../../../');
const mainCjs = readFileSync(path.join(rootDir, 'electron/main.cjs'), 'utf8');

type Deps = Record<string, unknown>;

const compile = (body: string, names: string[]) => {
    for (const name of names) {
        if (!(name in deps)) throw new Error(`test is missing ${name}`);
    }
    const factory = new Function(...names, `return () => {\n${body}\n};`);
    return factory(...names.map(name => deps[name])) as () => void;
};

let deps: Deps = {};

const beforeQuitNames = [
    'diskUsageSampler', 'hifiSession', 'videoExportFileWriter', 'isAppQuitting',
    'wallpaperModeRelaunchGeneration', 'wallpaperModeRelaunchTimer', 'wallpaperGeometryTimer',
    'wallpaperDisplaysChangedTimer', 'clearTimeout', 'stopMainWindowClickThroughUnlockHoverMonitor',
    'clearPendingWindowPlaybackHandoffRequests', 'mainWindow', 'voiceInputPauseMonitor',
    'displaySleepBlocker', 'windowsWallpaper', 'localAppServer', 'hifiBridge', 'lyricApi',
    'clearPendingLanRemoteCoverRequests', 'clearPendingLanRemoteQueryRequests', 'lanRemoteHub',
];

const willQuitNames = [
    'globalShortcutController', 'hifiSession', 'hifiMpvPids', 'stopSpectrumHost', 'nativeSmtc', 'appTray',
];

const beforeQuitBody = mainCjs.match(/app\.on\('before-quit', \(\) => \{\n([\s\S]*?)\n\}\);/)?.[1] ?? '';
const willQuitBody = mainCjs.match(/app\.on\('will-quit', \(\) => \{\n([\s\S]*?)\n\}\);/)?.[1] ?? '';
const stopSpectrumBody = mainCjs.match(/const stopSpectrumHost = \(\) => \{\n([\s\S]*?)\n\};/)?.[1] ?? '';

const callStopSpectrum = (spectrumHost: unknown) => {
    deps = { spectrumHost };
    compile(stopSpectrumBody, ['spectrumHost'])();
};

describe('main.cjs: clean quit', () => {
    it('finds the handlers and the spectrum helper in main.cjs', () => {
        expect(beforeQuitBody, 'before-quit handler').toContain('localAppServer.stop()');
        expect(willQuitBody, 'will-quit handler').toContain('stopSpectrumHost()');
        expect(stopSpectrumBody, 'stopSpectrumHost').toContain('spectrumHost?.discardStages?.()');
        expect(mainCjs).toContain('spectrumHost = createSpectrumHost({');
        expect(mainCjs).toMatch(/process\.on\('exit', \(\) => \{[\s\S]*?stopSpectrumHost\(\);/);
        expect(mainCjs).toMatch(/beforeExit: \(\) => \{[\s\S]*?stopSpectrumHost\(\);/);
    });

    it('before-quit stops timers, services, tray-related monitors, helper and servers', () => {
        const mocks = {
            stop: vi.fn(),
            killSync: vi.fn(),
            disposeSync: vi.fn(),
            clearTimeout: vi.fn(),
            stopMainWindowClickThroughUnlockHoverMonitor: vi.fn(),
            clearPendingWindowPlaybackHandoffRequests: vi.fn(),
            abort: vi.fn(),
            syncStop: vi.fn(),
            detachStopper: vi.fn(),
            localStop: vi.fn(() => Promise.resolve()),
            bridgeStop: vi.fn(() => Promise.resolve()),
            lyricStop: vi.fn(() => Promise.resolve()),
        };
        deps = {
            diskUsageSampler: { stop: mocks.stop },
            hifiSession: { killSync: mocks.killSync },
            videoExportFileWriter: { disposeSync: mocks.disposeSync },
            isAppQuitting: false,
            wallpaperModeRelaunchGeneration: 0,
            wallpaperModeRelaunchTimer: { id: 'relaunch' },
            wallpaperGeometryTimer: { id: 'geometry' },
            wallpaperDisplaysChangedTimer: { id: 'displays' },
            clearTimeout: mocks.clearTimeout,
            stopMainWindowClickThroughUnlockHoverMonitor: mocks.stopMainWindowClickThroughUnlockHoverMonitor,
            clearPendingWindowPlaybackHandoffRequests: mocks.clearPendingWindowPlaybackHandoffRequests,
            clearPendingLanRemoteCoverRequests: vi.fn(),
            clearPendingLanRemoteQueryRequests: vi.fn(),
            mainWindow: { __unresponsivePrompt: { abort: mocks.abort } },
            voiceInputPauseMonitor: { stop: mocks.syncStop },
            displaySleepBlocker: { stop: mocks.detachStopper },
            windowsWallpaper: { detach: vi.fn() },
            localAppServer: { stop: mocks.localStop },
            hifiBridge: { stop: mocks.bridgeStop },
            lyricApi: { stop: mocks.lyricStop },
            lanRemoteHub: { shutdown: vi.fn(() => Promise.resolve()) },
        };
        compile(beforeQuitBody, beforeQuitNames)();

        expect(mocks.stop).toHaveBeenCalledTimes(1);
        expect(mocks.killSync).toHaveBeenCalledTimes(1);
        expect(mocks.disposeSync).toHaveBeenCalledTimes(1);
        expect(mocks.clearTimeout).toHaveBeenCalledWith({ id: 'relaunch' });
        expect(mocks.clearTimeout).toHaveBeenCalledWith({ id: 'geometry' });
        expect(mocks.clearTimeout).toHaveBeenCalledWith({ id: 'displays' });
        expect(mocks.stopMainWindowClickThroughUnlockHoverMonitor).toHaveBeenCalledTimes(1);
        expect(mocks.clearPendingWindowPlaybackHandoffRequests).toHaveBeenCalledTimes(1);
        expect(mocks.abort).toHaveBeenCalledTimes(1);
        expect((deps.voiceInputPauseMonitor as { stop: ReturnType<typeof vi.fn> }).stop).toHaveBeenCalledTimes(1);
        expect((deps.displaySleepBlocker as { stop: ReturnType<typeof vi.fn> }).stop).toHaveBeenCalledTimes(1);
        expect((deps.windowsWallpaper as { detach: ReturnType<typeof vi.fn> }).detach).toHaveBeenCalledTimes(1);
        expect((deps.localAppServer as { stop: ReturnType<typeof vi.fn> }).stop).toHaveBeenCalledTimes(1);
        expect((deps.hifiBridge as { stop: ReturnType<typeof vi.fn> }).stop).toHaveBeenCalledTimes(1);
        expect((deps.lyricApi as { stop: ReturnType<typeof vi.fn> }).stop).toHaveBeenCalledTimes(1);
        expect((deps.clearPendingLanRemoteCoverRequests as ReturnType<typeof vi.fn>)).toHaveBeenCalledTimes(1);
        expect((deps.clearPendingLanRemoteQueryRequests as ReturnType<typeof vi.fn>)).toHaveBeenCalledTimes(1);
        expect((deps.lanRemoteHub as { shutdown: ReturnType<typeof vi.fn> }).shutdown).toHaveBeenCalledTimes(1);
    });

    it('will-quit disposes shortcuts, stops mpv and spectrum, clears pids and destroys the tray', () => {
        const destroy = vi.fn();
        const stopSpectrumHost = vi.fn();
        const disposeNativeSmtc = vi.fn();
        const pids = new Set([111, 222]);
        deps = {
            globalShortcutController: { dispose: vi.fn() },
            hifiSession: { killSync: vi.fn() },
            hifiMpvPids: pids,
            stopSpectrumHost,
            nativeSmtc: { dispose: disposeNativeSmtc },
            appTray: { destroy },
        };
        compile(willQuitBody, willQuitNames)();
        expect((deps.globalShortcutController as { dispose: ReturnType<typeof vi.fn> }).dispose).toHaveBeenCalledTimes(1);
        expect(pids.size).toBe(0);
        expect(stopSpectrumHost).toHaveBeenCalledTimes(1);
        expect(disposeNativeSmtc).toHaveBeenCalledTimes(1);
        expect(destroy).toHaveBeenCalledTimes(1);
    });

    it('stopSpectrumHost cancels the decoder and removes staged files', () => {
        const cancel = vi.fn();
        const discardStages = vi.fn();
        callStopSpectrum({ cancel, discardStages });
        expect(cancel).toHaveBeenCalledTimes(1);
        expect(discardStages).toHaveBeenCalledTimes(1);
        callStopSpectrum(null);
    });
});
