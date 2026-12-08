import { createRequire } from 'module';
import { afterEach, describe, expect, it, vi } from 'vitest';

// 钉住 HiFi 日志的时间戳：格式固定、原参数一个不动、console 在调用时才取（测试里后装的 spy 也要能拦到）。

const require = createRequire(import.meta.url);
const { createHifiLogs, formatHifiStamp } = require('../../../electron/hifi/hifiLog.cjs') as {
    createHifiLogs: (options?: {
        write?: (...args: unknown[]) => void;
        warn?: (...args: unknown[]) => void;
        clock?: () => Date;
    }) => {
        logInfo: (...args: unknown[]) => void;
        logWarn: (...args: unknown[]) => void;
    };
    formatHifiStamp: (at?: Date) => string;
};

describe('hifi logs', () => {
    afterEach(() => {
        vi.restoreAllMocks();
    });

    it('formats a millisecond stamp in local time, zero-padded', () => {
        expect(formatHifiStamp(new Date(2026, 10, 21, 7, 3, 9, 42))).toBe('07:03:09.042');
        expect(formatHifiStamp(new Date(2026, 10, 21, 23, 59, 59, 999))).toBe('23:59:59.999');
    });

    it('puts the stamp in front and keeps every argument', () => {
        const write = vi.fn();
        const warn = vi.fn();
        const logs = createHifiLogs({ write, warn, clock: () => new Date(2026, 10, 21, 7, 31, 42, 118) });
        const detail = { trackKey: 'local:1#e' };
        logs.logInfo('[HiFi] load ready', detail);
        logs.logWarn('[HiFi] engine error', detail);
        expect(write).toHaveBeenCalledWith('[07:31:42.118]', '[HiFi] load ready', detail);
        expect(warn).toHaveBeenCalledWith('[07:31:42.118]', '[HiFi] engine error', detail);
    });

    it('looks console up at call time, so a spy installed later still sees the line', () => {
        const logs = createHifiLogs({ clock: () => new Date(2026, 10, 21, 7, 31, 42, 118) });
        const spy = vi.spyOn(console, 'info').mockImplementation(() => {});
        logs.logInfo('[HiFi] the new song takes the exclusive output back');
        expect(spy).toHaveBeenCalledWith('[07:31:42.118]', '[HiFi] the new song takes the exclusive output back');
    });
});
