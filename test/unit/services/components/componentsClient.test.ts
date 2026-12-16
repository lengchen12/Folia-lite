import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import {
    componentsAvailable,
    downloadComponent,
    formatComponentBytes,
    importComponent,
    listComponents,
    onComponentDownloadProgress,
    openComponentFolder,
    verifyComponent,
    type ComponentsSnapshot,
} from '../../../../src/services/components/componentsClient';

// test/unit/services/components/componentsClient.test.ts
// 外部组件页的渲染层客户端：浏览器构建没有主进程时每一句都要明确说「不支持」，
// 主进程抛错时降级成可读的结果而不是把异常抛到页面；目录打开失败回报 false。

const snapshot: ComponentsSnapshot = {
    root: '/components',
    modelsRoot: '/components/models',
    bundledModelsDir: null,
    manifestFile: '/components/manifest.json',
    bundledNames: [],
    entries: [],
};

const setWindow = (electron?: Record<string, unknown>) => {
    vi.stubGlobal('window', electron === undefined ? {} : { electron });
};

beforeEach(() => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
});

afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
});

describe('componentsClient without a main process', () => {
    it('reports unavailable and returns the "unsupported" answers', async () => {
        vi.stubGlobal('window', undefined);
        expect(componentsAvailable()).toBe(false);
        await expect(listComponents()).resolves.toBeNull();
        await expect(verifyComponent('sherpa')).resolves.toEqual({ ok: false, status: 'unsupported', reason: 'unsupported' });
        await expect(importComponent('sherpa')).resolves.toEqual({ ok: false, status: 'failed', reason: 'unsupported', detail: null, path: null });
        await expect(downloadComponent('sherpa')).resolves.toEqual({ ok: false, status: 'failed', reason: 'unsupported', detail: null, path: null });
        await expect(openComponentFolder({ scope: 'root' })).resolves.toBe(false);
        const unsubscribe = onComponentDownloadProgress(() => {});
        expect(typeof unsubscribe).toBe('function');
        expect(() => unsubscribe()).not.toThrow();
    });

    it('also says unavailable when there is a window but no electron bridge', async () => {
        setWindow();
        expect(componentsAvailable()).toBe(false);
        await expect(listComponents()).resolves.toBeNull();
        await expect(verifyComponent('sherpa')).resolves.toMatchObject({ status: 'unsupported' });
        await expect(openComponentFolder({ scope: 'root' })).resolves.toBe(false);
    });
});

describe('componentsClient with the electron bridge', () => {
    it('lists components through the main process and forwards the verify option', async () => {
        const list = vi.fn().mockResolvedValue(snapshot);
        setWindow({ listComponents: list });
        expect(componentsAvailable()).toBe(true);
        await expect(listComponents({ verify: true })).resolves.toBe(snapshot);
        expect(list).toHaveBeenCalledWith({ verify: true });
        await listComponents();
        expect(list).toHaveBeenLastCalledWith(undefined);
    });

    it('turns a failed list read into null and logs it', async () => {
        setWindow({ listComponents: vi.fn().mockRejectedValue(new Error('manifest gone')) });
        await expect(listComponents()).resolves.toBeNull();
        expect(console.error).toHaveBeenCalledWith('[components] the list could not be read:', expect.any(Error));
    });

    it('passes verify / import / download through and degrades their errors', async () => {
        const verify = vi.fn().mockResolvedValue({ ok: true, status: 'ready' });
        const importOne = vi.fn().mockResolvedValue({ ok: true, status: 'ready', reason: null, detail: null, path: '/components/sherpa' });
        const downloadOne = vi.fn().mockResolvedValue({ ok: true, status: 'ready', reason: null, detail: null, path: '/components/sherpa' });
        setWindow({
            listComponents: vi.fn(),
            verifyComponent: verify,
            importComponent: importOne,
            downloadComponent: downloadOne,
        });

        await expect(verifyComponent('sherpa')).resolves.toEqual({ ok: true, status: 'ready' });
        await expect(importComponent('sherpa')).resolves.toMatchObject({ ok: true, status: 'ready', path: '/components/sherpa' });
        await expect(downloadComponent('sherpa')).resolves.toMatchObject({ ok: true, status: 'ready' });
        expect(verify).toHaveBeenCalledWith('sherpa');
        expect(importOne).toHaveBeenCalledWith('sherpa');
        expect(downloadOne).toHaveBeenCalledWith('sherpa');

        verify.mockRejectedValueOnce(new Error('hash failure'));
        importOne.mockRejectedValueOnce(new Error('copy failure'));
        downloadOne.mockRejectedValueOnce(new Error('network down'));
        await expect(verifyComponent('sherpa')).resolves.toEqual({ ok: false, status: 'error', reason: 'error' });
        await expect(importComponent('sherpa')).resolves.toMatchObject({ ok: false, status: 'failed', reason: 'failed', detail: null, path: null });
        await expect(downloadComponent('sherpa')).resolves.toMatchObject({ ok: false, status: 'failed', reason: 'failed', detail: null, path: null });
    });

    it('forwards download progress and returns the bridge unsubscribe', () => {
        const unsubscribe = vi.fn();
        const onProgress = vi.fn(() => unsubscribe);
        setWindow({ listComponents: vi.fn(), onComponentDownloadProgress: onProgress });
        const listener = vi.fn();
        const returned = onComponentDownloadProgress(listener);
        expect(onProgress).toHaveBeenCalledWith(listener);
        returned();
        expect(unsubscribe).toHaveBeenCalledTimes(1);
    });

    it('opens folders only when the bridge reports success', async () => {
        const open = vi.fn().mockResolvedValue({ opened: false });
        setWindow({ listComponents: vi.fn(), openComponentFolder: open });
        await expect(openComponentFolder({ scope: 'component', id: 'sherpa' })).resolves.toBe(true);
        expect(open).toHaveBeenCalledWith({ scope: 'component', id: 'sherpa' });

        open.mockResolvedValueOnce({ opened: 'Access denied' });
        await expect(openComponentFolder({ scope: 'root' })).resolves.toBe(false);

        open.mockRejectedValueOnce(new Error('no shell'));
        await expect(openComponentFolder({ scope: 'root' })).resolves.toBe(false);
    });
});

describe('formatComponentBytes', () => {
    it('shows a dash for missing or non-positive sizes', () => {
        expect(formatComponentBytes(0)).toBe('—');
        expect(formatComponentBytes(-1)).toBe('—');
        expect(formatComponentBytes(Number.NaN)).toBe('—');
        expect(formatComponentBytes(Number.POSITIVE_INFINITY)).toBe('—');
    });

    it('uses binary units with readable precision', () => {
        expect(formatComponentBytes(1)).toBe('1 B');
        expect(formatComponentBytes(1023)).toBe('1023 B');
        expect(formatComponentBytes(1024)).toBe('1.0 KB');
        expect(formatComponentBytes(1536)).toBe('1.5 KB');
        expect(formatComponentBytes(100 * 1024)).toBe('100 KB');
        expect(formatComponentBytes(1024 ** 2)).toBe('1.0 MB');
        expect(formatComponentBytes(12.5 * 1024 * 1024)).toBe('12.5 MB');
        expect(formatComponentBytes(2 * 1024 ** 3)).toBe('2.0 GB');
    });
});
