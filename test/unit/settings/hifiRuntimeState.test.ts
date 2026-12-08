import { describe, expect, it } from 'vitest';
import type { HifiRuntimeStatus } from '../../../src/types/hifi';
import { runtimeLine } from '../../../src/components/modal/settings/pages/hifi/runtimeState';

// test/unit/settings/hifiRuntimeState.test.ts
// Which line names the mpv in use, or why there is none.

const runtime = (patch: Partial<HifiRuntimeStatus> = {}): HifiRuntimeStatus => ({
    available: true,
    path: '/Applications/mpv.app/Contents/MacOS/mpv',
    version: '0.40.0',
    source: 'system',
    errorCode: null,
    manualPathRejected: false,
    platform: 'darwin',
    arch: 'arm64',
    dopCapable: false,
    ...patch,
});

const t = (key: string, values?: Record<string, string>) => (values ? `${key}:${JSON.stringify(values)}` : key);

describe('the HiFi runtime state', () => {
    it('names the mpv in use, or why there is none', () => {
        expect(runtimeLine(runtime(), t)).toEqual({ tone: 'ok', text: 'hifi.settings.runtimeFound:{"version":"0.40.0","source":"hifi.settings.sourceSystem"}' });
        expect(runtimeLine(runtime({ available: false, version: '0.36.0', errorCode: 'MPV_TOO_OLD' }), t))
            .toEqual({ tone: 'warn', text: 'hifi.settings.runtimeTooOld:{"version":"0.36.0"}' });
        expect(runtimeLine(runtime({ available: false, errorCode: 'MPV_NOT_FOUND' }), t)).toEqual({ tone: 'warn', text: 'hifi.settings.runtimeNotFound' });
        expect(runtimeLine(null, t)).toEqual({ text: 'hifi.settings.runtimeChecking' });
    });
});
