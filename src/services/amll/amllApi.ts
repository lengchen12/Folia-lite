// AMLL 在线歌词源的渲染层薄封装：只经主进程 IPC 访问网络，不直接 fetch。
// 任何 IPC 不可用、返回畸形或抛错都在这里归一化成 AmllResult 的失败分支。

export type AmllPlatform = 'ncm' | 'qq';

export type AmllErrorKind =
    | 'timeout'
    | 'rate-limited'
    | 'network'
    | 'invalid-response'
    | 'cancelled'
    | 'http';

export interface AmllError {
    kind: AmllErrorKind;
    status?: number;
    message?: string;
}

export interface AmllSearchCandidate {
    key: string;
    itemId?: number;
    sourceLabel: string;
    platform: AmllPlatform;
    platformId: string;
    title: string;
    artists: string[];
    albums: string[];
    musicNames: string[];
    artistNames: string[];
    albumNames: string[];
    ncmMusicIds: string[];
    qqMusicIds: string[];
}

export interface AmllRawLyric {
    platform: AmllPlatform;
    id: string;
    raw: string;
}

export interface AmllSearchRequest {
    musicName: string;
    artistName?: string;
    pageSize?: number;
}

export interface AmllRawLyricRequest {
    platform: AmllPlatform;
    id: string;
}

export type AmllResult<T> =
    | { ok: true; data: T }
    | { ok: false; error: AmllError };

export interface AmllElectronBridge {
    amllLyricsSearch?: (input: AmllSearchRequest) => Promise<unknown>;
    amllLyricsGet?: (input: AmllRawLyricRequest) => Promise<unknown>;
    amllLyricsCancel?: () => Promise<unknown>;
}

const ERROR_KINDS: readonly AmllErrorKind[] = [
    'timeout',
    'rate-limited',
    'network',
    'invalid-response',
    'cancelled',
    'http',
];

const isRecord = (value: unknown): value is Record<string, unknown> => (
    typeof value === 'object' && value !== null
);

const isAmllErrorKind = (value: unknown): value is AmllErrorKind => (
    typeof value === 'string' && (ERROR_KINDS as readonly string[]).includes(value)
);

const normalizeError = (error: unknown): AmllError => {
    if (isRecord(error)) {
        const status = typeof error.status === 'number' && Number.isFinite(error.status)
            ? error.status
            : undefined;
        const message = typeof error.message === 'string' && error.message ? error.message : undefined;
        if (isAmllErrorKind(error.kind)) {
            return { kind: error.kind, ...(status !== undefined ? { status } : {}), ...(message ? { message } : {}) };
        }
        if (status === 429) {
            return { kind: 'rate-limited', status, ...(message ? { message } : {}) };
        }
        if (error.name === 'AbortError') {
            return { kind: 'cancelled', ...(message ? { message } : {}) };
        }
        if (status !== undefined) {
            return { kind: 'http', status, ...(message ? { message } : {}) };
        }
        if (message) return { kind: 'network', message };
    }
    if (typeof error === 'string' && error) return { kind: 'network', message: error };
    return { kind: 'network' };
};

const getBridge = (): AmllElectronBridge | null => {
    if (typeof window === 'undefined') return null;
    const electron = (window as unknown as { electron?: AmllElectronBridge }).electron;
    return isRecord(electron) ? electron : null;
};

const bridgeUnavailable = <T>(): AmllResult<T> => ({
    ok: false,
    error: { kind: 'invalid-response', message: 'AMLL electron bridge unavailable' },
});

const bridgeMethodUnavailable = (message: string): Error & { kind: 'invalid-response' } => (
    Object.assign(new Error(message), { kind: 'invalid-response' as const })
);

const INVALID = Symbol('invalid-amll-payload');

const callBridge = async <T>(
    invoke: (bridge: AmllElectronBridge) => Promise<unknown>,
    validate: (value: unknown) => T | typeof INVALID,
): Promise<AmllResult<T>> => {
    const bridge = getBridge();
    if (!bridge) return bridgeUnavailable<T>();
    let raw: unknown;
    try {
        raw = await invoke(bridge);
    } catch (error) {
        return { ok: false, error: normalizeError(error) };
    }
    if (!isRecord(raw) || typeof raw.ok !== 'boolean') {
        return { ok: false, error: { kind: 'invalid-response', message: 'Malformed AMLL IPC response' } };
    }
    if (!raw.ok) {
        return { ok: false, error: normalizeError(raw.error) };
    }
    const data = validate(raw.data);
    if (data === INVALID) {
        return { ok: false, error: { kind: 'invalid-response', message: 'Malformed AMLL IPC payload' } };
    }
    return { ok: true, data };
};

const stringArray = (value: unknown): string[] | null => {
    if (!Array.isArray(value)) return null;
    if (!value.every(item => typeof item === 'string')) return null;
    return value;
};

const normaliseCandidate = (value: unknown): AmllSearchCandidate | null => {
    if (!isRecord(value)) return null;
    if (typeof value.key !== 'string' || typeof value.sourceLabel !== 'string') return null;
    if (value.platform !== 'ncm' && value.platform !== 'qq') return null;
    if (typeof value.platformId !== 'string' || typeof value.title !== 'string') return null;
    const artists = stringArray(value.artists);
    const albums = stringArray(value.albums);
    const musicNames = stringArray(value.musicNames);
    const artistNames = stringArray(value.artistNames);
    const albumNames = stringArray(value.albumNames);
    const ncmMusicIds = stringArray(value.ncmMusicIds);
    const qqMusicIds = stringArray(value.qqMusicIds);
    if (
        !artists || !albums || !musicNames || !artistNames || !albumNames
        || !ncmMusicIds || !qqMusicIds
    ) {
        return null;
    }
    const itemId = typeof value.itemId === 'number' && Number.isFinite(value.itemId)
        ? value.itemId
        : undefined;
    return {
        key: value.key,
        ...(itemId !== undefined ? { itemId } : {}),
        sourceLabel: value.sourceLabel,
        platform: value.platform,
        platformId: value.platformId,
        title: value.title,
        artists,
        albums,
        musicNames,
        artistNames,
        albumNames,
        ncmMusicIds,
        qqMusicIds,
    };
};

const normaliseCandidates = (value: unknown): AmllSearchCandidate[] | typeof INVALID => {
    if (!Array.isArray(value)) return INVALID;
    const candidates: AmllSearchCandidate[] = [];
    for (const item of value) {
        const candidate = normaliseCandidate(item);
        if (!candidate) return INVALID;
        candidates.push(candidate);
    }
    return candidates;
};

const normaliseRawLyric = (value: unknown): AmllRawLyric | typeof INVALID => {
    if (!isRecord(value)) return INVALID;
    if (value.platform !== 'ncm' && value.platform !== 'qq') return INVALID;
    if (typeof value.id !== 'string' || typeof value.raw !== 'string') return INVALID;
    return { platform: value.platform, id: value.id, raw: value.raw };
};

export const searchAmllLyrics = (input: AmllSearchRequest): Promise<AmllResult<AmllSearchCandidate[]>> => (
    callBridge(
        bridge => {
            if (typeof bridge.amllLyricsSearch !== 'function') {
                throw bridgeMethodUnavailable('amllLyricsSearch unavailable');
            }
            return bridge.amllLyricsSearch(input);
        },
        normaliseCandidates,
    )
);

export const getAmllLyrics = (input: AmllRawLyricRequest): Promise<AmllResult<AmllRawLyric>> => (
    callBridge(
        bridge => {
            if (typeof bridge.amllLyricsGet !== 'function') {
                throw bridgeMethodUnavailable('amllLyricsGet unavailable');
            }
            return bridge.amllLyricsGet(input);
        },
        normaliseRawLyric,
    )
);

export const cancelAmllLyrics = (): Promise<AmllResult<null>> => (
    callBridge(
        bridge => {
            if (typeof bridge.amllLyricsCancel !== 'function') {
                throw bridgeMethodUnavailable('amllLyricsCancel unavailable');
            }
            return bridge.amllLyricsCancel();
        },
        () => null,
    )
);

export const normalizeAmllError = normalizeError;
