import { createRequire } from 'node:module';
import { describe, expect, it, vi } from 'vitest';

// test/unit/electron/artistPhotoSearch.test.ts
// 歌手照片下载的边界：只走公网 https，重定向每一跳都要重新检查，而且不能让一次请求无限等下去。
// 这里不碰网络：`fetchImpl` 是注入的假 fetch，记录它被问到的地址与选项。

const require = createRequire(import.meta.url);
const { createArtistPhotoSearch } = require('../../../electron/artistPhotoSearch.cjs');

type FakeResponse = {
    status: number;
    ok: boolean;
    headers: { get: (name: string) => string | null };
    arrayBuffer: () => Promise<ArrayBuffer>;
    text: () => Promise<string>;
    json: () => Promise<unknown>;
};

const respond = (status: number, headers: Record<string, string> = {}, body = ''): FakeResponse => {
    const bytes = Buffer.from(body);
    return {
        status,
        ok: status >= 200 && status < 300,
        headers: { get: name => headers[name.toLowerCase()] ?? null },
        arrayBuffer: async () => bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength),
        text: async () => body,
        json: async () => JSON.parse(body),
    };
};

const imageOk = () => respond(200, { 'content-type': 'image/jpeg' }, 'jpeg-bytes');

describe('artist photo download', () => {
    it('refuses a plain http address before it is requested', async () => {
        const fetchImpl = vi.fn();
        const search = createArtistPhotoSearch({ fetchImpl, wait: async () => undefined });

        await expect(search.download('http://example.com/a.jpg')).rejects.toThrow('Only https URLs are supported');
        expect(fetchImpl).not.toHaveBeenCalled();
    });

    it('does not let userinfo hide a private host', async () => {
        const fetchImpl = vi.fn();
        const search = createArtistPhotoSearch({ fetchImpl, wait: async () => undefined });

        await expect(search.download('https://cdn.example.com@127.0.0.1/a.jpg'))
            .rejects.toThrow('That host is not reachable from here');
        expect(fetchImpl).not.toHaveBeenCalled();
    });

    it('checks every redirect hop instead of only the first address', async () => {
        const fetchImpl = vi.fn(async (url: string, _options?: unknown) => {
            if (url === 'https://cdn.example.com/a.jpg') {
                return respond(302, { location: 'http://127.0.0.1:8080/private.jpg' });
            }
            throw new Error(`unexpected fetch ${url}`);
        });
        const search = createArtistPhotoSearch({ fetchImpl, wait: async () => undefined });

        await expect(search.download('https://cdn.example.com/a.jpg'))
            .rejects.toThrow('Only https URLs are supported');
        // 第二跳是在校验之后才被发现的，所以那次请求根本没发出去。
        expect(fetchImpl).toHaveBeenCalledTimes(1);
        const [firstCall] = fetchImpl.mock.calls as unknown as Array<[string, { redirect?: string; signal?: AbortSignal }]>;
        expect(firstCall[1].redirect).toBe('manual');
        expect(firstCall[1].signal).toBeInstanceOf(AbortSignal);
    });

    it('follows a public redirect and returns the image', async () => {
        const fetchImpl = vi.fn(async (url: string) => {
            if (url === 'https://cdn.example.com/a.jpg') {
                return respond(302, { location: '/b.jpg' });
            }
            if (url === 'https://cdn.example.com/b.jpg') return imageOk();
            throw new Error(`unexpected fetch ${url}`);
        });
        const search = createArtistPhotoSearch({ fetchImpl, wait: async () => undefined });

        const result = await search.download('https://cdn.example.com/a.jpg');

        expect(result.mimeType).toBe('image/jpeg');
        expect(result.bytes.toString('utf8')).toBe('jpeg-bytes');
        expect(fetchImpl).toHaveBeenCalledTimes(2);
    });

    it('gives up on an address that never answers', async () => {
        const fetchImpl = vi.fn((_url: string, options: { signal?: AbortSignal }) => new Promise((_resolve, reject) => {
            options.signal?.addEventListener('abort', () => reject(new Error('aborted')));
        }));
        const search = createArtistPhotoSearch({ fetchImpl, wait: async () => undefined, requestTimeoutMs: 20 });

        await expect(search.download('https://cdn.example.com/slow.jpg')).rejects.toThrow();
    });
});
