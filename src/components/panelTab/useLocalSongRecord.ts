import { useEffect, useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import type { LocalSong, UnifiedSong } from '../../types';
import { getLocalSongs } from '../../services/db';
import { isLocalPlaybackSong } from '../../utils/appPlaybackGuards';
import { usePlaybackStore } from '../../stores/usePlaybackStore';
import { detectLyricFileIssues } from '../../utils/lyrics/lyricFileIssues';

// src/components/panelTab/useLocalSongRecord.ts
// The panel's tabs that say something about the file behind the playing song read that record here:
// the params tab, the gain block on the controls tab and the lyric source block on the lyrics tab.
// Reading it once, in one place, keeps the three of them from disagreeing about which song is on.

export type LocalLyricSource = { key: 'local' | 'embedded'; label: string };

export type LocalSongRecord = {
    /** The playing song is on disk. */
    isLocal: boolean;
    /** The library record's id, null when the song is not local. */
    songId: string | null;
    /** The library record; null while it is being read or when the library does not have it. */
    data: LocalSong | null;
    /** A read for another song is in flight. */
    loading: boolean;
    lyricSources: ReadonlyArray<LocalLyricSource>;
    activeLyricSource: 'local' | 'embedded' | null;
    lyricFileIssues: ReadonlyArray<string>;
};

export const useLocalSongRecord = (currentSong: UnifiedSong): LocalSongRecord => {
    const { t } = useTranslation();
    const activeSource = usePlaybackStore(state => state.activeLocalLyricsSource);

    const [loaded, setLoaded] = useState<{ songId: string; data: LocalSong | null } | null>(null);
    const songId = currentSong.localRef?.songId ?? null;
    const isLocal = isLocalPlaybackSong(currentSong);
    const loading = Boolean(songId && loaded?.songId !== songId);
    // While another song's record is being read the previous one stays on screen, out of reach:
    // the panel is as tall as its tab, so an empty moment would fold it and open it again.
    const data = songId ? loaded?.data ?? null : null;

    useEffect(() => {
        let active = true;
        if (!songId) return;
        void getLocalSongs().then(songs => {
            if (active) setLoaded({ songId, data: songs.find(song => song.id === songId) ?? null });
        });
        return () => { active = false; };
    // Source changes keep the same song id, but the controller refreshes the current-song snapshot
    // after persisting them; re-read so this record does not keep the stale source flags.
    }, [songId, currentSong]);

    const lyricSources = useMemo<LocalLyricSource[]>(() => {
        if (!data) return [];
        const sources: LocalLyricSource[] = [];
        if (data.hasLocalLyrics) sources.push({ key: 'local', label: t('localMusic.statusLocal') });
        if (data.hasEmbeddedLyrics) sources.push({ key: 'embedded', label: t('localMusic.statusEmbedded') });
        if (sources.length === 0 && data.markedPureMusic) {
            // A song marked instrumental has no lyrics on purpose: its row says so. A lone entry is
            // shown as a name, not as a choice, so its key is never picked.
            sources.push({ key: 'local', label: t('localMusic.statusPureMusic') });
        }
        return sources;
    }, [data, t]);

    const lyricFileIssues = useMemo(
        () => detectLyricFileIssues(data?.localLyricsContent, data?.localLyricsFormat),
        [data?.localLyricsContent, data?.localLyricsFormat],
    );

    return {
        isLocal,
        songId,
        data,
        loading,
        lyricSources,
        activeLyricSource: activeSource === 'local' || activeSource === 'embedded' ? activeSource : null,
        lyricFileIssues,
    };
};

export default useLocalSongRecord;
