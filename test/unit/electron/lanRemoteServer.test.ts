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
    pin: string | null;
    onlineCount: number;
    idleTimeoutMinutes: number;
};

type LanRemoteHub = {
    start: () => Promise<LanRemoteStatus>;
    stop: () => Promise<LanRemoteStatus>;
    setEnabled: (enabled: boolean) => Promise<LanRemoteStatus>;
    getStatus: () => LanRemoteStatus;
    regenerateToken: () => Promise<LanRemoteStatus>;
    setPin: (pin: string) => Promise<LanRemoteStatus>;
    disconnectAll: () => Promise<LanRemoteStatus>;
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
    playlists: [
        { id: 'pl-1', name: 'My Mix', trackCount: 3, writable: true, extra: 'drop' },
        { id: 'favorite', name: 'Liked', trackCount: 7, writable: false },
    ],
    visualizer: {
        mode: 'bars',
        backgroundMode: 'latent',
        modes: [{ id: 'bars', label: 'Bars' }],
        backgrounds: [{ id: 'latent', label: 'Latent' }],
    },
    vocal: {
        muted: true,
        available: true,
        reason: null,
        phase: 'ready',
        progress: null,
        route: 'web',
    },
    theme: {
        isDaylight: false,
        backgroundColor: '#09090b',
        primaryColor: 'rgb(244, 244, 245)',
        accentColor: '#6ea8ff',
        secondaryColor: '#71717a',
        extra: 'drop',
    },
    equalizer: {
        enabled: true,
        available: true,
        gains: [0, 1, 2, 3, 4, 5, 6, 7, 8, 9],
        preset: 'lofi',
        presets: ['flat', 'lofi', 'custom1'],
        extra: 'drop',
    },
    stemMixer: {
        enabled: false,
        available: true,
        gains: [1, 1, 1, 0.5],
        preset: 'custom',
        presets: ['reset', 'karaoke', 'vocals'],
        blockedReason: null,
        phase: 'off',
        route: 'web',
        extra: 'drop',
    },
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
    sendQueryRequest?: (payload: unknown) => Promise<unknown> | unknown;
    queryTimeoutMs?: number;
    port?: number;
} = {}) => {
    const store = options.store ?? createStore();
    const mainWindow = options.mainWindow ?? createWindowStub();
    const hub = makeHub({
        store,
        getMainWindow: () => mainWindow,
        snapshotProvider: () => options.snapshot ?? null,
        sendCoverRequest: options.sendCoverRequest,
        sendQueryRequest: options.sendQueryRequest,
        ...(options.queryTimeoutMs !== undefined ? { queryTimeoutMs: options.queryTimeoutMs } : {}),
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

let connectCounter = 0;
const connectSession = async (port: number, mainToken: string, deviceId?: string): Promise<string> => {
    connectCounter += 1;
    const res = await request(port, '/api/connect', {
        method: 'POST',
        headers: {
            Host: `127.0.0.1:${port}`,
            'X-Folia-Token': mainToken,
            'Content-Type': 'application/json',
        },
        body: JSON.stringify({ deviceId: deviceId ?? `test-device-${connectCounter}` }),
    });
    expect(res.status).toBe(200);
    const json = res.json() as { ok: boolean; sessionToken: string };
    expect(json.ok).toBe(true);
    expect(json.sessionToken).toMatch(/^[A-Za-z0-9_-]{43}$/);
    return json.sessionToken;
};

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
        expect(health.json()).toEqual({ ok: true, online: 0 });
    });

    it('requires the token for every API route and returns only whitelisted snapshot fields', async () => {
        const snapshot = baseSnapshot();
        const { status } = await startHub({ snapshot });
        const port = status.port;
        const token = await connectSession(port, status.token as string);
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
            playlists: [
                { id: 'pl-1', name: 'My Mix', trackCount: 3, writable: true },
                { id: 'favorite', name: 'Liked', trackCount: 7, writable: false },
            ],
            visualizer: {
                mode: 'bars',
                backgroundMode: 'latent',
                modes: [{ id: 'bars', label: 'Bars' }],
                backgrounds: [{ id: 'latent', label: 'Latent' }],
            },
            vocal: {
                muted: true,
                available: true,
                reason: null,
                phase: 'ready',
                progress: null,
                route: 'web',
            },
            theme: {
                isDaylight: false,
                backgroundColor: '#09090b',
                primaryColor: 'rgb(244, 244, 245)',
                accentColor: '#6ea8ff',
                secondaryColor: '#71717a',
            },
            equalizer: {
                enabled: true,
                available: true,
                gains: [0, 1, 2, 3, 4, 5, 6, 7, 8, 9],
                preset: 'lofi',
                presets: ['flat', 'lofi', 'custom1'],
            },
            stemMixer: {
                enabled: false,
                available: true,
                gains: [1, 1, 1, 0.5],
                preset: 'custom',
                presets: ['reset', 'karaoke', 'vocals'],
                blockedReason: null,
                phase: 'off',
                route: 'web',
            },
        });
        expect(json).not.toHaveProperty('lyrics');
        expect(json).not.toHaveProperty('mainWindowClickThroughEnabled');
        expect(json).not.toHaveProperty('exportState');
        expect(json).not.toHaveProperty('playerChromeVisibilityMode');
        expect(json).not.toHaveProperty('isLiked');
        expect(json).not.toHaveProperty('canLike');
        expect(json).not.toHaveProperty('songRating');
        expect((json.queue as Array<Record<string, unknown>>)[0]).not.toHaveProperty('duration');
        expect((json.queue as Array<Record<string, unknown>>)[0]).not.toHaveProperty('coverUrl');
        expect((json.playlists as Array<Record<string, unknown>>)[0]).toEqual({
            id: 'pl-1', name: 'My Mix', trackCount: 3, writable: true,
        });
        expect((json.visualizer as Record<string, unknown>).modes).toEqual([{ id: 'bars', label: 'Bars' }]);
        expect(json.vocal).toEqual({ muted: true, mode: 'original', available: true, reason: null, phase: 'ready', progress: null, route: 'web' });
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
        const mainToken = status.token as string;
        const token = await connectSession(port, mainToken);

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
        expect(rotated.token).not.toBe(mainToken);
        expect((await request(port, `/api/snapshot?t=${token}`, { headers: { Host: `127.0.0.1:${port}` } })).status).toBe(401);
        const nextToken = await connectSession(port, rotated.token as string);
        expect((await request(port, `/api/snapshot?t=${nextToken}`, { headers: { Host: `127.0.0.1:${port}` } })).status).toBe(200);
    });

    it('caps concurrent SSE clients at sixteen', async () => {
        const { status } = await startHub({ snapshot: baseSnapshot() });
        const port = status.port;
        const mainToken = status.token as string;
        const tokens = await Promise.all(Array.from({ length: 16 }, () => connectSession(port, mainToken)));
        const clients = await Promise.all(tokens.map(token => sseClient(port, token)));
        await Promise.all(clients.map(client => client.waitFor('event: snapshot')));

        const extraToken = await connectSession(port, mainToken);
        const extra = await request(port, `/api/events?t=${extraToken}`, { headers: { Host: `127.0.0.1:${port}` } });
        expect(extra.status).toBe(503);
        expect(extra.json()).toEqual({ error: 'too-many-clients' });

        // Reconnecting the same session must replace its old stream instead of hitting the cap.
        const replacement = await sseClient(port, tokens[0]);
        expect(replacement.res.statusCode).toBe(200);
        await replacement.waitFor('event: snapshot');
    });

    it('forwards whitelisted commands, clamps seek, and rejects everything else', async () => {
        const snapshot = baseSnapshot();
        const { mainWindow, status } = await startHub({ snapshot });
        const port = status.port;
        const token = await connectSession(port, status.token as string);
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
                headers: { Host: `127.0.0.1:${s2.port}`, 'X-Folia-Token': await connectSession(s2.port, s2.token as string), 'Content-Type': 'application/json' },
                body: JSON.stringify({ type: 'play-pause' }),
            });
            expect(res2.status).toBe(200);
            expect(res2.json()).toEqual({ ok: false });
            await hub.shutdown();
            return true;
        })();
        expect(noWindow).toBe(true);
    });

    it('forwards the KTV commands with normalized payloads and rejects malformed ones', async () => {
        const { mainWindow, status } = await startHub({ snapshot: baseSnapshot() });
        const port = status.port;
        const token = await connectSession(port, status.token as string);
        const host = `127.0.0.1:${port}`;
        const post = (body: unknown) => request(port, '/api/command', {
            method: 'POST',
            headers: {
                Host: host,
                'X-Folia-Token': token,
                'Content-Type': 'application/json',
            },
            body: JSON.stringify(body),
        });

        const accepted = [
            [{ type: 'song-play', songId: 'local-1' }, { type: 'song-play', songId: 'local-1', mode: 'queue' }],
            [{ type: 'song-play', songId: 'local-1', mode: 'next' }, { type: 'song-play', songId: 'local-1', mode: 'next' }],
            [{ type: 'song-play', songId: 'local-1', mode: 'now', extra: true }, { type: 'song-play', songId: 'local-1', mode: 'now' }],
            [{ type: 'playlist-play', playlistId: 'pl-1', mode: 'now' }, { type: 'playlist-play', playlistId: 'pl-1', mode: 'now' }],
            [{ type: 'playlist-play', playlistId: 'pl-1', mode: 'queue' }, { type: 'playlist-play', playlistId: 'pl-1', mode: 'queue' }],
            [
                { type: 'playlist-add-songs', playlistId: 'pl-1', songIds: ['s1', 's2'] },
                { type: 'playlist-add-songs', playlistId: 'pl-1', songIds: ['s1', 's2'] },
            ],
            [{ type: 'visualizer-set', mode: 'bars' }, { type: 'visualizer-set', mode: 'bars' }],
            [{ type: 'visualizer-background-set', mode: 'latent' }, { type: 'visualizer-background-set', mode: 'latent' }],
            [{ type: 'vocal-set', on: true }, { type: 'vocal-set', on: true }],
            [{ type: 'vocal-set', on: false }, { type: 'vocal-set', on: false }],
            [{ type: 'vocal-mode-set', mode: 'original' }, { type: 'vocal-mode-set', mode: 'original' }],
            [{ type: 'vocal-mode-set', mode: 'accompaniment' }, { type: 'vocal-mode-set', mode: 'accompaniment' }],
            [{ type: 'vocal-mode-set', mode: 'vocals' }, { type: 'vocal-mode-set', mode: 'vocals' }],
            [
                { type: 'equalizer-set', preset: 'lofi', enabled: true },
                { type: 'equalizer-set', preset: 'lofi', enabled: true },
            ],
            [
                { type: 'stem-mixer-set', gains: [0.5, 1, 1.25, 0] },
                { type: 'stem-mixer-set', gains: [0.5, 1, 1.25, 0] },
            ],
        ] as const;
        for (const [sent, forwarded] of accepted) {
            const res = await post(sent);
            expect(res.status, JSON.stringify(sent)).toBe(200);
            expect(mainWindow.webContents.send).toHaveBeenLastCalledWith('remote-control-command', forwarded);
        }
        // The command limiter is 20/s; keep the malformed-command batch out of the accepted batch's window.
        await new Promise(resolve => setTimeout(resolve, 1100));

        const rejected = [
            { type: 'song-play' },
            { type: 'song-play', songId: '' },
            { type: 'song-play', songId: 's'.repeat(101) },
            { type: 'song-play', songId: 's1', mode: 'replace' },
            { type: 'playlist-play', playlistId: 'pl-1', mode: 'next' },
            { type: 'playlist-play', playlistId: 'bad id', mode: 'now' },
            { type: 'playlist-add-songs', playlistId: 'pl-1', songIds: [] },
            { type: 'playlist-add-songs', playlistId: 'pl-1', songIds: Array.from({ length: 51 }, (_, i) => `s${i}`) },
            { type: 'playlist-add-songs', playlistId: 'pl-1', songIds: [1] },
            { type: 'visualizer-set', mode: 'Bars' },
            { type: 'visualizer-set', mode: 'a'.repeat(41) },
            { type: 'visualizer-background-set', mode: '' },
            { type: 'vocal-set', on: 1 },
            { type: 'vocal-set' },
            { type: 'equalizer-set' },
            { type: 'equalizer-set', gains: [0, 1] },
            { type: 'stem-mixer-set', preset: 'bad preset' },
            { type: 'stem-mixer-set', enabled: 'yes' },
            { type: 'toggle-like' },
        ];
        const sentBefore = mainWindow.webContents.send.mock.calls.length;
        for (const command of rejected) {
            const res = await post(command);
            expect(res.status, JSON.stringify(command)).toBe(400);
            expect(res.json()).toEqual({ error: 'invalid-command' });
        }
        await new Promise(resolve => setTimeout(resolve, 1100));
        for (const command of [
            { type: 'vocal-mode-set' },
            { type: 'vocal-mode-set', mode: 'karaoke' },
        ]) {
            const res = await post(command);
            expect(res.status, JSON.stringify(command)).toBe(400);
            expect(res.json()).toEqual({ error: 'invalid-command' });
        }
        expect(mainWindow.webContents.send).toHaveBeenCalledTimes(sentBefore);
    });

    it('answers search and playlist queries through the responder with strict validation', async () => {
        const sendQueryRequest = vi.fn();
        const tracks = Array.from({ length: 45 }, (_, index) => ({
            songId: `s${index}`,
            key: `local:s${index}`,
            title: `Title ${index}`,
            artist: 'Artist',
            album: 'Album',
            durationMs: 120000,
            coverUrl: 'https://example.com/cover.jpg',
            extra: 'drop',
        }));
        sendQueryRequest.mockImplementation(async (payload: { kind: string }) => (
            payload.kind === 'search'
                ? {
                    requestId: 'ignored',
                    ok: true,
                    kind: 'search',
                    query: 'hello',
                    tracks,
                    total: 45,
                    truncated: false,
                }
                : {
                    requestId: 'ignored',
                    ok: true,
                    kind: 'playlist',
                    playlist: {
                        id: 'pl-1',
                        name: 'My Mix',
                        total: 2,
                        truncated: false,
                        tracks: tracks.slice(0, 2),
                    },
                }
        ));
        const { status } = await startHub({ snapshot: baseSnapshot(), sendQueryRequest });
        const port = status.port;
        const token = await connectSession(port, status.token as string);
        const host = `127.0.0.1:${port}`;
        const query = (search: string) => request(port, `/api/query?t=${token}&${search}`, { headers: { Host: host } });

        expect((await request(port, '/api/query?kind=search&q=hello', { headers: { Host: host } })).status).toBe(401);

        const searchRes = await query('kind=search&q=hello');
        expect(searchRes.status).toBe(200);
        expect(sendQueryRequest).toHaveBeenLastCalledWith({ kind: 'search', query: 'hello' });
        const searchJson = searchRes.json() as Record<string, unknown>;
        expect(searchJson).toMatchObject({
            ok: true,
            kind: 'search',
            query: 'hello',
            total: 45,
            truncated: true,
        });
        const searchTracks = searchJson.tracks as Array<Record<string, unknown>>;
        expect(searchTracks).toHaveLength(40);
        expect(searchTracks[0]).toEqual({
            songId: 's0',
            key: 'local:s0',
            title: 'Title 0',
            artist: 'Artist',
            album: 'Album',
            durationMs: 120000,
            coverUrl: `/api/cover?key=${encodeURIComponent('local:s0')}&t=${token}`,
        });
        expect(searchTracks[0]).not.toHaveProperty('extra');

        const playlistRes = await query('kind=playlist&id=pl-1');
        expect(playlistRes.status).toBe(200);
        expect(sendQueryRequest).toHaveBeenLastCalledWith({ kind: 'playlist', playlistId: 'pl-1' });
        expect(playlistRes.json()).toMatchObject({
            ok: true,
            kind: 'playlist',
            playlist: {
                id: 'pl-1',
                name: 'My Mix',
                total: 2,
                truncated: false,
                tracks: [{
                    songId: 's0',
                    key: 'local:s0',
                    coverUrl: `/api/cover?key=${encodeURIComponent('local:s0')}&t=${token}`,
                }, { songId: 's1' }],
            },
        });

        for (const bad of [
            'kind=search',
            'kind=search&q=',
            `kind=search&q=${'x'.repeat(65)}`,
            'kind=playlist',
            'kind=playlist&id=bad%20id',
            'kind=other',
        ]) {
            const res = await query(bad);
            expect(res.status, bad).toBe(400);
            expect(res.json()).toEqual({ ok: false, error: 'invalid' });
        }
        expect(sendQueryRequest).toHaveBeenCalledTimes(2);

        const method = await request(port, `/api/query?t=${token}&kind=search&q=a`, {
            method: 'POST',
            headers: { Host: host },
        });
        expect(method.status).toBe(405);
    });

    it('maps query failures and enforces query rate and concurrency limits', async () => {
        const sendQueryRequest = vi.fn();
        const { status } = await startHub({
            snapshot: baseSnapshot(),
            sendQueryRequest,
            queryTimeoutMs: 30,
        });
        const port = status.port;
        const token = await connectSession(port, status.token as string);
        const host = `127.0.0.1:${port}`;
        const query = (search: string) => request(port, `/api/query?t=${token}&${search}`, { headers: { Host: host } });

        sendQueryRequest.mockResolvedValueOnce({ ok: false, error: 'not-found' });
        expect((await query('kind=playlist&id=missing')).status).toBe(404);
        sendQueryRequest.mockResolvedValueOnce({ ok: false, error: 'invalid' });
        expect((await query('kind=search&q=hello')).status).toBe(400);
        sendQueryRequest.mockResolvedValueOnce({ ok: false, error: 'bogus' });
        expect((await query('kind=search&q=hello')).status).toBe(503);
        sendQueryRequest.mockResolvedValueOnce({ ok: true, kind: 'search', tracks: [], total: 0, truncated: false });
        expect((await query('kind=search&q=hello')).status).toBe(200);
        sendQueryRequest.mockRejectedValueOnce(new Error('renderer gone'));
        expect((await query('kind=search&q=hello')).status).toBe(503);

        // Query rate limit: ten requests per second per IP.
        sendQueryRequest.mockResolvedValue({ ok: true, kind: 'search', tracks: [], total: 0, truncated: false });
        const limited = await startHub({
            snapshot: baseSnapshot(),
            sendQueryRequest,
            queryTimeoutMs: 1000,
        });
        const limitedSession = await connectSession(limited.status.port, limited.status.token as string);
        const limitedQuery = (search: string) => request(
            limited.status.port,
            `/api/query?t=${limitedSession}&${search}`,
            { headers: { Host: `127.0.0.1:${limited.status.port}` } },
        );
        for (let index = 0; index < 10; index += 1) {
            expect((await limitedQuery('kind=search&q=a')).status).toBe(200);
        }
        const tooMany = await limitedQuery('kind=search&q=a');
        expect(tooMany.status).toBe(429);
        expect(tooMany.headers['retry-after']).toBe('1');
        expect(tooMany.json()).toEqual({ ok: false, error: 'too-many-requests' });

        // Timeout and at most two in-flight queries.
        const release: Array<() => void> = [];
        const pendingSend = vi.fn()
            .mockImplementationOnce(() => new Promise((resolve) => { release.push(() => resolve({ ok: true, kind: 'search', tracks: [], total: 0, truncated: false })); }))
            .mockImplementationOnce(() => new Promise((resolve) => { release.push(() => resolve({ ok: true, kind: 'search', tracks: [], total: 0, truncated: false })); }));
        const inflight = await startHub({
            snapshot: baseSnapshot(),
            sendQueryRequest: pendingSend,
            queryTimeoutMs: 1000,
        });
        const inflightSession = await connectSession(inflight.status.port, inflight.status.token as string);
        const inflightQuery = () => request(
            inflight.status.port,
            `/api/query?t=${inflightSession}&kind=search&q=a`,
            { headers: { Host: `127.0.0.1:${inflight.status.port}` } },
        );
        const first = inflightQuery();
        const second = inflightQuery();
        await vi.waitFor(() => expect(pendingSend).toHaveBeenCalledTimes(2));
        const third = await inflightQuery();
        expect(third.status).toBe(429);
        for (const done of release.splice(0)) done();
        expect((await first).status).toBe(200);
        expect((await second).status).toBe(200);

        const timedOut = vi.fn().mockImplementation(() => new Promise(() => {}));
        const slow = await startHub({ snapshot: baseSnapshot(), sendQueryRequest: timedOut, queryTimeoutMs: 20 });
        const slowSession = await connectSession(slow.status.port, slow.status.token as string);
        const slowRes = await request(
            slow.status.port,
            `/api/query?t=${slowSession}&kind=search&q=a`,
            { headers: { Host: `127.0.0.1:${slow.status.port}` } },
        );
        expect(slowRes.status).toBe(504);
        expect(slowRes.json()).toEqual({ ok: false, error: 'timeout' });
        expect((await query('kind=other')).status).toBe(400);
    });

    it('rate-limits commands and repeated auth failures per IP', async () => {
        const { mainWindow, status } = await startHub({ snapshot: baseSnapshot() });
        const port = status.port;
        const token = await connectSession(port, status.token as string);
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
        const token = await connectSession(port, status.token as string);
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
