import { useMemo } from 'react';
import { useTranslation } from 'react-i18next';
import type { SongResult } from '../../../types';
import type { OmniExploreSection } from '../../../types/onlineMusic';
import { buildExploreTiles, markPlayingTile, sectionsOfTiles } from './exploreWall';
import type { WallSection } from './wallLayout';
import type { LatticeTile } from './latticeModel';

// src/components/app/lattice/useExploreWall.ts
// What a wall of entries shows: the sections the caller hands in (useDiscoverWall.ts for the smart
// playlist page), each read from the local play history. The offline build has no provider pages
// and no feed store, so there is nothing to read further; a caller may still hand in its own
// "another one" action (the smart playlist page's 换一批).
// The wall renders from this when what it is handed changes, never for a camera move.

const NO_SECTIONS: OmniExploreSection[] = [];
const NO_REFRESH = (): void => undefined;
const NO_OWN_IDS: ReadonlySet<string> = new Set();
const NO_NOTES: ReadonlyMap<string, string> = new Map();
const NO_TOTALS: ReadonlyMap<string, number> = new Map();

export type ExploreWall = {
    tiles: LatticeTile[];
    /** The sections those tiles stand in, by which the wall is laid out. The same list for as long as the wall has the same entries. */
    sections: WallSection[];
    /** The page's own refresh: there are no provider pages left to refresh, only a caller's action. */
    refresh: () => void;
    isRefreshing: boolean;
    canRefresh: boolean;
    /** What a wall without tiles says, as an i18n key; null while the entries are being read. */
    emptyText: string | null;
};

export const useExploreWall = ({
    isOn,
    currentSong,
    ownSections = NO_SECTIONS,
    ownSectionIds = NO_OWN_IDS,
    ownNotes = NO_NOTES,
    ownTotals = NO_TOTALS,
    refresh,
    canRefresh = false,
    emptyTextKey = 'home.exploreEmpty',
}: {
    /** False on the queue wall, which takes nothing from here. */
    isOn: boolean;
    currentSong: SongResult | null;
    /** Kept for the caller's shape: the offline build has one library and no providers. */
    providerId?: string;
    accountId?: string;
    pageKey?: string | null;
    /** The sections to stand as the wall's entries. */
    ownSections?: OmniExploreSection[];
    /** Which section ids hand out section-scoped ids (the wall's convention for its own entries). */
    ownSectionIds?: ReadonlySet<string>;
    /** What each section says in the text slot of its heading card, by section key. */
    ownNotes?: ReadonlyMap<string, string>;
    /** How many entries each section really has, when its block repeats some to fill it. */
    ownTotals?: ReadonlyMap<string, number>;
    /** The caller's "another one" action; a wall without one has no refresh. */
    refresh?: () => void;
    canRefresh?: boolean;
    /** What the wall says when the caller handed in no entries. */
    emptyTextKey?: string;
}): ExploreWall => {
    const { t } = useTranslation();
    const own = isOn ? ownSections : NO_SECTIONS;
    const entries = useMemo(() => buildExploreTiles(own, t, isOn ? ownSectionIds : NO_OWN_IDS), [own, t, isOn, ownSectionIds]);
    // In two steps: a song change marks another tile and leaves the rest as they are.
    const tiles = useMemo(() => markPlayingTile(entries, currentSong), [entries, currentSong]);
    // Of the entries and not of `tiles`: a song change is no reason to lay the wall out anew.
    const wallSections = useMemo(
        () => sectionsOfTiles(entries, ownNotes, ownTotals),
        [entries, ownNotes, ownTotals],
    );

    return {
        tiles,
        sections: wallSections,
        refresh: refresh ?? NO_REFRESH,
        isRefreshing: false,
        canRefresh,
        emptyText: own.length === 0 ? emptyTextKey : null,
    };
};
