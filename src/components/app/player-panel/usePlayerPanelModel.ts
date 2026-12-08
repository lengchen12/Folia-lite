import { useMemo } from 'react';
import { useTranslation } from 'react-i18next';
import { useAppViewStore } from '../../../stores/useAppViewStore';
import { useAppChromeStore } from '../../../stores/useAppChromeStore';
import { useThemeSettingsStore } from '../../../stores/useThemeSettingsStore';
import { selectDisplayCoverUrl, selectDisplayLyrics, selectDisplayPlayerState, usePlaybackStore } from '../../../stores/usePlaybackStore';
import type { LocalSong, SongResult } from '../../../types';
import type { LocalLibraryCatalogSnapshot } from '../../../hooks/useLocalLibraryCatalog';
import type { CollectionNavigationOrigin } from '../../../stores/useCollectionNavigationStore';
import type { GridViewCollectionDescriptor } from '../home/gridViewCollectionAdapters';
import { createCopySongInfoSuccessHandler } from '../dialogs/createCopySongInfoSuccessHandler';
import { createPlayerPanelCollectionEntries } from './createPlayerPanelCollectionEntries';
import { buildPlayerPanelModel, type PlayerPanelDeps, type PlayerPanelViewModel } from './buildPlayerPanelModel';
import type { SongRating } from '../../../services/ratingNames';

// src/components/app/player-panel/usePlayerPanelModel.ts

/** What the ambient half still needs from App.tsx to be derived here rather than there. */
type PlayerPanelModelInputs = PlayerPanelDeps & {
    /** Liked state: only songs on disk can be liked, and the local library answers from disk. */
    isLocalSongLiked: (song: SongResult) => boolean;
    /** How many hearts the song is rated, or null. Same shelves as the wall's rating action. */
    localSongRating: (song: SongResult | null) => SongRating | null;
    /** Chrome flag computed by buildPlayerViewFlags; combined with the runtime hidden state here. */
    shouldHidePlayerRightPanelButton: boolean;
    localSongs: LocalSong[];
    localLibraryCatalog: LocalLibraryCatalogSnapshot;
    navigateToCollection: (
        collection: GridViewCollectionDescriptor,
        origin: CollectionNavigationOrigin,
    ) => void;
};

/**
 * The player panel model with its ambient values filled in here instead of in App.tsx.
 *
 * This is the block that made the "add one field, edit five places" problem concrete: it was 277
 * lines of App.tsx, ~140 of which were the four collection-entry closures now living in
 * createPlayerPanelCollectionEntries.ts.
 */
export const usePlayerPanelModel = ({
    isLocalSongLiked,
    localSongRating,
    shouldHidePlayerRightPanelButton,
    localSongs,
    localLibraryCatalog,
    navigateToCollection,
    ...deps
}: PlayerPanelModelInputs): PlayerPanelViewModel => {
    const { t } = useTranslation();
    const isPanelOpen = useAppViewStore(state => state.isPanelOpen);
    const isPlayerChromeHidden = useAppChromeStore(state => state.isPlayerChromeHidden);
    const isDaylight = useThemeSettingsStore(state => state.isDaylight);
    const currentSong = usePlaybackStore(state => state.currentSong);
    // Only the shown state is read: it is what the play button paints.
    const playerState = usePlaybackStore(selectDisplayPlayerState);
    const lyricTimelineOffsetMs = usePlaybackStore(state => state.lyricTimelineOffsetMs);
    const activePlaybackContext = usePlaybackStore(state => state.activePlaybackContext);
    const displayCoverUrl = usePlaybackStore(selectDisplayCoverUrl);
    const displayLyrics = usePlaybackStore(selectDisplayLyrics);

    // Recomputed every render, never memoised. `isLocalSongLiked` arrives through
    // useStableActionSurface, so its identity is permanent (see the warning in
    // useStableCallbacks.ts) and a memo keyed on it answers with the first render's value forever:
    // favouriting a local song left this heart dark while the bottom bar's inline copy updated.
    const isLiked = currentSong ? isLocalSongLiked(currentSong) : false;
    const songRating = currentSong ? localSongRating(currentSong) : null;

    const collectionEntries = useMemo(() => createPlayerPanelCollectionEntries({
        currentSong,
        displaySong: deps.currentSong,
        localSongs,
        localLibraryCatalog,
        navigateToCollection,
        t,
    }), [currentSong, deps.currentSong, localSongs, localLibraryCatalog, navigateToCollection, t]);

    const handleCopySongInfoSuccess = useMemo(() => createCopySongInfoSuccessHandler({ t }), [t]);

    return useMemo(() => buildPlayerPanelModel({
        ...deps,
        ...collectionEntries,
        isPanelOpen,
        coverUrl: displayCoverUrl,
        isLiked,
        songRating,
        hasLyrics: Boolean(displayLyrics),
        lyricTimelineOffsetMs,
        playerState,
        hideToggleButton: isPlayerChromeHidden || shouldHidePlayerRightPanelButton,
        activePlaybackContext,
        isDaylight,
        handleCopySongInfoSuccess,
        // Spread rather than `deps`: the caller passes an object literal, so depending on the object
        // would rebuild this every render. The key set is fixed by the call site.
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }), [
        ...Object.values(deps),
        collectionEntries,
        isPanelOpen,
        displayCoverUrl,
        isLiked,
        displayLyrics,
        currentSong,
        lyricTimelineOffsetMs,
        playerState,
        isPlayerChromeHidden,
        shouldHidePlayerRightPanelButton,
        activePlaybackContext,
        isDaylight,
        handleCopySongInfoSuccess,
    ]);
};
