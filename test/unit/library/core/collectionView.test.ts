import { describe, expect, it } from 'vitest';
import type { SongResult } from '@/types';
import {
    derivePlayableTracks,
    resolveContextTracks,
    resolveTrackClickQueue,
} from '@/library/core/collection/collectionView';

const song = (id: number): SongResult => ({ id, name: `Song ${id}`, artists: [], album: { id: 0, name: '' }, duration: 1000 } as unknown as SongResult);

const tracks = [song(1), song(2), song(3)];
const unavailable = new Set<SongResult>([tracks[1]]);
const isUnavailable = (track: SongResult) => unavailable.has(track);

describe('resolveTrackClickQueue', () => {
    it('queues the whole collection when a song is clicked under a filter, unless asked for the filtered songs only', () => {
        const playable = derivePlayableTracks(tracks, isUnavailable);
        const filtered = resolveContextTracks([tracks[2]], playable, isUnavailable);
        expect(resolveTrackClickQueue(playable, filtered, false)).toBe(playable);
        expect(resolveTrackClickQueue(playable, filtered, true)).toBe(filtered);
        // 没有筛选时两边是同一批歌，开关不改变什么。
        const unfiltered = resolveContextTracks(null, playable, isUnavailable);
        expect(resolveTrackClickQueue(playable, unfiltered, true)).toBe(playable);
    });
});
