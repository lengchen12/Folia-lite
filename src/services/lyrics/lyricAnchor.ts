import { putCacheEntry, readCacheEntry } from '../repositories/cacheRepository';

// src/services/lyrics/lyricAnchor.ts
// Which line is the first one sung.
//
// A song with a 30-second intro breaks any alignment that assumes the lyrics begin at 0, and no model
// can tell the difference between the intro and a quiet verse. The listener can: they read the lyric
// sheet and point at the line where the singing starts. The aligner then works from that line's first
// character and never has to place a chorus over an instrumental intro.
//
// A line, not a moment: asking someone to scrub to a timestamp and copy milliseconds is a measurement
// task, and a wrong one leaves a number nobody can verify. A line is visible, and it survives an
// edit of the lyrics above it because the text is stored with it - `resolveAnchorLine` finds the line
// again where the draft has it now.
//
// Stored per song (not per draft): the lyrics can be replaced and re-aligned, but the same song's
// singing still starts at the same line of the same sheet. Index plus text, milliseconds nowhere.
export interface LyricAnchor {
    /** Where the line was when it was marked; a hint for `resolveAnchorLine`, not an identity. */
    lineIndex: number;
    /** The line's text then. This is the identity: text is what the listener pointed at. */
    text: string;
}

type StoredAnchor = Record<string, LyricAnchor & { at: number }>;

const CACHE_KEY = 'local_lyric_anchors_v2';
const MAX_SONGS = 200;
const MAX_AGE_MS = 180 * 24 * 60 * 60 * 1000;

const valid = (entry: unknown): entry is LyricAnchor =>
    typeof entry === 'object' && entry !== null
    && Number.isInteger((entry as LyricAnchor).lineIndex) && (entry as LyricAnchor).lineIndex >= 0
    && typeof (entry as LyricAnchor).text === 'string' && (entry as LyricAnchor).text.trim().length > 0;

const readStore = async (): Promise<StoredAnchor> => {
    const stored = await readCacheEntry<StoredAnchor>(CACHE_KEY);
    if (!stored || typeof stored !== 'object') return {};
    const now = Date.now();
    const fresh = Object.entries(stored)
        .filter(([, entry]) => valid(entry) && now - entry.at <= MAX_AGE_MS)
        .sort((a, b) => b[1].at - a[1].at)
        .slice(0, MAX_SONGS);
    return Object.fromEntries(fresh);
};

/** The marked start line, or null when the listener never marked one. */
export const readLyricAnchor = async (songId: string): Promise<LyricAnchor | null> => {
    if (!songId) return null;
    const store = await readStore();
    // 缓存里可能没有这一首的条目；索引访问在类型上恒有值，这里按「可能缺失」对待。
    const entry = store[songId] as StoredAnchor[string] | undefined;
    return entry ? { lineIndex: entry.lineIndex, text: entry.text } : null;
};

export const writeLyricAnchor = async (songId: string, anchor: LyricAnchor): Promise<void> => {
    if (!songId) return;
    if (!valid(anchor)) return;
    const store = await readStore();
    store[songId] = { lineIndex: anchor.lineIndex, text: anchor.text, at: Date.now() };
    await putCacheEntry(CACHE_KEY, store);
};

export const clearLyricAnchor = async (songId: string): Promise<void> => {
    if (!songId) return;
    const store = await readStore();
    if (!(songId in store)) return;
    Reflect.deleteProperty(store, songId);
    await putCacheEntry(CACHE_KEY, store);
};

/**
 * The line this anchor points at in `lines` as they are now, or null when the text is gone. An exact
 * text match first - the anchor's own index is only a hint, because inserting or deleting a line above
 * shifts every index below it. Among repeated lines (a chorus) the occurrence nearest the old index
 * wins, which is the one the listener marked in the same draft.
 */
export const resolveAnchorLine = (
    anchor: LyricAnchor | null,
    lines: ReadonlyArray<{ index: number; text: string }>,
): number | null => {
    if (!anchor) return null;
    const target = anchor.text.trim();
    if (!target) return null;
    const matches = lines.filter(line => line.text.trim() === target);
    if (matches.length === 0) return null;
    const nearest = matches.reduce((best, line) => (
        Math.abs(line.index - anchor.lineIndex) < Math.abs(best.index - anchor.lineIndex) ? line : best
    ));
    return nearest.index;
};
