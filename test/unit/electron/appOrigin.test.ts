import { createRequire } from 'node:module';
import { describe, expect, it } from 'vitest';

const require = createRequire(import.meta.url);
const {
    APP_BIND_HOST,
    APP_HOST,
    APP_ORIGIN,
    APP_PORT,
    appEntryUrl,
} = require('../../../electron/appOrigin.cjs') as {
    APP_BIND_HOST: string;
    APP_HOST: string;
    APP_ORIGIN: string;
    APP_PORT: number;
    appEntryUrl: (query?: Record<string, string | number | undefined>) => string;
};

describe('appOrigin', () => {
    it('keeps one origin string for dev and packaged builds', () => {
        expect(APP_ORIGIN).toBe('http://localhost:3000');
        expect(APP_HOST).toBe('localhost');
        expect(APP_PORT).toBe(3000);
        // 绑 127.0.0.1 不暴露到局域网，但 URL 必须写 localhost：Chromium 把两者当不同 origin。
        expect(APP_BIND_HOST).toBe('127.0.0.1');
    });

    it('builds the entry url with query parameters', () => {
        expect(appEntryUrl()).toBe('http://localhost:3000/');
        expect(appEntryUrl({ wallpaper: '1', gen: 3 })).toBe('http://localhost:3000/?wallpaper=1&gen=3');
    });

    it('skips undefined query values instead of writing "undefined"', () => {
        expect(appEntryUrl({ a: undefined, b: 'x' })).toBe('http://localhost:3000/?b=x');
    });
});
