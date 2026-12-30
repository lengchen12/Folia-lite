// src/stores/useYearReviewStore.ts
//
// 年度/生涯盘点浮层的状态机。它只管「开到哪一年（或生涯）、现在能不能看」，
// 统计与页面全在 services/yearReview 里（纯函数），读写盘也在那边。
//
// 状态：
//   idle       —— 目标还没生成过，停在开场页等用户点「开始回顾」；
//   generating —— 正在算（首次生成）；开场页图标转起来；
//   quiet      —— 数据不足，不给生成，开场页说一句人话；
//   ready      —— 有一份冻结记录（年度或生涯），翻页看。
import { create } from 'zustand';
import type { PlayDaily } from '../types/localHistory';
import type { YearReviewRecord, YearReviewScope } from '../types/yearReview';
import { dayOf } from '../services/history/historyDay';
import {
    buildCareerReviewRecord,
    buildCareerStats,
    buildYearReviewRecord,
    buildYearStats,
    canGenerateReview,
    reviewYearOf,
    reviewYearsFromDaily,
    reviewSignature,
    type YearReviewSources,
} from '../services/yearReview/buildYearReview';
import {
    isYearReviewAiAvailable,
    requestYearReviewProse,
    type YearReviewProse,
} from '../services/yearReview/yearReviewAi';
import {
    loadReviewDaily,
    loadReviewSources,
    normalizeYearReviewRecord,
    readCareerReview,
    readSavedReviewYears,
    readYearReview,
    saveYearReview,
} from '../services/yearReview/yearReviewStore';

export type YearReviewStatus = 'idle' | 'generating' | 'ready' | 'quiet';

type YearReviewState = {
    open: boolean;
    /** 这一次打开读到的日行；生成与回退判断也用它。 */
    daily: readonly PlayDaily[];
    /** 当前目标的输入；切目标时换成那一年或生涯的。 */
    sources: YearReviewSources | null;
    /** 可选年度年份（play_daily 年份 ∪ 已存年度记录），降序。 */
    years: number[];
    /** 当前目标年度；生涯目标下保存其首个播放年（仅兼容/排序），由 scope 区分。 */
    year: number | null;
    scope: YearReviewScope;
    status: YearReviewStatus;
    record: YearReviewRecord | null;
    pageIndex: number;
    /** 已存的记录与当前数据对不上：阅读页给一个「更新」。 */
    stale: boolean;
    /** 当前目标的数据还够不够重新生成；旧记录遇到原始日行被清时是 false。 */
    canRebuild: boolean;
    /** 生成后的模型文案还在写：显示提示。 */
    aiPending: boolean;
    /** 只刷新已有记录的文案：头部小 spinner，不覆盖整页。 */
    refreshPending: boolean;
    /** 打开浮层：读一次日行与可选年份，能直接看就跳到 ready。 */
    openYearReview: () => Promise<void>;
    closeYearReview: () => void;
    /** 换一年（保留旧接口，等价于 chooseTarget('year', year)）。 */
    chooseYear: (year: number) => Promise<void>;
    /** 切换目标：某一年或整个生涯。 */
    chooseTarget: (scope: YearReviewScope, year?: number | null) => Promise<void>;
    /** 生成或更新当前目标；已看过时这是一次覆盖写。 */
    startReview: (language?: string) => Promise<void>;
    /** 只刷新已有记录的文案，完整保留冻结数字与记录时间。 */
    refreshReviewProse: (language?: string) => Promise<void>;
    setPage: (index: number) => void;
    /** 翻页：到边界就停住，不循环。 */
    goToPage: (delta: number) => void;
};

const todayDay = (): number => dayOf(Date.now());
const scopeOfRecord = (record: YearReviewRecord): YearReviewScope => (
    record.scope === 'career' || record.id === 'career' ? 'career' : 'year'
);

type ActivatedState = Pick<
    YearReviewState,
    'daily' | 'scope' | 'year' | 'sources' | 'record' | 'status' | 'pageIndex' | 'stale' | 'canRebuild'
>;

/** 请求令牌：切目标、关闭、重新开始都会让旧 AI 请求的结果失效。 */
let requestToken = 0;
const nextToken = (): number => {
    requestToken += 1;
    return requestToken;
};

/** 只合并非空的 AI 段；空值保留旧文案，任何一段为空都不会抹掉它。 */
const mergeProse = (base: YearReviewRecord['prose'], incoming: YearReviewProse | null): YearReviewRecord['prose'] => {
    if (!incoming) return base;
    const pages = { ...base.pages };
    let changed = false;
    for (const [key, sentence] of Object.entries(incoming.pages)) {
        if (typeof sentence !== 'string' || !sentence.trim()) continue;
        pages[key] = sentence.trim();
        changed = true;
    }
    const opening = incoming.opening.trim() || base.opening;
    if (incoming.opening.trim()) changed = true;
    const essay = incoming.essay.trim() || base.essay;
    if (incoming.essay.trim()) changed = true;
    return {
        source: changed ? 'ai' : base.source,
        opening,
        pages,
        essay,
    };
};

const activateYear = async (year: number): Promise<ActivatedState> => {
    const [sources, savedRaw] = await Promise.all([
        loadReviewSources(year, 'year'),
        readYearReview(year),
    ]);
    const saved = normalizeYearReviewRecord(savedRaw);
    const stats = buildYearStats(sources.daily, year, todayDay());
    const rebuildable = canGenerateReview(stats);
    if (saved) {
        return {
            daily: sources.daily,
            scope: 'year' as const,
            year,
            sources,
            record: saved,
            status: 'ready' as const,
            pageIndex: 0,
            stale: saved.signature !== reviewSignature(stats, 'year'),
            canRebuild: rebuildable,
        };
    }
    return {
        daily: sources.daily,
        scope: 'year' as const,
        year,
        sources,
        record: null,
        status: rebuildable ? ('idle' as const) : ('quiet' as const),
        pageIndex: 0,
        stale: false,
        canRebuild: rebuildable,
    };
};

const activateCareer = async (yearHint: number): Promise<ActivatedState> => {
    const [sources, savedRaw] = await Promise.all([
        loadReviewSources(yearHint, 'career'),
        readCareerReview(),
    ]);
    const saved = normalizeYearReviewRecord(savedRaw);
    const stats = buildCareerStats(sources.daily, todayDay());
    const rebuildable = canGenerateReview(stats);
    if (saved) {
        return {
            daily: sources.daily,
            scope: 'career' as const,
            year: saved.year,
            sources,
            record: saved,
            status: 'ready' as const,
            pageIndex: 0,
            stale: saved.signature !== reviewSignature(stats, 'career'),
            canRebuild: rebuildable,
        };
    }
    return {
        daily: sources.daily,
        scope: 'career' as const,
        year: stats.year,
        sources,
        record: null,
        status: rebuildable ? ('idle' as const) : ('quiet' as const),
        pageIndex: 0,
        stale: false,
        canRebuild: rebuildable,
    };
};

/**
 * 后台补 AI 文案；成功才合并，失败保持当前（模板或旧 AI）那份。
 * 令牌不一致就丢弃，绝不写到切换后的目标上。
 */
const enrichWithAi = async (
    record: YearReviewRecord,
    language: string | undefined,
    token: number,
    pendingKey: 'aiPending' | 'refreshPending',
): Promise<void> => {
    const set = useYearReviewStore.setState;
    const get = useYearReviewStore.getState;
    try {
        const incoming = await requestYearReviewProse(record, language ?? 'zh-CN');
        if (token !== requestToken || !incoming) return;
        const current = get().record;
        if (!current || current.id !== record.id || scopeOfRecord(current) !== scopeOfRecord(record)) return;
        const merged = mergeProse(current.prose, incoming);
        if (merged === current.prose) return;
        const next: YearReviewRecord = { ...current, prose: merged };
        set({ record: next });
        await saveYearReview(next);
    } finally {
        if (token === requestToken) set({ [pendingKey]: false } as Pick<YearReviewState, typeof pendingKey>);
    }
};

export const useYearReviewStore = create<YearReviewState>()((set, get) => ({
    open: false,
    daily: [],
    sources: null,
    years: [],
    year: null,
    scope: 'year',
    status: 'idle',
    record: null,
    pageIndex: 0,
    stale: false,
    canRebuild: false,
    aiPending: false,
    refreshPending: false,

    openYearReview: async () => {
        const token = nextToken();
        set({
            open: true,
            status: 'idle',
            pageIndex: 0,
            record: null,
            stale: false,
            aiPending: false,
            refreshPending: false,
        });
        const daily = await loadReviewDaily();
        const savedYears = await readSavedReviewYears();
        const years = [...new Set([...reviewYearsFromDaily(daily), ...savedYears])]
            .sort((left, right) => right - left);
        if (token !== requestToken || !get().open) return;
        const preferred = get().year;
        const target = preferred !== null && years.includes(preferred)
            ? preferred
            : (years[0] ?? reviewYearOf(Date.now()));
        const activated = await activateYear(target);
        if (token !== requestToken || !get().open) return;
        set({ ...activated, years, aiPending: false, refreshPending: false });
    },

    closeYearReview: () => {
        nextToken();
        set({ open: false, aiPending: false, refreshPending: false });
    },

    chooseYear: async year => {
        await get().chooseTarget('year', year);
    },

    chooseTarget: async (scope, requestedYear) => {
        const token = nextToken();
        // 切目标时立即停止旧目标上的 loading 显示；旧请求由 token 丢弃。
        set({ aiPending: false, refreshPending: false });
        if (scope === 'career') {
            const hint = requestedYear ?? get().year ?? reviewYearOf(Date.now());
            const activated = await activateCareer(hint);
            if (token !== requestToken) return;
            set({ ...activated, stale: activated.stale, canRebuild: activated.canRebuild });
            return;
        }
        let year = requestedYear ?? get().year;
        if (year === null) year = reviewYearOf(Date.now());
        const activated = await activateYear(year);
        if (token !== requestToken) return;
        set(activated);
    },

    startReview: async language => {
        const state = get();
        const scope = state.scope;
        const year = state.year;
        if (scope === 'year' && year === null) return;
        const token = nextToken();
        set({ status: 'generating', aiPending: false, refreshPending: false });
        // 让开场页的动画先画一帧：本地计算通常 < 300 ms，但首次也可能数百毫秒。
        await new Promise<void>(resolve => { setTimeout(resolve, 0); });
        if (token !== requestToken) return;
        const sources = get().sources ?? await loadReviewSources(year ?? reviewYearOf(Date.now()), scope);
        if (token !== requestToken) return;
        const record = scope === 'career'
            ? buildCareerReviewRecord(sources, todayDay())
            : buildYearReviewRecord(sources, year as number, todayDay());
        // 更新同一目标时保留旧文案：AI 关闭/失败/部分失败都不会洗掉已有小作文。
        const previous = get().record;
        const sameTarget = previous !== null
            && previous.id === record.id
            && scopeOfRecord(previous) === scopeOfRecord(record);
        const savedRecord: YearReviewRecord = {
            ...record,
            prose: sameTarget ? previous.prose : record.prose,
        };
        await saveYearReview(savedRecord);
        if (token !== requestToken) return;
        const years = scope === 'year' && year !== null && !get().years.includes(year)
            ? [...get().years, year].sort((left, right) => right - left)
            : get().years;
        const wantsAi = isYearReviewAiAvailable();
        set({
            daily: sources.daily,
            years,
            record: savedRecord,
            status: 'ready',
            pageIndex: 0,
            stale: false,
            canRebuild: true,
            aiPending: wantsAi,
            refreshPending: false,
        });
        if (wantsAi) await enrichWithAi(savedRecord, language, token, 'aiPending');
    },

    refreshReviewProse: async language => {
        const state = get();
        const current = state.record;
        if (!current || state.status !== 'ready') return;
        if (!isYearReviewAiAvailable()) return;
        const token = nextToken();
        set({ refreshPending: true, aiPending: false });
        await enrichWithAi(current, language, token, 'refreshPending');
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
