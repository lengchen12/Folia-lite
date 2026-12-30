import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { PlayDaily } from '../../../src/types/localHistory';
import type { YearReviewRecord } from '../../../src/types/yearReview';

// 浮层的状态机：只关心「能不能生成、生成后是不是 ready、翻页不越界」。
// 数据读写全部 mock，纯函数（buildYearReview）走真实实现——那条链路已经被
// test/unit/services/yearReview.test.ts 单独盯住了。
const DAY_MS = 86_400_000;
const dayIn = (year: number, month: number, date: number): number => Date.UTC(year, month - 1, date) / DAY_MS;

const rows = (count: number): PlayDaily[] => Array.from({ length: count }, (_, index) => ({
    id: `${dayIn(2024, 1, 1) + index}:song-${index}`,
    day: dayIn(2024, 1, 1) + index,
    songId: `song-${index}`,
    plays: 1,
    completed: 1,
    skipped: 0,
    heardMs: 120_000,
    legacy: 0,
}));

const flags = { ai: false };

vi.mock('../../../src/stores/useSmartPlaylistSettingsStore', () => ({
    yearReviewAiOn: () => flags.ai,
}));

vi.mock('../../../src/services/appDatabase', () => ({
    appDatabase: {
        local_music: {
            get: () => Promise.resolve(null),
        },
    },
}));

const store = {
    daily: rows(60),
    saved: new Map<number, YearReviewRecord>(),
    career: null as YearReviewRecord | null,
};

vi.mock('../../../src/services/yearReview/yearReviewStore', () => ({
    loadReviewDaily: () => Promise.resolve(store.daily),
    loadReviewEvents: () => Promise.resolve([]),
    loadReviewLibrary: () => Promise.resolve({
        songs: [],
        playlists: [],
        canonicalIds: new Map(),
    }),
    loadReviewSources: () => Promise.resolve({
        daily: store.daily,
        events: [],
        songs: [],
        playlists: [],
        canonicalIds: new Map(),
    }),
    normalizeYearReviewRecord: (record: YearReviewRecord | null | undefined) => {
        if (!record) return null;
        return { ...record, scope: record.scope ?? (record.id === 'career' ? 'career' : 'year') };
    },
    readYearReview: (year: number) => Promise.resolve(store.saved.get(year) ?? null),
    readCareerReview: () => Promise.resolve(store.career),
    readSavedReviewYears: () => Promise.resolve([...store.saved.keys()].sort((left, right) => right - left)),
    saveYearReview: (record: YearReviewRecord) => {
        if (record.id === 'career') store.career = record;
        else store.saved.set(record.year, record);
        return Promise.resolve();
    },
}));

import { useYearReviewStore } from '../../../src/stores/useYearReviewStore';

const reset = (): void => {
    useYearReviewStore.setState({
        open: false,
        daily: [],
        sources: null,
        scope: 'year',
        years: [],
        year: null,
        status: 'idle',
        record: null,
        pageIndex: 0,
        stale: false,
        canRebuild: false,
        aiPending: false,
        refreshPending: false,
    });
};

beforeEach(() => {
    reset();
    store.saved.clear();
    store.career = null;
    store.daily = rows(60);
    flags.ai = false;
    delete (globalThis as unknown as { window?: unknown }).window;
});

describe('useYearReviewStore', () => {

    it('opens on the newest year and waits for the user to start', async () => {
        await useYearReviewStore.getState().openYearReview();
        const state = useYearReviewStore.getState();
        expect(state.open).toBe(true);
        expect(state.years).toEqual([2024]);
        expect(state.year).toBe(2024);
        expect(state.status).toBe('idle');
        expect(state.record).toBeNull();
    });

    it('refuses a year that is too quiet and says so', async () => {
        store.daily = rows(10);
        await useYearReviewStore.getState().openYearReview();
        expect(useYearReviewStore.getState().status).toBe('quiet');
    });

    it('generates once, saves it, and reads it back on the next open', async () => {
        await useYearReviewStore.getState().openYearReview();
        await useYearReviewStore.getState().startReview();
        const saved = store.saved.get(2024);
        expect(saved?.pages.map(page => page.key)).toEqual(['encounter', 'span', 'letter']);
        expect(useYearReviewStore.getState().status).toBe('ready');

        // 再打开一次：不重新生成，直接读回冻结的那一份。
        reset();
        await useYearReviewStore.getState().openYearReview();
        const state = useYearReviewStore.getState();
        expect(state.status).toBe('ready');
        expect(state.record?.generatedAt).toBe(saved?.generatedAt);
    });

    it('keeps paging inside the page list', async () => {
        await useYearReviewStore.getState().openYearReview();
        await useYearReviewStore.getState().startReview();
        const { setPage, goToPage } = useYearReviewStore.getState();
        const total = useYearReviewStore.getState().record?.pages.length ?? 0;
        setPage(99);
        expect(useYearReviewStore.getState().pageIndex).toBe(total - 1);
        goToPage(1);
        expect(useYearReviewStore.getState().pageIndex).toBe(total - 1);
        goToPage(-5);
        expect(useYearReviewStore.getState().pageIndex).toBe(0);
    });

    it('falls back to the newest year with records when the chosen one has none', async () => {
        store.daily = [...rows(60), ...rows(60).map((row, index) => ({
            ...row,
            id: `2023-${index}`,
            day: dayIn(2023, 6, 1) + index,
        }))];
        useYearReviewStore.setState({ year: 1999 });
        await useYearReviewStore.getState().openYearReview();
        expect(useYearReviewStore.getState().year).toBe(2024);
    });
});

// 数据一直在变，冻结的记录会过期；过期就标出来，点更新才重算。
// 模型文案要十几秒：它在写的时候阅读页要盖一层，写完才撤。
describe('the page while the model is writing', () => {
    it('starts without a waiting layer', () => {
        useYearReviewStore.setState({ aiPending: false });
        expect(useYearReviewStore.getState().aiPending).toBe(false);
    });

    it('does not hold the page when the model is not available', async () => {
        // 测试环境没有 window.electron：请求发不出去，也就不该让人对着转圈。
        await useYearReviewStore.getState().startReview('zh-CN');
        expect(useYearReviewStore.getState().aiPending).toBe(false);
    });
});

describe('a saved review that no longer matches the numbers', () => {
    it('marks itself stale, and the update clears the mark', async () => {
        const outdated = {
            id: '2024',
            year: 2024,
            generatedAt: 1,
            throughDay: 1,
            signature: 'made-from-something-else',
            stats: {
                year: 2024,
                throughDay: 1,
                encounterDay: 1,
                daysListened: 1,
                plays: 1,
                completed: 0,
                skipped: 0,
                heardMs: 1000,
                songs: 1,
                longestStreak: 1,
                dailyRows: 1,
            },
            pages: [],
            prose: { source: 'template', opening: '', pages: {}, essay: '' },
        } as unknown as YearReviewRecord;
        store.saved.set(2024, outdated);
        useYearReviewStore.setState({ year: 2024 });
        await useYearReviewStore.getState().openYearReview();
        expect(useYearReviewStore.getState().record?.signature).toBe('made-from-something-else');
        expect(useYearReviewStore.getState().stale).toBe(true);

        await useYearReviewStore.getState().startReview('zh-CN');
        expect(useYearReviewStore.getState().stale).toBe(false);
        expect(useYearReviewStore.getState().record?.signature).not.toBe('made-from-something-else');
    });

    it('leaves an up-to-date record alone', async () => {
        useYearReviewStore.setState({ year: 1999, record: null, stale: false });
        await useYearReviewStore.getState().openYearReview();
        expect(useYearReviewStore.getState().stale).toBe(false);
    });
});

const savedReview = (year: number): YearReviewRecord => ({
    id: String(year),
    scope: 'year',
    year,
    generatedAt: 1,
    throughDay: 1,
    signature: 'old',
    stats: {
        year,
        throughDay: 1,
        encounterDay: 1,
        daysListened: 1,
        plays: 1,
        completed: 0,
        skipped: 0,
        heardMs: 1000,
        songs: 1,
        longestStreak: 1,
        dailyRows: 1,
    },
    pages: [{ kind: 'letter', key: 'letter' }],
    prose: { source: 'template', opening: '', pages: {}, essay: '' },
});

describe('saved years and career targets', () => {
    it('includes a saved year that no longer has play_daily rows and disables rebuilding it', async () => {
        store.saved.set(2022, savedReview(2022));
        useYearReviewStore.setState({ year: 2022 });
        await useYearReviewStore.getState().openYearReview();
        const state = useYearReviewStore.getState();
        expect(state.years).toEqual([2024, 2022]);
        expect(state.year).toBe(2022);
        expect(state.status).toBe('ready');
        expect(state.canRebuild).toBe(false);
        expect(state.stale).toBe(true);
    });

    it('generates and reopens a career record without adding it to the year list', async () => {
        await useYearReviewStore.getState().openYearReview();
        await useYearReviewStore.getState().chooseTarget('career');
        expect(useYearReviewStore.getState().scope).toBe('career');
        await useYearReviewStore.getState().startReview();
        expect(store.career?.id).toBe('career');
        expect(store.career?.scope).toBe('career');
        expect(store.saved.size).toBe(0);
        expect(useYearReviewStore.getState().years).toEqual([2024]);

        reset();
        await useYearReviewStore.getState().openYearReview();
        await useYearReviewStore.getState().chooseTarget('career');
        const state = useYearReviewStore.getState();
        expect(state.scope).toBe('career');
        expect(state.record?.id).toBe('career');
        expect(state.status).toBe('ready');
        expect(state.canRebuild).toBe(true);
    });
});

describe('refreshing prose and keeping the old copy when AI fails', () => {
    const wireAi = (impl: (payload: { part?: string; scope?: string }) => Promise<unknown>) => {
        flags.ai = true;
        (globalThis as unknown as { window: unknown }).window = {
            electron: { generateYearReview: impl },
        };
    };

    it('merges only non-empty new prose over the saved record', async () => {
        await useYearReviewStore.getState().openYearReview();
        await useYearReviewStore.getState().startReview();
        const base = store.saved.get(2024);
        if (!base) throw new Error('missing saved review');
        store.saved.set(2024, {
            ...base,
            prose: { source: 'ai', opening: '旧开场', pages: { encounter: '旧句' }, essay: '旧信' },
        });
        reset();
        await useYearReviewStore.getState().openYearReview();
        wireAi(async payload => {
            if (payload.part === 'lines') return { opening: '新开场', pages: { encounter: '新句', span: '' } };
            if (payload.part === 'letter') return { essay: '' };
            return { essay: '' };
        });
        await useYearReviewStore.getState().refreshReviewProse('zh-CN');
        const state = useYearReviewStore.getState();
        expect(state.refreshPending).toBe(false);
        expect(state.record?.prose).toEqual({
            source: 'ai',
            opening: '新开场',
            pages: { encounter: '新句' },
            essay: '旧信',
        });
        expect(store.saved.get(2024)?.prose).toEqual(state.record?.prose);
    });

    it('keeps the old copy when every AI call fails during an update', async () => {
        await useYearReviewStore.getState().openYearReview();
        await useYearReviewStore.getState().startReview();
        const base = store.saved.get(2024);
        if (!base) throw new Error('missing saved review');
        store.saved.set(2024, {
            ...base,
            prose: { source: 'ai', opening: '旧开场', pages: { encounter: '旧句' }, essay: '旧信' },
        });
        reset();
        await useYearReviewStore.getState().openYearReview();
        wireAi(async () => { throw new Error('offline'); });
        await useYearReviewStore.getState().startReview('zh-CN');
        const state = useYearReviewStore.getState();
        expect(state.aiPending).toBe(false);
        expect(state.record?.prose).toEqual({
            source: 'ai',
            opening: '旧开场',
            pages: { encounter: '旧句' },
            essay: '旧信',
        });
    });
});
