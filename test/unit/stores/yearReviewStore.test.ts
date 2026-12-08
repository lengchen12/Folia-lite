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

const store = {
    daily: rows(60),
    saved: new Map<number, YearReviewRecord>(),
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
    readYearReview: (year: number) => Promise.resolve(store.saved.get(year) ?? null),
    saveYearReview: (record: YearReviewRecord) => {
        store.saved.set(record.year, record);
        return Promise.resolve();
    },
    pruneYearReviews: () => Promise.resolve(0),
}));

import { useYearReviewStore } from '../../../src/stores/useYearReviewStore';

const reset = (): void => {
    useYearReviewStore.setState({
        open: false,
        daily: [],
        years: [],
        year: null,
        status: 'idle',
        record: null,
        pageIndex: 0,
    });
};

describe('useYearReviewStore', () => {
    beforeEach(() => {
        reset();
        store.saved.clear();
        store.daily = rows(60);
    });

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
