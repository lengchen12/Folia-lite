// src/stores/useYearReviewStore.ts
//
// 年度总结浮层的状态机。它只管「开到哪一年、现在能不能看」，
// 统计与页面全在 services/yearReview 里（纯函数），读写盘也在那边。
//
// 三个状态值得说清楚：
//   idle       —— 这一年还没生成过，停在开场页等用户点「开始回顾」；
//   generating —— 正在算（首次生成）；开场页的图标转起来，不切页，避免用户干等；
//   quiet      —— 这一年记录太少（<= 50 条日行），不给生成，开场页说一句人话；
//   ready      —— 有一份冻结的记录，翻页看。
import { create } from 'zustand';
import type { PlayDaily } from '../types/localHistory';
import type { YearReviewRecord } from '../types/yearReview';
import { dayOf } from '../services/history/historyDay';
import {
    buildYearReviewRecord,
    buildYearStats,
    canGenerateReview,
    reviewYearOf,
    reviewYearsFromDaily,
    reviewSignature,
    type YearReviewSources,
} from '../services/yearReview/buildYearReview';
import { isYearReviewAiAvailable, requestYearReviewProse } from '../services/yearReview/yearReviewAi';
import {
    loadReviewLibrary,
    loadReviewDaily,
    loadReviewEvents,
    loadReviewSources,
    pruneYearReviews,
    readYearReview,
    saveYearReview,
} from '../services/yearReview/yearReviewStore';

export type YearReviewStatus = 'idle' | 'generating' | 'ready' | 'quiet';

type YearReviewState = {
    open: boolean;
    /** 这一次打开读到的日行与曲库；生成用它，切年份只补该年的明细。 */
    daily: PlayDaily[];
    /** 当前年份的输入；切年份时换成那一年的（明细与日行一起换）。 */
    sources: YearReviewSources | null;
    years: number[];
    year: number | null;
    status: YearReviewStatus;
    record: YearReviewRecord | null;
    pageIndex: number;
    /** 已存的记录与当前数据对不上：阅读页给一个「更新」。 */
    stale: boolean;
    /** 模型正在写文案：阅读页盖一层半透明，等它写完再撤。 */
    aiPending: boolean;
    /** 打开浮层：读一次日行与可选年份，能直接看就跳到 ready。 */
    openYearReview: () => Promise<void>;
    closeYearReview: () => void;
    /** 换一年：有记录就直接看，没有就回到开场页（并判断是否太安静）。 */
    chooseYear: (year: number) => Promise<void>;
    /** 生成或更新这一年；已经看过时这是一次覆盖写。 */
    startReview: (language?: string) => Promise<void>;
    setPage: (index: number) => void;
    /** 翻页：到边界就停住，不循环。 */
    goToPage: (delta: number) => void;
};

const todayDay = (): number => dayOf(Date.now());

/** 读某一年要用的输入：日行与曲库一次读好，明细按年补。 */
/** 后台补 AI 文案；成功才替换记录，失败就保持模板那份。 */
const enrichWithAi = async (record: YearReviewRecord, language?: string): Promise<void> => {
    const prose = await requestYearReviewProse(record, language ?? 'zh-CN');
    if (!prose) return;
    const current = useYearReviewStore.getState().record;
    if (!current || current.id !== record.id) return;
    const next: YearReviewRecord = {
        ...current,
        prose: {
            source: 'ai',
            opening: prose.opening,
            pages: prose.pages,
            essay: prose.essay,
        },
    };
    useYearReviewStore.setState({ record: next });
    await saveYearReview(next);
};

const sourcesOf = async (daily: PlayDaily[], year: number): Promise<YearReviewSources> => {
    const [events, library] = await Promise.all([loadReviewEvents(year), loadReviewLibrary()]);
    return { daily, events, ...library };
};

export const useYearReviewStore = create<YearReviewState>()((set, get) => ({
    open: false,
    daily: [],
    sources: null,
    years: [],
    year: null,
    status: 'idle',
    record: null,
    pageIndex: 0,
    stale: false,
    aiPending: false,

    openYearReview: async () => {
        set({ open: true, status: 'idle', pageIndex: 0 });
        const daily = await loadReviewDaily();
        const years = reviewYearsFromDaily(daily);
        const preferred = get().year;
        const target = preferred !== null && years.includes(preferred)
            ? preferred
            : (years[0] ?? reviewYearOf(Date.now()));
        const saved = await readYearReview(target);
        if (saved) {
            const sources = await sourcesOf(daily, target);
            const stats = buildYearStats(daily, target, todayDay());
            set({
                daily,
                years,
                sources,
                year: target,
                record: saved,
                status: 'ready',
                pageIndex: 0,
                stale: saved.signature !== reviewSignature(stats),
            });
            return;
        }
        const sources = await sourcesOf(daily, target);
        const stats = buildYearStats(daily, target, todayDay());
        set({
            daily,
            years,
            sources,
            year: target,
            record: null,
            status: canGenerateReview(stats) ? 'idle' : 'quiet',
            pageIndex: 0,
        });
    },

    closeYearReview: () => set({ open: false }),

    chooseYear: async year => {
        const { daily } = get();
        const saved = await readYearReview(year);
        const sources = await sourcesOf(daily, year);
        if (saved) {
            const stats = buildYearStats(daily, year, todayDay());
            set({
                year,
                sources,
                record: saved,
                status: 'ready',
                pageIndex: 0,
                stale: saved.signature !== reviewSignature(stats),
            });
            return;
        }
        const stats = buildYearStats(daily, year, todayDay());
        set({
            year,
            sources,
            record: null,
            status: canGenerateReview(stats) ? 'idle' : 'quiet',
            pageIndex: 0,
        });
    },

    startReview: async (language?: string) => {
        const { year, daily } = get();
        if (year === null) return;
        set({ status: 'generating' });
        // 让开场页的动画先画一帧：本地计算通常 < 300 ms，但首次也可能数百毫秒。
        await new Promise<void>(resolve => { setTimeout(resolve, 0); });
        const sources = get().sources ?? await loadReviewSources(year);
        const record = buildYearReviewRecord(sources, year, todayDay());
        await saveYearReview(record);
        await pruneYearReviews(reviewYearOf(Date.now()));
        // 模型文案要十几秒：能写就把阅读页先盖起来，写完再一起出现，别让人看着半张纸。
        const wantsAi = isYearReviewAiAvailable();
        set({ daily, record, status: 'ready', pageIndex: 0, stale: false, aiPending: wantsAi });
        if (!wantsAi) return;
        try {
            await enrichWithAi(record, language);
        } finally {
            set({ aiPending: false });
        }
    },

    setPage: index => {
        const total = get().record?.pages.length ?? 0;
        if (total === 0) return;
        set({ pageIndex: Math.min(Math.max(0, index), total - 1) });
    },

    goToPage: delta => {
        const { pageIndex } = get();
        get().setPage(pageIndex + delta);
    },
}));

/** 非 React 入口：历史看板底部的「年度盘点」按钮从这里开。 */
export const openYearReview = () => { void useYearReviewStore.getState().openYearReview(); };
export const closeYearReview = () => useYearReviewStore.getState().closeYearReview();
