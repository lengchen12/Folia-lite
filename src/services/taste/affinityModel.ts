// src/services/taste/affinityModel.ts
// 喜爱度的纯函数层：不碰 Dexie、不碰 localStorage，输入一行分数与一条证据，输出新的一行。
// 所有时间都以「日号」（`dayOf`，凌晨 4 点换日）为单位传进来，唯一例外是 lastEvidenceAt 与
// mutedUntil 这类毫秒时间戳。
//
// 计分规则（docs/plans/taste-affinity.md §三）：
//   completed +6 / listened-through +4 / half +2 / skip-mid −2 / skip-early −5 / skip-quick −8
//   repeat +8 / favorite-on +20 / favorite-off −20 / manual-like +10 / manual-dislike −15
//   exposure-skip −3 / 长按踩走 longPressDislike（−30 到 history，并静音 30 天）
// 顺序固定：先按半衰期懒衰减，再判当日帽与会话帽，再加/减分，最后抬 history 并 clamp。

import type { PlayEvent } from '../../types/localHistory';
import type { AffinityEvidenceKind, AffinityOptions, SongAffinity } from '../../types/taste';

export const NEUTRAL_SCORE = 50;
export const SCORE_MIN = 0;
export const SCORE_MAX = 100;

/** 每日点赞/点踩各 10 次配额。 */
export const MANUAL_DAILY_QUOTA = 10;
/** 长按踩把长期分数一次扣掉多少。 */
export const LONG_PRESS_HISTORY_PENALTY = 30;
/** 长按踩之后静音多少天。 */
export const MUTE_DAYS = 30;
/** 权重下限：再不喜欢也要留一点被抽中的可能。 */
export const MIN_WEIGHT = 0.02;
/** 探索池的两条判据：从没播过、或 90 天没播过。 */
export const EXPLORE_STALE_DAYS = 90;

const DAY_MS = 24 * 60 * 60 * 1000;

export const DEFAULT_AFFINITY_OPTIONS: AffinityOptions = {
    halfLifeDays: 14,
    historyDailyDrift: 0.03,
    dailyCap: 40,
    sessionPosCap: 15,
    sessionNegCap: 20,
    promoteFloor: 60,
};

/**
 * 每条证据的基础分。`long-press-dislike` 只作参考值：真正走 `longPressDislike`，
 * 因为它还要写 mutedUntil，不是单纯加减分。
 */
export const EVIDENCE_DELTAS: Record<AffinityEvidenceKind, number> = {
    completed: 6,
    'listened-through': 4,
    half: 2,
    'skip-mid': -2,
    'skip-early': -5,
    'skip-quick': -8,
    repeat: 8,
    'favorite-on': 20,
    'favorite-off': -20,
    'manual-like': 10,
    'manual-dislike': -15,
    'exposure-skip': -3,
    'long-press-dislike': -30,
};

const clampScore = (value: number): number => Math.min(SCORE_MAX, Math.max(SCORE_MIN, value));

const clamp01 = (value: number): number => Math.min(1, Math.max(0, value));

/** 一条新歌的中性初值。 */
export const neutralAffinity = (songId: string, today: number): SongAffinity => ({
    songId,
    recent: NEUTRAL_SCORE,
    history: NEUTRAL_SCORE,
    recentDay: today,
    recentDayPos: 0,
    recentDayNeg: 0,
    recentSessionPos: 0,
    recentSessionNeg: 0,
    lastEvidenceAt: 0,
    updatedDay: today,
    manualUpDay: -1,
    manualUpCount: 0,
    manualDownDay: -1,
    manualDownCount: 0,
});

/** 跳过有多早：quick 是几乎没听，mid 是听了一半不到。 */
export const classifySkip = (event: Pick<PlayEvent, 'heardMs' | 'durationMs'>): 'none' | 'mid' | 'quick' => {
    const heardShare = event.durationMs > 0 ? event.heardMs / event.durationMs : 0;
    if (heardShare < 0.05 || event.heardMs < 5_000) {
        return 'quick';
    }
    if (heardShare < 0.5) {
        return 'mid';
    }
    return 'none';
};

/** 一次收听属于哪种证据。`durationMs` 缺失时按收尾原因兜底。 */
export const evidenceFromListen = (
    event: Pick<PlayEvent, 'completed' | 'durationMs' | 'heardMs' | 'endReason'>,
): AffinityEvidenceKind => {
    if (event.completed === 1) {
        return 'completed';
    }
    if (event.durationMs <= 0) {
        return event.endReason === 'ended' ? 'completed' : 'skip-early';
    }
    const share = event.heardMs / event.durationMs;
    const skip = classifySkip(event);
    if (skip === 'quick') {
        return 'skip-quick';
    }
    if (skip === 'mid') {
        return 'skip-mid';
    }
    if (share >= 0.95) {
        return 'completed';
    }
    if (share >= 0.8) {
        return 'listened-through';
    }
    return 'half';
};

/** 懒衰减：把分数从 updatedDay 推到 today。days = 0 原样返回。 */
export const decayScores = (
    row: SongAffinity,
    today: number,
    opts: AffinityOptions = DEFAULT_AFFINITY_OPTIONS,
): { recent: number; history: number } => {
    const days = Math.max(0, today - row.updatedDay);
    if (days === 0) {
        return { recent: row.recent, history: row.history };
    }
    const halfLife = Math.max(1, opts.halfLifeDays);
    const recent = NEUTRAL_SCORE + (row.recent - NEUTRAL_SCORE) * (0.5 ** (days / halfLife));
    const history = Math.max(NEUTRAL_SCORE, row.history - opts.historyDailyDrift * days);
    return { recent: clampScore(recent), history: clampScore(history) };
};

/** 只有 recent 冲到门槛之上才允许 history 跟着抬；history 不会因为 recent 回落而回落。 */
export const promoteHistory = (row: SongAffinity, opts: AffinityOptions = DEFAULT_AFFINITY_OPTIONS): SongAffinity => {
    if (row.recent >= opts.promoteFloor && row.recent > row.history) {
        return { ...row, history: clampScore(row.recent) };
    }
    return row;
};

/**
 * 吃一条证据。**先衰减 → 判帽 → 加减 → 抬历史 → clamp → 写回 updatedDay**。
 * 跨会话累计的清零不在这里（见 `affinityStore` 的会话钩子）。
 */
export const applyEvidence = (
    row: SongAffinity,
    kind: AffinityEvidenceKind,
    today: number,
    opts: AffinityOptions = DEFAULT_AFFINITY_OPTIONS,
    at: number = row.lastEvidenceAt,
    /** Overrides the table's size for this one write; the rating ladder uses it. */
    deltaOverride?: number,
): SongAffinity => {
    if (row.mutedUntil !== undefined && at < row.mutedUntil) {
        return row;
    }

    const decayed = decayScores(row, today, opts);
    const sameDay = row.recentDay === today;
    let dayPos = sameDay ? row.recentDayPos : 0;
    let dayNeg = sameDay ? row.recentDayNeg : 0;
    let sessionPos = row.recentSessionPos;
    let sessionNeg = row.recentSessionNeg;

    const delta = deltaOverride ?? EVIDENCE_DELTAS[kind];
    let recent = decayed.recent;
    if (delta >= 0) {
        const room = Math.max(0, Math.min(opts.dailyCap - dayPos, opts.sessionPosCap - sessionPos));
        const applied = Math.min(delta, room);
        recent += applied;
        dayPos += applied;
        sessionPos += applied;
    } else {
        const room = Math.max(0, Math.min(opts.dailyCap - dayNeg, opts.sessionNegCap - sessionNeg));
        const applied = Math.min(-delta, room);
        recent -= applied;
        dayNeg += applied;
        sessionNeg += applied;
    }

    const next: SongAffinity = {
        ...row,
        recent: clampScore(recent),
        history: decayed.history,
        recentDay: today,
        recentDayPos: dayPos,
        recentDayNeg: dayNeg,
        recentSessionPos: sessionPos,
        recentSessionNeg: sessionNeg,
        lastEvidenceAt: at,
        updatedDay: today,
    };
    return promoteHistory(next, opts);
};

/** 手动点赞/点踩：每日各 10 次，超出就整条拒绝（行原样返回）。 */
export const manualVote = (
    row: SongAffinity,
    direction: 'like' | 'dislike',
    today: number,
    opts: AffinityOptions = DEFAULT_AFFINITY_OPTIONS,
    at: number = row.lastEvidenceAt,
): { row: SongAffinity; rejected: 'quota' | null } => {
    const isLike = direction === 'like';
    const dayKey = isLike ? 'manualUpDay' : 'manualDownDay';
    const countKey = isLike ? 'manualUpCount' : 'manualDownCount';
    const usedToday = row[dayKey] === today ? row[countKey] : 0;
    if (usedToday >= MANUAL_DAILY_QUOTA) {
        return { row, rejected: 'quota' };
    }

    const applied = applyEvidence(row, isLike ? 'manual-like' : 'manual-dislike', today, opts, at);
    return {
        row: { ...applied, [dayKey]: today, [countKey]: usedToday + 1 },
        rejected: null,
    };
};

/**
 * 今天这个方向还剩几票。配额是「单方向每天 10 次」，赞与踩各自结算——
 * UI 只显示用户正要点的那一边，免得一句「还剩 3 票」说不清是哪三票。
 */
export const manualVotesLeft = (
    row: SongAffinity,
    direction: 'like' | 'dislike',
    today: number,
): number => {
    const isLike = direction === 'like';
    const dayKey = isLike ? 'manualUpDay' : 'manualDownDay';
    const countKey = isLike ? 'manualUpCount' : 'manualDownCount';
    const usedToday = row[dayKey] === today ? row[countKey] : 0;
    return Math.max(0, MANUAL_DAILY_QUOTA - usedToday);
};

/** 长按踩：一次重罚 —— recent 掉到 20、history 扣 30、静音 30 天。 */
export const longPressDislike = (
    row: SongAffinity,
    today: number,
    opts: AffinityOptions = DEFAULT_AFFINITY_OPTIONS,
    at: number = Date.now(),
): SongAffinity => {
    const decayed = decayScores(row, today, opts);
    return {
        ...row,
        recent: 20,
        history: clampScore(decayed.history - LONG_PRESS_HISTORY_PENALTY),
        recentDay: today,
        recentDayPos: 0,
        recentDayNeg: 0,
        lastEvidenceAt: at,
        updatedDay: today,
        mutedUntil: at + MUTE_DAYS * DAY_MS,
    };
};

/** 重置一首歌：两分回 50，累计与配额清零。 */
export const resetAffinity = (row: SongAffinity, today: number): SongAffinity => ({
    ...row,
    recent: NEUTRAL_SCORE,
    history: NEUTRAL_SCORE,
    recentDay: today,
    recentDayPos: 0,
    recentDayNeg: 0,
    recentSessionPos: 0,
    recentSessionNeg: 0,
    lastEvidenceAt: 0,
    updatedDay: today,
    mutedUntil: undefined,
    manualUpDay: -1,
    manualUpCount: 0,
    manualDownDay: -1,
    manualDownCount: 0,
});

/**
 * 抽样权重：(1−α)·R/100 + α·H/100，下限 MIN_WEIGHT。
 * `tasteBasis01` 就是「口味基准」——0 只看近期，1 只看长期。
 */
export const affinityWeight = (
    row: SongAffinity,
    today: number,
    opts: AffinityOptions = DEFAULT_AFFINITY_OPTIONS,
    tasteBasis01 = 0.5,
): number => {
    const decayed = decayScores(row, today, opts);
    const alpha = clamp01(tasteBasis01);
    const weight = (1 - alpha) * (decayed.recent / SCORE_MAX) + alpha * (decayed.history / SCORE_MAX);
    return Math.max(MIN_WEIGHT, weight);
};

/** mulberry32：种子随机数，测试里必须可复现。 */
export const createSeededRandom = (seed: number): (() => number) => {
    let state = seed >>> 0;
    return () => {
        state = (state + 0x6d2b79f5) >>> 0;
        let t = state;
        t = Math.imul(t ^ (t >>> 15), t | 1);
        t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
        return ((t ^ (t >>> 14)) >>> 0) / 4_294_967_296;
    };
};

export interface QueueCandidate {
    songId: string;
    artist: string;
    /** affinityWeight 的结果，外部算好传进来。 */
    weight: number;
    /** 终身播放次数，缺省视为 0（从没播过 → 探索池）。 */
    plays?: number;
    lastPlayedAt?: number;
}

export interface SampleQueueOptions {
    size: number;
    /** 0..1，探索比例。 */
    exploration: number;
    /** 0..1，口味基准（0 近期 / 1 长期），只影响探索池的判定与权重解释。 */
    tasteBasis: number;
    seed: number;
    /** 同一艺人最多连续几首，默认 2。 */
    maxArtistStreak?: number;
    /** 「今天」的日序号；缺省取当前时间。调用方传进来，测试与跨日行为才可复现。 */
    today?: number;
}

const gumbelScore = (weight: number, random: () => number): number => {
    const u = Math.max(1e-9, Math.min(1 - 1e-9, random()));
    return Math.log(Math.max(MIN_WEIGHT, weight)) - Math.log(-Math.log(u));
};

const isExploreCandidate = (candidate: QueueCandidate, today: number): boolean => {
    if ((candidate.plays ?? 0) === 0) {
        return true;
    }
    const last = candidate.lastPlayedAt ?? 0;
    return last > 0 && today - Math.floor(last / DAY_MS) > EXPLORE_STALE_DAYS;
};

/** 队列抽样：先按 exploration 比例从探索池抽，剩下按权重做 Gumbel-top-k，同一艺人不超 2 连。 */
export const sampleQueue = <T extends QueueCandidate>(
    candidates: readonly T[],
    opts: SampleQueueOptions,
): T[] => {
    const random = createSeededRandom(opts.seed);
    const size = Math.max(0, Math.floor(opts.size));
    const maxStreak = Math.max(1, Math.floor(opts.maxArtistStreak ?? 2));
    const today = opts.today ?? Math.floor(Date.now() / DAY_MS);
    const exploration = clamp01(opts.exploration);

    const remaining = [...candidates];
    const exploreCount = Math.min(
        Math.round(size * exploration),
        remaining.filter(candidate => isExploreCandidate(candidate, today)).length,
    );

    const picked: T[] = [];
    const takenIds = new Set<string>();
    let lastArtist = '';
    let streak = 0;

    const takeOne = (pool: readonly T[]): boolean => {
        let bestIndex = -1;
        let bestScore = Number.NEGATIVE_INFINITY;
        for (let index = 0; index < pool.length; index += 1) {
            const candidate = pool[index];
            if (takenIds.has(candidate.songId)) {
                continue;
            }
            if (candidate.artist === lastArtist && streak >= maxStreak) {
                continue;
            }
            const score = gumbelScore(candidate.weight, random);
            if (score > bestScore) {
                bestScore = score;
                bestIndex = index;
            }
        }
        // 只剩同一个人的歌时放宽连击限制，否则队列会提前截断。
        if (bestIndex === -1) {
            for (let index = 0; index < pool.length; index += 1) {
                const candidate = pool[index];
                if (takenIds.has(candidate.songId)) {
                    continue;
                }
                const score = gumbelScore(candidate.weight, random);
                if (score > bestScore) {
                    bestScore = score;
                    bestIndex = index;
                }
            }
        }
        if (bestIndex === -1) {
            return false;
        }
        const chosen = pool[bestIndex];
        picked.push(chosen);
        takenIds.add(chosen.songId);
        streak = chosen.artist === lastArtist ? streak + 1 : 1;
        lastArtist = chosen.artist;
        return true;
    };

    const explorePool = remaining.filter(candidate => isExploreCandidate(candidate, today));
    const exploitPool = remaining.filter(candidate => !isExploreCandidate(candidate, today));

    for (let index = 0; index < exploreCount; index += 1) {
        if (!takeOne(explorePool)) {
            break;
        }
    }
    while (picked.length < size) {
        if (!takeOne(exploitPool) && !takeOne(explorePool)) {
            break;
        }
    }
    return picked;
};

// ── 会话 ──────────────────────────────────────────────────────────────
// 30 分钟没有事件就算新会话：一次「听一会儿」不会被跨天的零散播放黏成一整段。
export const SESSION_IDLE_MS = 30 * 60 * 1000;

let sessionId = '';
let lastSessionActivityAt = 0;

const createSessionId = (): string => {
    if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
        return crypto.randomUUID();
    }
    return `session-${Math.random().toString(36).slice(2, 10)}`;
};

export const currentSessionId = (): string => {
    if (!sessionId) {
        sessionId = createSessionId();
    }
    return sessionId;
};

export const noteSessionActivity = (at: number = Date.now()): void => {
    if (!sessionId || at - lastSessionActivityAt > SESSION_IDLE_MS) {
        sessionId = createSessionId();
    }
    lastSessionActivityAt = at;
};

export const resetSessionForTests = (): void => {
    sessionId = '';
    lastSessionActivityAt = 0;
};
