'use strict';

// LAN remote hub (2026-12-21): an opt-in, default-off HTTP server bound to the local network that
// serves a small self-contained phone page (electron/lan-remote) for playback control. It never
// makes outbound requests: every request it answers comes from the LAN, and the cover proxy asks
// the main window over IPC. Token-protected APIs, strict Host/Origin/Content-Type checks, rate
// limits and a field whitelist for snapshots and commands. See docs/plans/lan-remote-task-book.md.

const http = require('http');
const fs = require('fs');
const path = require('path');
const os = require('os');
const crypto = require('crypto');

const LAN_REMOTE_PORT = 32110;
const LAN_REMOTE_HOST = '0.0.0.0';
const LAN_REMOTE_ENABLED_KEY = 'lan_remote_enabled';
const LAN_REMOTE_TOKEN_KEY = 'lan_remote_token';
const LAN_REMOTE_PIN_KEY = 'lan_remote_pin';
const PIN_LENGTH = 6;
const PIN_PATTERN = /^\d{6}$/;
const MAX_BODY_BYTES = 4 * 1024;
const MAX_SSE_CLIENTS = 16;
const MAX_SESSIONS = 32;
const SESSION_IDLE_TIMEOUT_MS = 15 * 60 * 1000;
const SESSION_SWEEP_INTERVAL_MS = 30 * 1000;
const ONLINE_WINDOW_MS = 30 * 1000;
const CONNECT_FAILURE_LIMIT = 5;
const CONNECT_FAILURE_WINDOW_MS = 60 * 1000;
const CONNECT_GLOBAL_FAILURE_LIMIT = 10;
const CONNECT_COOLDOWN_MS = 30 * 1000;
const SSE_PING_MS = 15000;
const SNAPSHOT_THROTTLE_MS = 250;
const MAX_COVER_BYTES = 512 * 1024;
const MAX_COVER_ENTRIES = 6;
const MAX_COVER_TOTAL_BYTES = 2 * 1024 * 1024;
const COMMAND_RATE_LIMIT = 20;
const AUTH_FAILURE_LIMIT = 30;
const AUTH_FAILURE_WINDOW_MS = 60 * 1000;
const COMMAND_WINDOW_MS = 1000;
const QUERY_RATE_LIMIT = 10;
const QUERY_WINDOW_MS = 1000;
const MAX_INFLIGHT_QUERIES = 2;
const QUERY_TIMEOUT_MS = 3000;
const MAX_QUERY_TRACKS = 40;
const MAX_PLAYLIST_TRACKS = 100;
const MAX_PLAYLIST_SUMMARIES = 100;
const MAX_QUEUE_KEY_LENGTH = 256;
const ALLOWED_COVER_MIME = new Set(['image/jpeg', 'image/png', 'image/webp']);

const CSP = "default-src 'self'; img-src 'self' data:; style-src 'self'; script-src 'self'; connect-src 'self'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'";
const SECURITY_HEADERS = {
    'Content-Security-Policy': CSP,
    'X-Content-Type-Options': 'nosniff',
    'Referrer-Policy': 'no-referrer',
    'X-Frame-Options': 'DENY',
    'Cache-Control': 'no-store',
    'Permissions-Policy': 'camera=(), microphone=(), geolocation=()',
};

const STATIC_FILES = new Map([
    ['/', { file: 'index.html', type: 'text/html; charset=utf-8' }],
    ['/app.js', { file: 'app.js', type: 'text/javascript; charset=utf-8' }],
    ['/app.css', { file: 'app.css', type: 'text/css; charset=utf-8' }],
]);

const SIMPLE_COMMANDS = new Set([
    'play-pause', 'play', 'pause', 'previous', 'next', 'cycle-loop-mode',
]);
const QUEUE_COMMANDS = new Set([
    'queue-play', 'queue-play-next', 'queue-move-to-end', 'queue-remove',
]);

const generateToken = () => crypto.randomBytes(32).toString('base64url');
const generatePin = () => String(crypto.randomInt(0, 1000000)).padStart(PIN_LENGTH, '0');
const isPlainObject = (value) => Boolean(value) && typeof value === 'object' && !Array.isArray(value);

const safeString = (value) => (typeof value === 'string' ? value : null);
const safeNumber = (value, fallback = 0) => (typeof value === 'number' && Number.isFinite(value) ? value : fallback);
const isValidIdString = (value, maxLength = 100) => (
    typeof value === 'string' && value.length >= 1 && value.length <= maxLength
    && !/[\s\u0000-\u001f\u007f]/.test(value)
);
const VISUALIZER_MODE_PATTERN = /^[a-z0-9-]{1,40}$/;

function filterQueue(queue) {
    if (!Array.isArray(queue)) {
        return undefined;
    }
    return queue.filter(isPlainObject).map((item) => ({
        key: safeString(item.key) ?? '',
        title: safeString(item.title) ?? '',
        artist: safeString(item.artist) ?? '',
        tag: safeString(item.tag),
    }));
}

function filterPlaylists(playlists) {
    if (!Array.isArray(playlists)) {
        return [];
    }
    return playlists
        .filter(isPlainObject)
        .slice(0, MAX_PLAYLIST_SUMMARIES)
        .map((playlist) => ({
            id: safeString(playlist.id) ?? '',
            name: safeString(playlist.name) ?? '',
            trackCount: Math.max(0, Math.floor(safeNumber(playlist.trackCount))),
            writable: Boolean(playlist.writable),
        }));
}

function filterVisualizerOptions(options) {
    if (!Array.isArray(options)) {
        return [];
    }
    return options
        .filter(isPlainObject)
        .slice(0, MAX_PLAYLIST_SUMMARIES)
        .map((option) => ({
            id: safeString(option.id) ?? '',
            label: safeString(option.label) ?? '',
        }));
}

function filterVisualizer(visualizer) {
    if (!isPlainObject(visualizer)) {
        return null;
    }
    return {
        mode: safeString(visualizer.mode),
        backgroundMode: safeString(visualizer.backgroundMode),
        modes: filterVisualizerOptions(visualizer.modes),
        backgrounds: filterVisualizerOptions(visualizer.backgrounds),
    };
}

function filterVocal(vocal) {
    if (!isPlainObject(vocal)) {
        return null;
    }
    return {
        muted: Boolean(vocal.muted),
        mode: ['original', 'accompaniment', 'vocals'].includes(vocal.mode) ? vocal.mode : 'original',
        available: Boolean(vocal.available),
        reason: safeString(vocal.reason),
        phase: safeString(vocal.phase),
        progress: typeof vocal.progress === 'number' && Number.isFinite(vocal.progress) ? vocal.progress : null,
        route: vocal.route === 'hifi' ? 'hifi' : 'web',
    };
}

const safeCssColor = (value, fallback) => (
    typeof value === 'string' && value.length <= 64
    && /^(#[0-9a-f]{3,8}|rgba?\(\s*[\d.%,\s]+\)|hsla?\(\s*[\d.%,\s]+\))$/i.test(value)
        ? value
        : fallback
);
const safeLabelList = (values, maxLength = 16) => (
    Array.isArray(values)
        ? values.filter(value => typeof value === 'string' && /^[a-z0-9-]{1,24}$/.test(value)).slice(0, maxLength)
        : []
);
const safeFiniteArray = (values, length, min, max) => (
    Array.isArray(values) && values.length === length && values.every(value => (
        typeof value === 'number' && Number.isFinite(value) && value >= min && value <= max
    ))
        ? [...values]
        : null
);

function filterTheme(theme) {
    if (!isPlainObject(theme)) {
        return null;
    }
    return {
        isDaylight: Boolean(theme.isDaylight),
        backgroundColor: safeCssColor(theme.backgroundColor, '#09090b'),
        primaryColor: safeCssColor(theme.primaryColor, '#f4f4f5'),
        accentColor: safeCssColor(theme.accentColor, '#f4f4f5'),
        secondaryColor: safeCssColor(theme.secondaryColor, '#71717a'),
    };
}

function filterEqualizer(equalizer) {
    if (!isPlainObject(equalizer)) {
        return null;
    }
    return {
        enabled: Boolean(equalizer.enabled),
        available: Boolean(equalizer.available),
        gains: safeFiniteArray(equalizer.gains, 10, -12, 12) ?? new Array(10).fill(0),
        preset: safeString(equalizer.preset) ?? 'flat',
        presets: safeLabelList(equalizer.presets),
    };
}

function filterStemMixer(stemMixer) {
    if (!isPlainObject(stemMixer)) {
        return null;
    }
    const blockedReason = ['automix', 'external', 'noGpu', 'tooSlow'].includes(stemMixer.blockedReason)
        ? stemMixer.blockedReason
        : null;
    return {
        enabled: Boolean(stemMixer.enabled),
        available: Boolean(stemMixer.available),
        gains: safeFiniteArray(stemMixer.gains, 4, 0, 2) ?? [1, 1, 1, 1],
        preset: safeString(stemMixer.preset) ?? 'reset',
        presets: safeLabelList(stemMixer.presets),
        blockedReason,
        phase: safeString(stemMixer.phase),
        route: stemMixer.route === 'hifi' ? 'hifi' : 'web',
    };
}

function filterQueryTracks(tracks, limit, activeToken, running) {
    if (!Array.isArray(tracks)) {
        return [];
    }
    const result = [];
    for (const item of tracks) {
        if (result.length >= limit) {
            break;
        }
        if (!isPlainObject(item)) {
            continue;
        }
        const songId = safeString(item.songId);
        const key = safeString(item.key);
        if (!songId || !key || key.length > MAX_QUEUE_KEY_LENGTH) {
            continue;
        }
        result.push({
            songId,
            key,
            title: safeString(item.title) ?? '',
            artist: safeString(item.artist) ?? '',
            album: safeString(item.album) ?? '',
            durationMs: Math.max(0, safeNumber(item.durationMs)),
            coverUrl: running && activeToken ? `/api/cover?key=${encodeURIComponent(key)}&t=${encodeURIComponent(activeToken)}` : null,
        });
    }
    return result;
}

function normalizeIp(remoteAddress) {
    if (typeof remoteAddress !== 'string' || remoteAddress.length === 0) {
        return 'unknown';
    }
    return remoteAddress.startsWith('::ffff:') ? remoteAddress.slice(7) : remoteAddress;
}

function readBody(req, limit) {
    return new Promise((resolve) => {
        const contentLength = Number(req.headers['content-length']);
        if (Number.isFinite(contentLength) && contentLength > limit) {
            req.resume();
            resolve({ tooLarge: true });
            return;
        }
        const chunks = [];
        let total = 0;
        let done = false;
        const finish = (result) => {
            if (done) {
                return;
            }
            done = true;
            resolve(result);
        };
        req.on('data', (chunk) => {
            if (done) {
                return;
            }
            total += chunk.length;
            if (total > limit) {
                chunks.length = 0;
                req.resume();
                finish({ tooLarge: true });
                return;
            }
            chunks.push(chunk);
        });
        req.on('end', () => finish({ tooLarge: false, body: Buffer.concat(chunks) }));
        req.on('error', () => finish({ tooLarge: false, body: null }));
        req.on('aborted', () => finish({ tooLarge: false, body: null }));
    });
}

/**
 * Create the LAN remote hub. Lifecycle methods are async and resolve with the current status.
 * `host`/`port` exist for tests (bind 127.0.0.1 and choose a free port); production uses
 * 0.0.0.0:32110. The hub never writes the token into logs or responses other than its own
 * status IPC (which is main-window-only).
 */
function createLanRemoteHub(options = {}) {
    const {
        store,
        getMainWindow,
        port = LAN_REMOTE_PORT,
        host = LAN_REMOTE_HOST,
        snapshotProvider,
        sendCoverRequest,
        sendQueryRequest,
        queryTimeoutMs = QUERY_TIMEOUT_MS,
        staticDir = path.join(__dirname, 'lan-remote'),
        idleTimeoutMs = SESSION_IDLE_TIMEOUT_MS,
        sweepIntervalMs = SESSION_SWEEP_INTERVAL_MS,
        onlineWindowMs = ONLINE_WINDOW_MS,
    } = options;

    if (!store || typeof store.get !== 'function' || typeof store.set !== 'function') {
        throw new Error('lan remote hub requires an electron-store instance');
    }

    let enabled = false;
    let running = false;
    let server = null;
    let actualPort = port;
    let token = null;
    let pin = null;
    let error = null;
    let lastSnapshot = null;
    let pendingSnapshotTimer = null;
    let nextPushAt = 0;
    let pingTimer = null;
    let sweepTimer = null;
    let nextSseId = 1;
    const sseClients = new Map();
    const sessions = new Map();
    const sessionsById = new Map();
    const connectFailures = new Map();
    let connectGlobalFailures = 0;
    let connectCooldownUntil = 0;
    const authFailures = new Map();
    const commandHits = new Map();
    const queryHits = new Map();
    let inflightQueryCount = 0;
    const coverCache = new Map();
    let coverCacheBytes = 0;
    const coverInFlight = new Map();

    const listAddresses = () => {
        const result = [];
        const interfaces = os.networkInterfaces();
        for (const [iface, entries] of Object.entries(interfaces)) {
            for (const entry of entries || []) {
                if (!entry || entry.internal) {
                    continue;
                }
                if (entry.family !== 'IPv4' && entry.family !== 4) {
                    continue;
                }
                if (!entry.address) {
                    continue;
                }
                result.push({ address: entry.address, iface });
            }
        }
        return result;
    };

    const currentPort = () => (running && server && server.address() ? server.address().port : actualPort);

    const buildUrls = (addresses, activeToken) => {
        if (!activeToken) {
            return [];
        }
        const activePort = currentPort();
        return addresses.map(({ address }) => `http://${address}:${activePort}/#t=${activeToken}`);
    };

    const getStatus = () => {
        const addresses = listAddresses();
        const status = {
            enabled,
            running,
            port: currentPort(),
            urls: enabled && running ? buildUrls(addresses, token) : [],
            addresses,
            token: enabled ? token : null,
            error: error ? { ...error } : null,
            clients: sseClients.size,
            pin: enabled ? (pin || readStoredPin()) : null,
            onlineCount: countOnlineSessions(),
            idleTimeoutMinutes: Math.round(idleTimeoutMs / 60000),
        };
        return status;
    };

    const log = (...args) => {
        // Only short lifecycle lines: never tokens, URLs with query strings, or track contents.
        console.log('[lan-remote]', ...args);
    };

    const readStoredToken = () => {
        const stored = store.get(LAN_REMOTE_TOKEN_KEY);
        return typeof stored === 'string' && stored.length > 0 ? stored : null;
    };

    const readStoredPin = () => {
        const stored = store.get(LAN_REMOTE_PIN_KEY);
        return typeof stored === 'string' && PIN_PATTERN.test(stored) ? stored : null;
    };

    const rotateToken = () => {
        token = generateToken();
        store.set(LAN_REMOTE_TOKEN_KEY, token);
        return token;
    };

    const rotatePin = () => {
        pin = generatePin();
        store.set(LAN_REMOTE_PIN_KEY, pin);
        return pin;
    };

    const ensurePin = () => {
        if (!pin) {
            pin = readStoredPin() || rotatePin();
        }
        return pin;
    };

    const touchActive = (session) => {
        const now = Date.now();
        session.lastActiveAt = now;
        session.lastSeenAt = now;
    };

    const countOnlineSessions = () => {
        const now = Date.now();
        let count = 0;
        for (const session of sessions.values()) {
            if (session.sse || now - session.lastSeenAt <= onlineWindowMs) {
                count += 1;
            }
        }
        return count;
    };

    const writeKickedEvent = (client, reason) => {
        if (!client || !client.res) {
            return;
        }
        try {
            if (!client.res.writableEnded && !client.res.destroyed) {
                client.res.write(`event: kicked\ndata: ${JSON.stringify({ reason })}\n\n`);
            }
        } catch { /* connection already gone */ }
    };

    const kickSseClient = (client, reason) => {
        if (!client) {
            return;
        }
        sseClients.delete(client.id);
        writeKickedEvent(client, reason);
        try {
            client.res.end();
        } catch { /* ignore */ }
    };

    const kickSession = (session, reason) => {
        if (!session) {
            return;
        }
        const client = session.sse;
        session.sse = null;
        if (client) {
            kickSseClient(client, reason);
        }
        sessions.delete(session.sessionId);
        if (session.deviceId && sessionsById.get(session.deviceId) === session) {
            sessionsById.delete(session.deviceId);
        }
    };

    const clearAllSessions = (reason) => {
        for (const session of [...sessions.values()]) {
            kickSession(session, reason);
        }
        sessions.clear();
        sessionsById.clear();
    };

    const createSession = (deviceId) => {
        const now = Date.now();
        if (deviceId) {
            const existing = sessionsById.get(deviceId);
            if (existing) {
                touchActive(existing);
                return existing;
            }
        }
        while (sessions.size >= MAX_SESSIONS) {
            let oldest = null;
            for (const session of sessions.values()) {
                if (!oldest || session.lastActiveAt < oldest.lastActiveAt) {
                    oldest = session;
                }
            }
            if (!oldest) {
                break;
            }
            kickSession(oldest, 'limit');
        }
        const session = {
            sessionId: crypto.randomUUID(),
            token: generateToken(),
            deviceId: deviceId || crypto.randomUUID(),
            lastActiveAt: now,
            lastSeenAt: now,
            sse: null,
        };
        sessions.set(session.sessionId, session);
        sessionsById.set(session.deviceId, session);
        return session;
    };

    const findSessionByToken = (candidate) => {
        if (typeof candidate !== 'string' || candidate.length === 0) {
            return null;
        }
        for (const session of sessions.values()) {
            if (constantTimeEquals(candidate, session.token)) {
                return session;
            }
        }
        return null;
    };

    const sweepSessions = () => {
        const now = Date.now();
        for (const session of [...sessions.values()]) {
            if (now - session.lastActiveAt > idleTimeoutMs) {
                kickSession(session, 'idle');
            }
        }
    };

    const ensureSweepTimer = () => {
        if (sweepTimer) {
            return;
        }
        const interval = Number.isFinite(sweepIntervalMs) && sweepIntervalMs > 0
            ? sweepIntervalMs
            : SESSION_SWEEP_INTERVAL_MS;
        sweepTimer = setInterval(sweepSessions, interval);
        if (typeof sweepTimer.unref === 'function') {
            sweepTimer.unref();
        }
    };

    const stopSweepTimer = () => {
        if (sweepTimer) {
            clearInterval(sweepTimer);
            sweepTimer = null;
        }
    };

    const sendJson = (res, statusCode, payload, extraHeaders = {}) => {
        if (res.writableEnded || res.destroyed) {
            return;
        }
        const body = Buffer.from(JSON.stringify(payload));
        res.writeHead(statusCode, {
            ...SECURITY_HEADERS,
            'Content-Type': 'application/json; charset=utf-8',
            'Content-Length': body.length,
            ...extraHeaders,
        });
        res.end(body);
    };

    const sendError = (res, statusCode, code, extraHeaders = {}) => {
        sendJson(res, statusCode, { error: code }, extraHeaders);
    };

    const buildPublicSnapshot = (raw, session) => {
        if (!isPlainObject(raw)) {
            return null;
        }
        const trackKey = safeString(raw.trackKey);
        let coverUrl = null;
        if (trackKey && typeof raw.coverUrl === 'string' && raw.coverUrl.length > 0 && running && session) {
            coverUrl = `/api/cover?key=${encodeURIComponent(trackKey)}&t=${encodeURIComponent(session.token)}`;
        }
        const snapshot = {
            hasTrack: Boolean(raw.hasTrack),
            trackKey,
            title: safeString(raw.title),
            artist: safeString(raw.artist),
            albumName: safeString(raw.albumName),
            coverUrl,
            currentTime: safeNumber(raw.currentTime),
            duration: safeNumber(raw.duration),
            playerState: safeString(raw.playerState),
            playMode: safeString(raw.playMode),
            canGoPrevious: Boolean(raw.canGoPrevious),
            canGoNext: Boolean(raw.canGoNext),
            controlsDisabled: Boolean(raw.controlsDisabled),
            prevTrackTitle: safeString(raw.prevTrackTitle),
            nextTrackTitle: safeString(raw.nextTrackTitle),
            nextTrackKey: safeString(raw.nextTrackKey),
            // The phone page does not animate transitions; expose only the simplified field.
            trackTransition: null,
            lyricOffsetMs: safeNumber(raw.lyricOffsetMs),
            subtitleContentMode: safeString(raw.subtitleContentMode),
            queuePlayingKey: raw.queuePlayingKey === undefined ? null : safeString(raw.queuePlayingKey),
            updatedAt: safeNumber(raw.updatedAt),
            clockRevision: safeNumber(raw.clockRevision),
            playlists: filterPlaylists(raw.playlists),
            visualizer: filterVisualizer(raw.visualizer),
            vocal: filterVocal(raw.vocal),
            theme: filterTheme(raw.theme),
            equalizer: filterEqualizer(raw.equalizer),
            stemMixer: filterStemMixer(raw.stemMixer),
        };
        if (raw.queue !== undefined) {
            const queue = filterQueue(raw.queue);
            if (queue) {
                snapshot.queue = queue;
            }
        } else if (typeof snapshotProvider === 'function') {
            const latest = snapshotProvider();
            if (isPlainObject(latest) && latest !== raw && latest.queue !== undefined) {
                const queue = filterQueue(latest.queue);
                if (queue) {
                    snapshot.queue = queue;
                }
            }
        }
        return snapshot;
    };

    const writeSseSnapshot = (client, rawSnapshot) => {
        if (client.res.writableEnded || client.res.destroyed) {
            return;
        }
        try {
            const snapshot = buildPublicSnapshot(rawSnapshot, client.session);
            client.res.write(`event: snapshot\ndata: ${JSON.stringify(snapshot)}\n\n`);
        } catch {
            // A broken client is dropped on close; never let one connection break the hub.
        }
    };

    const broadcastSnapshot = (rawSnapshot) => {
        for (const client of sseClients.values()) {
            writeSseSnapshot(client, rawSnapshot);
        }
    };

    const destroySseClients = () => {
        if (pendingSnapshotTimer) {
            clearTimeout(pendingSnapshotTimer);
            pendingSnapshotTimer = null;
        }
        if (pingTimer) {
            clearInterval(pingTimer);
            pingTimer = null;
        }
        for (const client of sseClients.values()) {
            try {
                client.res.end();
            } catch { /* ignore */ }
            try {
                client.res.destroy();
            } catch { /* ignore */ }
        }
        sseClients.clear();
    };

    const ensurePingTimer = () => {
        if (pingTimer || sseClients.size === 0) {
            return;
        }
        pingTimer = setInterval(() => {
            if (sseClients.size === 0) {
                clearInterval(pingTimer);
                pingTimer = null;
                return;
            }
            for (const client of [...sseClients.values()]) {
                if (client.res.writableEnded || client.res.destroyed) {
                    sseClients.delete(client.id);
                    continue;
                }
                try {
                    client.res.write(': ping\n\n');
                } catch { /* close handler removes it */ }
            }
        }, SSE_PING_MS);
        if (typeof pingTimer.unref === 'function') {
            pingTimer.unref();
        }
    };

    const notifySnapshot = (snapshot) => {
        lastSnapshot = snapshot ?? null;
        if (sseClients.size === 0) {
            return;
        }
        const now = Date.now();
        const wait = nextPushAt - now;
        if (wait <= 0) {
            nextPushAt = now + SNAPSHOT_THROTTLE_MS;
            broadcastSnapshot(lastSnapshot);
            return;
        }
        if (pendingSnapshotTimer) {
            return;
        }
        pendingSnapshotTimer = setTimeout(() => {
            pendingSnapshotTimer = null;
            nextPushAt = Date.now() + SNAPSHOT_THROTTLE_MS;
            broadcastSnapshot(lastSnapshot);
        }, wait);
        if (typeof pendingSnapshotTimer.unref === 'function') {
            pendingSnapshotTimer.unref();
        }
    };

    const getAllowedHostnames = () => {
        const allowed = new Set(['localhost', '127.0.0.1', '[::1]']);
        for (const { address } of listAddresses()) {
            allowed.add(address.toLowerCase());
        }
        if (host && host !== '0.0.0.0' && host !== '::' && host !== '::0') {
            allowed.add(host.toLowerCase());
        }
        return allowed;
    };

    const checkHost = (req) => {
        const rawHost = req.headers.host;
        if (typeof rawHost !== 'string' || rawHost.length === 0) {
            return false;
        }
        let parsed;
        try {
            parsed = new URL(`http://${rawHost}`);
        } catch {
            return false;
        }
        if (parsed.username || parsed.password || parsed.pathname !== '/' || parsed.search || parsed.hash) {
            return false;
        }
        const hostname = parsed.hostname.toLowerCase();
        if (!getAllowedHostnames().has(hostname)) {
            return false;
        }
        if (parsed.port && Number(parsed.port) !== currentPort()) {
            return false;
        }
        return true;
    };

    const checkOrigin = (req) => {
        const origin = req.headers.origin;
        if (origin === undefined) {
            return true;
        }
        if (typeof origin !== 'string') {
            return false;
        }
        const hostHeader = req.headers.host;
        if (typeof hostHeader !== 'string') {
            return false;
        }
        return origin.toLowerCase() === `http://${hostHeader.toLowerCase()}`;
    };

    const pruneMap = (map, ip, windowMs) => {
        const now = Date.now();
        const hits = map.get(ip);
        if (!hits) {
            return [];
        }
        const kept = hits.filter((at) => now - at < windowMs);
        if (kept.length === 0) {
            map.delete(ip);
        } else if (kept.length !== hits.length) {
            map.set(ip, kept);
        }
        return kept;
    };

    const constantTimeEquals = (candidate, expected) => {
        if (typeof candidate !== 'string' || typeof expected !== 'string' || candidate.length === 0) {
            return false;
        }
        const a = Buffer.from(candidate, 'utf8');
        const b = Buffer.from(expected, 'utf8');
        if (a.length !== b.length) {
            return false;
        }
        return crypto.timingSafeEqual(a, b);
    };

    const checkAuth = (req, url, allowQuery) => {
        const ip = normalizeIp(req.socket?.remoteAddress);
        if (pruneMap(authFailures, ip, AUTH_FAILURE_WINDOW_MS).length >= AUTH_FAILURE_LIMIT) {
            return { ok: false, rateLimited: true };
        }
        const header = req.headers['x-folia-token'];
        let candidate = Array.isArray(header) ? header[0] : header;
        if (!candidate && allowQuery) {
            candidate = url.searchParams.get('t');
        }
        if (enabled && running) {
            const session = findSessionByToken(candidate);
            if (session) {
                session.lastSeenAt = Date.now();
                return { ok: true, session };
            }
        }
        const hits = authFailures.get(ip) || [];
        hits.push(Date.now());
        authFailures.set(ip, hits);
        return { ok: false, rateLimited: false };
    };

    const requireAuth = (req, res, url, allowQuery) => {
        const result = checkAuth(req, url, allowQuery);
        if (result.ok) {
            return result.session;
        }
        if (result.rateLimited) {
            sendError(res, 429, 'too-many-auth-failures', { 'Retry-After': '60' });
        } else {
            sendError(res, 401, 'unauthorized');
        }
        return null;
    };

    const serveStatic = (res, pathname) => {
        const entry = STATIC_FILES.get(pathname);
        if (!entry) {
            sendError(res, 404, 'not-found');
            return;
        }
        const filePath = path.join(staticDir, entry.file);
        fs.readFile(filePath, (readError, data) => {
            if (readError) {
                sendError(res, 404, 'not-found');
                return;
            }
            res.writeHead(200, {
                ...SECURITY_HEADERS,
                'Content-Type': entry.type,
                'Content-Length': data.length,
            });
            res.end(data);
        });
    };

    const evictCoverCache = () => {
        while (coverCache.size > MAX_COVER_ENTRIES || coverCacheBytes > MAX_COVER_TOTAL_BYTES) {
            const oldestKey = coverCache.keys().next().value;
            if (oldestKey === undefined) {
                break;
            }
            const oldest = coverCache.get(oldestKey);
            coverCache.delete(oldestKey);
            coverCacheBytes -= oldest.bytes.length;
        }
    };

    const storeCover = (key, mime, bytes) => {
        if (!ALLOWED_COVER_MIME.has(mime) || bytes.length > MAX_COVER_BYTES) {
            return null;
        }
        const existing = coverCache.get(key);
        if (existing) {
            coverCache.delete(key);
            coverCacheBytes -= existing.bytes.length;
        }
        const entry = { mime, bytes };
        coverCache.set(key, entry);
        coverCacheBytes += bytes.length;
        evictCoverCache();
        return entry;
    };

    const toBuffer = (value) => {
        if (Buffer.isBuffer(value)) {
            return value;
        }
        if (value instanceof ArrayBuffer) {
            return Buffer.from(new Uint8Array(value));
        }
        if (ArrayBuffer.isView(value)) {
            return Buffer.from(value.buffer, value.byteOffset, value.byteLength);
        }
        return null;
    };

    const requestCover = async (key) => {
        if (coverCache.has(key)) {
            const hit = coverCache.get(key);
            coverCache.delete(key);
            coverCache.set(key, hit);
            return hit;
        }
        if (coverInFlight.has(key)) {
            return coverInFlight.get(key);
        }
        if (typeof sendCoverRequest !== 'function') {
            return null;
        }
        const pending = (async () => {
            try {
                const reply = await sendCoverRequest(key);
                if (!isPlainObject(reply)) {
                    return null;
                }
                const mime = typeof reply.mime === 'string' ? reply.mime.toLowerCase() : '';
                const bytes = toBuffer(reply.bytes);
                if (!bytes || bytes.length === 0) {
                    return null;
                }
                return storeCover(key, mime, bytes);
            } catch {
                return null;
            }
        })();
        coverInFlight.set(key, pending);
        try {
            return await pending;
        } finally {
            coverInFlight.delete(key);
        }
    };

    const handleCover = async (req, res, url) => {
        if (req.method !== 'GET') {
            sendError(res, 405, 'method-not-allowed', { Allow: 'GET' });
            return;
        }
        if (!requireAuth(req, res, url, true)) {
            return;
        }
        const key = url.searchParams.get('key');
        if (typeof key !== 'string' || key.length === 0 || key.length > MAX_QUEUE_KEY_LENGTH) {
            sendError(res, 400, 'invalid-key');
            return;
        }
        const entry = await requestCover(key);
        if (!entry) {
            sendError(res, 404, 'cover-not-found');
            return;
        }
        res.writeHead(200, {
            ...SECURITY_HEADERS,
            'Content-Type': entry.mime,
            'Content-Length': entry.bytes.length,
            'Cross-Origin-Resource-Policy': 'same-origin',
            'Cache-Control': 'no-store',
            'Pragma': 'no-cache',
        });
        res.end(entry.bytes);
    };

    const handleSnapshot = (req, res, url) => {
        if (req.method !== 'GET') {
            sendError(res, 405, 'method-not-allowed', { Allow: 'GET' });
            return;
        }
        const session = requireAuth(req, res, url, true);
        if (!session) {
            return;
        }
        const raw = typeof snapshotProvider === 'function' ? snapshotProvider() : lastSnapshot;
        sendJson(res, 200, buildPublicSnapshot(raw, session));
    };

    const handleEvents = (req, res, url) => {
        if (req.method !== 'GET') {
            sendError(res, 405, 'method-not-allowed', { Allow: 'GET' });
            return;
        }
        const session = requireAuth(req, res, url, true);
        if (!session) {
            return;
        }
        if (session.sse) {
            const previous = session.sse;
            session.sse = null;
            sseClients.delete(previous.id);
            try {
                previous.res.end();
            } catch { /* ignore */ }
        }
        if (sseClients.size >= MAX_SSE_CLIENTS) {
            sendError(res, 503, 'too-many-clients', { 'Retry-After': '5' });
            return;
        }
        res.writeHead(200, {
            ...SECURITY_HEADERS,
            'Content-Type': 'text/event-stream; charset=utf-8',
            'Connection': 'keep-alive',
            'X-Accel-Buffering': 'no',
        });
        if (typeof res.flushHeaders === 'function') {
            res.flushHeaders();
        }
        const id = nextSseId++;
        const client = { id, res, session };
        sseClients.set(id, client);
        session.sse = client;
        const cleanup = () => {
            if (sseClients.delete(id)) {
                // No-op: map deletion is the resource release.
            }
            if (session.sse === client) {
                session.sse = null;
            }
            if (sseClients.size === 0 && pingTimer) {
                clearInterval(pingTimer);
                pingTimer = null;
            }
        };
        res.on('close', cleanup);
        res.on('error', cleanup);
        const raw = typeof snapshotProvider === 'function' ? snapshotProvider() : lastSnapshot;
        writeSseSnapshot(client, raw);
        ensurePingTimer();
    };

    const normalizeCommand = (raw) => {
        if (!isPlainObject(raw) || typeof raw.type !== 'string') {
            return null;
        }
        const type = raw.type;
        if (SIMPLE_COMMANDS.has(type)) {
            return { type };
        }
        if (type === 'seek') {
            if (typeof raw.time !== 'number' || !Number.isFinite(raw.time)) {
                return null;
            }
            const rawSnapshot = typeof snapshotProvider === 'function' ? snapshotProvider() : lastSnapshot;
            const duration = isPlainObject(rawSnapshot) ? rawSnapshot.duration : undefined;
            let time = Math.max(0, raw.time);
            if (typeof duration === 'number' && Number.isFinite(duration) && duration > 0) {
                time = Math.min(duration, time);
            }
            return { type, time };
        }
        if (QUEUE_COMMANDS.has(type)) {
            if (typeof raw.key !== 'string' || raw.key.length === 0 || raw.key.length > MAX_QUEUE_KEY_LENGTH) {
                return null;
            }
            if (typeof raw.index !== 'number' || !Number.isInteger(raw.index) || raw.index < 0) {
                return null;
            }
            return { type, key: raw.key, index: raw.index };
        }
        if (type === 'song-play') {
            if (!isValidIdString(raw.songId)) {
                return null;
            }
            const mode = raw.mode === undefined ? 'queue' : raw.mode;
            if (mode !== 'queue' && mode !== 'next' && mode !== 'now') {
                return null;
            }
            return { type, songId: raw.songId, mode };
        }
        if (type === 'playlist-play') {
            if (!isValidIdString(raw.playlistId)) {
                return null;
            }
            if (raw.mode !== 'now' && raw.mode !== 'queue') {
                return null;
            }
            return { type, playlistId: raw.playlistId, mode: raw.mode };
        }
        if (type === 'playlist-add-songs') {
            if (!isValidIdString(raw.playlistId)) {
                return null;
            }
            if (!Array.isArray(raw.songIds) || raw.songIds.length < 1 || raw.songIds.length > 50) {
                return null;
            }
            if (!raw.songIds.every((songId) => isValidIdString(songId))) {
                return null;
            }
            return { type, playlistId: raw.playlistId, songIds: [...raw.songIds] };
        }
        if (type === 'visualizer-set' || type === 'visualizer-background-set') {
            if (typeof raw.mode !== 'string' || !VISUALIZER_MODE_PATTERN.test(raw.mode)) {
                return null;
            }
            return { type, mode: raw.mode };
        }
        if (type === 'vocal-set') {
            if (typeof raw.on !== 'boolean') {
                return null;
            }
            return { type, on: raw.on };
        }
        if (type === 'vocal-mode-set') {
            if (!['original', 'accompaniment', 'vocals'].includes(raw.mode)) {
                return null;
            }
            return { type, mode: raw.mode };
        }
        if (type === 'equalizer-set') {
            const command = { type };
            if (raw.enabled !== undefined) {
                if (typeof raw.enabled !== 'boolean') return null;
                command.enabled = raw.enabled;
            }
            if (raw.preset !== undefined) {
                if (typeof raw.preset !== 'string' || !/^[a-z0-9-]{1,24}$/.test(raw.preset)) return null;
                command.preset = raw.preset;
            }
            if (raw.gains !== undefined) {
                const gains = safeFiniteArray(raw.gains, 10, -12, 12);
                if (!gains) return null;
                command.gains = gains;
            }
            return Object.keys(command).length > 1 ? command : null;
        }
        if (type === 'stem-mixer-set') {
            const command = { type };
            if (raw.enabled !== undefined) {
                if (typeof raw.enabled !== 'boolean') return null;
                command.enabled = raw.enabled;
            }
            if (raw.preset !== undefined) {
                if (typeof raw.preset !== 'string' || !/^[a-z0-9-]{1,24}$/.test(raw.preset)) return null;
                command.preset = raw.preset;
            }
            if (raw.gains !== undefined) {
                const gains = safeFiniteArray(raw.gains, 4, 0, 2);
                if (!gains) return null;
                command.gains = gains;
            }
            return Object.keys(command).length > 1 ? command : null;
        }
        return null;
    };

    const queryErrorStatus = (error) => {
        if (error === 'invalid') return 400;
        if (error === 'not-found') return 404;
        if (error === 'timeout') return 504;
        return 503;
    };

    const sendQueryError = (res, statusCode, error, extraHeaders = {}) => {
        sendJson(res, statusCode, { ok: false, error }, extraHeaders);
    };

    const handleQuery = async (req, res, url) => {
        if (req.method !== 'GET') {
            sendError(res, 405, 'method-not-allowed', { Allow: 'GET' });
            req.resume();
            return;
        }
        const session = requireAuth(req, res, url, true);
        if (!session) {
            req.resume();
            return;
        }
        touchActive(session);
        const ip = normalizeIp(req.socket?.remoteAddress);
        const hits = pruneMap(queryHits, ip, QUERY_WINDOW_MS);
        if (hits.length >= QUERY_RATE_LIMIT || inflightQueryCount >= MAX_INFLIGHT_QUERIES) {
            sendQueryError(res, 429, 'too-many-requests', { 'Retry-After': '1' });
            return;
        }
        hits.push(Date.now());
        queryHits.set(ip, hits);

        const kind = url.searchParams.get('kind');
        let payload;
        let requestedQuery = '';
        let requestedPlaylistId = '';
        if (kind === 'search') {
            requestedQuery = (url.searchParams.get('q') || '').trim();
            if (requestedQuery.length < 1 || requestedQuery.length > 64) {
                sendQueryError(res, 400, 'invalid');
                return;
            }
            payload = { kind: 'search', query: requestedQuery };
        } else if (kind === 'playlist') {
            requestedPlaylistId = url.searchParams.get('id') || '';
            if (!/^[A-Za-z0-9:_-]{1,100}$/.test(requestedPlaylistId)) {
                sendQueryError(res, 400, 'invalid');
                return;
            }
            payload = { kind: 'playlist', playlistId: requestedPlaylistId };
        } else {
            sendQueryError(res, 400, 'invalid');
            return;
        }

        if (typeof sendQueryRequest !== 'function') {
            sendQueryError(res, 503, 'unavailable');
            return;
        }
        inflightQueryCount += 1;
        let timeout = null;
        try {
            let timer;
            const timeoutPromise = new Promise((resolve) => {
                timer = setTimeout(() => resolve({ ok: false, error: 'timeout' }), queryTimeoutMs);
                timeout = timer;
            });
            let reply;
            try {
                reply = await Promise.race([
                    Promise.resolve(sendQueryRequest(payload)).catch(() => ({ ok: false, error: 'unavailable' })),
                    timeoutPromise,
                ]);
            } finally {
                clearTimeout(timer);
            }
            if (!isPlainObject(reply)) {
                sendQueryError(res, 503, 'unavailable');
                return;
            }
            if (reply.ok !== true) {
                const error = typeof reply.error === 'string' && ['invalid', 'not-found', 'timeout', 'unavailable'].includes(reply.error)
                    ? reply.error
                    : 'unavailable';
                sendQueryError(res, queryErrorStatus(error), error);
                return;
            }
            if (kind === 'search' && reply.kind === 'search') {
                const tracks = filterQueryTracks(reply.tracks, MAX_QUERY_TRACKS, session.token, running);
                const total = Math.max(tracks.length, Math.floor(safeNumber(reply.total, tracks.length)));
                sendJson(res, 200, {
                    ok: true,
                    kind: 'search',
                    query: requestedQuery,
                    tracks,
                    total,
                    truncated: Boolean(reply.truncated) || total > tracks.length,
                });
                return;
            }
            if (kind === 'playlist' && reply.kind === 'playlist' && isPlainObject(reply.playlist)) {
                const playlist = reply.playlist;
                const tracks = filterQueryTracks(playlist.tracks, MAX_PLAYLIST_TRACKS, session.token, running);
                const total = Math.max(tracks.length, Math.floor(safeNumber(playlist.total, tracks.length)));
                sendJson(res, 200, {
                    ok: true,
                    kind: 'playlist',
                    playlist: {
                        id: safeString(playlist.id) ?? requestedPlaylistId,
                        name: safeString(playlist.name) ?? '',
                        total,
                        truncated: Boolean(playlist.truncated) || total > tracks.length,
                        tracks,
                    },
                });
                return;
            }
            sendQueryError(res, 503, 'unavailable');
        } finally {
            if (timeout) {
                clearTimeout(timeout);
            }
            if (inflightQueryCount > 0) {
                inflightQueryCount -= 1;
            }
        }
    };

    const handleCommand = async (req, res, url) => {
        if (req.method !== 'POST') {
            sendError(res, 405, 'method-not-allowed', { Allow: 'POST' });
            req.resume();
            return;
        }
        const session = requireAuth(req, res, url, false);
        if (!session) {
            req.resume();
            return;
        }
        touchActive(session);
        const contentType = typeof req.headers['content-type'] === 'string'
            ? req.headers['content-type'].toLowerCase()
            : '';
        if (!contentType.startsWith('application/json')) {
            sendError(res, 415, 'unsupported-media-type');
            req.resume();
            return;
        }
        const ip = normalizeIp(req.socket?.remoteAddress);
        const now = Date.now();
        const hits = pruneMap(commandHits, ip, COMMAND_WINDOW_MS);
        if (hits.length >= COMMAND_RATE_LIMIT) {
            sendError(res, 429, 'too-many-requests', { 'Retry-After': '1' });
            req.resume();
            return;
        }
        hits.push(now);
        commandHits.set(ip, hits);
        const bodyResult = await readBody(req, MAX_BODY_BYTES);
        if (bodyResult.tooLarge) {
            sendError(res, 413, 'payload-too-large');
            return;
        }
        if (!bodyResult.body) {
            sendError(res, 400, 'bad-request');
            return;
        }
        let parsed;
        try {
            parsed = JSON.parse(bodyResult.body.toString('utf8'));
        } catch {
            sendError(res, 400, 'invalid-json');
            return;
        }
        const command = normalizeCommand(parsed);
        if (!command) {
            sendError(res, 400, 'invalid-command');
            return;
        }
        const mainWindow = typeof getMainWindow === 'function' ? getMainWindow() : null;
        if (!mainWindow || (typeof mainWindow.isDestroyed === 'function' && mainWindow.isDestroyed())
            || !mainWindow.webContents
            || (typeof mainWindow.webContents.isDestroyed === 'function' && mainWindow.webContents.isDestroyed())) {
            sendJson(res, 200, { ok: false });
            return;
        }
        mainWindow.webContents.send('remote-control-command', command);
        sendJson(res, 200, { ok: true });
    };

    const handleConnect = async (req, res) => {
        if (req.method !== 'POST') {
            sendError(res, 405, 'method-not-allowed', { Allow: 'POST' });
            req.resume();
            return;
        }
        const contentType = typeof req.headers['content-type'] === 'string'
            ? req.headers['content-type'].toLowerCase()
            : '';
        if (!contentType.startsWith('application/json')) {
            sendError(res, 415, 'unsupported-media-type');
            req.resume();
            return;
        }
        const bodyResult = await readBody(req, MAX_BODY_BYTES);
        if (bodyResult.tooLarge) {
            sendError(res, 413, 'payload-too-large');
            return;
        }
        if (!bodyResult.body) {
            sendError(res, 400, 'bad-request');
            return;
        }
        let parsed;
        try {
            parsed = JSON.parse(bodyResult.body.toString('utf8'));
        } catch {
            sendError(res, 400, 'invalid-json');
            return;
        }
        if (!isPlainObject(parsed)) {
            sendError(res, 400, 'bad-request');
            return;
        }
        if (!enabled || !running) {
            sendError(res, 503, 'unavailable');
            return;
        }
        const deviceId = isValidIdString(parsed.deviceId, 100) ? parsed.deviceId : null;
        const header = req.headers['x-folia-token'];
        let mainCandidate = Array.isArray(header) ? header[0] : header;
        if (token && constantTimeEquals(mainCandidate, token)) {
            const session = createSession(deviceId);
            sendJson(res, 200, { ok: true, sessionToken: session.token, sessionId: session.sessionId });
            return;
        }
        const now = Date.now();
        const ip = normalizeIp(req.socket?.remoteAddress);
        if (now < connectCooldownUntil) {
            const retryAfter = Math.max(1, Math.ceil((connectCooldownUntil - now) / 1000));
            sendError(res, 429, 'too-many-requests', { 'Retry-After': String(retryAfter) });
            return;
        }
        const failures = pruneMap(connectFailures, ip, CONNECT_FAILURE_WINDOW_MS);
        if (failures.length >= CONNECT_FAILURE_LIMIT) {
            sendError(res, 429, 'too-many-requests', { 'Retry-After': '60' });
            return;
        }
        const candidatePin = typeof parsed.pin === 'string' ? parsed.pin : '';
        if (!PIN_PATTERN.test(candidatePin) || !constantTimeEquals(candidatePin, ensurePin())) {
            failures.push(now);
            connectFailures.set(ip, failures);
            connectGlobalFailures += 1;
            if (connectGlobalFailures >= CONNECT_GLOBAL_FAILURE_LIMIT) {
                connectCooldownUntil = now + CONNECT_COOLDOWN_MS;
                connectGlobalFailures = 0;
            }
            sendError(res, 401, 'unauthorized');
            return;
        }
        connectFailures.delete(ip);
        connectGlobalFailures = 0;
        connectCooldownUntil = 0;
        const session = createSession(deviceId);
        sendJson(res, 200, { ok: true, sessionToken: session.token, sessionId: session.sessionId });
    };

    const handleRequest = async (req, res) => {
        try {
            if (!checkHost(req)) {
                sendError(res, 403, 'forbidden-host');
                req.resume();
                return;
            }
            if (!checkOrigin(req)) {
                sendError(res, 403, 'forbidden-origin');
                req.resume();
                return;
            }
            const rawTarget = typeof req.url === 'string' ? req.url : '/';
            const queryIndex = rawTarget.indexOf('?');
            const rawPath = queryIndex >= 0 ? rawTarget.slice(0, queryIndex) : rawTarget;
            if (rawPath.includes('..') || rawPath.includes('\\') || /%2e/i.test(rawPath) || rawPath.includes('//')) {
                sendError(res, 404, 'not-found');
                req.resume();
                return;
            }
            if (rawPath === '/' || rawPath === '/app.js' || rawPath === '/app.css') {
                if (req.method !== 'GET' && req.method !== 'HEAD') {
                    sendError(res, 405, 'method-not-allowed', { Allow: 'GET' });
                    req.resume();
                    return;
                }
                serveStatic(res, rawPath);
                return;
            }
            let url;
            try {
                url = new URL(rawTarget, `http://${req.headers.host || 'localhost'}`);
            } catch {
                sendError(res, 400, 'bad-request');
                req.resume();
                return;
            }
            if (url.pathname === '/api/health') {
                if (req.method !== 'GET') {
                    sendError(res, 405, 'method-not-allowed', { Allow: 'GET' });
                    req.resume();
                    return;
                }
                sendJson(res, 200, { ok: true, online: countOnlineSessions() });
                return;
            }
            if (url.pathname === '/api/connect') {
                await handleConnect(req, res);
                return;
            }
            if (url.pathname === '/api/snapshot') {
                handleSnapshot(req, res, url);
                return;
            }
            if (url.pathname === '/api/events') {
                handleEvents(req, res, url);
                return;
            }
            if (url.pathname === '/api/command') {
                await handleCommand(req, res, url);
                return;
            }
            if (url.pathname === '/api/cover') {
                await handleCover(req, res, url);
                return;
            }
            if (url.pathname === '/api/query') {
                await handleQuery(req, res, url);
                return;
            }
            if (url.pathname.startsWith('/api/')) {
                sendError(res, 404, 'not-found');
                req.resume();
                return;
            }
            sendError(res, 404, 'not-found');
            req.resume();
        } catch (requestError) {
            try {
                sendError(res, 500, 'internal-error');
            } catch { /* connection gone */ }
            log('request failed:', requestError && requestError.code ? requestError.code : 'error');
        }
    };

    const closeServer = (closingServer) => new Promise((resolve) => {
        destroySseClients();
        if (!closingServer) {
            resolve();
            return;
        }
        try {
            if (typeof closingServer.closeAllConnections === 'function') {
                closingServer.closeAllConnections();
            }
            closingServer.close(() => resolve());
        } catch {
            resolve();
        }
    });

    const stopServerInternal = async () => {
        running = false;
        const closingServer = server;
        server = null;
        error = null;
        stopSweepTimer();
        destroySseClients();
        sessions.clear();
        sessionsById.clear();
        coverInFlight.clear();
        coverCache.clear();
        coverCacheBytes = 0;
        authFailures.clear();
        commandHits.clear();
        queryHits.clear();
        connectFailures.clear();
        connectGlobalFailures = 0;
        connectCooldownUntil = 0;
        inflightQueryCount = 0;
        await closeServer(closingServer);
    };

    const startServer = () => new Promise((resolve) => {
        if (running) {
            resolve();
            return;
        }
        error = null;
        const listeningPort = Number.isInteger(port) && port >= 0 ? port : LAN_REMOTE_PORT;
        actualPort = listeningPort;
        const instance = http.createServer((req, res) => {
            void handleRequest(req, res);
        });
        server = instance;
        let settled = false;
        const finish = () => {
            if (settled) {
                return;
            }
            settled = true;
            resolve();
        };
        instance.on('error', (serverError) => {
            const code = serverError && serverError.code === 'EADDRINUSE' ? 'port-in-use' : 'bind-failed';
            error = code === 'port-in-use'
                ? { code }
                : { code, detail: String((serverError && serverError.message) || 'listen failed') };
            running = false;
            if (server === instance) {
                server = null;
            }
            try {
                instance.close();
            } catch { /* ignore */ }
            log('listen failed:', code);
            finish();
        });
        instance.listen(listeningPort, host, () => {
            if (server !== instance) {
                return;
            }
            const address = instance.address();
            if (address && typeof address === 'object') {
                actualPort = address.port;
            }
            running = true;
            ensureSweepTimer();
            if (listAddresses().length === 0) {
                error = { code: 'no-network' };
            }
            log('listening on port', actualPort);
            finish();
        });
    });

    const start = async () => {
        if (store.get(LAN_REMOTE_ENABLED_KEY) !== true) {
            enabled = false;
            return getStatus();
        }
        enabled = true;
        if (!token) {
            const stored = readStoredToken();
            token = stored || rotateToken();
        }
        ensurePin();
        await startServer();
        return getStatus();
    };

    const stop = async () => {
        enabled = false;
        await stopServerInternal();
        return getStatus();
    };

    const setEnabled = async (nextEnabled) => {
        const wanted = Boolean(nextEnabled);
        if (wanted) {
            store.set(LAN_REMOTE_ENABLED_KEY, true);
            const wasEnabled = enabled;
            enabled = true;
            if (!wasEnabled) {
                rotateToken();
                clearAllSessions('rotated');
            } else if (!token) {
                token = readStoredToken() || rotateToken();
            }
            ensurePin();
            if (!running) {
                await startServer();
            }
            return getStatus();
        }
        store.set(LAN_REMOTE_ENABLED_KEY, false);
        enabled = false;
        await stopServerInternal();
        return getStatus();
    };

    const regenerateToken = async () => {
        rotateToken();
        rotatePin();
        connectFailures.clear();
        connectGlobalFailures = 0;
        connectCooldownUntil = 0;
        clearAllSessions('rotated');
        if (running) {
            destroySseClients();
        }
        if (enabled && !running) {
            await startServer();
        }
        return getStatus();
    };

    const setPin = async (nextPin) => {
        if (typeof nextPin !== 'string' || !PIN_PATTERN.test(nextPin)) {
            throw new Error('invalid-pin');
        }
        pin = nextPin;
        store.set(LAN_REMOTE_PIN_KEY, pin);
        connectFailures.clear();
        connectGlobalFailures = 0;
        connectCooldownUntil = 0;
        return getStatus();
    };

    const disconnectAll = async () => {
        clearAllSessions('disconnected');
        return getStatus();
    };

    const shutdown = async () => {
        enabled = false;
        await stopServerInternal();
    };

    return {
        start,
        stop,
        setEnabled,
        getStatus,
        regenerateToken,
        setPin,
        disconnectAll,
        notifySnapshot,
        shutdown,
    };
}

module.exports = {
    createLanRemoteHub,
    LAN_REMOTE_PORT,
    LAN_REMOTE_HOST,
};
