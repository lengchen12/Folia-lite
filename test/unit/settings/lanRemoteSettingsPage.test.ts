// @vitest-environment jsdom
import React, { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { LanRemoteStatus } from '../../../src/types/lanRemote';

// test/unit/settings/lanRemoteSettingsPage.test.ts
// The LAN remote group against a fake window.electron.lanRemote API: default off with only the
// switch, the running line and address order (physical before virtual), the QR code with the full
// URL, regeneration and its three-second notice, port-in-use and no-network errors, polling while
// enabled, disappearance on disable, and graceful behavior when the desktop bridge is missing.

vi.mock('react-i18next', () => ({
    useTranslation: () => ({
        t: (key: string, options?: Record<string, unknown>) => (options ? `${key}:${JSON.stringify(options)}` : key),
    }),
}));

(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const TOKEN = 'T'.repeat(43);
const PORT = 32110;
const LAN_IP = '192.168.1.20';
const VIRTUAL_IP = '172.20.0.1';
const URL_OF = (address: string, token = TOKEN) => `http://${address}:${PORT}/#t=${token}`;

const statusOf = (patch: Partial<LanRemoteStatus> = {}): LanRemoteStatus => ({
    enabled: true,
    running: true,
    port: PORT,
    token: TOKEN,
    urls: [URL_OF(LAN_IP), URL_OF(VIRTUAL_IP)],
    addresses: [{ address: LAN_IP, iface: 'Wi-Fi' }],
    error: null,
    clients: 0,
    ...patch,
});

let root: Root | null = null;
let host: HTMLDivElement;

const flush = async () => {
    await act(async () => {
        await Promise.resolve();
        await Promise.resolve();
    });
};

const mount = async (api: Record<string, unknown> | undefined, props: { compact?: boolean } = {}) => {
    vi.resetModules();
    (window as unknown as { electron?: unknown }).electron = api;
    const { default: LanRemoteGroup } = await import('../../../src/components/modal/settings/pages/LanRemoteGroup');
    host = document.createElement('div');
    document.body.append(host);
    root = createRoot(host);
    await act(async () => {
        root!.render(React.createElement(LanRemoteGroup, props));
    });
    await flush();
};

const unmount = async () => {
    await act(async () => {
        root?.unmount();
    });
    host.remove();
    root = null;
};

const switchOf = () => host.querySelector('[role="switch"]') as HTMLButtonElement;
const click = async (element: Element) => {
    await act(async () => {
        element.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true, detail: 1 }));
    });
    await flush();
};
const buttonWithText = (text: string) => [...host.querySelectorAll('button')].find(item => item.textContent?.includes(text));
const text = () => host.textContent ?? '';
const optionsText = () => [...document.querySelectorAll('[role="option"]')].map(item => item.textContent ?? '');

afterEach(async () => {
    if (root) {
        await unmount();
    }
    vi.useRealTimers();
    document.querySelectorAll('[role="option"]').forEach(() => {});
    vi.restoreAllMocks();
    delete (window as unknown as { electron?: unknown }).electron;
});

describe('LanRemoteGroup', () => {
    it('is off by default and only shows the switch', async () => {
        const off = statusOf({ enabled: false, running: false, token: null, urls: [], addresses: [], error: null });
        const getLanRemoteStatus = vi.fn(async () => off);
        const setLanRemoteEnabled = vi.fn(async () => off);
        await mount({ getLanRemoteStatus, setLanRemoteEnabled });

        expect(getLanRemoteStatus).toHaveBeenCalledTimes(1);
        const toggle = switchOf();
        expect(toggle.getAttribute('aria-checked')).toBe('false');
        expect(toggle.disabled).toBe(false);
        expect(host.textContent).toContain('options.lanRemoteTitle');
        expect(host.textContent).toContain('options.lanRemoteEnabled');
        expect(text()).not.toContain('options.lanRemoteChooseAddress');
        expect(host.querySelector('svg[role="img"]')).toBeNull();
        expect(host.querySelector('details')).toBeNull();
        expect(buttonWithText('options.lanRemoteRegenerate')).toBeUndefined();
    });

    it('draws a smaller QR only in the compact floating-panel variant', async () => {
        await mount({ getLanRemoteStatus: vi.fn(async () => statusOf()) }, { compact: true });
        const compactSvg = host.querySelector('svg[role="img"]') as SVGSVGElement | null;
        expect(compactSvg).not.toBeNull();
        expect(compactSvg?.getAttribute('width')).toBe('168');
        expect(compactSvg?.getAttribute('height')).toBe('168');

        await unmount();
        await mount({ getLanRemoteStatus: vi.fn(async () => statusOf()) });
        const regularSvg = host.querySelector('svg[role="img"]') as SVGSVGElement | null;
        expect(regularSvg?.getAttribute('width')).toBe('208');
    });

    it('turns on through the API and draws the QR, status, tutorial and physical-first addresses', async () => {
        const enabled = statusOf({
            addresses: [
                { address: VIRTUAL_IP, iface: 'vEthernet (WSL)' },
                { address: LAN_IP, iface: 'Wi-Fi' },
            ],
        });
        const off = statusOf({ enabled: false, running: false, token: null, urls: [], addresses: [] });
        const getLanRemoteStatus = vi.fn(async () => off);
        const setLanRemoteEnabled = vi.fn(async (next: boolean) => (next ? enabled : off));
        await mount({ getLanRemoteStatus, setLanRemoteEnabled });

        await click(switchOf());
        expect(setLanRemoteEnabled).toHaveBeenCalledWith(true);
        expect(switchOf().getAttribute('aria-checked')).toBe('true');
        const status = host.querySelector('[role="status"]');
        expect(status?.textContent).toContain('options.lanRemoteRunning:{"port":32110}');
        expect(text()).toContain('options.lanRemoteChooseAddress');
        expect(text()).not.toContain('options.lanRemoteAddressBare');
        expect(text()).toContain(`http://${LAN_IP}:${PORT}/`);
        expect(buttonWithText('options.lanRemoteCopy')).toBeDefined();
        const svg = host.querySelector('svg[role="img"]') as SVGSVGElement | null;
        expect(svg).not.toBeNull();
        expect(svg?.getAttribute('aria-label')).toBe(URL_OF(LAN_IP));
        expect(svg?.getAttribute('data-qr-version')).toBeTruthy();
        expect(Number(svg?.getAttribute('data-qr-size'))).toBeLessThanOrEqual(57);

        const details = host.querySelector('details');
        expect(details?.querySelector('summary')?.textContent).toContain('options.lanRemoteTutorialTitle');
        expect(details?.querySelectorAll('li')).toHaveLength(7);

        // Two adapters: the pick list opens with Wi-Fi before the virtual adapter.
        const trigger = host.querySelector('[role="combobox"]') as HTMLElement;
        await click(trigger);
        expect(optionsText()).toEqual([
            '192.168.1.20',
            '172.20.0.1',
        ]);
        const second = [...document.querySelectorAll('[role="option"]')][1] as HTMLElement;
        await click(second);
        expect((host.querySelector('svg[role="img"]') as SVGSVGElement).getAttribute('aria-label')).toBe(URL_OF(VIRTUAL_IP));
    });

    it('shows linked-local as a single address without a picker and skips virtual ones when real ones exist', async () => {
        const status = statusOf({
            addresses: [
                { address: '169.254.10.2', iface: 'Ethernet 2' },
                { address: '10.0.0.5', iface: 'Ethernet' },
            ],
            urls: [URL_OF('169.254.10.2'), URL_OF('10.0.0.5')],
        });
        await mount({ getLanRemoteStatus: vi.fn(async () => status) });
        expect(host.querySelector('[role="combobox"]')).toBeNull();
        expect((host.querySelector('svg[role="img"]') as SVGSVGElement).getAttribute('aria-label')).toBe(URL_OF('10.0.0.5'));
        expect(host.textContent).toContain('http://10.0.0.5:32110/');
        expect(host.textContent).not.toContain('Ethernet ·');

        const single = statusOf({
            addresses: [{ address: LAN_IP, iface: 'Wi-Fi' }],
            urls: [URL_OF(LAN_IP)],
        });
        await unmount();
        await mount({ getLanRemoteStatus: vi.fn(async () => single) });
        expect(host.querySelector('[role="combobox"]')).toBeNull();
        expect(host.textContent).toContain('http://192.168.1.20:32110/');
        expect(host.textContent).not.toContain('Wi-Fi ·');
        const dot = host.querySelector('[aria-hidden="true"].rounded-full') as HTMLElement;
        expect(dot.style.backgroundColor).toBe('rgb(76, 215, 164)');
    });

    it('regenerates the token, swaps the QR URL and clears the rotated notice after three seconds', async () => {
        vi.useFakeTimers();
        const before = statusOf();
        const freshToken = 'N'.repeat(43);
        const after = statusOf({
            token: freshToken,
            urls: [URL_OF(LAN_IP, freshToken), URL_OF(VIRTUAL_IP, freshToken)],
        });
        const regenerateLanRemoteToken = vi.fn(async () => after);
        await mount({ getLanRemoteStatus: vi.fn(async () => before), regenerateLanRemoteToken });

        const regenerate = buttonWithText('options.lanRemoteRegenerate') as HTMLButtonElement;
        await click(regenerate);
        expect(regenerateLanRemoteToken).toHaveBeenCalledTimes(1);
        expect((host.querySelector('svg[role="img"]') as SVGSVGElement).getAttribute('aria-label')).toBe(URL_OF(LAN_IP, freshToken));
        expect(host.textContent).toContain('options.lanRemoteTokenRotated');

        await act(async () => {
            await vi.advanceTimersByTimeAsync(3000);
        });
        expect(host.textContent).not.toContain('options.lanRemoteTokenRotated');
    });

    it('turns off through the API and hides the QR and tutorial', async () => {
        vi.useFakeTimers();
        const on = statusOf();
        const off = statusOf({ enabled: false, running: false, token: null, urls: [], addresses: [] });
        const setLanRemoteEnabled = vi.fn(async () => off);
        await mount({ getLanRemoteStatus: vi.fn(async () => on), setLanRemoteEnabled });

        expect(host.querySelector('svg[role="img"]')).not.toBeNull();
        await click(switchOf());
        expect(setLanRemoteEnabled).toHaveBeenCalledWith(false);
        expect(switchOf().getAttribute('aria-checked')).toBe('false');
        expect(host.querySelector('svg[role="img"]')).toBeNull();
        expect(host.querySelector('details')).toBeNull();
        expect(host.textContent).not.toContain('options.lanRemoteChooseAddress');
    });

    it.each([
        ['port-in-use', 'options.lanRemoteErrPortInUse'],
        ['bind-failed', 'options.lanRemoteErrBindFailed'],
        ['no-network', 'options.lanRemoteErrNoNetwork'],
    ] as const)('shows %s as an alert and never a QR without an address', async (code, key) => {
        const failed = statusOf({
            running: false,
            port: PORT,
            token: TOKEN,
            urls: [],
            addresses: [],
            error: { code, detail: 'EACCES' },
        });
        await mount({ getLanRemoteStatus: vi.fn(async () => failed) });
        const alert = host.querySelector('[role="alert"]');
        expect(alert?.textContent).toContain(key);
        expect(host.querySelector('svg[role="img"]')).toBeNull();
        expect(host.querySelector('details')).toBeNull();
        expect(switchOf().getAttribute('aria-checked')).toBe('true');
        expect(text()).toContain('options.lanRemoteStopped');
    });

    it('never draws a QR while the status has no token even if addresses exist', async () => {
        const noToken = statusOf({ token: null, urls: [] });
        await mount({ getLanRemoteStatus: vi.fn(async () => noToken) });
        expect(host.querySelector('svg[role="img"]')).toBeNull();
        expect(host.querySelector('details')).toBeNull();
    });

    it('polls the status while enabled and skips polling while the window is hidden', async () => {
        vi.useFakeTimers();
        const first = statusOf({ addresses: [{ address: LAN_IP, iface: 'Wi-Fi' }] });
        const moved = statusOf({
            addresses: [{ address: '192.168.1.99', iface: 'Ethernet' }],
            urls: [URL_OF('192.168.1.99')],
        });
        const getLanRemoteStatus = vi.fn()
            .mockResolvedValueOnce(first)
            .mockResolvedValueOnce(moved);
        await mount({ getLanRemoteStatus });
        expect(getLanRemoteStatus).toHaveBeenCalledTimes(1);

        await act(async () => {
            await vi.advanceTimersByTimeAsync(2000);
        });
        expect(getLanRemoteStatus).toHaveBeenCalledTimes(2);
        expect((host.querySelector('svg[role="img"]') as SVGSVGElement).getAttribute('aria-label')).toBe(URL_OF('192.168.1.99'));

        Object.defineProperty(document, 'visibilityState', { configurable: true, value: 'hidden' });
        try {
            await act(async () => {
                await vi.advanceTimersByTimeAsync(2000);
            });
            expect(getLanRemoteStatus).toHaveBeenCalledTimes(2);
        } finally {
            Object.defineProperty(document, 'visibilityState', { configurable: true, value: 'visible' });
        }
        await act(async () => {
            await vi.advanceTimersByTimeAsync(2000);
        });
        expect(getLanRemoteStatus).toHaveBeenCalledTimes(3);
    });

    it('survives a missing bridge, a failing status read, and a failing toggle', async () => {
        await mount(undefined);
        expect(switchOf().getAttribute('aria-checked')).toBe('false');
        await click(switchOf());
        expect(switchOf().disabled).toBe(false);
        expect(host.querySelector('[role="alert"]')).toBeNull();

        await unmount();
        const getLanRemoteStatus = vi.fn()
            .mockRejectedValueOnce(new Error('ipc down'))
            .mockResolvedValueOnce(statusOf());
        const setLanRemoteEnabled = vi.fn(async () => { throw new Error('ipc down'); });
        await mount({ getLanRemoteStatus, setLanRemoteEnabled });
        expect(host.textContent).toContain('options.lanRemoteTitle');
        await click(switchOf());
        expect(setLanRemoteEnabled).toHaveBeenCalledTimes(1);
        expect(getLanRemoteStatus).toHaveBeenCalledTimes(2);
        // The refresh after the failed toggle restored the real running status.
        expect(switchOf().getAttribute('aria-checked')).toBe('true');
    });

    it('stops polling and announcing after unmount while a toggle is in flight', async () => {
        vi.useFakeTimers();
        let resolveToggle: (value: LanRemoteStatus) => void = () => {};
        const pending = new Promise<LanRemoteStatus>((resolve) => { resolveToggle = resolve; });
        const off = statusOf({ enabled: false, running: false, token: null, urls: [], addresses: [] });
        const getLanRemoteStatus = vi.fn(async () => off);
        const setLanRemoteEnabled = vi.fn(async () => pending);
        const warn = vi.spyOn(console, 'error').mockImplementation(() => {});
        await mount({ getLanRemoteStatus, setLanRemoteEnabled });
        await click(switchOf());
        await unmount();
        resolveToggle(statusOf());
        await act(async () => {
            await vi.advanceTimersByTimeAsync(4000);
        });
        expect(getLanRemoteStatus).toHaveBeenCalledTimes(1);
        expect(warn).not.toHaveBeenCalled();
    });
});
