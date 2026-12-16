import { createRequire } from 'node:module';
import { describe, expect, it } from 'vitest';

const require = createRequire(import.meta.url);
const { createStartupTrace } = require('../../../electron/startupTrace.cjs') as {
    createStartupTrace: (options: {
        filePath: string;
        startAt?: number;
        now?: () => number;
        appendFile?: (filePath: string, line: string, encoding: string) => Promise<void>;
    }) => { mark: (source: string, name: string, detail?: string) => void; filePath: string };
};

describe('startupTrace (main process)', () => {
    it('writes one line per mark with source, relative time and detail', async () => {
        let time = 1000;
        const lines: string[] = [];
        const trace = createStartupTrace({
            filePath: '/tmp/startup-trace.log',
            startAt: 1000,
            now: () => {
                time += 25;
                return time;
            },
            appendFile: async (_filePath, line) => {
                lines.push(line);
            },
        });

        trace.mark('main', 'moduleLoaded');
        trace.mark('renderer', 'bootstrapStart', 'cold');
        trace.mark('renderer', '', 'ignored');
        await new Promise(resolve => setTimeout(resolve, 0));

        expect(lines).toHaveLength(2);
        expect(lines[0]).toContain('+25ms [main] moduleLoaded\n');
        expect(lines[1]).toContain('+50ms [renderer] bootstrapStart cold\n');
    });

    it('keeps writing after a failed append and swallows the error', async () => {
        const lines: string[] = [];
        let calls = 0;
        const trace = createStartupTrace({
            filePath: '/tmp/startup-trace.log',
            startAt: 0,
            now: () => 1,
            appendFile: async (_filePath, line) => {
                calls += 1;
                if (calls === 1) throw new Error('disk busy');
                lines.push(line);
            },
        });

        trace.mark('main', 'first');
        trace.mark('main', 'second');
        await new Promise(resolve => setTimeout(resolve, 0));

        expect(lines).toHaveLength(1);
        expect(lines[0]).toContain('[main] second');
    });

    it('does nothing without a file path', () => {
        const trace = createStartupTrace({ filePath: '' });
        expect(trace.filePath).toBe('');
        expect(() => trace.mark('main', 'moduleLoaded')).not.toThrow();
    });
});
