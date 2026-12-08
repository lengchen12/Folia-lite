import type { LocalPlaylist } from '../../types';

// src/components/shared/playlistPickerModel.ts
// What the "add to playlist" picker shows, worked out without a DOM so the rules can be tested in
// the node suite: which playlists to list, in what order, whether the search box earns its place,
// whether a typed name can be used, and which shelf a song already stands on.

export interface PlaylistPickerRow {
    id: string;
    name: string;
    /** The songs of this playlist that are still in the library: the number under the name. */
    songCount: number;
    /** "Liked Songs" is a view over favourites, so it is listed last and marked. */
    isFavorite: boolean;
    /**
     * The rating a heart shelf stands for (1–5), or null for an ordinary playlist. A heart shelf is
     * a rating, not a place songs are filed into: clicking it sets the rating instead of adding.
     */
    hearts: number | null;
    /** The five rating shelves and the favourites shelf: listed above the playlists the user made. */
    isBuiltIn: boolean;
    /** Every song about to be added is already in this playlist: nothing left to add. */
    containsAll: boolean;
    /** At least one song about to be added is already here: the shelf is drawn as standing, not with a tick. */
    containsAny: boolean;
}

export interface PlaylistPickerSections {
    builtIn: PlaylistPickerRow[];
    user: PlaylistPickerRow[];
}

export interface PlaylistPickerRowsInput {
    playlists: readonly LocalPlaylist[];
    /** Ids of the songs the library still holds. */
    librarySongIds: ReadonlySet<string>;
    /** Ids of the songs about to be added. */
    pendingIds: readonly string[];
}

/** Below this many playlists the list is short enough to read at a glance, so the search box stays away. */
export const PLAYLIST_SEARCH_THRESHOLD = 8;

export const shouldShowPlaylistSearch = (rowCount: number): boolean => rowCount >= PLAYLIST_SEARCH_THRESHOLD;

const normalize = (text: string): string => text.trim().toLocaleLowerCase();

export const matchesPlaylistSearch = (name: string, query: string): boolean => {
    const needle = normalize(query);
    return needle === '' || normalize(name).includes(needle);
};

const heartsFromName = (name: string): number | null => {
    const match = /^\u2665+$/.exec(name.trim());
    return match ? match[0].length : null;
};

/** How many hearts a shelf claims, from any of the three ways the library can say it. */
export const heartsOfPlaylist = (playlist: Pick<LocalPlaylist, 'kind' | 'builtinStars' | 'name'>): number | null => {
    if (playlist.kind === 'favorite') return 5;
    if (typeof playlist.builtinStars === 'number' && playlist.builtinStars >= 1 && playlist.builtinStars <= 5) {
        return playlist.builtinStars;
    }
    return heartsFromName(playlist.name);
};

export const buildPlaylistPickerRows = ({
    playlists,
    librarySongIds,
    pendingIds,
}: PlaylistPickerRowsInput): PlaylistPickerRow[] => {
    const pending = pendingIds.filter(id => id !== '');
    const rows: PlaylistPickerRow[] = playlists.map(playlist => {
        const present = new Set(playlist.songIds);
        const hearts = heartsOfPlaylist(playlist);
        return {
            id: playlist.id,
            name: playlist.name,
            songCount: playlist.songIds.filter(id => librarySongIds.has(id)).length,
            isFavorite: playlist.isFavorite === true,
            hearts,
            isBuiltIn: hearts !== null,
            containsAll: pending.length > 0 && pending.every(id => present.has(id)),
            containsAny: pending.some(id => present.has(id)),
        };
    });
    // Built-in shelves first, highest rating on top; then the playlists the user made, by name.
    return rows.sort((left, right) => {
        if (left.isBuiltIn !== right.isBuiltIn) return left.isBuiltIn ? -1 : 1;
        if (left.hearts !== null && right.hearts !== null && left.hearts !== right.hearts) {
            return right.hearts - left.hearts;
        }
        return left.name.localeCompare(right.name);
    });
};

/** The picker draws the built-in shelves and the user's playlists under two headings. */
export const splitPlaylistPickerRows = (rows: readonly PlaylistPickerRow[]): PlaylistPickerSections => ({
    builtIn: rows.filter(row => row.isBuiltIn),
    user: rows.filter(row => !row.isBuiltIn),
});

export type PlaylistNameProblem = 'empty' | 'duplicate';

/** Why a typed playlist name cannot be used, or null when it can. */
export const playlistNameProblem = (name: string, existingNames: readonly string[]): PlaylistNameProblem | null => {
    const wanted = normalize(name);
    if (wanted === '') return 'empty';
    return existingNames.some(existing => normalize(existing) === wanted) ? 'duplicate' : null;
};
