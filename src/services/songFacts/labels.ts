import type { SongResult } from '../../types';
import type { OnlineProviderId, ProviderSongMetadata } from '../../types/onlineMusic';
import { createProviderSongMetadata } from '../../utils/songMetadata';

// src/services/songFacts/labels.ts
//
// What a song says about itself, taken from what the library stored with it. No platform is asked:
// the normalization that used to happen at a platform boundary happens once here, in
// `createProviderSongMetadata`, so every consumer reads one shape.
//
// `providerId` arguments are kept in the signatures only so existing call sites keep their shape;
// they are ignored, because no platform is left to name a different answer.

const NO_METADATA: ProviderSongMetadata = {
    artists: [],
    album: { id: 0, name: '' },
    durationMs: 0,
    aliases: [],
    translatedNames: [],
};

export const getProviderSongMetadata = (
    song: SongResult | null | undefined,
    _providerId?: OnlineProviderId,
): ProviderSongMetadata => (song ? createProviderSongMetadata(song) : NO_METADATA);

export const getSongArtistLabel = (song: SongResult | null | undefined, _providerId?: OnlineProviderId): string => (
    song ? getProviderSongMetadata(song).artists.map(artist => artist.name).filter(Boolean).join(', ') : ''
);

export const getSongAlbumLabel = (song: SongResult | null | undefined, _providerId?: OnlineProviderId): string => (
    song ? getProviderSongMetadata(song).album.name || '' : ''
);

export const getSongDurationMs = (song: SongResult | null | undefined, _providerId?: OnlineProviderId): number => (
    song ? getProviderSongMetadata(song).durationMs : 0
);

export const getSongCoverUrl = (song: SongResult | null | undefined, _providerId?: OnlineProviderId): string | undefined => (
    song ? getProviderSongMetadata(song).coverUrl : undefined
);
