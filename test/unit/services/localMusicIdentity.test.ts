import { describe, expect, it } from 'vitest';
import {
    FINGERPRINT_DURATION_TOLERANCE_MS,
    IDENTITY_DURATION_BUCKET_MS,
    carryPlayStats,
    claimMovedSongs,
    findOneWayUniqueFingerprintMatches,
    findUniqueFingerprintMatches,
    fingerprintOfSong,
    identityKeyOf,
    identityKeyOfSong,
    isSameFingerprint,
    normalizeIdentityText,
} from '@/services/localMusicIdentity';
import type { LocalSong } from '@/types';

const song = (overrides: Partial<LocalSong> = {}): LocalSong => ({
    id: 'local_1',
    fileName: '01 - Song.flac',
    filePath: 'Library/Album/01 - Song.flac',
    duration: 240_000,
    fileSize: 1,
    mimeType: 'audio/flac',
    addedAt: 0,
    title: 'Song',
    titleOrigin: 'import',
    importedMetadata: { title: 'Song', titleSource: 'embedded', artistNames: ['Artist'], albumName: 'Album' },
    ...overrides,
});

describe('normalizeIdentityText', () => {
    it('folds case, width and whitespace', () => {
        expect(normalizeIdentityText('  ＳＯＮＧ  ')).toBe('song');
        expect(normalizeIdentityText('Song   Name')).toBe('song name');
    });

    it('drops punctuation and symbols, which are rename habits rather than identity', () => {
        expect(normalizeIdentityText('Song (Remastered)')).toBe('song remastered');
        expect(normalizeIdentityText('Song - Remastered')).toBe('song remastered');
        expect(normalizeIdentityText('Song [Live]')).toBe('song live');
    });

    it('treats missing values as an empty string', () => {
        expect(normalizeIdentityText(null)).toBe('');
        expect(normalizeIdentityText(undefined)).toBe('');
    });
});

describe('identityKeyOf', () => {
    const base = { title: 'Song', artistNames: ['Artist'], albumName: 'Album', durationMs: 240_000 };

    it('gives the same key to the same song written differently', () => {
        expect(identityKeyOf({ ...base, title: 'SONG (Remastered)', durationMs: 241_000 }))
            .toBe(identityKeyOf({ ...base, title: 'Song  -  Remastered', durationMs: 240_000 }));
    });

    it('ignores the order of collaborating artists', () => {
        expect(identityKeyOf({ ...base, artistNames: ['A', 'B'] })).toBe(identityKeyOf({ ...base, artistNames: ['B', 'A'] }));
    });

    it('separates songs that differ in title, artist, album or length', () => {
        const key = identityKeyOf(base);
        expect(identityKeyOf({ ...base, title: 'Other' })).not.toBe(key);
        expect(identityKeyOf({ ...base, artistNames: ['Other'] })).not.toBe(key);
        expect(identityKeyOf({ ...base, albumName: 'Other' })).not.toBe(key);
        expect(identityKeyOf({ ...base, durationMs: 240_000 + IDENTITY_DURATION_BUCKET_MS * 2 })).not.toBe(key);
    });

    it('has no key without a title, so untitled rows can never claim each other', () => {
        expect(identityKeyOf({ ...base, title: '' })).toBeNull();
        expect(identityKeyOf({ ...base, title: '   ' })).toBeNull();
        expect(identityKeyOf({ ...base, title: null })).toBeNull();
    });

    it('reads a stored row through the imported metadata snapshot', () => {
        expect(identityKeyOfSong(song())).toBe(identityKeyOf(base));
        expect(identityKeyOfSong(song({ importedMetadata: { title: 'Song', titleSource: 'embedded', artistNames: [] } })))
            .toBe(identityKeyOf({ ...base, artistNames: [], albumName: undefined }));
    });
});

describe('claimMovedSongs', () => {
    const arrived = (id: string, identityKey: string | null) => ({ id, identityKey });
    const departed = (id: string, identityKey: string | null) => ({ id, identityKey });

    it('lets a moved file take over the row that disappeared', () => {
        const result = claimMovedSongs([arrived('new', 'k')], [departed('old', 'k')]);
        expect(Array.from(result.inherited.entries())).toEqual([['new', 'old']]);
        expect(result.orphanedIds).toEqual([]);
    });

    it('claims nothing when two arrivals share a key', () => {
        const result = claimMovedSongs([arrived('a', 'k'), arrived('b', 'k')], [departed('old', 'k')]);
        expect(result.inherited.size).toBe(0);
        expect(result.orphanedIds).toEqual(['old']);
    });

    it('claims nothing when two departures share a key', () => {
        const result = claimMovedSongs([arrived('new', 'k')], [departed('old1', 'k'), departed('old2', 'k')]);
        expect(result.inherited.size).toBe(0);
        expect(result.orphanedIds).toEqual(['old1', 'old2']);
    });

    it('leaves unrelated rows out of it', () => {
        const result = claimMovedSongs(
            [arrived('new', 'k'), arrived('other', 'x'), arrived('untitled', null)],
            [departed('old', 'k'), departed('gone', 'y')],
        );
        expect(Array.from(result.inherited.entries())).toEqual([['new', 'old']]);
        expect(result.orphanedIds).toEqual(['gone']);
    });

    it('does nothing when either side is empty', () => {
        expect(claimMovedSongs([], [departed('old', 'k')]).orphanedIds).toEqual(['old']);
        expect(claimMovedSongs([arrived('new', 'k')], []).inherited.size).toBe(0);
    });
});

describe('carryPlayStats', () => {
    it('copies the counters a moved file must keep', () => {
        const arrival = song({ id: 'new' });
        carryPlayStats(arrival, song({
            playCount: 12,
            completedCount: 9,
            skipCount: 3,
            totalHeardMs: 1_800_000,
            firstPlayedAt: 100,
            lastPlayedAt: 200,
        }));
        expect(arrival.playCount).toBe(12);
        expect(arrival.completedCount).toBe(9);
        expect(arrival.skipCount).toBe(3);
        expect(arrival.totalHeardMs).toBe(1_800_000);
        expect(arrival.firstPlayedAt).toBe(100);
        expect(arrival.lastPlayedAt).toBe(200);
    });

    it('leaves a field absent when the old row never had it', () => {
        const arrival = song({ id: 'new' });
        carryPlayStats(arrival, song({ playCount: 1 }));
        expect(arrival.playCount).toBe(1);
        expect('completedCount' in arrival).toBe(false);
        expect('lastPlayedAt' in arrival).toBe(false);
    });

    it('keeps the date the song first arrived', () => {
        const arrival = song({ id: 'new', addedAt: 1_790_000_000_000 });
        carryPlayStats(arrival, song({ addedAt: 1_700_000_000_000, playCount: 1 }));
        expect(arrival.addedAt).toBe(1_700_000_000_000);
    });

    it('leaves the arrival date alone when the old row has none stamped', () => {
        const arrival = song({ id: 'new', addedAt: 1_790_000_000_000 });
        carryPlayStats(arrival, song({ addedAt: 0, playCount: 1 }));
        expect(arrival.addedAt).toBe(1_790_000_000_000);
    });
});

describe('fingerprints', () => {
    it('reads the byte size and the length off a row', () => {
        expect(fingerprintOfSong({ fileSize: 41_102_271, duration: 245_000 })).toEqual({ size: 41_102_271, durationMs: 245_000 });
        expect(fingerprintOfSong({ fileSize: undefined as never, duration: undefined as never })).toEqual({ size: null, durationMs: null });
    });

    it('accepts a length drift inside the tolerance and nothing beyond it', () => {
        const base = { size: 1_000, durationMs: 240_000 };
        expect(isSameFingerprint(base, { size: 1_000, durationMs: 240_000 + FINGERPRINT_DURATION_TOLERANCE_MS })).toBe(true);
        expect(isSameFingerprint(base, { size: 1_000, durationMs: 240_000 + FINGERPRINT_DURATION_TOLERANCE_MS + 1 })).toBe(false);
        expect(isSameFingerprint(base, { size: 1_001, durationMs: 240_000 })).toBe(false);
    });

    it('refuses a size or a length that cannot identify anything', () => {
        expect(isSameFingerprint({ size: 0, durationMs: 240_000 }, { size: 0, durationMs: 240_000 })).toBe(false);
        expect(isSameFingerprint({ size: 1_000, durationMs: 0 }, { size: 1_000, durationMs: 0 })).toBe(false);
        expect(isSameFingerprint(null, { size: 1_000, durationMs: 240_000 })).toBe(false);
        expect(isSameFingerprint({ size: 1_000, durationMs: 240_000 }, undefined)).toBe(false);
    });
});

describe('findUniqueFingerprintMatches', () => {
    it('matches a one-to-one pair inside the duration tolerance', () => {
        const matches = findUniqueFingerprintMatches(
            [{ id: 'old', fingerprint: { size: 1_000, durationMs: 240_000 } }],
            [{ id: 'new', fingerprint: { size: 1_000, durationMs: 240_000 + FINGERPRINT_DURATION_TOLERANCE_MS } }],
        );

        expect(Array.from(matches.entries())).toEqual([['old', 'new']]);
    });

    it('does not guess when either side has more than one candidate', () => {
        expect(findUniqueFingerprintMatches(
            [
                { id: 'old1', fingerprint: { size: 1_000, durationMs: 240_000 } },
                { id: 'old2', fingerprint: { size: 1_000, durationMs: 240_100 } },
            ],
            [{ id: 'new', fingerprint: { size: 1_000, durationMs: 240_000 } }],
        ).size).toBe(0);
        expect(findUniqueFingerprintMatches(
            [{ id: 'old', fingerprint: { size: 1_000, durationMs: 240_000 } }],
            [
                { id: 'new1', fingerprint: { size: 1_000, durationMs: 240_000 } },
                { id: 'new2', fingerprint: { size: 1_000, durationMs: 240_050 } },
            ],
        ).size).toBe(0);
    });

    it('ignores unusable fingerprints and size or duration misses', () => {
        expect(findUniqueFingerprintMatches(
            [
                { id: 'no-print', fingerprint: null },
                { id: 'zero', fingerprint: { size: 0, durationMs: 240_000 } },
                { id: 'other-size', fingerprint: { size: 1_001, durationMs: 240_000 } },
                { id: 'far', fingerprint: { size: 1_000, durationMs: 240_000 + FINGERPRINT_DURATION_TOLERANCE_MS + 1 } },
            ],
            [{ id: 'new', fingerprint: { size: 1_000, durationMs: 240_000 } }],
        ).size).toBe(0);
    });
});

describe('findOneWayUniqueFingerprintMatches', () => {
    it('lets one present file claim several missing rows that each have a single candidate', () => {
        const matches = findOneWayUniqueFingerprintMatches(
            [
                { id: 'old1', fingerprint: { size: 1_000, durationMs: 240_000 } },
                { id: 'old2', fingerprint: { size: 1_000, durationMs: 240_150 } },
            ],
            [{ id: 'new', fingerprint: { size: 1_000, durationMs: 240_000 } }],
        );

        expect(Array.from(matches.entries())).toEqual([['old1', 'new'], ['old2', 'new']]);
    });

    it('still skips a missing row with more than one present candidate', () => {
        const matches = findOneWayUniqueFingerprintMatches(
            [
                { id: 'old', fingerprint: { size: 1_000, durationMs: 240_000 } },
                { id: 'other', fingerprint: { size: 1_000, durationMs: 240_000 } },
            ],
            [
                { id: 'new1', fingerprint: { size: 1_000, durationMs: 240_000 } },
                { id: 'new2', fingerprint: { size: 1_000, durationMs: 240_050 } },
            ],
        );

        expect(matches.size).toBe(0);
    });
});

describe('claimMovedSongs with fingerprints', () => {
    const row = (id: string, identityKey: string | null, size: number, durationMs: number) => ({
        id,
        identityKey,
        fingerprint: { size, durationMs },
    });

    it('takes the row over when the tags changed but the bytes did not', () => {
        // Same file, new title and album: the identity key is gone, the size and the length are not.
        const result = claimMovedSongs(
            [row('new', 'new title|artist|new album|120', 41_102_271, 240_050)],
            [row('old', 'old title|artist|old album|120', 41_102_271, 240_000)],
        );
        expect(Array.from(result.inherited.entries())).toEqual([['new', 'old']]);
        expect(Array.from(result.inheritedByFingerprint.entries())).toEqual([['new', 'old']]);
        expect(result.orphanedIds).toEqual([]);
    });

    it('lets the identity key win, and leaves the fingerprint-only candidate alone', () => {
        const result = claimMovedSongs(
            [row('new', 'k1', 1_000, 240_000)],
            [row('same-song', 'k1', 1_000, 240_000), row('lookalike', 'k9', 1_000, 240_000)],
        );
        expect(Array.from(result.inherited.entries())).toEqual([['new', 'same-song']]);
        expect(result.inheritedByFingerprint.size).toBe(0);
        expect(result.orphanedIds).toEqual(['lookalike']);
    });

    it('claims nothing when two departures are the same size and length', () => {
        const result = claimMovedSongs(
            [row('new', null, 1_000, 240_000)],
            [row('old1', null, 1_000, 240_000), row('old2', null, 1_000, 240_100)],
        );
        expect(result.inherited.size).toBe(0);
        expect(result.orphanedIds).toEqual(['old1', 'old2']);
    });

    it('claims nothing when two arrivals want the same departure', () => {
        const result = claimMovedSongs(
            [row('a', null, 1_000, 240_000), row('b', null, 1_000, 240_050)],
            [row('old', null, 1_000, 240_000)],
        );
        expect(result.inherited.size).toBe(0);
        expect(result.orphanedIds).toEqual(['old']);
    });

    it('needs the byte size to match exactly and the length to stay inside the tolerance', () => {
        expect(claimMovedSongs([row('new', null, 1_001, 240_000)], [row('old', null, 1_000, 240_000)]).inherited.size).toBe(0);
        expect(claimMovedSongs(
            [row('new', null, 1_000, 240_000 + FINGERPRINT_DURATION_TOLERANCE_MS + 1)],
            [row('old', null, 1_000, 240_000)],
        ).inherited.size).toBe(0);
        expect(claimMovedSongs(
            [row('new', null, 1_000, 240_000 + FINGERPRINT_DURATION_TOLERANCE_MS)],
            [row('old', null, 1_000, 240_000)],
        ).inherited.size).toBe(1);
    });

    it('skips rows without a usable fingerprint', () => {
        const result = claimMovedSongs(
            [{ id: 'new', identityKey: null, fingerprint: { size: 0, durationMs: 0 } }],
            [{ id: 'old', identityKey: null, fingerprint: null }],
        );
        expect(result.inherited.size).toBe(0);
        expect(result.orphanedIds).toEqual(['old']);
    });
});
