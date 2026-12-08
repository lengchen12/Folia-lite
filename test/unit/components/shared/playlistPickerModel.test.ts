import { describe, it, expect } from 'vitest';
import {
    PLAYLIST_SEARCH_THRESHOLD,
    buildPlaylistPickerRows,
    heartsOfPlaylist,
    matchesPlaylistSearch,
    playlistNameProblem,
    shouldShowPlaylistSearch,
    splitPlaylistPickerRows,
} from '../../../../src/components/shared/playlistPickerModel';
import type { LocalPlaylist } from '../../../../src/types';

// test/unit/components/shared/playlistPickerModel.test.ts
// The picker's rules, without a DOM: what each row counts, which playlist is listed where, when the
// search box appears, and which typed names are refused.

const playlist = (id: string, name: string, songIds: string[], isFavorite = false): LocalPlaylist => ({
    id,
    name,
    songIds,
    createdAt: 0,
    updatedAt: 0,
    kind: isFavorite ? 'favorite' : 'manual',
    ...(isFavorite ? { isFavorite: true } : {}),
});

/** A rating shelf: hearts come from `builtinStars`, except the favourites shelf which is five. */
const shelf = (id: string, hearts: number, songIds: string[] = []): LocalPlaylist => ({
    id,
    name: '\u2665'.repeat(hearts),
    songIds,
    createdAt: 0,
    updatedAt: 0,
    kind: hearts === 5 ? 'favorite' : 'manual',
    builtin: true,
    builtinStars: hearts,
    ...(hearts === 5 ? { isFavorite: true } : {}),
});

describe('playlist picker rows', () => {
    it('counts only the songs the library still holds', () => {
        const rows = buildPlaylistPickerRows({
            playlists: [playlist('pl-1', 'Driving', ['s1', 's2', 'gone'])],
            librarySongIds: new Set(['s1', 's2']),
            pendingIds: ['s1'],
        });

        expect(rows[0].songCount).toBe(2);
    });

    it('says a playlist already holds every song about to be added', () => {
        const rows = buildPlaylistPickerRows({
            playlists: [playlist('pl-1', 'Driving', ['s1', 's2']), playlist('pl-2', 'Focus', ['s1'])],
            librarySongIds: new Set(['s1', 's2']),
            pendingIds: ['s1', 's2'],
        });

        expect(rows.find(row => row.id === 'pl-1')?.containsAll).toBe(true);
        expect(rows.find(row => row.id === 'pl-2')?.containsAll).toBe(false);
    });

    it('does not say a playlist holds them when nothing was picked', () => {
        const rows = buildPlaylistPickerRows({
            playlists: [playlist('pl-1', 'Empty', [])],
            librarySongIds: new Set(['s1']),
            pendingIds: [],
        });

        expect(rows[0].containsAll).toBe(false);
    });

    it('puts the built-in shelves first, highest rating on top, then the named playlists', () => {
        const rows = buildPlaylistPickerRows({
            playlists: [
                playlist('fav', 'Liked Songs', ['s1'], true),
                playlist('pl-b', 'Zebra', []),
                playlist('pl-a', 'Alpha', []),
                shelf('shelf-2', 2),
                shelf('shelf-4', 4),
            ],
            librarySongIds: new Set(['s1']),
            pendingIds: ['s1'],
        });

        expect(rows.map(row => row.id)).toEqual(['fav', 'shelf-4', 'shelf-2', 'pl-a', 'pl-b']);
        expect(rows[0].isFavorite).toBe(true);
    });

    it('reads the rating from the shelf itself, so the picker can rate instead of add', () => {
        expect(heartsOfPlaylist(playlist('fav', 'Liked Songs', [], true))).toBe(5);
        expect(heartsOfPlaylist(shelf('shelf-3', 3))).toBe(3);
        expect(heartsOfPlaylist({ kind: 'manual', name: '\u2665\u2665' })).toBe(2);
        expect(heartsOfPlaylist(playlist('pl', 'Driving', []))).toBeNull();
    });

    it('marks the shelf a song already stands on, without waiting for every song', () => {
        const rows = buildPlaylistPickerRows({
            playlists: [playlist('pl-1', 'Driving', ['s1']), playlist('pl-2', 'Focus', [])],
            librarySongIds: new Set(['s1', 's2']),
            pendingIds: ['s1', 's2'],
        });

        expect(rows[0].containsAny).toBe(true);
        expect(rows[0].containsAll).toBe(false);
    });

    it('splits the rows into the built-in shelves and the playlists the user made', () => {
        const rows = buildPlaylistPickerRows({
            playlists: [shelf('shelf-5', 5), playlist('pl', 'Driving', [])],
            librarySongIds: new Set(),
            pendingIds: ['s1'],
        });
        const sections = splitPlaylistPickerRows(rows);

        expect(sections.builtIn.map(row => row.id)).toEqual(['shelf-5']);
        expect(sections.user.map(row => row.id)).toEqual(['pl']);
    });

    it('leaves an empty library with no rows to show', () => {
        expect(buildPlaylistPickerRows({ playlists: [], librarySongIds: new Set(), pendingIds: ['s1'] })).toEqual([]);
    });
});

describe('playlist picker search', () => {
    it('waits for eight playlists before offering the box', () => {
        expect(PLAYLIST_SEARCH_THRESHOLD).toBe(8);
        expect(shouldShowPlaylistSearch(7)).toBe(false);
        expect(shouldShowPlaylistSearch(8)).toBe(true);
    });

    it('matches on a part of the name, ignoring case and surrounding space', () => {
        expect(matchesPlaylistSearch('Late Night Drive', 'night')).toBe(true);
        expect(matchesPlaylistSearch('Late Night Drive', '  DRIVE ')).toBe(true);
        expect(matchesPlaylistSearch('Late Night Drive', 'morning')).toBe(false);
    });

    it('shows everything while the query is empty', () => {
        expect(matchesPlaylistSearch('Anything', '   ')).toBe(true);
    });
});

describe('new playlist names', () => {
    it('refuses a name that is only spaces', () => {
        expect(playlistNameProblem('   ', ['Driving'])).toBe('empty');
    });

    it('refuses a name an existing playlist already uses, whatever its case', () => {
        expect(playlistNameProblem('driving', ['Driving', 'Focus'])).toBe('duplicate');
        expect(playlistNameProblem('  DRIVING  ', ['Driving'])).toBe('duplicate');
    });

    it('accepts a name of its own', () => {
        expect(playlistNameProblem('Rainy Sunday', ['Driving', 'Focus'])).toBeNull();
    });
});
