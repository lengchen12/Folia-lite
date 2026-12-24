import { createRequire } from 'node:module';
import { mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { describe, expect, it } from 'vitest';

const require = createRequire(import.meta.url);
const { createStartupTrace } = require('../../../electron/startupTrace.cjs') as {
    createStartupTrace: (options: {
        filePath: string;
        startAt?: number;
        now?: () => number;
        appendFile?: (filePath: string, line: string, encoding: string) => Promise<void>;
        maxBytes?: number;
        keepRotated?: number;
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

    it('rotates the log when it reaches the size limit and keeps writing to the main file', async () => {
        const directory = mkdtempSync(path.join(tmpdir(), 'folia-startup-trace-'));
        try {
            const filePath = path.join(directory, 'startup-trace.log');
            writeFileSync(filePath, 'x'.repeat(20));
            const trace = createStartupTrace({ filePath, startAt: 0, now: () => 1, maxBytes: 20 });
            trace.mark('main', 'afterRotate');
            await new Promise(resolve => setTimeout(resolve, 20));

            const rotated = readdirSync(directory).filter(name => name !== 'startup-trace.log');
            expect(rotated).toHaveLength(1);
            expect(rotated[0]).toMatch(/^startup-trace-.*\.log$/);
            expect(readFileSync(path.join(directory, rotated[0]), 'utf8')).toBe('x'.repeat(20));
            expect(readFileSync(filePath, 'utf8')).toContain('[main] afterRotate\n');
        } finally {
            rmSync(directory, { recursive: true, force: true });
        }
    });

    it('keeps only the newest rotated trace files', async () => {
        const directory = mkdtempSync(path.join(tmpdir(), 'folia-startup-trace-'));
        try {
            const filePath = path.join(directory, 'startup-trace.log');
            const oldNames = [
                'startup-trace-2000-01-01T00-00-00-000Z.log',
                'startup-trace-2000-01-02T00-00-00-000Z.log',
                'startup-trace-2000-01-03T00-00-00-000Z.log',
            ];
            for (const name of oldNames) writeFileSync(path.join(directory, name), 'old\n');
            writeFileSync(filePath, 'x'.repeat(20));
            const trace = createStartupTrace({
                filePath,
                startAt: 0,
                now: () => 1,
                maxBytes: 20,
                keepRotated: 2,
            });
            trace.mark('main', 'afterPrune');
            await new Promise(resolve => setTimeout(resolve, 20));

            const rotated = readdirSync(directory)
                .filter(name => name !== 'startup-trace.log')
                .sort();
            expect(rotated).toHaveLength(2);
            expect(rotated).toContain(oldNames[2]);
            expect(rotated.some(name => name !== oldNames[2])).toBe(true);
        } finally {
            rmSync(directory, { recursive: true, force: true });
        }
    });
});
