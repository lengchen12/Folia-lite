import { useEffect, useState } from 'react';
import type { SearchMode } from '../../core/search/search.contract';
import {
    LYRICS_SEARCH_MAX_SONGS,
    LYRICS_SEARCH_MIN_QUERY_LENGTH,
    type LyricsTextMatch,
} from '../../search/lyricsSearch';
import {
    invalidateLyricsSearchInputs,
    loadLyricsSearchInputs,
    scanLyricsOffThread,
} from '../../search/lyricsSearchScanClient';
import { LOCAL_MUSIC_UPDATED_EVENT } from '../../../services/localMusicService';

// src/library/suites/bravais/useLyricsSearchMatches.ts
// The lyric half of a submitted search (M3-07): when the switch is on and the scope can use lyrics,
// read the library's lyric text (once), scan it off-thread and hand the matches to the search call.
//
// Nothing runs while the switch is off, and nothing runs per keystroke: this hook keys off the
// submitted query, the same moment the metadata search recomputes. A library change drops the cached
// text and asks again.

export type LyricsSearchMatches = {
    /** songId → what matched; null while the switch is off or the first scan is still running. */
    matches: ReadonlyMap<string, LyricsTextMatch> | null;
    scanned: number;
    matched: number;
    elapsedMs: number | null;
    running: boolean;
};

const IDLE: LyricsSearchMatches = { matches: null, scanned: 0, matched: 0, elapsedMs: null, running: false };

export type LyricsSearchQuery = {
    query: string;
    mode: SearchMode;
    lyrics: boolean;
};

const canUseLyrics = (query: LyricsSearchQuery | null): boolean => (
    query !== null
    && query.lyrics
    && (query.mode === 'all' || query.mode === 'track')
    && query.query.trim().length >= LYRICS_SEARCH_MIN_QUERY_LENGTH
);

export const useLyricsSearchMatches = (submitted: LyricsSearchQuery | null): LyricsSearchMatches => {
    const [state, setState] = useState<LyricsSearchMatches>(IDLE);
    const [libraryVersion, setLibraryVersion] = useState(0);

    useEffect(() => {
        const onLibraryChanged = () => {
            invalidateLyricsSearchInputs();
            setLibraryVersion(version => version + 1);
        };
        window.addEventListener(LOCAL_MUSIC_UPDATED_EVENT, onLibraryChanged);
        return () => window.removeEventListener(LOCAL_MUSIC_UPDATED_EVENT, onLibraryChanged);
    }, []);

    const enabled = canUseLyrics(submitted);
    const query = submitted?.query.trim() ?? '';
    const mode = submitted?.mode ?? 'all';

    useEffect(() => {
        if (!enabled) {
            setState(current => (current.matches === null && !current.running ? current : IDLE));
            return;
        }
        // 卸载后别再写词条状态：读的时候过一次函数调用，TS 不会把布尔收窄成字面量 false。
        const cancelled = { current: false };
        const isCancelled = () => cancelled.current;
        setState(current => ({ ...current, running: true }));
        const startedAt = performance.now();
        void (async () => {
            try {
                const inputs = await loadLyricsSearchInputs();
                if (isCancelled()) return;
                const scan = await scanLyricsOffThread(inputs, query, LYRICS_SEARCH_MAX_SONGS);
                if (isCancelled()) return;
                const matches = new Map<string, LyricsTextMatch>();
                for (const result of scan.results) {
                    matches.set(result.songId, {
                        hitCount: result.hitCount,
                        strongHitCount: result.strongHitCount,
                        lines: result.lines,
                    });
                }
                setState({
                    matches,
                    scanned: scan.scanned,
                    matched: scan.matched,
                    elapsedMs: Math.round((performance.now() - startedAt) * 10) / 10,
                    running: false,
                });
            } catch {
                if (!isCancelled()) setState({ ...IDLE });
            }
        })();
        return () => { cancelled.current = true; };
    }, [enabled, query, mode, libraryVersion]);

    return state;
};
