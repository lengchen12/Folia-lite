import { createRequire } from 'node:module';
import { describe, expect, it, vi } from 'vitest';

// test/unit/electron/amllClient.test.ts
// M2 主进程 AMLL 客户端：固定主机、GET/参数校验、响应映射与大小上限、超时/取消/限流 HTTP 归一，
// 以及三条通道确实经过 sender guard 和 ipcMain.handle 的调用约定。所有请求都用注入的假 fetch，不联网。

const require = createRequire(import.meta.url);
const {
    AMLL_SEARCH_URL,
    AMLL_GET_URL,
    AMLL_TIMEOUT_MS,
    AMLL_MAX_SEARCH_BYTES,
    AMLL_MAX_LYRICS_BYTES,
    createAmllClient,
    registerAmllIpc,
} = require('../../../electron/amllClient.cjs');

type FetchOptions = {
    method?: string;
    redirect?: string;
    credentials?: string;
    cache?: string;
    signal?: AbortSignal;
};

const jsonResponse = (value: unknown, status = 200) => new Response(JSON.stringify(value), {
    status,
    headers: { 'content-type': 'application/json' },
});

const never = () => new Promise<Response>(() => {});

const asCalls = (fetchImpl: unknown): Array<[URL | string, FetchOptions]> =>
    (fetchImpl as { mock: { calls: Array<[URL | string, FetchOptions]> } }).mock.calls;

describe('AMLL main-process client', () => {
    it('searches the fixed api.amll.dev endpoint with GET and maps every platform id to a candidate', async () => {
        const items = [
            {
                id: 101,
                filename: 'fallback filename',
                musicNames: [' 晴天 ', '晴天 (Live)'],
                artistNames: ['周杰伦'],
                albumNames: ['叶惠美'],
                ncmMusicIds: ['186016', '999'],
                qqMusicIds: ['0039MnYb0qxYhV'],
            },
            {
                id: 404,
                filename: 'File Title Only',
                musicNames: [],
                artistNames: [],
                albumNames: [],
                ncmMusicIds: [],
                qqMusicIds: ['qq-only'],
            },
            {
                id: 202,
                filename: 'ignored',
                musicNames: ['没有平台 ID'],
                ncmMusicIds: [],
                qqMusicIds: [],
            },
        ];
        const fetchImpl = vi.fn(async (_url: URL, _options: FetchOptions) => jsonResponse({ status: 200, data: { items } }));
        const client = createAmllClient({ fetchImpl });

        const result = await client.search({ musicName: '  晴天  ', artistName: ' 周杰伦 ', pageSize: 999 });

        expect(result).toEqual({
            ok: true,
            data: [
                {
                    key: 'ncm:186016:101',
                    itemId: 101,
                    sourceLabel: 'NetEase',
                    platform: 'ncm',
                    platformId: '186016',
                    title: '晴天',
                    artists: ['周杰伦'],
                    albums: ['叶惠美'],
                    musicNames: ['晴天', '晴天 (Live)'],
                    artistNames: ['周杰伦'],
                    albumNames: ['叶惠美'],
                    ncmMusicIds: ['186016', '999'],
                    qqMusicIds: ['0039MnYb0qxYhV'],
                },
                {
                    key: 'ncm:999:101',
                    itemId: 101,
                    sourceLabel: 'NetEase',
                    platform: 'ncm',
                    platformId: '999',
                    title: '晴天',
                    artists: ['周杰伦'],
                    albums: ['叶惠美'],
                    musicNames: ['晴天', '晴天 (Live)'],
                    artistNames: ['周杰伦'],
                    albumNames: ['叶惠美'],
                    ncmMusicIds: ['186016', '999'],
                    qqMusicIds: ['0039MnYb0qxYhV'],
                },
                {
                    key: 'qq:0039MnYb0qxYhV:101',
                    itemId: 101,
                    sourceLabel: 'QQ',
                    platform: 'qq',
                    platformId: '0039MnYb0qxYhV',
                    title: '晴天',
                    artists: ['周杰伦'],
                    albums: ['叶惠美'],
                    musicNames: ['晴天', '晴天 (Live)'],
                    artistNames: ['周杰伦'],
                    albumNames: ['叶惠美'],
                    ncmMusicIds: ['186016', '999'],
                    qqMusicIds: ['0039MnYb0qxYhV'],
                },
                {
                    key: 'qq:qq-only:404',
                    itemId: 404,
                    sourceLabel: 'QQ',
                    platform: 'qq',
                    platformId: 'qq-only',
                    title: 'File Title Only',
                    artists: [],
                    albums: [],
                    musicNames: [],
                    artistNames: [],
                    albumNames: [],
                    ncmMusicIds: [],
                    qqMusicIds: ['qq-only'],
                },
            ],
        });

        expect(fetchImpl).toHaveBeenCalledTimes(1);
        const [[url, options]] = asCalls(fetchImpl);
        expect(String(url).startsWith(`${AMLL_SEARCH_URL}?`)).toBe(true);
        const parsed = new URL(String(url));
        expect(parsed.origin).toBe('https://api.amll.dev');
        expect(parsed.pathname).toBe('/v1/lyrics/search');
        expect(parsed.searchParams.get('musicName')).toBe('晴天');
        expect(parsed.searchParams.get('artistName')).toBe('周杰伦');
        expect(parsed.searchParams.get('pageSize')).toBe('50');
        expect(options.method).toBe('GET');
        expect(options.redirect).toBe('manual');
        expect(options.credentials).toBe('omit');
        expect(options.cache).toBe('no-store');
        expect(options.signal).toBeInstanceOf(AbortSignal);
    });

    it('defaults/clamps pageSize and never lets search text change the request host', async () => {
        const fetchImpl = vi.fn(async (_url: URL, _options: FetchOptions) =>
            jsonResponse({ status: 200, data: { items: [] } }));
        const client = createAmllClient({ fetchImpl });

        await client.search({ musicName: 'https://evil.example/steal' });
        await client.search({ musicName: 'x', pageSize: 0 });
        await client.search({ musicName: 'y', pageSize: 12.9 });

        const calls = asCalls(fetchImpl);
        expect(calls.map(([url]) => new URL(String(url)).origin)).toEqual([
            'https://api.amll.dev',
            'https://api.amll.dev',
            'https://api.amll.dev',
        ]);
        expect(calls.map(([url]) => new URL(String(url)).searchParams.get('pageSize'))).toEqual(['50', '1', '12']);
        expect(calls[0][1].signal).toBeInstanceOf(AbortSignal);
        // 默认 musicName 里的 URL 只作为查询参数，不会改变目标主机。
        expect(new URL(String(calls[0][0])).searchParams.get('musicName')).toBe('https://evil.example/steal');
    });

    it('gets JSON-wrapped TTML from the fixed endpoint and returns the lyric text unchanged', async () => {
        const raw = '<tt xmlns="http://www.w3.org/ns/ttml"><body><p begin="0">line 1</p><p begin="1">line 2</p></body></tt>';
        const fetchImpl = vi.fn(async (_url: URL, _options: FetchOptions) => jsonResponse({
            status: 200,
            data: { platform: 'ncm', id: '186016', lyrics: raw },
        }));
        const client = createAmllClient({ fetchImpl });

        await expect(client.get({ platform: 'ncm', id: '186016' })).resolves.toEqual({
            ok: true,
            data: { platform: 'ncm', id: '186016', raw },
        });
        await expect(client.get({ platform: 'qq', id: '0039MnYb0qxYhV' })).resolves.toEqual({
            ok: true,
            data: { platform: 'qq', id: '0039MnYb0qxYhV', raw },
        });

        const calls = asCalls(fetchImpl);
        expect(fetchImpl).toHaveBeenCalledTimes(2);
        expect(String(calls[0][0]).startsWith(`${AMLL_GET_URL}?`)).toBe(true);
        expect(new URL(String(calls[0][0])).searchParams.get('ncmMusicId')).toBe('186016');
        expect(new URL(String(calls[0][0])).searchParams.has('qqMusicId')).toBe(false);
        expect(new URL(String(calls[1][0])).searchParams.get('qqMusicId')).toBe('0039MnYb0qxYhV');
        expect(calls[0][1].method).toBe('GET');
        expect(calls[0][1].redirect).toBe('manual');
    });

    it('rejects malformed lyrics envelopes without leaking JSON to the parser', async () => {
        for (const body of [
            'not json',
            '{"status":200,"data":{}}',
            '{"status":200,"data":{"lyrics":123}}',
            '{"status":200,"data":{"lyrics":"   "}}',
            '{"status":500,"data":{"lyrics":"<tt/>"}}',
            '{"status":200,"data":{"lyrics":"<tt/>"}} trailing',
        ]) {
            const client = createAmllClient({
                fetchImpl: vi.fn(async () => new Response(body, { status: 200, headers: { 'content-type': 'application/json' } })),
            });
            const result = await client.get({ platform: 'ncm', id: '186016' });
            expect(result.ok, body).toBe(false);
            expect(result.error.kind).toBe('invalid-response');
        }
    });

    it('rejects invalid payloads before making any request', async () => {
        const fetchImpl = vi.fn(async () => jsonResponse({ status: 200, data: { items: [] } }));
        const client = createAmllClient({ fetchImpl });

        const invalidPayloads: unknown[] = [
            undefined,
            null,
            [],
            {},
            { musicName: '' },
            { musicName: '   ' },
            { musicName: 123 },
            { musicName: 'ok', artistName: 5 },
        ];
        for (const payload of invalidPayloads) {
            const result = await client.search(payload);
            expect(result.ok, JSON.stringify(payload)).toBe(false);
            expect(result.error.kind).toBe('invalid-response');
            expect(typeof result.error.message).toBe('string');
            expect(result.error.message.length).toBeGreaterThan(0);
        }

        const invalidGetPayloads: unknown[] = [
            undefined,
            null,
            {},
            { platform: 'kugou', id: '1' },
            { platform: 'ncm', id: '' },
            { platform: 'ncm', id: '   ' },
            { platform: 'ncm', id: 'abc/def' },
            { platform: 'ncm', id: 'abc def' },
            { platform: 'ncm', id: 123 },
            { platform: 'qq', id: 'https://evil.example' },
        ];
        for (const payload of invalidGetPayloads) {
            const result = await client.get(payload);
            expect(result.ok, JSON.stringify(payload)).toBe(false);
            expect(result.error.kind).toBe('invalid-response');
            expect(typeof result.error.message).toBe('string');
        }

        expect(fetchImpl).not.toHaveBeenCalled();
    });

    it('maps 429 to rate-limited and other non-200 statuses to http with status, without retrying', async () => {
        const fetchImpl = vi.fn(async (url: URL) => {
            if (String(url).includes('/search')) return new Response('slow down', { status: 429 });
            return new Response('down', { status: 503 });
        });
        const client = createAmllClient({ fetchImpl });

        await expect(client.search({ musicName: 'x' })).resolves.toEqual({
            ok: false,
            error: { kind: 'rate-limited' },
        });
        await expect(client.get({ platform: 'ncm', id: '1' })).resolves.toEqual({
            ok: false,
            error: { kind: 'http', status: 503 },
        });
        expect(fetchImpl).toHaveBeenCalledTimes(2);
    });

    it('maps network failures, invalid JSON and malformed response shapes to typed errors', async () => {
        const networkFetch = vi.fn(async () => {
            throw new Error('offline');
        });
        const networkClient = createAmllClient({ fetchImpl: networkFetch });
        const networkResult = await networkClient.search({ musicName: 'x' });
        expect(networkResult.ok).toBe(false);
        expect(networkResult.error.kind).toBe('network');
        expect(networkResult.error.message).toContain('offline');

        const badJsonFetch = vi.fn(async () => new Response('{not json', { status: 200 }));
        const badJsonResult = await createAmllClient({ fetchImpl: badJsonFetch }).search({ musicName: 'x' });
        expect(badJsonResult.ok).toBe(false);
        expect(badJsonResult.error.kind).toBe('invalid-response');

        for (const body of [
            { status: 500, data: { items: [] } },
            { status: 200, data: {} },
            { status: 200, data: { items: 'nope' } },
            { status: 200 },
        ]) {
            const shapeClient = createAmllClient({ fetchImpl: vi.fn(async () => jsonResponse(body)) });
            const shapeResult = await shapeClient.search({ musicName: 'x' });
            expect(shapeResult.ok).toBe(false);
            expect(shapeResult.error.kind).toBe('invalid-response');
        }
    });

    it('discards responses above the 1 MB search / 2 MB lyrics caps', async () => {
        const bigSearch = JSON.stringify({
            status: 200,
            data: { items: [], padding: 'x'.repeat(AMLL_MAX_SEARCH_BYTES) },
        });
        const searchClient = createAmllClient({
            fetchImpl: vi.fn(async () => new Response(bigSearch, { status: 200 })),
        });
        const searchResult = await searchClient.search({ musicName: 'x' });
        expect(searchResult.ok).toBe(false);
        expect(searchResult.error.kind).toBe('invalid-response');

        const bigLyrics = 'x'.repeat(AMLL_MAX_LYRICS_BYTES + 1);
        const lyricsClient = createAmllClient({
            fetchImpl: vi.fn(async () => new Response(bigLyrics, { status: 200 })),
        });
        const lyricsResult = await lyricsClient.get({ platform: 'qq', id: '1' });
        expect(lyricsResult.ok).toBe(false);
        expect(lyricsResult.error.kind).toBe('invalid-response');

        // 小上限也可以注入（测试用），并且按字节而不是字符计数。
        const tinyClient = createAmllClient({
            fetchImpl: vi.fn(async () => jsonResponse({ status: 200, data: { items: [] } })),
            maxSearchBytes: 10,
        });
        const tinyResult = await tinyClient.search({ musicName: 'x' });
        expect(tinyResult.ok).toBe(false);
        expect(tinyResult.error.kind).toBe('invalid-response');
    });

    it('times out a request after timeoutMs even if the injected fetch ignores abort', async () => {
        vi.useFakeTimers();
        try {
            const fetchImpl = vi.fn((_url: URL, _options: FetchOptions) => never());
            const client = createAmllClient({ fetchImpl, timeoutMs: AMLL_TIMEOUT_MS });
            const pending = client.search({ musicName: 'x' });

            await vi.advanceTimersByTimeAsync(AMLL_TIMEOUT_MS - 1);
            let settled = false;
            void pending.then(() => { settled = true; });
            await Promise.resolve();
            expect(settled).toBe(false);

            await vi.advanceTimersByTimeAsync(1);
            const result = await pending;
            expect(result).toEqual({ ok: false, error: { kind: 'timeout' } });
            expect(fetchImpl).toHaveBeenCalledTimes(1);
        } finally {
            vi.useRealTimers();
        }
    });

    it('cancels every in-flight request and leaves later requests usable', async () => {
        const signals: AbortSignal[] = [];
        const fetchImpl = vi.fn((_url: URL, options: FetchOptions) => {
            if (options.signal) signals.push(options.signal);
            return never();
        });
        const client = createAmllClient({ fetchImpl, timeoutMs: 60_000 });

        const first = client.search({ musicName: 'one' });
        const second = client.get({ platform: 'ncm', id: '2' });
        await Promise.resolve();
        expect(client.cancel()).toEqual({ ok: true });

        await expect(first).resolves.toEqual({ ok: false, error: { kind: 'cancelled' } });
        await expect(second).resolves.toEqual({ ok: false, error: { kind: 'cancelled' } });
        expect(signals.length).toBe(2);
        expect(signals.every(signal => signal.aborted)).toBe(true);

        const okFetch = createAmllClient({
            fetchImpl: vi.fn(async () => jsonResponse({ status: 200, data: { lyrics: 'ok' } })),
        });
        await expect(okFetch.get({ platform: 'ncm', id: '3' })).resolves.toEqual({
            ok: true,
            data: { platform: 'ncm', id: '3', raw: 'ok' },
        });
    });

    it('registers three sender-guarded handlers on ipcMain and treats event as the first argument', async () => {
        const handlers = new Map<string, (event: unknown, ...args: unknown[]) => unknown>();
        const ipcMain = {
            handle: vi.fn((channel: string, handler: (event: unknown, ...args: unknown[]) => unknown) => {
                handlers.set(channel, handler);
            }),
        };
        const client = {
            search: vi.fn(async (payload: unknown) => ({ ok: true, data: [payload] })),
            get: vi.fn(async (payload: unknown) => ({ ok: true, data: payload })),
            cancel: vi.fn(() => ({ ok: true })),
        };
        const isTrusted = (event: { sender?: string }) => event.sender === 'main';
        registerAmllIpc({ ipcMain, client, isTrusted });

        expect([...handlers.keys()]).toEqual([
            'amll-lyrics-search',
            'amll-lyrics-get',
            'amll-lyrics-cancel',
        ]);

        const searchHandler = handlers.get('amll-lyrics-search')!;
        expect(() => searchHandler({ sender: 'other' }, { musicName: 'x' })).toThrow('Untrusted renderer');
        expect(client.search).not.toHaveBeenCalled();

        await expect(searchHandler({ sender: 'main' }, { musicName: 'x' })).resolves.toEqual({
            ok: true,
            data: [{ musicName: 'x' }],
        });
        expect(client.search).toHaveBeenCalledWith({ musicName: 'x' });

        await expect(handlers.get('amll-lyrics-get')!({ sender: 'main' }, { platform: 'ncm', id: '1' })).resolves.toEqual({
            ok: true,
            data: { platform: 'ncm', id: '1' },
        });
        expect(client.get).toHaveBeenCalledWith({ platform: 'ncm', id: '1' });

        await expect(handlers.get('amll-lyrics-cancel')!({ sender: 'main' })).resolves.toEqual({ ok: true });
        expect(client.cancel).toHaveBeenCalledTimes(1);
    });

    it('requires an injected fetch implementation', () => {
        expect(() => createAmllClient()).toThrow('fetchImpl');
    });
});
