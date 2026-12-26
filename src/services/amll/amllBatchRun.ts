// AMLL 批量获取控制器：一个窗口一份（模块级单例），测试可用可注入工厂。
// 约束：同一时间最多 1 个在途请求；任意两次请求开始时间至少间隔 200ms；
// 429 立即中止整批并保留已完成结果；其他错误不重试，继续下一首/下一候选。
import {
    searchAmllLyrics,
    getAmllLyrics,
    cancelAmllLyrics,
    normalizeAmllError,
    type AmllError,
    type AmllErrorKind,
    type AmllPlatform,
    type AmllRawLyric,
    type AmllResult,
    type AmllSearchCandidate,
    type AmllSearchRequest,
    type AmllRawLyricRequest,
} from './amllApi';
import { rankAmllCandidates, rawLyricContentKey } from './amllLyricsImport';

export const AMLL_MIN_REQUEST_INTERVAL_MS = 200;
export const AMLL_DEFAULT_MAX_CANDIDATES = 3;
export const AMLL_DEFAULT_PAGE_SIZE = 50;

export interface AmllBatchSong {
    songId: string;
    title: string;
    artist?: string;
    album?: string;
}

export interface AmllBatchCandidate {
    key: string;
    sourceLabel: string;
    platform: AmllPlatform;
    platformId: string;
    meta: AmllSearchCandidate;
    raw: string;
}

export type AmllSongStatus =
    | 'queued'
    | 'searching'
    | 'fetching'
    | 'ready'
    | 'empty'
    | 'failed'
    | 'rate-limited'
    | 'aborted';

export interface AmllBatchSongState {
    status: AmllSongStatus;
    error?: string;
    errorKind?: AmllErrorKind;
    candidates: AmllBatchCandidate[];
    fetchProgress?: { index: number; total: number };
}

export type AmllBatchAbortReason = 'cancelled' | 'rate-limited';

export interface AmllBatchState {
    active: boolean;
    done: number;
    total: number;
    requests: number;
    aborted: AmllBatchAbortReason | null;
    message?: string;
    songs: Record<string, AmllBatchSongState>;
}

export interface AmllBatchApi {
    search: (input: AmllSearchRequest) => Promise<AmllResult<AmllSearchCandidate[]>>;
    get: (input: AmllRawLyricRequest) => Promise<AmllResult<AmllRawLyric>>;
    cancel: () => Promise<AmllResult<null>>;
}

export interface AmllBatchOptions {
    api?: AmllBatchApi;
    sleep?: (ms: number) => Promise<void>;
    now?: () => number;
    minIntervalMs?: number;
    maxCandidates?: number;
    pageSize?: number;
}

export type AmllBatchListener = (state: AmllBatchState) => void;

const defaultSleep = (ms: number): Promise<void> => new Promise(resolve => {
    setTimeout(resolve, ms);
});

const createDefaultApi = (): AmllBatchApi => ({
    search: searchAmllLyrics,
    get: getAmllLyrics,
    cancel: cancelAmllLyrics,
});

const TERMINAL_STATUSES: ReadonlySet<AmllSongStatus> = new Set([
    'ready',
    'empty',
    'failed',
    'rate-limited',
    'aborted',
]);

const deriveDone = (songs: Record<string, AmllBatchSongState>): number => (
    Object.values(songs).filter(song => TERMINAL_STATUSES.has(song.status)).length
);

export const isAmllRateLimitError = (error: AmllError): boolean => (
    error.kind === 'rate-limited' || (error.kind === 'http' && error.status === 429)
);

export const formatAmllError = (error: AmllError): string => (
    typeof error.message === 'string' && error.message.trim().length > 0
        ? error.message
        : error.kind
);

export const amllCandidateKey = (candidate: AmllSearchCandidate): string => (
    candidate.key
    || `${candidate.platform}:${candidate.platformId}`
);

const emptyState = (): AmllBatchState => ({
    active: false,
    done: 0,
    total: 0,
    requests: 0,
    aborted: null,
    songs: {},
});

export class AmllBatchController {
    private readonly api: AmllBatchApi;
    private readonly sleep: (ms: number) => Promise<void>;
    private readonly now: () => number;
    private readonly minIntervalMs: number;
    private readonly maxCandidates: number;
    private readonly pageSize: number;
    private state: AmllBatchState = emptyState();
    private readonly listeners = new Set<AmllBatchListener>();
    private lastRequestStartedAt: number | null = null;
    private generation = 0;
    private activePromise: Promise<AmllBatchState> | null = null;
    private readonly cancelWaiters = new Set<() => void>();

    constructor(options: AmllBatchOptions = {}) {
        this.api = options.api ?? createDefaultApi();
        this.sleep = options.sleep ?? defaultSleep;
        this.now = options.now ?? Date.now;
        this.minIntervalMs = Math.max(0, options.minIntervalMs ?? AMLL_MIN_REQUEST_INTERVAL_MS);
        this.maxCandidates = Math.max(1, Math.floor(options.maxCandidates ?? AMLL_DEFAULT_MAX_CANDIDATES));
        this.pageSize = Math.max(1, Math.floor(options.pageSize ?? AMLL_DEFAULT_PAGE_SIZE));
    }

    getState(): AmllBatchState {
        return this.state;
    }

    subscribe(listener: AmllBatchListener): () => void {
        this.listeners.add(listener);
        return () => {
            this.listeners.delete(listener);
        };
    }

    start(songs: readonly AmllBatchSong[]): Promise<AmllBatchState> {
        if (this.state.active) {
            return this.activePromise ?? Promise.resolve(this.state);
        }
        const uniqueSongs: AmllBatchSong[] = [];
        const seen = new Set<string>();
        for (const song of songs) {
            if (seen.has(song.songId)) continue;
            seen.add(song.songId);
            uniqueSongs.push(song);
        }
        const generation = ++this.generation;
        this.lastRequestStartedAt = null;
        const songStates: Record<string, AmllBatchSongState> = {};
        for (const song of uniqueSongs) {
            songStates[song.songId] = { status: 'queued', candidates: [] };
        }
        this.state = {
            active: true,
            done: 0,
            total: uniqueSongs.length,
            requests: 0,
            aborted: null,
            songs: songStates,
        };
        this.emit();
        return this.runQueue(uniqueSongs, generation);
    }

    retrySong(song: AmllBatchSong): Promise<AmllBatchState> {
        if (this.state.active) {
            return this.activePromise ?? Promise.resolve(this.state);
        }
        const generation = ++this.generation;
        const songStates: Record<string, AmllBatchSongState> = {
            ...this.state.songs,
            [song.songId]: { status: 'queued', candidates: [] },
        };
        this.state = {
            ...this.state,
            active: true,
            aborted: null,
            message: undefined,
            total: Math.max(this.state.total, Object.keys(songStates).length),
            songs: songStates,
            done: deriveDone(songStates),
        };
        this.emit();
        return this.runQueue([song], generation);
    }

    async cancel(): Promise<void> {
        if (!this.state.active) return;
        this.generation += 1;
        this.activePromise = null;
        const waiters = [...this.cancelWaiters];
        this.cancelWaiters.clear();
        for (const wake of waiters) wake();
        const songs: Record<string, AmllBatchSongState> = {};
        for (const [songId, entry] of Object.entries(this.state.songs)) {
            songs[songId] = entry.status === 'queued' || entry.status === 'searching' || entry.status === 'fetching'
                ? { ...entry, status: 'aborted' }
                : entry;
        }
        this.state = {
            ...this.state,
            active: false,
            aborted: 'cancelled',
            songs,
            done: deriveDone(songs),
        };
        this.emit();
        try {
            await this.api.cancel();
        } catch {
            // 取消失败不影响渲染层状态：当前批次已标记为中途中止。
        }
    }

    private emit(): void {
        for (const listener of this.listeners) {
            try {
                listener(this.state);
            } catch {
                // 单个监听者出错不应打断批次执行。
            }
        }
    }

    private isCurrent(generation: number): boolean {
        return generation === this.generation && this.state.active;
    }

    private runQueue(tasks: readonly AmllBatchSong[], generation: number): Promise<AmllBatchState> {
        const promise = this.execute(tasks, generation).finally(() => {
            if (this.activePromise === promise) this.activePromise = null;
        });
        this.activePromise = promise;
        return promise;
    }

    private async execute(tasks: readonly AmllBatchSong[], generation: number): Promise<AmllBatchState> {
        try {
            for (const song of tasks) {
                if (!this.isCurrent(generation)) return this.state;
                const outcome = await this.processSong(song, generation);
                if (!this.isCurrent(generation)) return this.state;
                if (outcome === 'rate-limited') {
                    this.abortRemaining(generation, 'rate-limited');
                    return this.state;
                }
                if (outcome === 'cancelled') {
                    this.abortRemaining(generation, 'cancelled');
                    return this.state;
                }
            }
        } finally {
            if (this.isCurrent(generation)) {
                this.state = {
                    ...this.state,
                    active: false,
                    done: deriveDone(this.state.songs),
                };
                this.emit();
            }
        }
        return this.state;
    }

    private abortRemaining(generation: number, reason: AmllBatchAbortReason): void {
        if (!this.isCurrent(generation)) return;
        const songs: Record<string, AmllBatchSongState> = {};
        for (const [songId, entry] of Object.entries(this.state.songs)) {
            if (entry.status === 'queued' || entry.status === 'searching' || entry.status === 'fetching') {
                songs[songId] = reason === 'rate-limited'
                    ? { ...entry, status: 'rate-limited', error: entry.error ?? 'rate-limited', errorKind: 'rate-limited' }
                    : { ...entry, status: 'aborted' };
            } else {
                songs[songId] = entry;
            }
        }
        this.state = {
            ...this.state,
            aborted: reason,
            songs,
            done: deriveDone(songs),
        };
        this.emit();
    }

    private updateSong(songId: string, patch: Partial<AmllBatchSongState>): void {
        const previous = this.state.songs[songId] ?? { status: 'queued' as const, candidates: [] };
        const next: AmllBatchSongState = { ...previous, ...patch };
        if (patch.status === 'ready' || patch.status === 'empty' || patch.status === 'failed' || patch.status === 'rate-limited' || patch.status === 'aborted') {
            delete next.fetchProgress;
        }
        const songs = { ...this.state.songs, [songId]: next };
        this.state = { ...this.state, songs, done: deriveDone(songs) };
        this.emit();
    }

    private sleepInterruptible(ms: number): Promise<void> {
        return new Promise(resolve => {
            let settled = false;
            const finish = () => {
                if (settled) return;
                settled = true;
                this.cancelWaiters.delete(finish);
                resolve();
            };
            this.cancelWaiters.add(finish);
            Promise.resolve(this.sleep(ms)).then(finish, finish);
        });
    }

    private async waitForRequestSlot(generation: number): Promise<boolean> {
        if (this.lastRequestStartedAt !== null) {
            const wait = this.minIntervalMs - (this.now() - this.lastRequestStartedAt);
            if (wait > 0) {
                await this.sleepInterruptible(wait);
                if (!this.isCurrent(generation)) return false;
            }
        }
        this.lastRequestStartedAt = this.now();
        return true;
    }

    private bumpRequests(): void {
        this.state = { ...this.state, requests: this.state.requests + 1 };
        this.emit();
    }

    private async requestSearch(
        song: AmllBatchSong,
        generation: number,
    ): Promise<AmllResult<AmllSearchCandidate[]>> {
        if (!(await this.waitForRequestSlot(generation))) {
            return { ok: false, error: { kind: 'cancelled' } };
        }
        if (!this.isCurrent(generation)) {
            return { ok: false, error: { kind: 'cancelled' } };
        }
        this.bumpRequests();
        const musicName = song.title.trim();
        const artistName = typeof song.artist === 'string' ? song.artist.trim() : '';
        try {
            return await this.api.search({
                musicName,
                ...(artistName ? { artistName } : {}),
                pageSize: this.pageSize,
            });
        } catch (error) {
            return { ok: false, error: normalizeAmllError(error) };
        }
    }

    private async requestGet(
        candidate: AmllSearchCandidate,
        generation: number,
    ): Promise<AmllResult<AmllRawLyric>> {
        if (!(await this.waitForRequestSlot(generation))) {
            return { ok: false, error: { kind: 'cancelled' } };
        }
        if (!this.isCurrent(generation)) {
            return { ok: false, error: { kind: 'cancelled' } };
        }
        this.bumpRequests();
        try {
            return await this.api.get({ platform: candidate.platform, id: candidate.platformId });
        } catch (error) {
            return { ok: false, error: normalizeAmllError(error) };
        }
    }

    private async processSong(song: AmllBatchSong, generation: number): Promise<'done' | 'rate-limited' | 'cancelled'> {
        const songId = song.songId;
        this.updateSong(songId, { status: 'searching', error: undefined, errorKind: undefined, candidates: [] });
        const searchResult = await this.requestSearch(song, generation);
        if (!this.isCurrent(generation)) return 'cancelled';
        if (!searchResult.ok) {
            const error = searchResult.error;
            if (isAmllRateLimitError(error)) {
                this.updateSong(songId, {
                    status: 'rate-limited',
                    error: formatAmllError(error),
                    errorKind: error.kind,
                    candidates: [],
                });
                return 'rate-limited';
            }
            if (error.kind === 'cancelled') {
                this.updateSong(songId, { status: 'aborted', candidates: [] });
                return 'cancelled';
            }
            this.updateSong(songId, {
                status: 'failed',
                error: formatAmllError(error),
                errorKind: error.kind,
                candidates: [],
            });
            return 'done';
        }
        const ranked = rankAmllCandidates(
            searchResult.data,
            { title: song.title, artist: song.artist },
            this.maxCandidates,
        );
        if (ranked.length === 0) {
            this.updateSong(songId, { status: 'empty', candidates: [] });
            return 'done';
        }

        const candidates: AmllBatchCandidate[] = [];
        const seenCandidateKeys = new Set<string>();
        const seenContent = new Set<string>();
        let lastError: AmllError | null = null;
        const total = ranked.length;

        for (let index = 0; index < total; index += 1) {
            if (!this.isCurrent(generation)) return 'cancelled';
            const candidate = ranked[index];
            const key = amllCandidateKey(candidate);
            if (seenCandidateKeys.has(key)) continue;
            seenCandidateKeys.add(key);
            this.updateSong(songId, {
                status: 'fetching',
                candidates: [...candidates],
                fetchProgress: { index: index + 1, total },
            });
            const result = await this.requestGet(candidate, generation);
            if (!this.isCurrent(generation)) return 'cancelled';
            if (!result.ok) {
                const error = result.error;
                if (isAmllRateLimitError(error)) {
                    this.updateSong(songId, {
                        status: 'rate-limited',
                        error: formatAmllError(error),
                        errorKind: error.kind,
                        candidates: [...candidates],
                    });
                    return 'rate-limited';
                }
                if (error.kind === 'cancelled') {
                    this.updateSong(songId, { status: 'aborted', candidates: [...candidates] });
                    return 'cancelled';
                }
                lastError = error;
                continue;
            }
            const raw = typeof result.data.raw === 'string' ? result.data.raw : '';
            const contentKey = rawLyricContentKey(raw);
            if (!contentKey) {
                lastError = { kind: 'invalid-response', message: 'empty lyric' };
                continue;
            }
            if (seenContent.has(contentKey)) continue;
            seenContent.add(contentKey);
            candidates.push({
                key,
                sourceLabel: candidate.sourceLabel,
                platform: candidate.platform,
                platformId: candidate.platformId,
                meta: candidate,
                raw,
            });
            this.updateSong(songId, {
                status: 'fetching',
                candidates: [...candidates],
                fetchProgress: { index: index + 1, total },
            });
        }

        if (candidates.length > 0) {
            this.updateSong(songId, { status: 'ready', candidates });
            return 'done';
        }
        if (lastError) {
            this.updateSong(songId, {
                status: 'failed',
                error: formatAmllError(lastError),
                errorKind: lastError.kind,
                candidates: [],
            });
            return 'done';
        }
        this.updateSong(songId, { status: 'empty', candidates: [] });
        return 'done';
    }
}

export const createAmllBatchController = (options?: AmllBatchOptions): AmllBatchController => (
    new AmllBatchController(options)
);

/** 一个窗口共用的一份控制器；重置/关闭浮窗时由 store 调 cancel()。 */
export const amllBatchController = new AmllBatchController();
