import { describe, expect, it } from 'vitest';
import type { SongResult } from '@/types';
import { isQueueSongPlayable, isRestoredSongPlayable } from '@/components/app/playback/playableSong';

// test/unit/playback/playableSong.test.ts
// The two "can this track be played" checks. Callers still reach for them by name, but with one
// source of audio they answer the same thing: a file on disk can be played, nothing else can.

const base = { id: '1', name: 'Song', artists: [], album: { id: '', name: '' }, durationMs: 1000 };
const localSong = { ...base, isLocal: true, localRef: { songId: 'local-1' }, sourceRef: { kind: 'local', mediaId: 'local-1' } } as unknown as SongResult;
const songWithoutSource = { ...base } as SongResult;
const rowOfAnotherBuild = { ...base, isNavidrome: true } as unknown as SongResult;

describe('the two checks', () => {
    it('passes a file on disk, and says the same thing twice', () => {
        expect(isQueueSongPlayable(localSong)).toBe(true);
        expect(isRestoredSongPlayable(localSong)).toBe(true);
    });

    it('fails a row that names no file', () => {
        expect(isQueueSongPlayable(songWithoutSource)).toBe(false);
        expect(isRestoredSongPlayable(songWithoutSource)).toBe(false);
    });

    it('fails a row from another build, whatever it says about itself', () => {
        expect(isQueueSongPlayable(rowOfAnotherBuild)).toBe(false);
        expect(isRestoredSongPlayable(rowOfAnotherBuild)).toBe(false);
    });
});
