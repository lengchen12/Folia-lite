// @vitest-environment jsdom
import React, { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import i18n from 'i18next';
import { initReactI18next } from 'react-i18next';
import zhCN from '../../../src/i18n/locales/zh-CN';
import en from '../../../src/i18n/locales/en';
import id from '../../../src/i18n/locales/in';
import AppShell from '../../../src/components/app/AppShell';

// test/unit/app/titlebarWallpaperEntry.test.tsx
// §F：标题栏原来锁位置换成壁纸模式入口，点击进入壁纸模式（首次走现有确认弹窗），不再切换点击穿透；
// 显隐条件与点击穿透媒体控制条保持一致。

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const rootDir = path.resolve(__dirname, '../../..');
const appShellSource = readFileSync(path.join(rootDir, 'src/components/app/AppShell.tsx'), 'utf8');
const appSource = readFileSync(path.join(rootDir, 'src/App.tsx'), 'utf8');
const renderRoots: Root[] = [];

beforeAll(async () => {
    if (!i18n.isInitialized) {
        await i18n.use(initReactI18next).init({
            lng: 'zh-CN',
            fallbackLng: 'zh-CN',
            resources: {
                'zh-CN': { translation: zhCN },
                en: { translation: en },
                in: { translation: id },
            },
            interpolation: { escapeValue: false },
        });
    }
    i18n.addResourceBundle('zh-CN', 'translation', zhCN, true, true);
    await i18n.changeLanguage('zh-CN');
});

afterEach(() => {
    for (const root of renderRoots.splice(0)) {
        act(() => root.unmount());
    }
    document.body.innerHTML = '';
});

const installElectron = () => ({
    onWindowFullscreenChanged: vi.fn((callback: (fullscreen: boolean) => void) => () => { void callback; }),
    isWindowMaximized: vi.fn(async () => false),
    isWindowFullscreen: vi.fn(async () => false),
    toggleFullscreenWindow: vi.fn(),
    minimizeWindow: vi.fn(),
    toggleMaximizeWindow: vi.fn(),
    closeWindow: vi.fn(),
    openRemoteControl: vi.fn(),
    setMainWindowClickThroughEnabled: vi.fn(),
    setMainWindowClickThroughUnlockHover: vi.fn(),
});

const renderShell = (overrides: Partial<React.ComponentProps<typeof AppShell>> = {}) => {
    if (!(window as unknown as { electron?: unknown }).electron) {
        (window as unknown as { electron: unknown }).electron = installElectron();
    }
    const onEnterWallpaperMode = vi.fn();
    const container = document.createElement('div');
    document.body.appendChild(container);
    const root = createRoot(container);
    renderRoots.push(root);
    act(() => {
        root.render(
            <AppShell
                appStyle={{}}
                isElectronWindow
                hideFullscreenButton={false}
                usesCustomWindowChrome
                useCustomWindowRadius={false}
                showTransparentWindowBorder={false}
                isPlayerView={false}
                isTitlebarRevealed
                alwaysShowMainWindowTitlebar
                isMainWindowClickThroughEnabled={false}
                showTitlebarWallpaperEntry
                onEnterWallpaperMode={onEnterWallpaperMode}
                onClickThroughTransportAction={vi.fn()}
                isDaylight
                theme={'light' as never}
                audioElement={null}
                {...overrides}
            >
                <div />
            </AppShell>,
        );
    });
    return { container, onEnterWallpaperMode };
};

describe('titlebar wallpaper entry', () => {
    it('shows a wallpaper icon button with the new copy and no lock icon', () => {
        const { container } = renderShell();
        const button = container.querySelector('button[aria-label="进入壁纸模式"]');
        expect(button).toBeTruthy();
        expect(button?.getAttribute('title')).toBe('进入壁纸模式');
        expect(button?.querySelector('.lucide-wallpaper')).toBeTruthy();
        expect(button?.querySelector('.lucide-lock, .lucide-lock-open')).toBeNull();
        expect(container.querySelector('.lucide-lock, .lucide-lock-open')).toBeNull();
    });

    it('calls the wallpaper entry handler when clicked and does not touch click-through IPC', () => {
        const electron = installElectron();
        (window as unknown as { electron: unknown }).electron = electron;
        const { container, onEnterWallpaperMode } = renderShell();
        const button = container.querySelector('button[aria-label="进入壁纸模式"]') as HTMLButtonElement;
        act(() => { button.click(); });
        expect(onEnterWallpaperMode).toHaveBeenCalledTimes(1);
        expect(electron.setMainWindowClickThroughEnabled).not.toHaveBeenCalled();
        expect(electron.setMainWindowClickThroughUnlockHover).not.toHaveBeenCalled();
    });

    it('keeps the visibility rule: shown when the titlebar is revealed, hidden in click-through until the hotspot is active', () => {
        const revealed = renderShell({ isTitlebarRevealed: true, showTitlebarWallpaperEntry: true });
        const revealedButton = revealed.container.querySelector('button[aria-label="进入壁纸模式"]');
        expect(revealedButton?.className).toContain('pointer-events-auto');
        expect(revealedButton?.className).not.toContain('opacity-0');

        const hidden = renderShell({ isTitlebarRevealed: false, showTitlebarWallpaperEntry: false });
        const hiddenButton = hidden.container.querySelector('button[aria-label="进入壁纸模式"]');
        expect(hiddenButton?.className).toContain('pointer-events-none');
        expect(hiddenButton?.className).toContain('opacity-0');

        // App 侧显隐来源不变：点击穿透时看热区，平时看标题栏是否露出。
        expect(appSource).toContain('showTitlebarWallpaperEntry={isMainWindowClickThroughEnabled ? isClickThroughToggleHotspotActive : isTitlebarRevealed}');
        expect(appShellSource).toContain('visible={isMainWindowClickThroughEnabled && showTitlebarWallpaperEntry}');
    });

    it('the App handler enters wallpaper mode and no longer toggles click-through', () => {
        expect(appSource.replace(/\s+/g, ' ')).toContain(
            'onEnterWallpaperMode={() => { useDesktopSettingsStore.getState().handleToggleWallpaperMode(true); }}',
        );
        expect(appSource).not.toContain('onToggleMainWindowClickThrough');
        expect(appShellSource).not.toContain('setMainWindowClickThroughEnabled');
        expect(appShellSource).not.toContain('showMainWindowClickThroughToggle');
        expect(appShellSource).toContain('onClick={onEnterWallpaperMode}');
    });

    it('has the new copy in all three locales and drops the old lock copy', () => {
        expect((zhCN as { remote: Record<string, string> }).remote.enterWallpaperMode).toBe('进入壁纸模式');
        expect((en as { remote: Record<string, string> }).remote.enterWallpaperMode).toBe('Enter Wallpaper Mode');
        expect((id as { remote: Record<string, string> }).remote.enterWallpaperMode).toBe('Masuk Mode Wallpaper');
        for (const locale of [zhCN, en, id] as Array<{ remote: Record<string, string> }>) {
            expect(locale.remote.enableClickThrough).toBeUndefined();
            expect(locale.remote.disableClickThrough).toBeUndefined();
        }
    });
});
