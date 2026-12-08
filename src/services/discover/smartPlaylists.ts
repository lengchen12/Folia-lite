import type { DiscoverSectionId, SmartPlaylistId } from '../../types/localDiscover';

// src/services/discover/smartPlaylists.ts
// What the page's dropdown lists: each smart playlist is a reading order of blocks.
//
// The blocks are the ones that were already there (M3-06a's random page, M3-06b's familiar and
// stranger pages, plus the taste model's own ranking). A playlist says which of them belong
// together; it does not decide how a block is drawn or what it holds.
//
// Every playlist is one question, so the page reads as "show me my familiar songs" rather
// than "show me a bit of everything". 今日混合 used to be the exception: a seeded batch
// followed by the blocks about what was left lying around. That batch is what 今日推荐
// does now, and its other three blocks already live in 新入库 / 专辑 / 未完成, so it
// retired instead of migrating.

export type SmartPlaylist = {
    id: SmartPlaylistId;
    /** The dropdown's word for it, under `home.*`. */
    titleKey: `home.${string}`;
    /** The line under the name in the dropdown, under `home.*`. */
    hintKey: `home.${string}`;
    /** What the page says when the playlist drew nothing, under `home.*`. */
    emptyKey: `home.${string}`;
    /** How the playlist is drawn, in the text slot of its first block's heading card. */
    noteKey: `home.${string}`;
    sectionIds: readonly DiscoverSectionId[];
};

export const SMART_PLAYLISTS: readonly SmartPlaylist[] = [
    {
        id: 'today',
        titleKey: 'home.smartToday',
        hintKey: 'home.smartTodayHint',
        emptyKey: 'home.smartTodayEmpty',
        noteKey: 'home.smartTodayNote',
        // One block of twenty: the five shares are how it is drawn, not how it is shown.
        sectionIds: ['discover-today'],
    },
    {
        id: 'familiar',
        titleKey: 'home.smartFamiliar',
        hintKey: 'home.smartFamiliarHint',
        emptyKey: 'home.discoverFamiliarEmpty',
        noteKey: 'home.smartFamiliarNote',
        sectionIds: [
            'discover-familiar-recent',
            'discover-familiar-past',
            'discover-familiar-album',
            'discover-familiar-artist',
        ],
    },
    {
        id: 'stranger',
        titleKey: 'home.smartStranger',
        hintKey: 'home.smartStrangerHint',
        emptyKey: 'home.discoverStrangerEmpty',
        noteKey: 'home.smartStrangerNote',
        sectionIds: [
            'discover-stranger-never',
            'discover-stranger-stale',
            'discover-stranger-album',
            'discover-stranger-new',
        ],
    },
    {
        id: 'loved',
        titleKey: 'home.smartLoved',
        hintKey: 'home.smartLovedHint',
        emptyKey: 'home.smartLovedEmpty',
        noteKey: 'home.smartLovedNote',
        sectionIds: ['discover-loved'],
    },
    {
        id: 'unfinished',
        titleKey: 'home.smartUnfinished',
        hintKey: 'home.smartUnfinishedHint',
        emptyKey: 'home.smartUnfinishedEmpty',
        noteKey: 'home.smartUnfinishedNote',
        sectionIds: ['discover-unfinished'],
    },
    {
        id: 'new',
        titleKey: 'home.smartNew',
        hintKey: 'home.smartNewHint',
        emptyKey: 'home.smartNewEmpty',
        noteKey: 'home.smartNewNote',
        sectionIds: ['discover-new-arrivals', 'discover-stranger-new'],
    },
    {
        id: 'albums',
        titleKey: 'home.smartAlbums',
        hintKey: 'home.smartAlbumsHint',
        emptyKey: 'home.smartAlbumsEmpty',
        noteKey: 'home.smartAlbumsNote',
        sectionIds: ['discover-album', 'discover-familiar-album', 'discover-stranger-album'],
    },
];

/**
 * Where the page opens when the reader has not said otherwise: 最喜爱的. It is the one playlist that
 * answers "what should I put on" without asking a second question, so it is the better front page
 * than the mix (which is a tour of the library rather than a list of songs you would choose).
 */
export const DEFAULT_SMART_PLAYLIST_ID: SmartPlaylistId = 'loved';

export const SMART_PLAYLIST_IDS: readonly SmartPlaylistId[] = SMART_PLAYLISTS.map(playlist => playlist.id);

export const isSmartPlaylistId = (value: unknown): value is SmartPlaylistId => (
    typeof value === 'string' && (SMART_PLAYLIST_IDS as readonly string[]).includes(value)
);

/** The playlist behind an id; an unknown id reads as the default playlist rather than an empty page. */
export const smartPlaylistOf = (id: SmartPlaylistId): SmartPlaylist => (
    SMART_PLAYLISTS.find(playlist => playlist.id === id)
    ?? SMART_PLAYLISTS.find(playlist => playlist.id === DEFAULT_SMART_PLAYLIST_ID)
    ?? SMART_PLAYLISTS[0]
);
