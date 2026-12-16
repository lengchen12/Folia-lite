// src/services/taste/affinityStore.ts
// 喜爱度的持久层：`song_affinity` 一张表，一行一首歌。写入永远 best-effort ——
// 历史那条链路是冻结的，分数写失败只留一行 warn，绝不让一次收听回滚。
//
// 这一层不做任何「读」的决策：谁喜欢什么由 affinityModel 算，这里只负责取、算、放。

import { appDatabase } from '../appDatabase';
import { readLocalSongSummaries } from '../repositories/localSongRepository';
import { dayOf } from '../history/historyDay';
import type { PlayEvent } from '../../types/localHistory';
import type { SongAffinity } from '../../types/taste';
import {
    applyEvidence,
    currentSessionId,
    evidenceFromListen,
    longPressDislike,
    manualVote, manualVotesLeft,
    neutralAffinity,
    resetAffinity,
} from './affinityModel';
import { affinityEnabled, readAffinityOptions } from '../../stores/useAffinitySettingsStore';
import {
    isStorageAvailable,
    readStoredString,
    removeStoredKey,
    setStoredString,
} from '../../stores/storagePrimitives';
import type { SongRating } from '../ratingNames';

export const AFFINITY_SEED_MARKER_KEY = 'folia_affinity_seeded_v1';

/**
 * 一颗心值多少口味分。5 心沿用「收藏」的老权重 20，往下按 0.8 / 0.6 / 0.4 / 0.2 递减，
 * 这样「5 心 = 原来点心」这件事在分数上成立，而 1–4 心也不再是白给的标签。
 */
export const ratingWeight = (rating: SongRating | null): number => {
    if (rating === null) return 0;
    if (rating === 5) return 20;
    return rating * 4;
};
/** 播种只看得上播过这么多次的歌：一次两回的巧合不该成为长期口味。 */
export const SEED_MIN_PLAYS = 3;

const todayOf = (at: number): number => dayOf(at);

/**
 * 会话帽的清零。行的 recentSession* 是「本次会话已加/已扣」，
 * 所以换会话后第一次写之前必须归零，否则昨天的量还在帽里。
 */
let capSessionId = '';

const withSessionCaps = (row: SongAffinity): SongAffinity => {
    const sessionId = currentSessionId();
    if (sessionId === capSessionId) {
        return row;
    }
    capSessionId = sessionId;
    return { ...row, recentSessionPos: 0, recentSessionNeg: 0 };
};

const readRow = async (songId: string, today: number): Promise<SongAffinity> => {
    const stored = await appDatabase.song_affinity.get(songId);
    return withSessionCaps(stored ?? neutralAffinity(songId, today));
};

/** 一次收听结束。**整段 try/catch**：失败只 warn，绝不抛给历史链路。 */
export const updateAffinityForEvent = async (event: PlayEvent): Promise<void> => {
    if (!affinityEnabled()) {
        return;
    }
    try {
        const today = todayOf(event.startedAt);
        const row = await readRow(event.songId, today);
        const next = applyEvidence(row, evidenceFromListen(event), today, readAffinityOptions(), event.endedAt);
        await appDatabase.song_affinity.put(next, event.songId);
    } catch (error) {
        console.warn('[Taste] the affinity row could not be written:', error);
    }
};

/** 历史写入之后的别名，`playTracker` 用这个名字调用。 */
export const recordAffinityForEvent = updateAffinityForEvent;

/** 一次手动投票的结果。UI 靠它说清「记下了 / 今天没法再投了 / 引擎关着」。 */
export type ManualEvidenceOutcome =
    | {
        ok: true;
        songId: string;
        direction: 'like' | 'dislike';
        row: SongAffinity;
        /** 投完之后这个方向今天还剩几票。 */
        quotaLeft: number;
    }
    | { ok: false; songId: string; reason: 'disabled' | 'quota' | 'failed' };

/** 最近一次手动投票的现场，供「撤销」用。只活在内存里：重启就不该还能撤。 */
let lastManualVote: {
    songId: string;
    direction: 'like' | 'dislike' | 'long-press';
    previous: SongAffinity;
    at: number;
} | null = null;

/** 给 UI 判断「值不值得显示撤销按钮」。 */
export const peekLastManualVote = (): {
    songId: string;
    direction: 'like' | 'dislike' | 'long-press';
    at: number;
} | null => (lastManualVote ? { songId: lastManualVote.songId, direction: lastManualVote.direction, at: lastManualVote.at } : null);

/** 撤销最近一次手动投票：把投票前的整行原样写回去。 */
export const undoLastManualVote = async (): Promise<SongAffinity | null> => {
    const entry = lastManualVote;
    if (!entry) {
        return null;
    }
    lastManualVote = null;
    try {
        await appDatabase.song_affinity.put(entry.previous, entry.songId);
        return entry.previous;
    } catch (error) {
        console.warn('[Taste] the manual vote could not be undone:', error);
        return null;
    }
};

export const resetManualVoteHistoryForTests = (): void => {
    lastManualVote = null;
};

/** 手动证据（收藏、点赞、点踩）。同样 best-effort，但投票会把结果交回给调用方。 */
export const recordManualEvidence = async (
    songId: string,
    kind: 'favorite-on' | 'favorite-off' | 'manual-like' | 'manual-dislike',
): Promise<ManualEvidenceOutcome> => {
    if (!affinityEnabled()) {
        return { ok: false, songId, reason: 'disabled' };
    }
    try {
        const at = Date.now();
        const today = todayOf(at);
        const row = await readRow(songId, today);
        // 收藏是「我明确表态」，不该被会话帽吃掉一半：会话帽是给听歌噪声用的。
        const baseOpts = readAffinityOptions();
        const isVote = kind === 'manual-like' || kind === 'manual-dislike';
        const opts = kind === 'favorite-on' || kind === 'favorite-off'
            ? { ...baseOpts, sessionPosCap: 1000, sessionNegCap: 1000 }
            : baseOpts;
        if (isVote) {
            const direction = kind === 'manual-like' ? 'like' : 'dislike';
            const voted = manualVote(row, direction, today, opts, at);
            if (voted.rejected === 'quota') {
                return { ok: false, songId, reason: 'quota' };
            }
            await appDatabase.song_affinity.put(voted.row, songId);
            lastManualVote = { songId, direction, previous: row, at };
            return { ok: true, songId, direction, row: voted.row, quotaLeft: manualVotesLeft(voted.row, direction, today) };
        }
        await appDatabase.song_affinity.put(applyEvidence(row, kind, today, opts, at), songId);
        return { ok: true, songId, direction: 'like', row, quotaLeft: manualVotesLeft(row, 'like', today) };
    } catch (error) {
        console.warn('[Taste] the manual evidence could not be written:', error);
        return { ok: false, songId, reason: 'failed' };
    }
};

/**
 * 评级变化当成一条手动证据写入口味库：分数是「目标档位权重 − 原档位权重」。
 *
 * 这样 5 心与老的「收藏」完全等价（+20），从 3 心升到 5 心是 +8 而不是 +20，
 * 4/3/2/1 心也各自有份额。写失败只 warn，歌单已经改好了，不让口味分拖累它。
 */
export const recordRatingChange = async (
    songId: string,
    previous: SongRating | null,
    next: SongRating | null,
): Promise<ManualEvidenceOutcome> => {
    const delta = ratingWeight(next) - ratingWeight(previous);
    if (!songId || delta === 0) {
        return { ok: true, songId, direction: 'like', row: await readRow(songId, todayOf(Date.now())), quotaLeft: 0 };
    }
    if (!affinityEnabled()) {
        return { ok: false, songId, reason: 'disabled' };
    }
    try {
        const at = Date.now();
        const today = todayOf(at);
        const row = await readRow(songId, today);
        // 评级是明确表态，不该被会话帽吃掉一半（和收藏一样）。
        const opts = { ...readAffinityOptions(), sessionPosCap: 1000, sessionNegCap: 1000 };
        const nextRow = applyEvidence(row, 'favorite-on', today, opts, at, delta);
        await appDatabase.song_affinity.put(nextRow, songId);
        return { ok: true, songId, direction: 'like', row: nextRow, quotaLeft: 0 };
    } catch (error) {
        console.warn('[Taste] the rating change could not be written:', error);
        return { ok: false, songId, reason: 'failed' };
    }
};

/** 长按踩：重罚 + 静音 30 天。同样可撤销。 */
export const applyLongPressDislike = async (songId: string): Promise<ManualEvidenceOutcome> => {
    if (!affinityEnabled()) {
        return { ok: false, songId, reason: 'disabled' };
    }
    try {
        const at = Date.now();
        const today = todayOf(at);
        const row = await readRow(songId, today);
        const next = longPressDislike(row, today, readAffinityOptions(), at);
        await appDatabase.song_affinity.put(next, songId);
        lastManualVote = { songId, direction: 'long-press', previous: row, at };
        return { ok: true, songId, direction: 'dislike', row: next, quotaLeft: manualVotesLeft(next, 'dislike', today) };
    } catch (error) {
        console.warn('[Taste] the long-press dislike could not be written:', error);
        return { ok: false, songId, reason: 'failed' };
    }
};

export const resetSongAffinity = async (songId: string): Promise<void> => {
    try {
        const at = Date.now();
        const today = todayOf(at);
        const row = await readRow(songId, today);
        await appDatabase.song_affinity.put(resetAffinity(row, today), songId);
    } catch (error) {
        console.warn('[Taste] the affinity row could not be reset:', error);
    }
};

export const getAffinity = async (songId: string): Promise<SongAffinity | null> => {
    try {
        return (await appDatabase.song_affinity.get(songId)) ?? null;
    } catch (error) {
        console.warn('[Taste] the affinity row could not be read:', error);
        return null;
    }
};

export const readAffinityMap = async (): Promise<ReadonlyMap<string, SongAffinity>> => {
    const map = new Map<string, SongAffinity>();
    try {
        await appDatabase.song_affinity.each(row => {
            map.set(row.songId, row);
        });
    } catch (error) {
        console.warn('[Taste] the affinity table could not be read:', error);
    }
    return map;
};

// 没有 localStorage 的场合（node 里的单测）用内存标记，行为和浏览器一致。
let memorySeedMarker = false;

const hasSeedMarker = (): boolean => {
    if (!isStorageAvailable()) {
        return memorySeedMarker;
    }
    try {
        return readStoredString(AFFINITY_SEED_MARKER_KEY) !== null;
    } catch {
        return true;
    }
};

const writeSeedMarker = (): void => {
    if (!isStorageAvailable()) {
        memorySeedMarker = true;
        return;
    }
    try {
        setStoredString(AFFINITY_SEED_MARKER_KEY, '1');
    } catch {
        // 存不下就算了：下次再播一遍也不会错，只是重跑一次。
    }
};

/**
 * 一次性播种：播过 3 次以上的歌，按「完成率偏高 → recent 偏高」给一个起点。
 * 只在标记键不存在时跑，跑完写标记，此后永远不再碰已有分数。
 */
export const seedAffinityFromLibrary = async (): Promise<number> => {
    if (!affinityEnabled() || hasSeedMarker()) {
        return 0;
    }
    let seeded = 0;
    try {
        // C3：只读摘要行（不带歌词正文），已有分数的歌不覆盖。
        const rows = await readLocalSongSummaries();
        const existing = new Set(await appDatabase.song_affinity.toCollection().primaryKeys());
        const at = Date.now();
        const today = todayOf(at);
        const pending: SongAffinity[] = [];
        for (const song of rows) {
            const plays = song.playCount ?? 0;
            if (plays < SEED_MIN_PLAYS) {
                continue;
            }
            if (existing.has(song.id)) {
                continue;
            }
            const completed = song.completedCount ?? 0;
            const share = completed / plays;
            // (share − 0.5) × 60：一半都没听完 = 20 分，几乎每次都听完 = 80 分。
            const recent = Math.min(80, Math.max(20, 50 + (share - 0.5) * 60));
            const base = neutralAffinity(song.id, today);
            pending.push({
                ...base,
                recent,
                history: Math.max(50, recent),
                lastEvidenceAt: at,
                updatedDay: today,
            });
        }
        if (pending.length > 0) {
            await appDatabase.song_affinity.bulkPut(pending);
            seeded = pending.length;
        }
    } catch (error) {
        console.warn('[Taste] seeding the library failed:', error);
        return 0;
    }
    writeSeedMarker();
    return seeded;
};

/** For tests: 让「本次会话」与帽的记账重新开始。 */
export const resetAffinitySessionForTests = (): void => {
    capSessionId = '';
};

/** For tests: 把一次性播种的标记清掉，让下一次调用重新播种。 */
export const resetAffinitySeedMarkerForTests = (): void => {
    memorySeedMarker = false;
    if (isStorageAvailable()) {
        try {
            removeStoredKey(AFFINITY_SEED_MARKER_KEY);
        } catch {
            // 没有存储就算了。
        }
    }
};
