import type { LocalSong } from '../types';

// src/types/localDiscover.ts
// The smart playlist page speaks in sections of local songs. The UI paints them through the same
// wall the queue uses; the service layer decides what each section holds.
//
// The page used to ask one of three questions (随机 / 熟悉 / 陌生). It now offers named smart
// playlists instead: each playlist is a reading order of sections, and the sections themselves are
// the blocks that were already there. Switching playlists changes which blocks the page shows, not
// how a block looks.

/** A named smart playlist: what the page's dropdown switches between. */
export type SmartPlaylistId =
    | 'familiar'
    | 'stranger'
    | 'loved'
    | 'unfinished'
    | 'new'
    | 'albums'
    | 'today';

/** Every block any playlist can show; the ids double as the wall's section keys. */
export type DiscoverSectionId =
    // 今日混合 (the original page, M3-06a)
    | 'discover-new-arrivals'
    | 'discover-album'
    | 'discover-unfinished'
    // 熟悉的 (M3-06b)
    | 'discover-familiar-recent'
    | 'discover-familiar-past'
    | 'discover-familiar-album'
    | 'discover-familiar-artist'
    // 陌生的 (M3-06b)
    | 'discover-stranger-never'
    | 'discover-stranger-stale'
    | 'discover-stranger-album'
    | 'discover-stranger-new'
    // 最喜爱的 (the taste model's own ranking)
    | 'discover-loved'
    // 今日推荐: one block of twenty songs, drawn five ways
    | 'discover-today';

/** Heading keys live under `home.*`; the album blocks add their album name through `titleValues`. */
export type DiscoverSectionTitleKey =
    | 'home.discoverNew'
    | 'home.discoverAlbum'
    | 'home.discoverAlbumNoName'
    | 'home.discoverUnfinished'
    | 'home.discoverFamiliarRecent'
    | 'home.discoverFamiliarPast'
    | 'home.discoverFamiliarAlbum'
    | 'home.discoverFamiliarAlbumNoName'
    | 'home.discoverFamiliarArtist'
    | 'home.discoverStrangerNever'
    | 'home.discoverStrangerStale'
    | 'home.discoverStrangerAlbum'
    | 'home.discoverStrangerAlbumNoName'
    | 'home.discoverStrangerNew'
    | 'home.discoverLoved'
    | 'home.discoverToday';

/**
 * One block of the smart playlist page.
 *
 * Data crosses from `src/services/discover/` (pure draw + database read) to the lattice hook as
 * this type; only the UI decides how to paint a block.
 */
export type DiscoverSection = {
    id: DiscoverSectionId;
    titleKey: DiscoverSectionTitleKey;
    /** Interpolation values for `titleKey`; only the album headings carry any. */
    titleValues?: Record<string, string>;
    songs: LocalSong[];
};
