import { createRequire } from 'node:module';
import { describe, expect, it, vi } from 'vitest';

const require = createRequire(import.meta.url);
const {
    APP_DATA_VERSION,
    DATA_VERSION_KEY,
    checkDataVersion,
    dataVersionMessage,
    readDataVersion,
} = require('../../../electron/dataVersion.cjs') as {
    APP_DATA_VERSION: number;
    DATA_VERSION_KEY: string;
    checkDataVersion: (options: {
        store: { get: (key: string) => unknown; set: (key: string, value: unknown) => void };
        appVersion?: number;
        migrations?: Array<{ to: number; what: string; run: () => void }>;
        logger?: { info?: (message: string) => void; warn?: (message: string) => void };
    }) => Record<string, unknown>;
    dataVersionMessage: (state: Record<string, unknown>) => string;
    readDataVersion: (store: { get: (key: string) => unknown }) => number;
};

function memoryStore(initial: Record<string, unknown> = {}) {
    const values = new Map(Object.entries(initial));
    return {
        values,
        get: (key: string) => values.get(key),
        set: (key: string, value: unknown) => values.set(key, value),
    };
}

describe('checkDataVersion', () => {
    it('starts a fresh data folder at the current version', () => {
        const store = memoryStore();
        const result = checkDataVersion({ store, appVersion: 1 });
        expect(result).toMatchObject({ ok: true, stored: 0, version: 1, applied: 1 });
        expect(store.values.get(DATA_VERSION_KEY)).toBe(1);
    });

    it('runs each migration exactly once, in order', () => {
        const store = memoryStore({ [DATA_VERSION_KEY]: 1 });
        const run = vi.fn();
        const result = checkDataVersion({
            store,
            appVersion: 3,
            migrations: [
                { to: 2, what: 'add table', run },
                { to: 3, what: 'rename column', run },
            ],
        });
        expect(result).toMatchObject({ ok: true, applied: 2, version: 3 });
        expect(run).toHaveBeenCalledTimes(2);

        const again = checkDataVersion({
            store,
            appVersion: 3,
            migrations: [{ to: 2, what: 'add table', run }, { to: 3, what: 'rename column', run }],
        });
        expect(again).toMatchObject({ ok: true, applied: 0 });
        expect(run).toHaveBeenCalledTimes(2);
    });

    it('refuses data written by a newer build and does not rewrite the key', () => {
        const store = memoryStore({ [DATA_VERSION_KEY]: 5 });
        const result = checkDataVersion({ store, appVersion: 4 });
        expect(result).toMatchObject({ ok: false, reason: 'data-from-newer-app', stored: 5, version: 4 });
        expect(store.values.get(DATA_VERSION_KEY)).toBe(5);
        expect(dataVersionMessage(result)).toContain('5');
    });

    it('stops on a failing migration without touching DATA_VERSION', () => {
        const store = memoryStore({ [DATA_VERSION_KEY]: 1 });
        const result = checkDataVersion({
            store,
            appVersion: 2,
            migrations: [{ to: 2, what: 'broken', run: () => { throw new Error('disk full'); } }],
        });
        expect(result).toMatchObject({ ok: false, reason: 'migration-failed', to: 2, version: 1 });
        expect(store.values.get(DATA_VERSION_KEY)).toBe(1);
        expect(dataVersionMessage(result)).toContain('disk');
    });

    it('treats a missing or non-integer version as 0', () => {
        expect(readDataVersion(memoryStore())).toBe(0);
        expect(readDataVersion(memoryStore({ [DATA_VERSION_KEY]: '2' }))).toBe(0);
        expect(readDataVersion(memoryStore({ [DATA_VERSION_KEY]: -1 }))).toBe(0);
        expect(APP_DATA_VERSION).toBe(1);
    });
});
