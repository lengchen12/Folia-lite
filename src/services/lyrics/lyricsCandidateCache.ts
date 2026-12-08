import { putCacheEntry, readCacheEntry } from '../repositories/cacheRepository';

// src/services/lyrics/lyricsCandidateCache.ts
// The workspace keeps a half-finished candidate text per song. Closing the panel is not a decision to
// throw the new words away, so the right-hand pane is remembered here — outside the draft store,
// because it is not a draft until the listener says it is.
export type LyricsCandidateChannel = 'dictation' | 'import' | 'lookup' | 'existing' | 'system' | 'manual';

export type StoredLyricsCandidate = {
    text: string;
    channel: LyricsCandidateChannel;
    timed: boolean;
};

type StoredEntry = StoredLyricsCandidate & { at: number };
type StoredStore = Record<string, StoredEntry>;

const CACHE_KEY = 'local_lyrics_text_candidates_v1';
export const LYRICS_CANDIDATE_MAX_SONGS = 200;
export const LYRICS_CANDIDATE_MAX_CHARS = 20_000;
const MAX_AGE_MS = 30 * 24 * 60 * 60 * 1000;

const prune = (store: StoredStore, now: number): StoredStore => {
    const fresh = Object.entries(store)
        .filter(([, entry]: [string, StoredEntry | null]) => (
            entry !== null && typeof entry.text === 'string' && now - entry.at <= MAX_AGE_MS
        ))
        .sort((a, b) => b[1].at - a[1].at)
        .slice(0, LYRICS_CANDIDATE_MAX_SONGS);
    return Object.fromEntries(fresh);
};

const readStore = async (): Promise<StoredStore> => {
    const stored = await readCacheEntry<StoredStore>(CACHE_KEY);
    if (!stored || typeof stored !== 'object') return {};
    return prune(stored, Date.now());
};

export const readLyricsCandidate = async (songId: string): Promise<StoredLyricsCandidate | null> => {
    if (!songId) return null;
    const store = await readStore();
    // 缓存里可能没有这一首的条目；索引访问在类型上恒有值，这里按「可能缺失」对待。
    const entry = store[songId] as StoredEntry | undefined;
    if (!entry) return null;
    return { text: entry.text, channel: entry.channel, timed: entry.timed };
};

export const writeLyricsCandidate = async (
    songId: string,
    candidate: StoredLyricsCandidate,
): Promise<void> => {
    if (!songId) return;
    const store = await readStore();
    const text = candidate.text.slice(0, LYRICS_CANDIDATE_MAX_CHARS);
    if (text.trim().length === 0) {
        Reflect.deleteProperty(store, songId);
    } else {
        store[songId] = { text, channel: candidate.channel, timed: candidate.timed, at: Date.now() };
    }
    await putCacheEntry(CACHE_KEY, prune(store, Date.now()));
};

export const clearLyricsCandidate = async (songId: string): Promise<void> => {
    if (!songId) return;
    const store = await readStore();
    if (!(songId in store)) return;
    Reflect.deleteProperty(store, songId);
    await putCacheEntry(CACHE_KEY, store);
};
