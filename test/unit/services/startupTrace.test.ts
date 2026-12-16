// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest';

const bridgeWindow = window as unknown as { electron?: { startupTrace?: (entry: unknown) => void } };

describe('startupTrace (renderer)', () => {
    afterEach(() => {
        delete bridgeWindow.electron;
        vi.restoreAllMocks();
    });

    it('sends each milestone once and forwards longtask details', async () => {
        const startupTrace = vi.fn();
        bridgeWindow.electron = { startupTrace };
        vi.resetModules();
        const mod = await import('../../../src/services/debug/startupTrace');

        mod.markStartupOnce('splashHidden');
        mod.markStartupOnce('splashHidden');
        expect(startupTrace).toHaveBeenCalledTimes(1);
        expect(startupTrace.mock.calls[0][0]).toMatchObject({ name: 'splashHidden' });

        mod.markStartup('longtask', '60ms at 10ms');
        expect(startupTrace).toHaveBeenCalledTimes(2);
        expect(startupTrace.mock.calls[1][0]).toMatchObject({ name: 'longtask', detail: '60ms at 10ms' });
    });

    it('does not throw when the electron bridge or a mark detail is rejected', async () => {
        const startupTrace = vi.fn(() => {
            throw new Error('channel closed');
        });
        bridgeWindow.electron = { startupTrace };
        vi.resetModules();
        const mod = await import('../../../src/services/debug/startupTrace');

        expect(() => mod.markStartup('bootstrapStart')).not.toThrow();
        expect(startupTrace).toHaveBeenCalledTimes(1);
    });
});
