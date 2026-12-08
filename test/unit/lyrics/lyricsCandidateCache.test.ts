import { beforeEach, describe, expect, it, vi } from 'vitest';

// test/unit/lyrics/lyricsCandidateCache.test.ts
// The right-hand pane of step 1 is a half-finished thought, not a draft. It is kept per song so
// closing the panel does not throw the new words away, but it must not grow without bound and an
// empty pane has to be forgotten rather than stored as an empty string.

const putCacheEntry = vi.fn();
const readCacheEntry = vi.fn();

vi.mock('../../../src/services/repositories/cacheRepository', () => ({
    putCacheEntry: (...args: unknown[]) => putCacheEntry(...args),
    readCacheEntry: (...args: unknown[]) => readCacheEntry(...args),
}));

const {
    clearLyricsCandidate,
    readLyricsCandidate,
    writeLyricsCandidate,
    LYRICS_CANDIDATE_MAX_CHARS,
    LYRICS_CANDIDATE_MAX_SONGS,
} = await import('../../../src/services/lyrics/lyricsCandidateCache');

const lastStored = (): Record<string, { text: string; channel: string; timed: boolean; at: number }> => (
    putCacheEntry.mock.calls[putCacheEntry.mock.calls.length - 1][1] as Record<string, {
        text: string;
        channel: string;
        timed: boolean;
        at: number;
    }>
);

beforeEach(() => {
    putCacheEntry.mockReset();
    readCacheEntry.mockReset();
    putCacheEntry.mockResolvedValue(undefined);
    readCacheEntry.mockResolvedValue(null);
});

describe('lyricsCandidateCache', () => {
    it('stores and reads back the candidate of one song', async () => {
        await writeLyricsCandidate('song-1', { text: '一句\n两句', channel: 'lookup', timed: false });

        expect(readCacheEntry).toHaveBeenCalledWith('local_lyrics_text_candidates_v1');
        const stored = lastStored();
        expect(stored['song-1']).toMatchObject({ text: '一句\n两句', channel: 'lookup', timed: false });

        readCacheEntry.mockResolvedValue(stored);
        await expect(readLyricsCandidate('song-1')).resolves.toEqual({
            text: '一句\n两句',
            channel: 'lookup',
            timed: false,
        });
    });

    it('forgets a song when its pane is cleared instead of storing an empty string', async () => {
        readCacheEntry.mockResolvedValue({
            'song-1': { text: '一句', channel: 'manual', timed: false, at: Date.now() },
            'song-2': { text: '两句', channel: 'manual', timed: false, at: Date.now() },
        });

        await writeLyricsCandidate('song-1', { text: '   ', channel: 'manual', timed: false });

        const stored = lastStored();
        expect(stored['song-1']).toBeUndefined();
        expect(stored['song-2']).toBeDefined();
    });

    it('removes one song and leaves the others alone', async () => {
        readCacheEntry.mockResolvedValue({
            'song-1': { text: '一句', channel: 'manual', timed: false, at: Date.now() },
            'song-2': { text: '两句', channel: 'manual', timed: false, at: Date.now() },
        });

        await clearLyricsCandidate('song-1');

        const stored = lastStored();
        expect(Object.keys(stored)).toEqual(['song-2']);
    });

    it('keeps the newest songs and drops the oldest past the cap', async () => {
        const existing: Record<string, { text: string; channel: string; timed: boolean; at: number }> = {};
        for (let index = 0; index < LYRICS_CANDIDATE_MAX_SONGS; index += 1) {
            existing[`song-${index}`] = {
                text: `text-${index}`,
                channel: 'manual',
                timed: false,
                at: Date.now() - index * 1000,
            };
        }
        readCacheEntry.mockResolvedValue(existing);

        await writeLyricsCandidate('newest', { text: 'newest words', channel: 'manual', timed: false });

        const stored = lastStored();
        expect(Object.keys(stored)).toHaveLength(LYRICS_CANDIDATE_MAX_SONGS);
        expect(stored.newest).toBeDefined();
        expect(stored[`song-${LYRICS_CANDIDATE_MAX_SONGS - 1}`]).toBeUndefined();
    });

    it('truncates a candidate that goes past the size cap', async () => {
        const huge = 'x'.repeat(LYRICS_CANDIDATE_MAX_CHARS + 500);
        await writeLyricsCandidate('song-1', { text: huge, channel: 'manual', timed: false });
        expect(lastStored()['song-1'].text).toHaveLength(LYRICS_CANDIDATE_MAX_CHARS);
    });

    it('treats unwritable input as absent', async () => {
        await expect(readLyricsCandidate('')).resolves.toBeNull();
        await expect(writeLyricsCandidate('', { text: 'x', channel: 'manual', timed: false })).resolves.toBeUndefined();
        expect(putCacheEntry).not.toHaveBeenCalled();
    });
});
