// src/services/taste/replayEvaluation.ts
// S3 的离线回放：把一段真实的（或合成的）收听历史按时间压回去，重算出每个时刻的分数，
// 再看「分数说好听的歌」在之后那段时间里是不是真的被听完。
//
// 这里只有纯计算 + 一次只读遍历：没有 Dexie、没有 React、不写任何东西。
// CLI 在 `dev/taste/replay.mjs`，它负责读 JSON、调这里、打印表格。
//
// 四个数（docs/plans/taste-affinity.md §十）：
//   1. `history ≥ 60` 的歌，在 holdout 里的听完率是否高于整体；
//   2. 「近期高、历史低」的歌是否仍在被听完（近期维度没被历史吞掉）；
//   3. 熟悉池（按权重取前 N）的秒切率是否低于整体；
//   4. 首次播放的听完率（探索质量：太低说明探索池选错了）。
// 主指标是「听完率 ↑ / 秒切率 ↓」，不是「猜得准」。

import type { PlayEvent } from '../../types/localHistory';
import type { AffinityOptions, SongAffinity } from '../../types/taste';
// 显式写 `.ts`：这个模块只被 `dev/taste/replay.mjs`（Node 直接跑 TypeScript）与单测用，
// 而 Node 的 ESM 解析不会替我们补扩展名。产品代码里不要学这一行。
import { SESSION_IDLE_MS, affinityWeight, applyEvidence, classifySkip, evidenceFromListen, neutralAffinity } from './affinityModel.ts';
import { dayOf } from '../history/historyDay.ts';

/** 回放需要的那部分行：与 `play_events` 的存储形状一致，只是没有 id 也能算。 */
export type ReplayEvent = Pick<
    PlayEvent,
    'songId' | 'startedAt' | 'endedAt' | 'heardMs' | 'durationMs' | 'completed' | 'endReason' | 'seekCount' | 'day'
>;

export interface ReplayBucket {
    /** 这个桶里的事件数。 */
    events: number;
    /** 涉及多少首不同的歌。 */
    songs: number;
    completed: number;
    /** 听完率：completed / events。 */
    completionRate: number;
    quickSkips: number;
    /** 秒切率：quick / events。 */
    quickSkipRate: number;
    /** 平均听到多少（0..1），三个比率之外的一个粗粒度旁证。 */
    heardShare: number;
}

/**
 * 整段历史的「体检结果」：先看这四行，才知道后面的比率能不能信。
 * 一份高频切歌的调试会话（96% 以 replaced 结束、中位听到 12%）与一个正常听众的历史，
 * 在同一张表上应当被读成两份不同的数据，而不是同一个结论。
 */
export interface ReplayDiagnostics {
    events: number;
    songs: number;
    spanDays: number;
    /** 各结束原因的事件数，按数量降序。 */
    endReasons: ReadonlyArray<{ reason: string; events: number; share: number }>;
    /** 听完率：completed 占比（与 overall.completionRate 同口径，但按整段算）。 */
    completedShare: number;
    /** 听到比例的中位数：0.12 与 0.7 是两种完全不同的听歌方式。 */
    medianHeardShare: number;
}

export interface ReplayReport {
    /** 回放段里的事件数（split 之前）。 */
    replayed: number;
    /** holdout 段里的事件数（split 之后）。 */
    holdout: number;
    /** 在 holdout 里出现过、且在 split 时已有分数的歌。 */
    scoredSongs: number;
    /** split 点在 listen 时间轴上的位置。 */
    splitAt: number;
    /** 整段历史跨了几天。 */
    spanDays: number;
    overall: ReplayBucket;
    historyHigh: ReplayBucket;
    historyLow: ReplayBucket;
    /** recent ≥ 65，不分历史：见下方注释，这是问题 2 唯一可观测量。 */
    recentHigh: ReplayBucket;
    /** recent ≥ 65 且 history < 60。在当前 promote 规则下几乎为空，保留作诊断。 */
    recentHighHistoryLow: ReplayBucket;
    recentLow: ReplayBucket;
    familiar: ReplayBucket;
    unfamiliar: ReplayBucket;
    firstPlay: ReplayBucket;
    repeatPlay: ReplayBucket;
    /** 熟悉池最终取了多少首（受曲库行数限制）。 */
    familiarSize: number;
    /** 整段历史的体检结果：结束原因、中位听到比例、跨度。 */
    diagnostics: ReplayDiagnostics;
    /** 分数落在 high/low 两桶的阈值，报告里要原样印出来。 */
    thresholds: { historyHigh: number; historyLow: number; recentHigh: number };
}

const EMPTY_BUCKET: ReplayBucket = {
    events: 0,
    songs: 0,
    completed: 0,
    completionRate: 0,
    quickSkips: 0,
    quickSkipRate: 0,
    heardShare: 0,
};

const ratio = (part: number, whole: number): number => (whole > 0 ? part / whole : 0);

/** 把一个事件集合折成一个桶。空集返回全 0，不返回 NaN。 */
export const summarizeBucket = (events: readonly ReplayEvent[]): ReplayBucket => {
    if (events.length === 0) {
        return { ...EMPTY_BUCKET };
    }
    const songs = new Set<string>();
    let completed = 0;
    let quickSkips = 0;
    let heard = 0;
    for (const event of events) {
        songs.add(event.songId);
        completed += event.completed === 1 ? 1 : 0;
        quickSkips += classifySkip(event) === 'quick' ? 1 : 0;
        heard += event.durationMs > 0 ? Math.min(1, event.heardMs / event.durationMs) : 0;
    }
    return {
        events: events.length,
        songs: songs.size,
        completed,
        completionRate: ratio(completed, events.length),
        quickSkips,
        quickSkipRate: ratio(quickSkips, events.length),
        heardShare: ratio(heard, events.length),
    };
};

/** 排序后取中位数：偶数个取中间两个的均值。空集返回 0。 */
export const medianOf = (values: readonly number[]): number => {
    if (values.length === 0) {
        return 0;
    }
    const sorted = [...values].sort((a, b) => a - b);
    const middle = Math.floor(sorted.length / 2);
    return sorted.length % 2 === 0 ? (sorted[middle - 1] + sorted[middle]) / 2 : sorted[middle];
};

/**
 * 整段历史的体检：结束原因分布、中位听到比例、跨度、曲目数。
 * 目的只有一个——让人一眼看出「这是一份调试会话」还是「一段真实听歌历史」，
 * 再决定后面的比率要不要读。
 */
export const diagnoseEvents = (events: readonly ReplayEvent[]): ReplayDiagnostics => {
    if (events.length === 0) {
        return { events: 0, songs: 0, spanDays: 0, endReasons: [], completedShare: 0, medianHeardShare: 0 };
    }
    const songs = new Set<string>();
    const reasons = new Map<string, number>();
    const shares: number[] = [];
    let completed = 0;
    let first = Number.POSITIVE_INFINITY;
    let last = Number.NEGATIVE_INFINITY;
    for (const event of events) {
        songs.add(event.songId);
        reasons.set(event.endReason, (reasons.get(event.endReason) ?? 0) + 1);
        shares.push(event.durationMs > 0 ? Math.min(1, event.heardMs / event.durationMs) : 0);
        completed += event.completed === 1 ? 1 : 0;
        first = Math.min(first, event.startedAt);
        last = Math.max(last, event.startedAt);
    }
    const total = events.length;
    const endReasons = [...reasons.entries()]
        .map(([reason, count]) => ({ reason, events: count, share: ratio(count, total) }))
        .sort((a, b) => b.events - a.events);
    return {
        events: total,
        songs: songs.size,
        spanDays: Math.max(1, Math.round((last - first) / 86_400_000)),
        endReasons,
        completedShare: ratio(completed, total),
        medianHeardShare: medianOf(shares),
    };
};

export interface ReplayInput {    events: readonly ReplayEvent[];
    /** 分界点（毫秒）：之前的事件用来算分数，之后的事件用来打分。 */
    splitAt: number;
    opts: AffinityOptions;
    /** 采样期把「近期」当多少权重（0 = 只看近期，1 = 只看长期）。 */
    tasteBasis: number;
    /** 熟悉池大小：按权重取前 N 首。 */
    familiarLimit: number;
}

/** 按时间顺序回放 splitAt 之前的事件，得到 splitAt 那一刻的分数表。 */
export const replayAffinity = (
    events: readonly ReplayEvent[],
    opts: AffinityOptions,
): { rows: Map<string, SongAffinity>; replayed: number; sessions: number } => {
    const ordered = [...events].sort((a, b) => a.startedAt - b.startedAt);
    const rows = new Map<string, SongAffinity>();
    // 从 0 起算：第一条事件才开启第一个会话，否则计数会整体多 1。
    let sessions = 0;
    let lastAt = Number.NEGATIVE_INFINITY;
    for (const event of ordered) {
        // 30 分钟安静之后算新会话：会话帽必须跟着换，否则整段回放会一直撞在第一个会话的帽上，
        // 每首歌最多只能 +15，分数再也动不了。
        if (event.startedAt - lastAt > SESSION_IDLE_MS) {
            sessions += 1;
            for (const [songId, row] of rows) {
                rows.set(songId, { ...row, recentSessionPos: 0, recentSessionNeg: 0 });
            }
        }
        lastAt = event.startedAt;
        const day = dayOf(event.startedAt);
        const row = rows.get(event.songId) ?? neutralAffinity(event.songId, day);
        rows.set(event.songId, applyEvidence(row, evidenceFromListen(event), day, opts, event.endedAt));
    }
    return { rows, replayed: ordered.length, sessions };
};

export const evaluateReplay = ({ events, splitAt, opts, tasteBasis, familiarLimit }: ReplayInput): ReplayReport => {
    const ordered = [...events].sort((a, b) => a.startedAt - b.startedAt);
    const replayEvents = ordered.filter(event => event.startedAt <= splitAt);
    const holdout = ordered.filter(event => event.startedAt > splitAt);
    const { rows } = replayAffinity(replayEvents, opts);

    // split 那一刻的权重决定谁进熟悉池。
    const splitDay = dayOf(splitAt);
    const ranked = [...rows.values()]
        .map(row => ({ songId: row.songId, weight: affinityWeight(row, splitDay, opts, tasteBasis) }))
        .sort((a, b) => b.weight - a.weight);
    const familiarSize = Math.min(ranked.length, Math.max(0, Math.floor(familiarLimit)));
    const familiarIds = new Set(ranked.slice(0, familiarSize).map(entry => entry.songId));

    const scoreOf = (songId: string): SongAffinity => rows.get(songId) ?? neutralAffinity(songId, splitDay);

    const buckets = {
        historyHigh: [] as ReplayEvent[],
        historyLow: [] as ReplayEvent[],
        recentHigh: [] as ReplayEvent[],
        recentHighHistoryLow: [] as ReplayEvent[],
        recentLow: [] as ReplayEvent[],
        familiar: [] as ReplayEvent[],
        unfamiliar: [] as ReplayEvent[],
        firstPlay: [] as ReplayEvent[],
        repeatPlay: [] as ReplayEvent[],
    };

    // 首次播放要靠「在此之前出现过几次」来判：回放段与 holdout 段一起数。
    const seenCount = new Map<string, number>();
    for (const event of replayEvents) {
        seenCount.set(event.songId, (seenCount.get(event.songId) ?? 0) + 1);
    }
    for (const event of holdout) {
        const seen = seenCount.get(event.songId) ?? 0;
        const score = scoreOf(event.songId);
        if (score.history >= 60) buckets.historyHigh.push(event);
        // history 有 50 分地板，所以「低」只能取「没被抬过」：< 55 就是从未跨过 60。
        if (score.history < 55) buckets.historyLow.push(event);
        if (score.recent >= 65) buckets.recentHigh.push(event);
        if (score.recent >= 65 && score.history < 60) buckets.recentHighHistoryLow.push(event);
        if (score.recent <= 55) buckets.recentLow.push(event);
        if (familiarIds.has(event.songId)) buckets.familiar.push(event);
        else buckets.unfamiliar.push(event);
        if (seen === 0) buckets.firstPlay.push(event);
        if (seen >= 2) buckets.repeatPlay.push(event);
        seenCount.set(event.songId, seen + 1);
    }

    const spanMs = ordered.length > 0
        ? ordered[ordered.length - 1].startedAt - ordered[0].startedAt
        : 0;

    const diagnostics = diagnoseEvents(ordered);
    const scoredSongs = new Set(holdout.filter(event => rows.has(event.songId)).map(event => event.songId)).size;

    return {
        replayed: replayEvents.length,
        holdout: holdout.length,
        scoredSongs,
        splitAt,
        spanDays: Math.max(1, Math.round(spanMs / 86_400_000)),
        overall: summarizeBucket(holdout),
        historyHigh: summarizeBucket(buckets.historyHigh),
        historyLow: summarizeBucket(buckets.historyLow),
        recentHigh: summarizeBucket(buckets.recentHigh),
        recentHighHistoryLow: summarizeBucket(buckets.recentHighHistoryLow),
        recentLow: summarizeBucket(buckets.recentLow),
        familiar: summarizeBucket(buckets.familiar),
        unfamiliar: summarizeBucket(buckets.unfamiliar),
        firstPlay: summarizeBucket(buckets.firstPlay),
        repeatPlay: summarizeBucket(buckets.repeatPlay),
        familiarSize,
        diagnostics,
        thresholds: { historyHigh: 60, historyLow: 55, recentHigh: 65 },
    };
};

/** split 点取「事件数的时间分位」：默认 80%，保证 holdout 里两种歌都还有。 */
export const splitPointAt = (events: readonly ReplayEvent[], holdoutShare = 0.2): number => {
    if (events.length === 0) {
        return 0;
    }
    const ordered = [...events].sort((a, b) => a.startedAt - b.startedAt);
    const index = Math.min(ordered.length - 1, Math.max(0, Math.floor(ordered.length * (1 - holdoutShare))));
    return ordered[index].startedAt;
};

/** 只保留最近 `days` 天（相对最后一个事件）的事件：计划里说的「近 90 天」。 */
export const sliceWindow = (events: readonly ReplayEvent[], days: number): ReplayEvent[] => {
    if (events.length === 0 || days <= 0) {
        return [...events];
    }
    const latest = events.reduce((max, event) => Math.max(max, event.startedAt), 0);
    const from = latest - days * 86_400_000;
    return events.filter(event => event.startedAt >= from);
};
