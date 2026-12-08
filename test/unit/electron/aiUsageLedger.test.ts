import { createRequire } from 'node:module';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';

// test/unit/electron/aiUsageLedger.test.ts
// The local token ledger: what one answer cost in each provider's wording, how those costs add up
// for a day, a week (Monday first), a month and a year, what a daily limit means, and how the file
// behaves when it holds lines from long ago or cannot be written at all.

const require = createRequire(import.meta.url);
const { normalizeUsage, aiDailyLimitState, startOfDay, startOfWeek, startOfMonth, startOfYear, createAiUsageLedger } = require('../../../electron/aiUsageLedger.cjs');

const dirs: string[] = [];
const tempDir = () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'folia-ai-usage-'));
    dirs.push(dir);
    return dir;
};
afterEach(() => {
    for (const dir of dirs.splice(0)) {
        fs.rmSync(dir, { recursive: true, force: true });
    }
});

describe('normalizeUsage', () => {
    it('reads the OpenAI shape, including cached tokens', () => {
        expect(normalizeUsage({
            prompt_tokens: 120,
            completion_tokens: 30,
            total_tokens: 150,
            prompt_tokens_details: { cached_tokens: 100 },
        })).toEqual({ prompt: 120, completion: 30, total: 150, cached: 100 });
    });

    it('reads the Gemini shape', () => {
        expect(normalizeUsage({
            promptTokenCount: 80,
            candidatesTokenCount: 20,
            totalTokenCount: 100,
            cachedContentTokenCount: 0,
        })).toEqual({ prompt: 80, completion: 20, total: 100, cached: 0 });
    });

    it('reads the Anthropic shape', () => {
        expect(normalizeUsage({ input_tokens: 70, output_tokens: 10 })).toEqual({
            prompt: 70, completion: 10, total: 80, cached: 0,
        });
    });

    it('is null when there is no count, or only zeros', () => {
        expect(normalizeUsage(null)).toBeNull();
        expect(normalizeUsage({})).toBeNull();
        expect(normalizeUsage({ prompt_tokens: 0, completion_tokens: 0, total_tokens: 0 })).toBeNull();
    });
});

describe('period starts', () => {
    // A Thursday, so a week that started on Monday is three days behind it.
    const thursday = new Date(2026, 11, 3, 15, 30, 0);

    it('starts the day at local midnight', () => {
        const start = new Date(startOfDay(thursday));
        expect([start.getHours(), start.getMinutes(), start.getSeconds(), start.getMilliseconds()]).toEqual([0, 0, 0, 0]);
        expect(start.getDate()).toBe(3);
    });

    it('starts the week on Monday', () => {
        expect(new Date(startOfWeek(thursday)).getDate()).toBe(30);
        expect(new Date(startOfWeek(new Date(2026, 11, 2, 9, 0, 0))).getDate()).toBe(30);
    });

    it('starts the month and the year at their first day', () => {
        expect(new Date(startOfMonth(thursday)).getDate()).toBe(1);
        expect(new Date(startOfMonth(thursday)).getMonth()).toBe(11);
        expect(new Date(startOfYear(thursday)).getDate()).toBe(1);
        expect(new Date(startOfYear(thursday)).getMonth()).toBe(0);
    });
});

describe('aiDailyLimitState', () => {
    it('never stops an ask when there is no limit', () => {
        expect(aiDailyLimitState({ limit: 0, used: 10_000_000 })).toMatchObject({ limit: 0, used: 10_000_000, reached: false });
    });

    it('lets the ask that is the last one through, then stops the next', () => {
        expect(aiDailyLimitState({ limit: 1000, used: 999 }).reached).toBe(false);
        expect(aiDailyLimitState({ limit: 1000, used: 1000 }).reached).toBe(true);
        expect(aiDailyLimitState({ limit: 1000, used: 1001 }).reached).toBe(true);
    });
});

describe('createAiUsageLedger', () => {
    const now = new Date(2026, 11, 4, 12, 0, 0);
    const at = (day: number, hour = 12) => new Date(2026, 11, day, hour, 0, 0);

    it('adds a task up, and each window from its own start', () => {
        const filePath = path.join(tempDir(), 'usage.jsonl');
        const ledger = createAiUsageLedger({ filePath, now: () => now });
        ledger.record({ task: 'theme', provider: 'deepseek', model: 'deepseek-flash', usage: { prompt_tokens: 100, completion_tokens: 20, total_tokens: 120 }, at: at(4, 9) });
        ledger.record({ task: 'theme', provider: 'deepseek', model: 'deepseek-flash', usage: { prompt_tokens: 50, completion_tokens: 10, total_tokens: 60 }, at: at(4, 10) });
        ledger.record({ task: 'polish', provider: 'deepseek', model: 'deepseek-flash', usage: { prompt_tokens: 300, completion_tokens: 100, total_tokens: 400 }, at: at(2) });
        ledger.record({ task: 'translate', provider: 'deepseek', model: 'deepseek-flash', usage: { prompt_tokens: 900, completion_tokens: 300, total_tokens: 1200 }, at: new Date(2026, 10, 30, 12) });

        const summary = ledger.summary({ at: now });
        expect(summary.day).toBe(180);
        // Monday of that week is 30 November, so the month-old line is in the week but not the month.
        expect(summary.week).toBe(1780);
        expect(summary.month).toBe(580);
        expect(summary.year).toBe(1780);
        const theme = summary.tasks.find((row: { task: string }) => row.task === 'theme');
        expect(theme).toMatchObject({ calls: 2, total: 180, average: 90 });
        expect(summary.updatedAt).toBe(now.toISOString());
    });

    it('ignores lines older than its retention window', () => {
        const filePath = path.join(tempDir(), 'usage.jsonl');
        const old = { at: new Date(2025, 0, 1).getTime(), task: 'theme', provider: 'deepseek', model: 'm', prompt: 999, completion: 999, total: 1998, cached: 0 };
        const fresh = { at: now.getTime(), task: 'theme', provider: 'deepseek', model: 'm', prompt: 1, completion: 1, total: 2, cached: 0 };
        fs.writeFileSync(filePath, `${JSON.stringify(old)}\n${JSON.stringify(fresh)}\n`);
        const ledger = createAiUsageLedger({ filePath, now: () => now, maxAgeDays: 400 });
        expect(ledger.summary({ at: now }).year).toBe(2);
    });

    it('keeps an unwritable file from failing the answer, and still counts it for the day', () => {
        const ledger = createAiUsageLedger({ filePath: tempDir(), now: () => now });
        expect(() => ledger.record({
            task: 'theme', provider: 'deepseek', model: 'm', usage: { total_tokens: 5 }, at: now,
        })).not.toThrow();
        expect(ledger.todayTokens()).toBe(5);
    });

    it('counts today from midnight of the clock it was given', () => {
        const filePath = path.join(tempDir(), 'usage.jsonl');
        const ledger = createAiUsageLedger({ filePath, now: () => now });
        ledger.record({ task: 'theme', provider: 'deepseek', model: 'm', usage: { total_tokens: 40 }, at: at(3, 23) });
        ledger.record({ task: 'theme', provider: 'deepseek', model: 'm', usage: { total_tokens: 7 }, at: at(4, 0) });
        expect(ledger.todayTokens()).toBe(7);
    });
});
