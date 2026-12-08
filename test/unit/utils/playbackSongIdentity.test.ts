import { describe, expect, it } from 'vitest';
import type { SongResult } from '@/types';
import { getPlaybackSongKey, hasMixedPlaybackSources, replacePlaybackSongInQueue, replacePlaybackSongWhereQueued, samePlaybackKeySequence } from '@/utils/appPlaybackGuards';

// test/unit/utils/playbackSongIdentity.test.ts

const neteaseSong = (id: number, name = 'NetEase'): SongResult => ({
    id,
    name,
    artists: [],
    album: { id: 1, name: 'Album' },
    durationMs: 1000,
    sourceRef: { kind: 'local', mediaId: String(id) },
});


const localSong = (songId: string, id = -1, name = 'Local'): SongResult => ({
    ...neteaseSong(id, name),
    isLocal: true,
    localRef: { songId },
    sourceRef: { kind: 'local', mediaId: songId },
} as SongResult);

const navidromeSong = (songId: string, id = -1, name = 'Navidrome'): SongResult => ({
    ...neteaseSong(id, name),
    isNavidrome: true,
    navidromeData: {
        id: songId,
        streamUrl: `https://example.com/${songId}`,
        albumId: 'album-1',
        artistId: 'artist-1',
        path: `${songId}.flac`,
        suffix: 'flac',
    },
    sourceRef: { kind: 'local', mediaId: songId },
} as SongResult);

describe('playback song identity', () => {
    it('replaces the loaded song and leaves the queue’s other songs in place', () => {
        const local = localSong('local-1', -1, 'Before');
        const queue = [neteaseSong(1), local, navidromeSong('navi-1')];
        const replacement = localSong('local-1', -99, 'After');

        const nextQueue = replacePlaybackSongInQueue(queue, replacement);

        expect(nextQueue.map(getPlaybackSongKey)).toEqual([
            'local:1',
            'local:local-1',
            'local:navi-1',
        ]);
        expect(nextQueue[1].name).toBe('After');
        // 离线版只有一种来源，所以「混来源」这一维恒为假。
        expect(hasMixedPlaybackSources(nextQueue)).toBe(false);
    });
});

// The two that a whole-queue write (a mod's replaceQueue) leans on: a refresh of an entry that does not put
// the song back, and "the same queue" read by keys rather than by array.
describe('queue entries by playback key', () => {
    it('replaces every entry with the key of the song and leaves the others', () => {
        const twice = localSong('local-1', -1, 'Before');
        const queue = [twice, neteaseSong(1), { ...twice }];
        const replacement = localSong('local-1', -99, 'After');

        const nextQueue = replacePlaybackSongWhereQueued(queue, replacement);

        expect(nextQueue).not.toBe(queue);
        expect(nextQueue?.[0]).toBe(replacement);
        expect(nextQueue?.[1]).toBe(queue[1]);
        expect(nextQueue?.[2]).toBe(replacement);
    });

    it('answers null for a song the queue does not hold, and puts nothing in front', () => {
        const queue = [neteaseSong(1), neteaseSong(2)];

        expect(replacePlaybackSongWhereQueued(queue, neteaseSong(3))).toBeNull();
        expect(replacePlaybackSongWhereQueued([], neteaseSong(3))).toBeNull();
        expect(queue.map(getPlaybackSongKey)).toEqual(['local:1', 'local:2']);
    });

    it('tells the same songs in the same order, whatever the arrays', () => {
        const queue = [neteaseSong(1), localSong('local-1'), navidromeSong('navi-1')];

        expect(samePlaybackKeySequence(queue, queue)).toBe(true);
        // An equal copy: new array, new entry objects, the same keys.
        expect(samePlaybackKeySequence(queue, queue.map(song => ({ ...song, name: `${song.name} (copy)` })))).toBe(true);
        expect(samePlaybackKeySequence(queue, queue.slice(0, 2))).toBe(false);
        expect(samePlaybackKeySequence(queue, [queue[1], queue[0], queue[2]])).toBe(false);
        expect(samePlaybackKeySequence([], [])).toBe(true);
    });
});
