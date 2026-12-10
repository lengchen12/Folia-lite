import { describe, expect, it } from 'vitest';
import { clearLocalSongMissingState, filterAvailableLocalSongs, isLocalSongAvailable, isLocalSongMissing, markLocalSongMissing } from '../../../src/services/localSongAvailability';
import type { LocalSong } from '../../../src/types';

// src/services/localSongAvailability.ts — the one switch that decides whether a library row is still
// shown. A missing row keeps every byte of its data; only its visibility changes.
const song = (id: string, fields: Partial<LocalSong> = {}): LocalSong => ({
    id,
    filePath: `C:/Music/${id}.flac`,
    fileName: `${id}.flac`,
    title: id,
    addedAt: 1,
    ...fields,
} as LocalSong);

describe('localSongAvailability', () => {
    it('treats a row without the field as present, so old libraries need no migration', () => {
        const row = song('a');
        expect(isLocalSongMissing(row)).toBe(false);
        expect(isLocalSongAvailable(row)).toBe(true);
        expect(filterAvailableLocalSongs([row, song('b', { availability: 'missing' })])).toHaveLength(1);
    });

    it('marks a row missing without touching the rest of the record', () => {
        const row = song('a', { title: 'Real title', playCount: 9 } as Partial<LocalSong>);
        const missing = markLocalSongMissing(row, { hiddenByUser: false, now: 123 });
        expect(missing.availability).toBe('missing');
        expect(missing.missingDetectedAt).toBe(123);
        expect(missing.hiddenByUser).toBeUndefined();
        expect(missing.title).toBe('Real title');
        expect((missing as LocalSong & { playCount?: number }).playCount).toBe(9);
    });

    it('marks a hide separately from a scanner-reported absence', () => {
        expect(markLocalSongMissing(song('a'), { hiddenByUser: true, now: 5 }).hiddenByUser).toBe(true);
    });

    it('clears all three fields in place on the way back', () => {
        const row = song('a', { availability: 'missing', missingDetectedAt: 9, hiddenByUser: true } as Partial<LocalSong>);
        clearLocalSongMissingState(row);
        expect(row.availability).toBeUndefined();
        expect(row.missingDetectedAt).toBeUndefined();
        expect(row.hiddenByUser).toBeUndefined();
        expect(row.title).toBe('a');
    });
});
