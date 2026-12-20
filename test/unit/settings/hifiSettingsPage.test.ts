// @vitest-environment jsdom
import React, { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import type { HifiDevice, HifiRuntimeStatus } from '../../../src/types/hifi';

// test/unit/settings/hifiSettingsPage.test.ts
// The playback engine settings of the 播放控制 page against a fake window.electron.hifi: the engine is
// a choice between Web Audio and mpv, with the scope and what mpv turns off spelled out; the first
// switch to mpv asks about full volume; everything about mpv shows only while mpv is chosen (and the
// search leaves it out the same way); the mpv line says what is in use (or why nothing is), Linux gets
// saved device keeps its name before the list is read, DoP is drawn on Windows with its warning,
// the exclusive switch is always offered, device names are unmarked, there is no known-limits group
// any more, and a build without the engine has nothing to switch.
// The groups read the platform when they load, so each case loads them afresh.

vi.mock('react-i18next', () => ({
    useTranslation: () => ({
        t: (key: string, options?: Record<string, unknown>) => (options ? `${key}:${JSON.stringify(options)}` : key),
    }),
}));

// The real dialog is a portal sheet; the page only needs the question asked and answered.
vi.mock('../../../src/components/shared/ConfirmDialog', async () => {
    const { createElement } = await import('react');
    return {
        default: ({ isOpen, title, onConfirm, onClose }: { isOpen: boolean; title: string; onConfirm: () => void; onClose: () => void }) => (
            isOpen
                ? createElement('div', { 'data-confirm': title },
                    createElement('button', { type: 'button', onClick: onConfirm }, 'confirm'),
                    createElement('button', { type: 'button', onClick: onClose }, 'cancel'))
                : null
        ),
    };
});

const runtimeStatus = (patch: Partial<HifiRuntimeStatus> = {}): HifiRuntimeStatus => ({
    available: true,
    path: '/usr/bin/mpv',
    version: '0.41.0',
    source: 'system',
    errorCode: null,
    manualPathRejected: false,
    platform: 'win32',
    arch: 'x64',
    dopCapable: false,
    ...patch,
});

const fakeHifiApi = (runtime: HifiRuntimeStatus, devices: HifiDevice[] = []) => ({
    getRuntimeStatus: vi.fn(async () => runtime),
    detectRuntime: vi.fn(async () => runtime),
    pickRuntimePath: vi.fn(async () => null),
    configure: vi.fn(async () => {}),
    listDevices: vi.fn(async () => devices),
    probeOutput: vi.fn(async () => null),
    onState: () => () => {},
    onClock: () => () => {},
    onError: () => () => {},
    onReadRequest: () => () => {},
});

let root: Root | null = null;
let host: HTMLDivElement;

/** Loads the page as the given desktop OS would and renders it once the runtime answer is in. */
const renderPage = async (
    platform: string,
    runtime: HifiRuntimeStatus,
    storage: Record<string, string> = {},
    { withEngine = true, devices = [] as HifiDevice[] } = {},
) => {
    vi.resetModules();
    window.localStorage.clear();
    Object.entries(storage).forEach(([key, value]) => window.localStorage.setItem(key, value));
    const api = fakeHifiApi(runtime, devices);
    (window as any).electron = withEngine ? { platform, hifi: api } : { platform };
    const { default: HifiSettings } = await import('../../../src/components/modal/settings/pages/hifi/HifiSettings');
    const { useHifiSettingsStore } = await import('../../../src/stores/useHifiSettingsStore');
    const { useHifiEngineStore } = await import('../../../src/services/hifi/hifiEngine');
    const { O } = await import('../../../src/components/modal/settings/pages/hifi/options');
    host = document.createElement('div');
    document.body.append(host);
    root = createRoot(host);
    await act(async () => {
        root!.render(React.createElement(HifiSettings));
    });
    return { api, settings: useHifiSettingsStore, engine: useHifiEngineStore, options: O };
};

const rowOf = (rowId: string) => host.querySelector(`[data-settings-row="${rowId}"]`) as HTMLElement;
const click = async (element: Element) => {
    await act(async () => {
        element.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true, detail: 1 }));
    });
};
/** The text a reader sees: Segmented draws the chosen label inside the mark under aria-hidden. */
const shownText = (node: Node): string => {
    if (node.nodeType === Node.TEXT_NODE) return node.textContent ?? '';
    if (node.nodeType !== Node.ELEMENT_NODE) return '';
    if ((node as Element).getAttribute('aria-hidden') === 'true') return '';
    return [...node.childNodes].map(shownText).join('');
};
const buttonWithText = (text: string) => [...document.querySelectorAll('button')].find(item => shownText(item) === text);
/** mpv is the chosen engine. */
const MPV = { folia_hifi_enabled: 'true' };
const unmount = async () => {
    await act(async () => {
        root?.unmount();
    });
    host.remove();
    root = null;
};
/** Opens the output device list with a pointer click (which reads the devices) and returns its option texts. */
const deviceOptionTexts = async () => {
    await click(rowOf('hifiAudioDevice').querySelector('[role="combobox"]')!);
    return [...document.querySelectorAll('[role="option"]')].map(item => item.textContent);
};

beforeAll(async () => {
    (globalThis as any).IS_REACT_ACT_ENVIRONMENT = true;
    // The first transform of the groups and the stores they pull in is slow under a full parallel run;
    // paying it here keeps it out of the first case's 5 s (each case still loads them afresh).
    await import('../../../src/components/modal/settings/pages/hifi/HifiSettings');
}, 60_000);

afterEach(async () => {
    await act(async () => {
        root?.unmount();
    });
    host?.remove();
    root = null;
    delete (window as any).electron;
});

describe('playback engine settings', () => {
    it('offers the engine as a choice between Web Audio and mpv, and says it only applies to local files and Navidrome', async () => {
        const { options } = await renderPage('win32', runtimeStatus());
        const row = rowOf('hifiEnabled');
        expect(row.textContent).toContain('hifi.settings.engine');
        expect(row.textContent).toContain('hifi.settings.engineDesc');
        expect(buttonWithText('hifi.settings.engineWeb')!.getAttribute('aria-pressed')).toBe('true');
        expect(buttonWithText('hifi.settings.engineMpv')!.getAttribute('aria-pressed')).toBe('false');
        // With Web Audio, nothing about mpv is drawn, and the search leaves it out the same way.
        for (const rowId of ['hifiRuntime', 'hifiMpvPath', 'hifiAudioDevice', 'hifiExclusive', 'hifiSoftwareVolume', 'hifiDsdMode']) {
            expect(rowOf(rowId), rowId).toBeNull();
        }
        expect(host.querySelector('[data-settings-anchor="hifiOutput"]')).toBeNull();
        expect(host.textContent).not.toContain('hifi.settings.engineMpvNotice');
        expect(options.runtime.available?.()).toBe(false);
        expect(options.device.group.available?.()).toBe(false);
    });

    it('asks about full volume the first time mpv is chosen, and only switches once accepted', async () => {
        const { settings } = await renderPage('win32', runtimeStatus());

        await click(buttonWithText('hifi.settings.engineMpv')!);
        expect(document.querySelector('[data-confirm="hifi.settings.confirmTitle"]')).not.toBeNull();
        expect(settings.getState().enabled).toBe(false);

        await click(buttonWithText('cancel')!);
        expect(settings.getState()).toMatchObject({ enabled: false, volumeConfirmed: false });

        await click(buttonWithText('hifi.settings.engineMpv')!);
        await click(buttonWithText('confirm')!);
        expect(settings.getState()).toMatchObject({ enabled: true, volumeConfirmed: true });
        expect(document.querySelector('[data-confirm]')).toBeNull();

        await click(buttonWithText('hifi.settings.engineWeb')!);
        expect(settings.getState().enabled).toBe(false);
    });

    it('switches to mpv without asking once the warning was accepted, and then shows what mpv turns off and its settings', async () => {
        const { settings, options } = await renderPage('win32', runtimeStatus(), { folia_hifi_volume_confirmed: 'true' });

        await click(buttonWithText('hifi.settings.engineMpv')!);
        expect(document.querySelector('[data-confirm]')).toBeNull();
        expect(settings.getState().enabled).toBe(true);
        expect(host.textContent).toContain('hifi.settings.engineMpvNotice');
        for (const rowId of ['hifiRuntime', 'hifiMpvPath', 'hifiAudioDevice', 'hifiExclusive', 'hifiSoftwareVolume', 'hifiDsdMode']) {
            expect(rowOf(rowId), rowId).not.toBeNull();
        }
        expect(options.runtime.available?.()).toBe(true);
        expect(options.device.group.available?.()).toBe(true);
    });

    it('says which mpv is in use and where it came from, without the file path', async () => {
        await renderPage('win32', runtimeStatus({ source: 'downloaded' }), MPV);

        const row = rowOf('hifiRuntime');
        expect(row.textContent).toContain('hifi.settings.runtimeFound:{"version":"0.41.0","source":"hifi.settings.sourceDownloaded"}');
        expect(row.textContent).not.toContain('/usr/bin/mpv');
    });

    it('names an mpv that is too old', async () => {
        await renderPage('win32', runtimeStatus({ available: false, version: '0.36.0', errorCode: 'MPV_TOO_OLD' }), MPV);

        const row = rowOf('hifiRuntime');
        expect(row.textContent).toContain('hifi.settings.runtimeTooOld:{"version":"0.36.0"}');
    });

    it('says so when the chosen file could not be used', async () => {
        await renderPage('win32', runtimeStatus({ available: false, path: null, version: null, source: null, errorCode: 'MPV_NOT_FOUND', manualPathRejected: true }), MPV);

        expect(rowOf('hifiRuntime').textContent).toContain('hifi.settings.runtimeNotFound');
        expect(host.textContent).toContain('hifi.settings.manualPathRejected');
    });

    it('keeps the saved device under its saved name before the list is read, and does not start mpv for it', async () => {
        const { api } = await renderPage('win32', runtimeStatus(), {
            ...MPV,
            folia_hifi_audio_device: 'wasapi/{dac}',
            folia_hifi_audio_device_label: 'My DAC',
        });

        expect(rowOf('hifiAudioDevice').querySelector('[role="combobox"]')?.textContent).toContain('My DAC');
        expect(api.listDevices).not.toHaveBeenCalled();
    });

    it('draws the DSD choice on Windows, keeping the warning beside it', async () => {
        const { options } = await renderPage('win32', runtimeStatus({ dopCapable: true }), MPV);
        expect(options.dsdMode.available?.()).toBe(true);
        expect((buttonWithText('hifi.settings.dsdDop') as HTMLButtonElement).disabled).toBe(false);
        expect(host.textContent).toContain('hifi.settings.dopWarning');
        expect(host.textContent).toContain('hifi.settings.dopCapable');
    });

    it('keeps the exclusive switch and its takeover wording on Windows', async () => {
        await renderPage('win32', runtimeStatus(), MPV);
        expect(rowOf('hifiExclusive').textContent).toContain('hifi.settings.exclusiveDesc');
        expect(rowOf('hifiExclusive').querySelector('[role="switch"]')).not.toBeNull();
        expect(rowOf('hifiAudioDevice').textContent).not.toContain('hifi.settings.deviceLinuxHint');
    });

    it('keeps device names unmarked on Windows', async () => {
        await renderPage('win32', runtimeStatus(), MPV, {
            devices: [{ name: 'wasapi/{dac}', description: 'USB DAC', driver: 'wasapi', direct: true }],
        });

        expect(await deviceOptionTexts()).toEqual(['hifi.settings.deviceAuto', 'USB DAC']);
    });

    it('lists no known limits and no long notes any more', async () => {
        await renderPage('win32', runtimeStatus(), MPV);
        expect(host.textContent).not.toMatch(/hifi\.settings\.limit/);
        expect(host.textContent).not.toContain('hifi.settings.exclusiveLinuxNote');
        expect(host.textContent).not.toContain('hifi.settings.softwareVolumeNote');
        expect(host.textContent).not.toContain('hifi.settings.mpvPathDesc');
        expect(host.textContent).not.toContain('hifi.settings.scopeFoot');
    });

    it('asks for exclusive mode for DoP with the shared switch', async () => {
        const dopShared = { ...MPV, folia_hifi_dsd_mode: 'dop', folia_hifi_exclusive: 'false' };
        await renderPage('win32', runtimeStatus({ dopCapable: true }), dopShared);
        expect(host.textContent).toContain('hifi.settings.dopNeedsExclusive');
    });

    it('has nothing to switch in a build without the engine, where the palette offers no switch either', async () => {
        await renderPage('win32', runtimeStatus(), {}, { withEngine: false });
        expect(rowOf('hifiEnabled').querySelector('[inert]')).not.toBeNull();
        expect(rowOf('hifiEnabled').textContent).toContain('hifi.settings.unsupported');
        await unmount();
        // A saved mpv choice in such a build still cannot be switched anywhere.
        await renderPage('win32', runtimeStatus(), MPV, { withEngine: false });
        for (const rowId of ['hifiEnabled', 'hifiExclusive', 'hifiSoftwareVolume']) {
            expect(rowOf(rowId).querySelector('[inert]')).not.toBeNull();
        }
    });
});
