// src/services/discover/todayReview.ts
// 今日推荐's review of the day: one lyric prose piece written over the songs the playlist picked.
//
// The review belongs to a *set of songs*, so it is cached against the signature of that set (day +
// reroll seed + the songs themselves). Same songs, same review — re-entering the page or restarting
// the app must not spend another model call, and a reroll is the only thing that asks for a new one.
// A failed call keeps the previous text visible rather than blanking the heading card.

import { putCacheEntry, readCacheEntry } from '../repositories/cacheRepository';
import { artistsOf } from '../metadata/metadataWorkspace';
import type { TodayPick } from './todayPicks';

/** One cache slot: the review, the set it was written for, and the text it replaced. */
type TodayReviewCache = {
    signature: string;
    review: string;
    createdAt: number;
    /** The review of the previous set, kept for the case the next call fails. */
    fallback?: string;
};

const CACHE_KEY = 'today_review_v1';

/** What the model is told about one pick. */
export type TodayReviewPick = {
    title: string;
    artist: string;
    /** Why this song is here, already in the interface language. */
    reason: string;
};

export type TodayReviewAnswer = { review: string; cached: boolean };

/**
 * Identity of the day's draw. The day changes every midnight and the counter changes on 换一批, so
 * those two are the whole identity.
 *
 * The songs used to be part of it, and that was wrong: the same day's block can be rebuilt with the
 * same songs in another order (a listen lands, the library is rescanned, a copy sorts differently),
 * and every rebuild bought a new review. Who the songs are is decided by the day and the counter —
 * the review follows those two, not the array.
 */
export const todayReviewSignature = (input: {
    day: string;
    nonce: number;
}): string => `${input.day}#${input.nonce}`;

const readCache = async (): Promise<TodayReviewCache | null> => {
    try {
        const cached = await readCacheEntry<TodayReviewCache>(CACHE_KEY);
        if (!cached || typeof cached.review !== 'string' || !cached.review.trim()) return null;
        return cached;
    } catch (error) {
        console.warn('[TodayReview] Failed to read the cached review', error);
        return null;
    }
};

const writeCache = async (next: TodayReviewCache): Promise<void> => {
    try {
        await putCacheEntry(CACHE_KEY, next);
    } catch (error) {
        console.warn('[TodayReview] Failed to cache the review', error);
    }
};

/** The review written for this exact set, or null. */
export const readTodayReview = async (signature: string): Promise<string | null> => {
    const cached = await readCache();
    return cached && cached.signature === signature ? cached.review : null;
};

/**
 * The most recent review text already on disk, regardless of which draw it was written for.
 * The wall shows this immediately on a cold start while the request for today's draw is in flight,
 * so a changed signature never turns the heading card blank for the duration of a slow model call.
 */
export const readTodayReviewPreview = async (): Promise<string | null> => {
    const cached = await readCache();
    const previous = cached?.review ?? cached?.fallback;
    return typeof previous === 'string' && previous.trim() ? previous : null;
};

/**
 * A set whose call just failed, and when. A page that re-renders must not ask again and again: a
 * broken configuration would otherwise cost one request per render (the wall rebuilds on every
 * listen), and the listener would see a failing card with no way to stop it. Same set, same
 * silence until the cooldown is over or a reroll changes the set.
 */
const FAILURE_COOLDOWN_MS = 10 * 60 * 1000;

/** The requests in flight, by signature: a second reader joins the first one's call. */
const inFlight = new Map<string, Promise<TodayReviewAnswer | null>>();
let failedSignature: string | null = null;
let failedAt = 0;

const coolingDown = (signature: string): boolean => (
    failedSignature === signature && Date.now() - failedAt < FAILURE_COOLDOWN_MS
);

const rememberFailure = (signature: string): void => {
    failedSignature = signature;
    failedAt = Date.now();
};

/**
 * The review for this set: the cached one when it is the same set, otherwise a fresh call. Returns
 * null only when there is nothing to show at all (no cache, and the model call failed).
 */
export const ensureTodayReview = async (input: {
    signature: string;
    picks: readonly TodayPick[];
    reasonOf: (pick: TodayPick) => string;
    language: string;
}): Promise<TodayReviewAnswer | null> => {
    // One call at a time per day's draw: the wall can re-render before the first answer lands (and
    // in development an effect runs twice), and two readers must share the request, not pay twice.
    const running = inFlight.get(input.signature);
    if (running) return running;
    const pending = runReview(input);
    inFlight.set(input.signature, pending);
    try {
        return await pending;
    } finally {
        inFlight.delete(input.signature);
    }
};

const runReview = async (input: {
    signature: string;
    picks: readonly TodayPick[];
    reasonOf: (pick: TodayPick) => string;
    language: string;
}): Promise<TodayReviewAnswer | null> => {
    const cached = await readCache();
    if (cached && cached.signature === input.signature) return { review: cached.review, cached: true };
    if (coolingDown(input.signature)) {
        const previous = cached?.review ?? cached?.fallback;
        return previous ? { review: previous, cached: true } : null;
    }

    const picks: TodayReviewPick[] = input.picks.map(pick => ({
        title: pick.song.title,
        artist: artistsOf(pick.song).join(' / ') || '—',
        reason: input.reasonOf(pick),
    }));

    // 主进程的 ai-today-review 是这次改动新加的：只热更新渲染层不会把它带过来，表现就是
    // 开关打开了、卡片变高了，但标题上一直没有文章。这种情况说清楚，不要静悄悄什么都不显示。
    if (typeof window.electron?.generateTodayReview !== 'function') {
        console.warn('[TodayReview] The main process has no ai-today-review handler: restart the app to pick it up.');
        rememberFailure(input.signature);
        return cached?.review ? { review: cached.review, cached: true } : null;
    }

    try {
        const result = await window.electron.generateTodayReview({ songs: picks, language: input.language });
        const review = typeof result.review === 'string' ? result.review.trim() : '';
        if (!review) {
            rememberFailure(input.signature);
            return cached ? { review: cached.review, cached: true } : null;
        }
        failedSignature = null;
        await writeCache({
            signature: input.signature,
            review,
            createdAt: Date.now(),
            ...(cached ? { fallback: cached.review } : {}),
        });
        return { review, cached: false };
    } catch (error) {
        console.warn('[TodayReview] Failed to write the review', error);
        rememberFailure(input.signature);
        // 旧的评语比空白好：卡片宁可显示上一次的那篇文章，也不要在标题上开个洞。
        const previous = cached?.review ?? cached?.fallback;
        return previous ? { review: previous, cached: true } : null;
    }
};
