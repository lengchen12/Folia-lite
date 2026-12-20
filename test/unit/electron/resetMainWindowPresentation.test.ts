import { readFileSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it, vi } from 'vitest';

// test/unit/electron/resetMainWindowPresentation.test.ts
// 旧「桌面歌词」模式（四开关组合）移除后，「重置窗口表现」直接复位四个独立窗口开关。
// main.cjs 不能 require（会启动整个应用）：把函数体从源码里取出来，用桩运行。

const rootDir = path.resolve(__dirname, '../../../');
const mainCjs = readFileSync(path.join(rootDir, 'electron/main.cjs'), 'utf8');

const resetBody = mainCjs.match(/\nasync function resetMainWindowPresentation\(\) \{\n([\s\S]*?)\n\}\n/)?.[1] ?? '';

type Deps = {
    setMainWindowClickThroughEnabled: (enabled: boolean) => void;
    setMainWindowAlwaysOnTop: (enabled: boolean) => void;
    persistMainWindowSkipTaskbarEnabled: (enabled: boolean) => void;
    isTransparentPlayerBackgroundEnabled: () => boolean;
    setMainWindowTransparentModeFromRemote: (enabled: boolean) => Promise<void>;
    refreshTrayMenu: () => void;
};

const compileReset = (deps: Deps) => new Function(
    'setMainWindowClickThroughEnabled',
    'setMainWindowAlwaysOnTop',
    'persistMainWindowSkipTaskbarEnabled',
    'isTransparentPlayerBackgroundEnabled',
    'setMainWindowTransparentModeFromRemote',
    'refreshTrayMenu',
    `return async () => {\n${resetBody}\n};`,
)(
    deps.setMainWindowClickThroughEnabled,
    deps.setMainWindowAlwaysOnTop,
    deps.persistMainWindowSkipTaskbarEnabled,
    deps.isTransparentPlayerBackgroundEnabled,
    deps.setMainWindowTransparentModeFromRemote,
    deps.refreshTrayMenu,
) as () => Promise<boolean>;

describe('resetMainWindowPresentation', () => {
    it('finds the function in main.cjs', () => {
        expect(resetBody).not.toBe('');
        expect(resetBody).not.toContain('setDesktopLyricMode');
    });

    it('turns click-through off first, then always-on-top and taskbar, then transparency', async () => {
        const order: string[] = [];
        const deps: Deps = {
            setMainWindowClickThroughEnabled: vi.fn((enabled) => { order.push(`clickThrough:${enabled}`); }),
            setMainWindowAlwaysOnTop: vi.fn((enabled) => { order.push(`alwaysOnTop:${enabled}`); }),
            persistMainWindowSkipTaskbarEnabled: vi.fn((enabled) => { order.push(`skipTaskbar:${enabled}`); }),
            isTransparentPlayerBackgroundEnabled: vi.fn(() => true),
            setMainWindowTransparentModeFromRemote: vi.fn(async (enabled) => { order.push(`transparent:${enabled}`); }),
            refreshTrayMenu: vi.fn(() => { order.push('refreshTray'); }),
        };
        expect(await compileReset(deps)()).toBe(true);
        expect(order).toEqual([
            'clickThrough:false',
            'alwaysOnTop:false',
            'skipTaskbar:false',
            'transparent:false',
            'refreshTray',
        ]);
    });

    it('does not rebuild the window for transparency when it is already off', async () => {
        const transparent = vi.fn(async () => {});
        const refresh = vi.fn();
        const deps: Deps = {
            setMainWindowClickThroughEnabled: vi.fn(),
            setMainWindowAlwaysOnTop: vi.fn(),
            persistMainWindowSkipTaskbarEnabled: vi.fn(),
            isTransparentPlayerBackgroundEnabled: vi.fn(() => false),
            setMainWindowTransparentModeFromRemote: transparent,
            refreshTrayMenu: refresh,
        };
        expect(await compileReset(deps)()).toBe(true);
        expect(transparent).not.toHaveBeenCalled();
        expect(refresh).toHaveBeenCalledTimes(1);
    });
});
