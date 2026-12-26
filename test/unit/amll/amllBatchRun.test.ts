import { describe, expect, it, vi } from 'vitest';
import {
    AmllBatchController,
    type AmllBatchApi,
    type AmllBatchSong,
} from '@/services/amll/amllBatchRun';
import type { AmllSearchCandidate, AmllResult } from '@/services/amll/amllApi';

const makeCandidate = (id: string, overrides: Partial<AmllSearchCandidate> = {}): AmllSearchCandidate => ({
    key: `ncm:${id}`,
    sourceLabel: 'NCM',
    platform: 'ncm',
    platformId: id,
    title: 'Target Song',
    artists: ['Target Artist'],
    albums: [],
    musicNames: ['Target Song'],
    artistNames: ['Target Artist'],
    albumNames: [],
    ncmMusicIds: [id],
    qqMusicIds: [],
    ...overrides,
});

const song: AmllBatchSong = { songId: 's1', title: 'Target Song', artist: 'Target Artist' };
const song2: AmllBatchSong = { songId: 's2', title: 'Second Song', artist: 'Second Artist' };

const makeApi = (overrides: Partial<AmllBatchApi> = {}) => {
    const calls = { search: [] as string[], get: [] as string[], cancel: 0 };
    const defaultSearch = vi.fn(async ({ musicName }: { musicName: string }): Promise<AmllResult<AmllSearchCandidate[]>> => {
        if (musicName === 'Second Song') {
            return { ok: true, data: [makeCandidate('2', { title: 'Second Song', musicNames: ['Second Song'], artistNames: ['Second Artist'] })] };
        }
        return { ok: true, data: [makeCandidate('1')] };
    });
    const defaultGet = vi.fn(async ({ id }: { id: string }): Promise<AmllResult<{ platform: 'ncm' | 'qq'; id: string; raw: string }>> => ({
        ok: true,
        data: { platform: 'ncm', id, raw: `<tt>${id}</tt>` },
    }));
    const searchImpl = overrides.search ?? defaultSearch;
    const getImpl = overrides.get ?? defaultGet;
    const api: AmllBatchApi = {
        search: vi.fn(async (input) => {
            calls.search.push(input.musicName);
            return searchImpl(input);
        }),
        get: vi.fn(async (input) => {
            calls.get.push(input.id);
            return getImpl(input);
        }),
        cancel: overrides.cancel ?? vi.fn(async () => {
            calls.cancel += 1;
            return { ok: true as const, data: null };
        }),
    };
    return { api, calls };
};

const fakeClock = () => {
    let clock = 0;
    const starts: number[] = [];
    const sleeps: number[] = [];
    return {
        now: () => clock,
        sleep: async (ms: number) => {
            sleeps.push(ms);
            clock += ms;
        },
        recordStart: () => starts.push(clock),
        starts,
        sleeps,
        advance: (ms: number) => {
            clock += ms;
        },
    };
};

describe('AmllBatchController', () => {
    it('enforces at most one in-flight request and >=200ms between request starts', async () => {
        const clock = fakeClock();
        let inFlight = 0;
        let maxInFlight = 0;
        const api = makeApi();
        const baseSearch = api.api.search;
        const baseGet = api.api.get;
        api.api.search = async (input) => {
            inFlight += 1;
            maxInFlight = Math.max(maxInFlight, inFlight);
            clock.recordStart();
            await Promise.resolve();
            const result = await baseSearch(input);
            inFlight -= 1;
            return result;
        };
        api.api.get = async (input) => {
            inFlight += 1;
            maxInFlight = Math.max(maxInFlight, inFlight);
            clock.recordStart();
            await Promise.resolve();
            const result = await baseGet(input);
            inFlight -= 1;
            return result;
        };
        const controller = new AmllBatchController({
            api: api.api,
            now: clock.now,
            sleep: clock.sleep,
        });
        await controller.start([song, song2]);
        expect(maxInFlight).toBe(1);
        expect(clock.starts.length).toBe(4);
        for (let index = 1; index < clock.starts.length; index += 1) {
            expect(clock.starts[index] - clock.starts[index - 1]).toBeGreaterThanOrEqual(200);
        }
        expect(clock.sleeps.every(ms => ms === 200)).toBe(true);
        const state = controller.getState();
        expect(state.requests).toBe(4);
        expect(state.active).toBe(false);
        expect(state.songs.s1.status).toBe('ready');
        expect(state.songs.s2.status).toBe('ready');
    });

    it('ranks top 3 candidates and dedupes duplicate raw lyrics within a song', async () => {
        const clock = fakeClock();
        const candidates = [
            makeCandidate('low', { title: 'Unrelated', musicNames: ['Unrelated'], artistNames: ['Nope'], artists: ['Nope'] }),
            makeCandidate('a'),
            makeCandidate('b'),
            makeCandidate('c'),
            makeCandidate('d'),
        ];
        const { api, calls } = makeApi({
            search: vi.fn(async () => ({ ok: true as const, data: candidates })),
            get: vi.fn(async ({ id }) => ({
                ok: true as const,
                data: { platform: 'ncm' as const, id, raw: id === 'b' ? '<tt>same</tt>' : id === 'a' ? '<tt>same</tt>' : `<tt>${id}</tt>` },
            })),
        });
        const controller = new AmllBatchController({ api, now: clock.now, sleep: clock.sleep });
        await controller.start([song]);
        expect(calls.search).toEqual(['Target Song']);
        expect(calls.get).toHaveLength(3); // top 3 only
        const state = controller.getState();
        expect(state.songs.s1.status).toBe('ready');
        // a and b have identical raw content, so one is deduped; c stays.
        expect(state.songs.s1.candidates.map(candidate => candidate.platformId)).toEqual(['a', 'c']);
        expect(state.requests).toBe(4);
    });

    it('aborts the whole batch on 429 and marks remaining songs rate-limited', async () => {
        const clock = fakeClock();
        const { api, calls } = makeApi({
            get: vi.fn(async () => ({ ok: false as const, error: { kind: 'http' as const, status: 429, message: 'rate limited' } })),
        });
        const controller = new AmllBatchController({ api, now: clock.now, sleep: clock.sleep });
        await controller.start([song, song2]);
        const state = controller.getState();
        expect(state.aborted).toBe('rate-limited');
        expect(state.active).toBe(false);
        expect(state.songs.s1.status).toBe('rate-limited');
        expect(state.songs.s2.status).toBe('rate-limited');
        expect(calls.search).toEqual(['Target Song']); // second song never requests
        expect(calls.get).toHaveLength(1); // no retry
    });

    it('continues to the next song without retrying timeouts/network failures', async () => {
        const clock = fakeClock();
        const search = vi.fn(async ({ musicName }: { musicName: string }): Promise<AmllResult<AmllSearchCandidate[]>> => {
            if (musicName === 'Target Song') {
                return { ok: false, error: { kind: 'timeout' } };
            }
            return { ok: true, data: [makeCandidate('2')] };
        });
        const get = vi.fn(async ({ id }: { id: string }) => ({
            ok: true as const,
            data: { platform: 'ncm' as const, id, raw: `<tt>${id}</tt>` },
        }));
        const api: AmllBatchApi = { search, get, cancel: vi.fn(async () => ({ ok: true as const, data: null })) };
        const controller = new AmllBatchController({ api, now: clock.now, sleep: clock.sleep });
        await controller.start([song, song2]);
        const state = controller.getState();
        expect(state.songs.s1).toMatchObject({ status: 'failed', error: 'timeout' });
        expect(state.songs.s2.status).toBe('ready');
        expect(search).toHaveBeenCalledTimes(2);
        expect(state.aborted).toBeNull();
    });

    it('continues to the next candidate when one candidate fetch fails', async () => {
        const clock = fakeClock();
        const { api } = makeApi({
            search: vi.fn(async () => ({ ok: true as const, data: [makeCandidate('a'), makeCandidate('b')] })),
            get: vi.fn(async ({ id }) => (
                id === 'a'
                    ? { ok: false as const, error: { kind: 'network' as const, message: 'offline' } }
                    : { ok: true as const, data: { platform: 'ncm' as const, id, raw: '<tt>ok</tt>' } }
            )),
        });
        const controller = new AmllBatchController({ api, now: clock.now, sleep: clock.sleep });
        await controller.start([song]);
        const state = controller.getState();
        expect(state.songs.s1.status).toBe('ready');
        expect(state.songs.s1.candidates.map(candidate => candidate.platformId)).toEqual(['b']);
        expect(state.requests).toBe(3);
    });

    it('marks empty results and supports retrySong for a failed song', async () => {
        const clock = fakeClock();
        let shouldFail = true;
        const search = vi.fn(async (): Promise<AmllResult<AmllSearchCandidate[]>> => (
            shouldFail ? { ok: false, error: { kind: 'network' } } : { ok: true, data: [makeCandidate('a')] }
        ));
        const get = vi.fn(async ({ id }: { id: string }) => ({
            ok: true as const,
            data: { platform: 'ncm' as const, id, raw: '<tt>ok</tt>' },
        }));
        const api: AmllBatchApi = { search, get, cancel: vi.fn(async () => ({ ok: true as const, data: null })) };
        const controller = new AmllBatchController({ api, now: clock.now, sleep: clock.sleep });
        await controller.start([song]);
        expect(controller.getState().songs.s1.status).toBe('failed');
        shouldFail = false;
        await controller.retrySong(song);
        expect(controller.getState().songs.s1.status).toBe('ready');
        expect(search).toHaveBeenCalledTimes(2);
    });

    it('cancels the in-flight request and marks queued/active songs aborted', async () => {
        const clock = fakeClock();
        let resolveSearch: ((value: AmllResult<AmllSearchCandidate[]>) => void) | null = null;
        const search = vi.fn(() => new Promise<AmllResult<AmllSearchCandidate[]>>(resolve => {
            resolveSearch = resolve;
        }));
        const get = vi.fn(async () => ({ ok: true as const, data: { platform: 'ncm' as const, id: '1', raw: '<tt/>' } }));
        const cancel = vi.fn(async () => ({ ok: true as const, data: null }));
        const api: AmllBatchApi = { search, get, cancel };
        const controller = new AmllBatchController({ api, now: clock.now, sleep: clock.sleep });
        const updates: string[] = [];
        controller.subscribe(state => updates.push(state.songs.s1?.status ?? 'none'));
        const running = controller.start([song, song2]);
        await Promise.resolve();
        expect(controller.getState().active).toBe(true);
        await controller.cancel();
        expect(cancel).toHaveBeenCalledTimes(1);
        let state = controller.getState();
        expect(state.active).toBe(false);
        expect(state.aborted).toBe('cancelled');
        expect(state.songs.s1.status).toBe('aborted');
        expect(state.songs.s2.status).toBe('aborted');
        (resolveSearch as ((value: AmllResult<AmllSearchCandidate[]>) => void) | null)?.({
            ok: true,
            data: [makeCandidate('late')],
        });
        await running;
        state = controller.getState();
        expect(state.aborted).toBe('cancelled');
        expect(get).not.toHaveBeenCalled();
        expect(updates).toContain('aborted');
    });
});
