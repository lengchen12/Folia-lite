import { describe, expect, it } from 'vitest';
import { localSongForHifiSong, resolveHifiAudioGain } from '@/services/hifi/hifiReplayGain';
import type { LocalSong } from '@/types';

// test/unit/hifi/hifiReplayGain.test.ts

const localSong = (overrides: Record<string, unknown> = {}) => ({
    id: 'song-1',
    replayGain: -4,
    replayGainTrackGain: -8,
    replayGainTrackPeak: 0.9,
    replayGainAlbumGain: -5,
    replayGainAlbumPeak: 0.8,
    ...overrides,
}) as unknown as LocalSong;

describe('HiFi ReplayGain fixed audio gain', () => {
    it('is off or absent when mode is off or there is no song', () => {
        expect(resolveHifiAudioGain(null, null, 'track')).toBeNull();
        expect(resolveHifiAudioGain(null, localSong(), 'off')).toBeNull();
    });

    it('uses track and album tags and falls back to album-to-track the same way as Web', () => {
        expect(resolveHifiAudioGain(null, localSong(), 'track')).toEqual({ enabled: true, gainDb: -8 });
        expect(resolveHifiAudioGain(null, localSong(), 'album')).toEqual({ enabled: true, gainDb: -5 });
        expect(resolveHifiAudioGain(null, localSong({ replayGainAlbumGain: undefined }), 'album'))
            .toEqual({ enabled: true, gainDb: -8 });
    });

    it('clamps to the main-process gain range and ignores non-finite tag values', () => {
        expect(resolveHifiAudioGain(null, localSong({ replayGainTrackGain: -200 }), 'track'))
            .toEqual({ enabled: true, gainDb: -60 });
        expect(resolveHifiAudioGain(null, localSong({ replayGainTrackGain: Number.NaN }), 'track'))
            .toEqual({ enabled: true, gainDb: 0 });
    });

    it('uses localSong metadata over the lightweight song snapshot and finds it by songId', () => {
        const songs = [localSong()];
        const song = { localRef: { songId: 'song-1' }, replayGain: { trackGain: -1 } };
        expect(localSongForHifiSong(song as never, songs)).toBe(songs[0]);
        expect(resolveHifiAudioGain(song as never, songs[0], 'track')).toEqual({ enabled: true, gainDb: -8 });
        expect(localSongForHifiSong({ localRef: { songId: 'missing' } } as never, songs)).toBeUndefined();
    });
});
