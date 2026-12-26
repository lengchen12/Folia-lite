'use strict';

// electron/amllClient.cjs
// AMLL 在线歌词源（M2）：只读访问固定主机 api.amll.dev，只在用户在「歌词工作台 → AMLL 在线获取」
// 里显式搜索/取原文时由渲染层经 preload 触发。这里不发 Cookie/凭据/API key、不自动重试、不跟随
// 重定向、不落磁盘缓存；超时、响应大小上限与取消都在这一层收口。详情见
// docs/plans/lyrics-workspace-amll-source.md 与 docs/plans/release-contract.md I2·例外（2026-12-25）。

const { createSenderGuardedHandler } = require('./ipcAccessGuard.cjs');

const AMLL_API_ORIGIN = 'https://api.amll.dev';
const AMLL_SEARCH_URL = `${AMLL_API_ORIGIN}/v1/lyrics/search`;
const AMLL_GET_URL = `${AMLL_API_ORIGIN}/v1/lyrics/get`;
const AMLL_TIMEOUT_MS = 8000;
const AMLL_MAX_SEARCH_BYTES = 1024 * 1024;
const AMLL_MAX_LYRICS_BYTES = 2 * 1024 * 1024;
const AMLL_DEFAULT_PAGE_SIZE = 50;
const AMLL_MAX_PAGE_SIZE = 50;
const AMLL_PLATFORMS = new Set(['ncm', 'qq']);
// 平台 ID 是数字串或字母数字串（QQ 音乐 ID 可含字母）；不接受空白、路径分隔符或控制字符。
const AMLL_PLATFORM_ID = /^[A-Za-z0-9._-]{1,128}$/;

const fail = (kind, extra) => ({ ok: false, error: { kind, ...extra } });
const invalidResponse = message => fail('invalid-response', { message });

const abortError = signal => (signal && signal.reason instanceof Error ? signal.reason : new Error('Aborted'));

/** 与 signal 赛跑：即使注入的 fetch 实现不响应 abort，超时/取消也能让这次请求立即结算。 */
const raceWithAbort = (promise, signal) => {
    if (signal.aborted) return Promise.reject(abortError(signal));
    return new Promise((resolve, reject) => {
        const onAbort = () => reject(abortError(signal));
        signal.addEventListener('abort', onAbort, { once: true });
        Promise.resolve(promise).then(
            value => {
                signal.removeEventListener('abort', onAbort);
                resolve(value);
            },
            error => {
                signal.removeEventListener('abort', onAbort);
                reject(error);
            },
        );
    });
};

const discardBody = response => {
    try {
        const pending = response && response.body && typeof response.body.cancel === 'function'
            ? response.body.cancel()
            : null;
        if (pending && typeof pending.catch === 'function') pending.catch(() => {});
    } catch {
    // 已经关闭的响应体不用管。
    }
};

/** 读取响应字节并在超过上限时立即停止，绝不把整份超大响应读进内存。 */
const readCapped = async (response, maxBytes, signal) => {
    if (response && response.body && typeof response.body.getReader === 'function') {
        const reader = response.body.getReader();
        let aborted = false;
        const onAbort = () => {
            aborted = true;
            const pending = reader.cancel();
            if (pending && typeof pending.catch === 'function') pending.catch(() => {});
        };
        if (signal.aborted) onAbort();
        else signal.addEventListener('abort', onAbort, { once: true });
        try {
            const chunks = [];
            let total = 0;
            for (;;) {
                const { done, value } = await reader.read();
                if (done) break;
                if (aborted || signal.aborted) break;
                const chunk = value instanceof Uint8Array ? value : new Uint8Array(value);
                total += chunk.byteLength;
                if (total > maxBytes) {
                    aborted = true;
                    const pending = reader.cancel();
                    if (pending && typeof pending.catch === 'function') pending.catch(() => {});
                    return { exceeded: true };
                }
                chunks.push(chunk);
            }
            if (chunks.length === 0) return { bytes: new Uint8Array(0) };
            if (chunks.length === 1) return { bytes: chunks[0] };
            const bytes = new Uint8Array(total);
            let offset = 0;
            for (const chunk of chunks) {
                bytes.set(chunk, offset);
                offset += chunk.byteLength;
            }
            return { bytes };
        } finally {
            signal.removeEventListener('abort', onAbort);
            try {
                if (typeof reader.releaseLock === 'function') reader.releaseLock();
            } catch {
                // 已释放或已取消的 reader 不用管。
            }
        }
    }

    if (response && typeof response.arrayBuffer === 'function') {
        const bytes = new Uint8Array(await raceWithAbort(response.arrayBuffer(), signal));
        return bytes.byteLength > maxBytes ? { exceeded: true } : { bytes };
    }
    if (response && typeof response.text === 'function') {
        const text = await raceWithAbort(response.text(), signal);
        const bytes = new TextEncoder().encode(text);
        return bytes.byteLength > maxBytes ? { exceeded: true } : { bytes };
    }
    throw new Error('Response body is unreadable');
};

const normalizeStringList = value => {
    if (!Array.isArray(value)) return [];
    const result = [];
    for (const entry of value) {
        if (typeof entry !== 'string') continue;
        const text = entry.trim();
        if (text) result.push(text);
    }
    return result;
};

const normalizeIdList = value => {
    if (!Array.isArray(value)) return [];
    const result = [];
    for (const entry of value) {
        if (typeof entry !== 'string' && typeof entry !== 'number') continue;
        const text = String(entry).trim();
        if (text) result.push(text);
    }
    return result;
};

const clampPageSize = value => {
    if (typeof value !== 'number' || !Number.isFinite(value)) return AMLL_DEFAULT_PAGE_SIZE;
    return Math.max(1, Math.min(AMLL_MAX_PAGE_SIZE, Math.trunc(value)));
};

const validatePlatformId = id => {
    if (typeof id !== 'string') return null;
    const trimmed = id.trim();
    return AMLL_PLATFORM_ID.test(trimmed) ? trimmed : null;
};

const parseLyricsEnvelope = bytes => {
    let body;
    try {
        body = JSON.parse(new TextDecoder().decode(bytes));
    } catch {
        return invalidResponse('Lyrics response is not valid JSON');
    }
    if (
        !body ||
    typeof body !== 'object' ||
    body.status !== 200 ||
    !body.data ||
    typeof body.data !== 'object' ||
    typeof body.data.lyrics !== 'string'
    ) {
        return invalidResponse('Unexpected lyrics response shape');
    }
    if (body.data.lyrics.trim().length === 0) {
        return invalidResponse('Lyrics response has no lyric text');
    }
    return { ok: true, data: body.data.lyrics };
};

const parseSearchBody = bytes => {
    let body;
    try {
        body = JSON.parse(new TextDecoder().decode(bytes));
    } catch {
        return invalidResponse('Search response is not valid JSON');
    }
    if (
        !body ||
    typeof body !== 'object' ||
    body.status !== 200 ||
    !body.data ||
    typeof body.data !== 'object' ||
    !Array.isArray(body.data.items)
    ) {
        return invalidResponse('Unexpected search response shape');
    }

    const candidates = [];
    for (const item of body.data.items) {
        if (!item || typeof item !== 'object') continue;
        const ncmMusicIds = normalizeIdList(item.ncmMusicIds);
        const qqMusicIds = normalizeIdList(item.qqMusicIds);
        if (ncmMusicIds.length === 0 && qqMusicIds.length === 0) continue;

        const musicNames = normalizeStringList(item.musicNames);
        const artistNames = normalizeStringList(item.artistNames);
        const albumNames = normalizeStringList(item.albumNames);
        const filename = typeof item.filename === 'string' ? item.filename.trim() : '';
        const title = musicNames[0] ?? filename;
        const itemId = typeof item.id === 'number' && Number.isFinite(item.id) ? item.id : undefined;
        const idPart = itemId ?? (typeof item.id === 'string' ? item.id.trim() : '');
        const base = {
            ...(itemId !== undefined ? { itemId } : {}),
            title,
            artists: artistNames.length > 0 ? [artistNames[0]] : [],
            albums: albumNames.length > 0 ? [albumNames[0]] : [],
            musicNames,
            artistNames,
            albumNames,
            ncmMusicIds,
            qqMusicIds,
        };

        for (const platformId of ncmMusicIds) {
            candidates.push({
                key: `ncm:${platformId}:${idPart}`,
                ...base,
                sourceLabel: 'NetEase',
                platform: 'ncm',
                platformId,
            });
        }
        for (const platformId of qqMusicIds) {
            candidates.push({
                key: `qq:${platformId}:${idPart}`,
                ...base,
                sourceLabel: 'QQ',
                platform: 'qq',
                platformId,
            });
        }
    }
    return { ok: true, data: candidates };
};

/**
 * 创建 AMLL 客户端。`fetchImpl` 由调用方注入（主进程接现有系统代理开关；单测用假 fetch），
 * 所以本模块不直接引用 Electron，也不会被离线检查器算作直接出网能力。
 */
const createAmllClient = ({
    fetchImpl,
    timeoutMs = AMLL_TIMEOUT_MS,
    maxSearchBytes = AMLL_MAX_SEARCH_BYTES,
    maxLyricsBytes = AMLL_MAX_LYRICS_BYTES,
} = {}) => {
    if (typeof fetchImpl !== 'function') {
        throw new TypeError('createAmllClient requires a fetchImpl function');
    }

    const inFlight = new Set();

    const execute = async (url, maxBytes) => {
        const controller = new AbortController();
        inFlight.add(controller);
        let timedOut = false;
        const timer = setTimeout(() => {
            timedOut = true;
            controller.abort();
        }, timeoutMs);

        try {
            const response = await raceWithAbort(
                Promise.resolve().then(() => fetchImpl(url, {
                    method: 'GET',
                    redirect: 'manual',
                    credentials: 'omit',
                    cache: 'no-store',
                    signal: controller.signal,
                })),
                controller.signal,
            );
            if (controller.signal.aborted) throw abortError(controller.signal);

            if (response.status === 429) {
                discardBody(response);
                return fail('rate-limited');
            }
            if (response.status !== 200) {
                discardBody(response);
                return fail('http', { status: response.status });
            }

            const result = await raceWithAbort(readCapped(response, maxBytes, controller.signal), controller.signal);
            if (controller.signal.aborted) throw abortError(controller.signal);
            if (result.exceeded) return invalidResponse(`Response exceeds ${maxBytes} bytes`);
            return { ok: true, bytes: result.bytes };
        } catch (error) {
            if (controller.signal.aborted) {
                if (timedOut) return fail('timeout');
                return fail('cancelled');
            }
            const message = error && typeof error.message === 'string' ? error.message : String(error);
            return fail('network', { message });
        } finally {
            clearTimeout(timer);
            inFlight.delete(controller);
        }
    };

    const search = async payload => {
        if (!payload || typeof payload !== 'object' || Array.isArray(payload)) {
            return invalidResponse('Invalid search request');
        }
        const musicName = typeof payload.musicName === 'string' ? payload.musicName.trim() : '';
        if (!musicName) return invalidResponse('musicName is required');
        if (payload.artistName !== undefined && typeof payload.artistName !== 'string') {
            return invalidResponse('artistName must be a string');
        }
        const artistName = typeof payload.artistName === 'string' ? payload.artistName.trim() : '';
        const pageSize = clampPageSize(payload.pageSize);

        const url = new URL(AMLL_SEARCH_URL);
        url.searchParams.set('musicName', musicName);
        if (artistName) url.searchParams.set('artistName', artistName);
        url.searchParams.set('pageSize', String(pageSize));

        const outcome = await execute(url, maxSearchBytes);
        if (!outcome.ok) return outcome;
        return parseSearchBody(outcome.bytes);
    };

    const get = async payload => {
        if (!payload || typeof payload !== 'object' || Array.isArray(payload)) {
            return invalidResponse('Invalid lyrics request');
        }
        const platform = payload.platform;
        if (!AMLL_PLATFORMS.has(platform)) {
            return invalidResponse('platform must be "ncm" or "qq"');
        }
        const id = validatePlatformId(payload.id);
        if (!id) return invalidResponse('Invalid platform id');

        const url = new URL(AMLL_GET_URL);
        url.searchParams.set(platform === 'ncm' ? 'ncmMusicId' : 'qqMusicId', id);

        const outcome = await execute(url, maxLyricsBytes);
        if (!outcome.ok) return outcome;
        const parsed = parseLyricsEnvelope(outcome.bytes);
        if (!parsed.ok) return parsed;
        return { ok: true, data: { platform, id, raw: parsed.data } };
    };

    const cancel = () => {
        for (const controller of Array.from(inFlight)) controller.abort();
        return { ok: true };
    };

    return { search, get, cancel };
};

/** 把三个通道接到 ipcMain；handler 都经 sender guard，第一条语句前先校验 event。 */
const registerAmllIpc = ({ ipcMain, client, isTrusted }) => {
    if (!ipcMain || typeof ipcMain.handle !== 'function') {
        throw new TypeError('registerAmllIpc requires ipcMain.handle');
    }
    if (!client || typeof client.search !== 'function' || typeof client.get !== 'function' || typeof client.cancel !== 'function') {
        throw new TypeError('registerAmllIpc requires an AMLL client');
    }
    if (typeof isTrusted !== 'function') {
        throw new TypeError('registerAmllIpc requires an isTrusted predicate');
    }

    const guarded = (channel, handler) => createSenderGuardedHandler({ channel, isTrusted, handler });
    ipcMain.handle('amll-lyrics-search', guarded('amll-lyrics-search', async (_event, payload) => client.search(payload)));
    ipcMain.handle('amll-lyrics-get', guarded('amll-lyrics-get', async (_event, payload) => client.get(payload)));
    ipcMain.handle('amll-lyrics-cancel', guarded('amll-lyrics-cancel', async () => client.cancel()));
};

module.exports = {
    AMLL_API_ORIGIN,
    AMLL_SEARCH_URL,
    AMLL_GET_URL,
    AMLL_TIMEOUT_MS,
    AMLL_MAX_SEARCH_BYTES,
    AMLL_MAX_LYRICS_BYTES,
    AMLL_DEFAULT_PAGE_SIZE,
    AMLL_MAX_PAGE_SIZE,
    createAmllClient,
    registerAmllIpc,
};
