import http from 'node:http';
import net from 'node:net';
import { createRequire } from 'node:module';
import { afterEach, describe, expect, it, vi } from 'vitest';

// test/unit/electron/lanRemoteServer.test.ts
// The LAN remote hub is an opt-in local HTTP surface: real sockets on 127.0.0.1 with an
// ephemeral port. Covers lifecycle, static page headers, token auth/rotation, snapshot and command
// whitelists, rate limits, Host/Origin checks, cover LRU and port-in-use handling.

const require = createRequire(import.meta.url);
const { createLanRemoteHub } = require('../../../electron/lanRemoteServer.cjs') as {
    createLanRemoteHub: (options: Record<string, unknown>) => LanRemoteHub;
};

type LanRemoteStatus = {
    enabled: boolean;
    running: boolean;
    port: number;
    token: string | null;
    urls: string[];
    addresses: Array<{ address: string; iface: string }>;
    error: { code: string; detail?: string } | null;
    clients: number;
};

type LanRemoteHub = {
    start: () => Promise<LanRemoteStatus>;
    stop: () => Promise<LanRemoteStatus>;
    setEnabled: (enabled: boolean) => Promise<LanRemoteStatus>;
    getStatus: () => LanRemoteStatus;
    regenerateToken: () => Promise<LanRemoteStatus>;
    notifySnapshot: (snapshot: unknown) => void;
    shutdown: () => Promise<void>;
};

type MainWindowStub = {
    isDestroyed: () => boolean;
    webContents: {
        isDestroyed: () => boolean;
        send: ReturnType<typeof vi.fn>;
    };
};

const activeHubs: LanRemoteHub[] = [];
const openStreams: http.ClientRequest[] = [];

afterEach(async () => {
    for (const req of openStreams.splice(0)) {
        req.destroy();
    }
    await Promise.all(activeHubs.splice(0).map(hub => hub.shutdown()));
    vi.restoreAllMocks();
});

const createStore = (initial: Record<string, unknown> = {}) => {
    const values = new Map<string, unknown>(Object.entries(initial));
    return {
        values,
        get: (key: string) => values.get(key),
        set: (key: string, value: unknown) => {
            values.set(key, value);
        },
    };
};

const createWindowStub = (): MainWindowStub => ({
    isDestroyed: () => false,
    webContents: {
        isDestroyed: () => false,
        send: vi.fn(),
    },
});

const baseSnapshot = () => ({
    hasTrack: true,
    trackKey: 'track-1',
    title: 'Song',
    artist: 'Artist',
    albumName: 'Album',
    coverUrl: 'folia-cover://cover/1',
    currentTime: 12,
    duration: 100,
    playerState: 'playing',
    playMode: 'repeat-all',
    canGoPrevious: true,
    canGoNext: true,
    controlsDisabled: false,
    prevTrackTitle: null,
    nextTrackTitle: 'Next',
    nextTrackKey: 'track-2',
    isLiked: false,
    canLike: true,
    songRating: 4,
    trackTransition: { kind: 'blend' },
    lyrics: {
        lines: [{
            fullText: 'Hello',
            translation: '你好',
            romanization: 'ni hao',
            startTime: 0,
            endTime: 2,
            words: [{ text: 'Hello', startTime: 0, endTime: 2 }],
        }],
    },
    lyricOffsetMs: -250,
    subtitleContentMode: 'translation',
    queuePlayingKey: 'track-1',
    updatedAt: 123,
    clockRevision: 4,
    queue: [{
        key: 'track-1',
        title: 'Song',
        artist: 'Artist',
        tag: null,
        duration: 100,
        coverUrl: 'folia-cover://cover/1',
    }],
    mainWindowClickThroughEnabled: true,
    exportState: { active: true },
    playerChromeVisibilityMode: 'hidden',
});

const makeHub = (options: Record<string, unknown> = {}) => {
    const hub = createLanRemoteHub({
        host: '127.0.0.1',
        port: 0,
        ...options,
    });
    activeHubs.push(hub);
    return hub;
};

type HttpResult = {
    status: number;
    headers: http.IncomingHttpHeaders;
    body: Buffer;
    json: () => unknown;
};

const request = (
    port: number,
    path: string,
    options: {
        method?: string;
        headers?: Record<string, string>;
        body?: string | Buffer;
    } = {},
): Promise<HttpResult> => new Promise((resolve, reject) => {
    const req = http.request({
        hostname: '127.0.0.1',
        port,
        path,
        method: options.method ?? 'GET',
        headers: options.headers,
    }, (res) => {
        const chunks: Buffer[] = [];
        res.on('data', chunk => chunks.push(Buffer.from(chunk)));
        res.on('end', () => {
            const body = Buffer.concat(chunks);
            resolve({
                status: res.statusCode ?? 0,
                headers: res.headers,
                body,
                json: () => JSON.parse(body.toString('utf8')),
            });
        });
    });
    req.on('error', reject);
    if (options.body !== undefined) {
        req.write(options.body);
    }
    req.end();
});

const startHub = async (options: {
    store?: ReturnType<typeof createStore>;
    snapshot?: unknown;
    mainWindow?: MainWindowStub;
    sendCoverRequest?: (key: string) => Promise<unknown>;
    port?: number;
} = {}) => {
    const store = options.store ?? createStore();
    const mainWindow = options.mainWindow ?? createWindowStub();
    const hub = makeHub({
        store,
        getMainWindow: () => mainWindow,
        snapshotProvider: () => options.snapshot ?? null,
        sendCoverRequest: options.sendCoverRequest,
        ...(options.port !== undefined ? { port: options.port } : {}),
    });
    const status = await hub.setEnabled(true);
    return { hub, store, mainWindow, status };
};

const sseClient = (port: number, token: string) => new Promise<{
    req: http.ClientRequest;
    res: http.IncomingMessage;
    chunks: string[];
    waitFor: (needle: string) => Promise<void>;
    closed: Promise<void>;
}>((resolve, reject) => {
    const chunks: string[] = [];
    let closedResolve!: () => void;
    const closed = new Promise<void>((done) => { closedResolve = done; });
    const req = http.get({
        hostname: '127.0.0.1',
        port,
        path: `/api/events?t=${encodeURIComponent(token)}`,
        headers: { Host: `127.0.0.1:${port}` },
    }, (res) => {
        openStreams.push(req);
        res.setEncoding('utf8');
        res.on('data', chunk => { chunks.push(String(chunk)); });
        res.on('end', () => closedResolve());
        res.on('close', () => closedResolve());
        const waitFor = (needle: string) => new Promise<void>((done, fail) => {
            const deadline = Date.now() + 2000;
            const check = () => {
                if (chunks.join('').includes(needle)) {
                    done();
                    return;
                }
                if (Date.now() > deadline) {
                    fail(new Error(`SSE stream never contained ${needle}`));
                    return;
                }
                setTimeout(check, 10);
            };
            check();
        });
        resolve({ req, res, chunks, waitFor, closed });
    });
    req.on('error', reject);
});

const getFreePort = () => new Promise<number>((resolve, reject) => {
    const server = net.createServer();
    server.listen(0, '127.0.0.1', () => {
        const address = server.address();
        if (!address || typeof address === 'string') {
            reject(new Error('Failed to resolve a free port.'));
            return;
        }
        const { port } = address;
        server.close(error => error ? reject(error) : resolve(port));
    });
    server.on('error', reject);
});

describe('LAN remote hub', () => {
    it('stays closed until enabled and generates a 43-character URL-safe token', async () => {
        const store = createStore();
        const hub = makeHub({ store, getMainWindow: () => null, snapshotProvider: () => null });

        const disabled = await hub.start();
        expect(disabled).toMatchObject({ enabled: false, running: false, urls: [], token: null });
        expect(await hub.setEnabled(false)).toMatchObject({ enabled: false, running: false, urls: [] });
        expect(store.get('lan_remote_enabled')).toBe(false);
        expect(store.get('lan_remote_token')).toBeUndefined();

        const enabled = await hub.setEnabled(true);
        expect(enabled.enabled).toBe(true);
        expect(enabled.running).toBe(true);
        expect(enabled.error).toBeNull();
        expect(enabled.token).toMatch(/^[A-Za-z0-9_-]{43}$/);
        expect(store.get('lan_remote_enabled')).toBe(true);
        expect(store.get('lan_remote_token')).toBe(enabled.token);
        expect(enabled.port).toBeGreaterThan(0);
        for (const entry of enabled.addresses) {
            expect(enabled.urls).toContain(`http://${entry.address}:${enabled.port}/#t=${enabled.token}`);
        }
        if (enabled.addresses.length === 0) {
            expect(enabled.urls).toEqual([]);
        }

        const stopped = await hub.setEnabled(false);
        expect(stopped).toMatchObject({ enabled: false, running: false, token: null, urls: [] });
        expect(store.get('lan_remote_enabled')).toBe(false);
        // Turning off stops the listener; turning it back on rotates the token.
        const again = await hub.setEnabled(true);
        expect(again.token).toMatch(/^[A-Za-z0-9_-]{43}$/);
        expect(again.token).not.toBe(enabled.token);
    });

    it('resumes with the stored token on start and never logs it', async () => {
        const storedToken = 'T'.repeat(43);
        const store = createStore({ lan_remote_enabled: true, lan_remote_token: storedToken });
        const logSpy = vi.spyOn(console, 'log').mockImplementation(() => {});
        const hub = makeHub({ store, getMainWindow: () => null, snapshotProvider: () => null });

        const status = await hub.start();
        expect(status).toMatchObject({ enabled: true, running: true, token: storedToken });
        expect(logSpy).toHaveBeenCalled();
        const logged = logSpy.mock.calls.flat().map(String).join('\n');
        expect(logged).not.toContain(storedToken);

        const rotated = await hub.regenerateToken();
        expect(rotated.token).not.toBe(storedToken);
        expect(rotated.token).toMatch(/^[A-Za-z0-9_-]{43}$/);
        const afterRotateLogs = logSpy.mock.calls.flat().map(String).join('\n');
        expect(afterRotateLogs).not.toContain(rotated.token as string);
    });

    it('serves only the three static files with CSP, nosniff and no-store', async () => {
        const { status } = await startHub();
        const port = status.port;
        const host = `127.0.0.1:${port}`;

        for (const [path, type] of [
            ['/', 'text/html'],
            ['/app.js', 'text/javascript'],
            ['/app.css', 'text/css'],
        ] as const) {
            const res = await request(port, path, { headers: { Host: host } });
            expect(res.status).toBe(200);
            expect(String(res.headers['content-type'])).toContain(type);
            expect(String(res.headers['content-security-policy'])).toContain("default-src 'self'");
            expect(res.headers['x-content-type-options']).toBe('nosniff');
            expect(res.headers['cache-control']).toBe('no-store');
            expect(res.body.length).toBeGreaterThan(0);
        }
        expect((await request(port, '/', { headers: { Host: host } })).body.toString('utf8')).toContain('viewport');
        expect((await request(port, '/app.js', { headers: { Host: host } })).body.toString('utf8')).not.toContain('http://');
        expect((await request(port, '/app.css', { headers: { Host: host } })).body.toString('utf8')).not.toContain('http://');

        for (const path of ['/dist/index.html', '/api/unknown', '/..%2fpackage.json', '/package.json', '//app.js', '/%2e%2e/package.json']) {
            const res = await request(port, path, { headers: { Host: host } });
            expect(res.status, path).toBe(404);
        }
        const health = await request(port, '/api/health', { headers: { Host: host } });
        expect(health.status).toBe(200);
        expect(health.json()).toEqual({ ok: true });
    });

    it('requires the token for every API route and returns only whitelisted snapshot fields', async () => {
        const snapshot = baseSnapshot();
        const { status } = await startHub({ snapshot });
        const port = status.port;
        const token = status.token as string;
        const host = `127.0.0.1:${port}`;

        expect((await request(port, '/api/snapshot', { headers: { Host: host } })).status).toBe(401);
        expect((await request(port, `/api/snapshot?t=${'x'.repeat(43)}`, { headers: { Host: host } })).status).toBe(401);
        expect((await request(port, `/api/snapshot?t=${token}`, { headers: { Host: host } })).status).toBe(200);
        expect((await request(port, '/api/snapshot', { headers: { Host: host, 'X-Folia-Token': 'wrong' } })).status).toBe(401);

        const res = await request(port, '/api/snapshot', {
            headers: { Host: host, 'X-Folia-Token': token },
        });
        expect(res.status).toBe(200);
        expect(res.headers['cache-control']).toBe('no-store');
        const json = res.json() as Record<string, unknown>;
        expect(json).toMatchObject({
            hasTrack: true,
            trackKey: 'track-1',
            title: 'Song',
            artist: 'Artist',
            albumName: 'Album',
            coverUrl: `/api/cover?key=track-1&t=${token}`,
            currentTime: 12,
            duration: 100,
            playerState: 'playing',
            playMode: 'repeat-all',
            canGoPrevious: true,
            canGoNext: true,
            nextTrackTitle: 'Next',
            nextTrackKey: 'track-2',
            lyricOffsetMs: -250,
            subtitleContentMode: 'translation',
            queuePlayingKey: 'track-1',
            updatedAt: 123,
            clockRevision: 4,
            trackTransition: null,
            queue: [{ key: 'track-1', title: 'Song', artist: 'Artist', tag: null }],
            lyrics: {
                lines: [{
                    fullText: 'Hello',
                    translation: '你好',
                    romanization: 'ni hao',
                    startTime: 0,
                    endTime: 2,
                }],
            },
        });
        expect(json).not.toHaveProperty('mainWindowClickThroughEnabled');
        expect(json).not.toHaveProperty('exportState');
        expect(json).not.toHaveProperty('playerChromeVisibilityMode');
        expect((json.queue as Array<Record<string, unknown>>)[0]).not.toHaveProperty('duration');
        expect((json.queue as Array<Record<string, unknown>>)[0]).not.toHaveProperty('coverUrl');
        expect((json.lyrics as { lines: Array<Record<string, unknown>> }).lines[0]).not.toHaveProperty('words');
    });

    it('rejects invalid Host headers, wrong ports and cross-origin requests', async () => {
        const { status } = await startHub();
        const port = status.port;
        const host = `127.0.0.1:${port}`;

        expect((await request(port, '/api/health', { headers: { Host: 'evil.example' } })).status).toBe(403);
        expect((await request(port, '/api/health', { headers: { Host: `127.0.0.1:${port + 1}` } })).status).toBe(403);
        expect((await request(port, '/api/health', { headers: { Host: host, Origin: 'http://evil.example' } })).status).toBe(403);
        expect((await request(port, '/api/health', { headers: { Host: host, Origin: 'http://localhost:3000' } })).status).toBe(403);
        expect((await request(port, '/api/health', { headers: { Host: host, Origin: `http://${host}` } })).status).toBe(200);
        expect((await request(port, '/api/health', { headers: { Host: `localhost:${port}` } })).status).toBe(200);
    });

    it('streams snapshots over SSE, pushes updates, and disconnects on token rotation', async () => {
        const snapshot = baseSnapshot();
        const { hub, status } = await startHub({ snapshot });
        const port = status.port;
        const token = status.token as string;

        const client = await sseClient(port, token);
        expect(client.res.statusCode).toBe(200);
        expect(String(client.res.headers['content-type'])).toContain('text/event-stream');
        expect(client.res.headers['x-content-type-options']).toBe('nosniff');
        await client.waitFor('"title":"Song"');
        expect(client.chunks.join('')).toContain('event: snapshot');

        hub.notifySnapshot({ ...baseSnapshot(), title: 'Updated' });
        await client.waitFor('"title":"Updated"');

        const rotated = await hub.regenerateToken();
        await client.closed;
        expect(rotated.token).not.toBe(token);
        expect((await request(port, `/api/snapshot?t=${token}`, { headers: { Host: `127.0.0.1:${port}` } })).status).toBe(401);
        expect((await request(port, `/api/snapshot?t=${rotated.token}`, { headers: { Host: `127.0.0.1:${port}` } })).status).toBe(200);
    });

    it('caps concurrent SSE clients at eight', async () => {
        const { status } = await startHub({ snapshot: baseSnapshot() });
        const port = status.port;
        const token = status.token as string;
        const clients = await Promise.all(Array.from({ length: 8 }, () => sseClient(port, token)));
        await Promise.all(clients.map(client => client.waitFor('event: snapshot')));

        const extra = await request(port, `/api/events?t=${token}`, { headers: { Host: `127.0.0.1:${port}` } });
        expect(extra.status).toBe(503);
        expect(extra.json()).toEqual({ error: 'too-many-clients' });
    });

    it('forwards whitelisted commands, clamps seek, and rejects everything else', async () => {
        const snapshot = baseSnapshot();
        const { mainWindow, status } = await startHub({ snapshot });
        const port = status.port;
        const token = status.token as string;
        const host = `127.0.0.1:${port}`;
        const post = (body: unknown, headers: Record<string, string> = {}) => request(port, '/api/command', {
            method: 'POST',
            headers: {
                Host: host,
                'X-Folia-Token': token,
                'Content-Type': 'application/json',
                ...headers,
            },
            body: typeof body === 'string' ? body : JSON.stringify(body),
        });

        expect((await post({ type: 'play-pause' })).status).toBe(200);
        expect(mainWindow.webContents.send).toHaveBeenLastCalledWith('remote-control-command', { type: 'play-pause' });

        expect((await post({ type: 'queue-play', key: 'track-9', index: 2 })).status).toBe(200);
        expect(mainWindow.webContents.send).toHaveBeenLastCalledWith(
            'remote-control-command',
            { type: 'queue-play', key: 'track-9', index: 2 },
        );

        expect((await post({ type: 'seek', time: 250 })).status).toBe(200);
        expect(mainWindow.webContents.send).toHaveBeenLastCalledWith('remote-control-command', { type: 'seek', time: 100 });
        expect((await post({ type: 'seek', time: -5 })).status).toBe(200);
        expect(mainWindow.webContents.send).toHaveBeenLastCalledWith('remote-control-command', { type: 'seek', time: 0 });

        for (const command of [
            { type: 'start-export' },
            { type: 'resize-main-window' },
            { type: 'add-to-playlist' },
            { type: 'set-transparent-mode-enabled' },
            { type: 'seek', time: '10' },
            { type: 'seek', time: null },
            { type: 'queue-play', key: 'k', index: -1 },
            { type: 'queue-play', key: 'k', index: 1.5 },
            { type: 'queue-play', key: '', index: 0 },
            { type: 'queue-play', key: 'k'.repeat(257), index: 0 },
        ]) {
            const res = await post(command);
            expect(res.status, JSON.stringify(command)).toBe(400);
            expect(res.json()).toEqual({ error: 'invalid-command' });
        }
        // Unknown extra fields are dropped; the command is rebuilt from the whitelist.
        expect((await post({ type: 'previous', extra: true })).status).toBe(200);
        expect(mainWindow.webContents.send).toHaveBeenLastCalledWith(
            'remote-control-command',
            { type: 'previous' },
        );

        expect((await post('{not json')).status).toBe(400);
        expect((await post({ type: 'play-pause' }, { 'Content-Type': 'text/plain' })).status).toBe(415);
        expect((await post('x'.repeat(5000))).status).toBe(413);
        expect((await post({ type: 'play-pause' }, { Origin: 'http://evil.example' })).status).toBe(403);
        expect(mainWindow.webContents.send).toHaveBeenCalledTimes(5);

        const noWindow = await (async () => {
            const { hub, status: s2 } = await startHub({
                snapshot,
                mainWindow: { isDestroyed: () => true, webContents: { isDestroyed: () => true, send: vi.fn() } },
            });
            const res2 = await request(s2.port, '/api/command', {
                method: 'POST',
                headers: { Host: `127.0.0.1:${s2.port}`, 'X-Folia-Token': s2.token as string, 'Content-Type': 'application/json' },
                body: JSON.stringify({ type: 'play-pause' }),
            });
            expect(res2.status).toBe(200);
            expect(res2.json()).toEqual({ ok: false });
            await hub.shutdown();
            return true;
        })();
        expect(noWindow).toBe(true);
    });

    it('rate-limits commands and repeated auth failures per IP', async () => {
        const { mainWindow, status } = await startHub({ snapshot: baseSnapshot() });
        const port = status.port;
        const token = status.token as string;
        const host = `127.0.0.1:${port}`;
        const command = () => request(port, '/api/command', {
            method: 'POST',
            headers: { Host: host, 'X-Folia-Token': token, 'Content-Type': 'application/json' },
            body: JSON.stringify({ type: 'play-pause' }),
        });
        for (let index = 0; index < 20; index += 1) {
            expect((await command()).status).toBe(200);
        }
        const limited = await command();
        expect(limited.status).toBe(429);
        expect(limited.headers['retry-after']).toBe('1');
        expect(mainWindow.webContents.send).toHaveBeenCalledTimes(20);

        const { status: second } = await startHub({ snapshot: baseSnapshot() });
        const secondHost = `127.0.0.1:${second.port}`;
        for (let index = 0; index < 30; index += 1) {
            expect((await request(second.port, '/api/snapshot?t=wrong', { headers: { Host: secondHost } })).status).toBe(401);
        }
        const authLimited = await request(second.port, '/api/snapshot?t=wrong', { headers: { Host: secondHost } });
        expect(authLimited.status).toBe(429);
        expect(authLimited.headers['retry-after']).toBe('60');
    });

    it('serves covers through the responder with LRU caching and strict MIME/size checks', async () => {
        const calls: string[] = [];
        const covers = new Map<string, { mime: string; bytes: Buffer }>();
        const { status } = await startHub({
            snapshot: baseSnapshot(),
            sendCoverRequest: async (key: string) => {
                calls.push(key);
                return covers.get(key) ?? null;
            },
        });
        const port = status.port;
        const token = status.token as string;
        const host = `127.0.0.1:${port}`;
        const cover = (key: string, withToken = true) => request(
            port,
            `/api/cover?key=${encodeURIComponent(key)}${withToken ? `&t=${token}` : ''}`,
            { headers: { Host: host } },
        );
        const png = Buffer.from([0x89, 0x50, 0x4e, 0x47, 1, 2, 3, 4]);

        expect((await cover('track-1', false)).status).toBe(401);
        expect((await cover('missing')).status).toBe(404);

        covers.set('track-1', { mime: 'image/png', bytes: png });
        const hit = await cover('track-1');
        expect(hit.status).toBe(200);
        expect(hit.headers['content-type']).toBe('image/png');
        expect(hit.headers['cache-control']).toBe('no-store');
        expect(hit.body.equals(png)).toBe(true);
        const again = await cover('track-1');
        expect(again.status).toBe(200);
        expect(calls.filter(key => key === 'track-1')).toHaveLength(1);

        covers.set('bad-mime', { mime: 'text/html', bytes: png });
        expect((await cover('bad-mime')).status).toBe(404);
        covers.set('too-big', { mime: 'image/png', bytes: Buffer.alloc(512 * 1024 + 1) });
        expect((await cover('too-big')).status).toBe(404);

        for (let index = 0; index < 6; index += 1) {
            covers.set(`lru-${index}`, { mime: 'image/jpeg', bytes: png });
            expect((await cover(`lru-${index}`)).status).toBe(200);
        }
        // Six entries are cached and track-1 was evicted; check LRU order after touching lru-0.
        expect((await cover('lru-0')).status).toBe(200);
        covers.set('lru-6', { mime: 'image/webp', bytes: png });
        expect((await cover('lru-6')).status).toBe(200);
        const callsBefore = calls.length;
        expect((await cover('lru-0')).status).toBe(200);
        expect((await cover('lru-6')).status).toBe(200);
        expect(calls.length).toBe(callsBefore);
        expect((await cover('lru-1')).status).toBe(200);
        expect(calls.length).toBe(callsBefore + 1);
    });

    it('survives an occupied port, exposes port-in-use, and releases the port on stop', async () => {
        const port = await getFreePort();
        const blocker = net.createServer();
        await new Promise<void>((resolve, reject) => {
            blocker.once('error', reject);
            blocker.listen(port, '127.0.0.1', () => resolve());
        });
        try {
            const { hub, status } = await startHub({ port, snapshot: baseSnapshot() });
            expect(status.enabled).toBe(true);
            expect(status.running).toBe(false);
            expect(status.error).toMatchObject({ code: 'port-in-use' });
            expect(hub.getStatus().running).toBe(false);
            await hub.setEnabled(false);
        } finally {
            await new Promise<void>(resolve => blocker.close(() => resolve()));
        }

        const { hub, status } = await startHub({ port, snapshot: baseSnapshot() });
        expect(status.running).toBe(true);
        expect(status.port).toBe(port);
        await hub.stop();
        expect(hub.getStatus()).toMatchObject({ enabled: false, running: false });

        const after = net.createServer();
        await new Promise<void>((resolve, reject) => {
            after.once('error', reject);
            after.listen(port, '127.0.0.1', () => resolve());
        });
        await new Promise<void>(resolve => after.close(() => resolve()));
    });
});
