import type { LocalLyricsPriority, LocalSong } from '../../types';
import { getPlaybackSongKey } from '../../utils/appPlaybackGuards';
import { resolveLocalSongLyrics } from '../../utils/lyrics/localSongLyrics';
import { isPureMusicLyricText } from '../../utils/lyrics/pureMusic';
import { judgeLyricsForExport } from '../../utils/lyrics/exportableLyrics';
import { migrateLyricDataRenderHints } from '../../utils/lyrics/renderHints';
import { buildUnifiedLocalSong, getLocalSongId } from '../playbackAdapters';
import { applyUserAdjustments } from './applyUserAdjustments';
import { getLocalLyricExportPath, isMatchedPureMusic } from './collectLocalLyrics';
import {
    mapWithConcurrency,
    type ExportableLyric,
    type LyricCollectionResult,
    type LyricExportRunContext,
    type SkippedLyric,
} from './types';

// src/services/lyricExport/collectSelectedLyrics.ts
// Resolves the lyrics of exactly the songs selected in the batch export, using the same
// `resolveLocalSongLyrics` source choice as playback and the single-song export.

export type SelectedLyricOutcome =
    | { kind: 'entry'; entry: ExportableLyric }
    | { kind: 'skip'; skip: SkippedLyric };

/** Resolve one local song to an export entry (with user adjustments baked in) or a skip reason. */
export const collectSelectedLocalSong = async (
    song: LocalSong,
    priority: LocalLyricsPriority,
): Promise<SelectedLyricOutcome> => {
    const unified = buildUnifiedLocalSong({
        localSong: song,
        matchedSong: null,
        coverUrl: null,
        preferOnlineMetadata: false,
    });
    const songKey = getPlaybackSongKey(unified);
    const label = song.title || song.fileName || song.filePath;
    const resolved = await resolveLocalSongLyrics(song, priority);
    const lyrics = resolved.lyrics ? migrateLyricDataRenderHints(resolved.lyrics).value : null;
    if (!lyrics || !resolved.source) {
        return { kind: 'skip', skip: { songKey, label, reason: 'noLyrics' } };
    }
    const verdict = judgeLyricsForExport(
        lyrics,
        resolved.source === 'online'
            ? (text: string) => isMatchedPureMusic(song, text)
            : isPureMusicLyricText,
    );
    if (verdict !== 'export') {
        return { kind: 'skip', skip: { songKey, label, reason: verdict } };
    }
    const artist = unified.artists.map(entry => entry.name).filter(Boolean).join(', ');
    const entry: ExportableLyric = await applyUserAdjustments({
        songKey,
        lyrics,
        source: resolved.source,
        song: {
            key: songKey,
            title: unified.name || undefined,
            artist: artist || undefined,
            album: unified.album.name || undefined,
            durationMs: song.duration,
        },
        offsetKey: getLocalSongId(song),
        localSongId: song.id,
        localPath: getLocalLyricExportPath(song),
    });
    return { kind: 'entry', entry };
};

export const collectSelectedLyrics = async (
    songs: readonly LocalSong[],
    priority: LocalLyricsPriority,
    { signal, onProgress }: LyricExportRunContext = {},
): Promise<LyricCollectionResult> => {
    const result: LyricCollectionResult = { entries: [], skipped: [] };
    let done = 0;
    const outcomes = await mapWithConcurrency([...songs], 4, async (song) => {
        const outcome = await collectSelectedLocalSong(song, priority);
        done += 1;
        onProgress?.({ phase: 'collect', done, total: songs.length });
        return outcome;
    }, signal);
    for (const outcome of outcomes) {
        if (outcome.kind === 'entry') result.entries.push(outcome.entry);
        else result.skipped.push(outcome.skip);
    }
    return result;
};
