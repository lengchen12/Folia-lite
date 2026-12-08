import type { LocalPlaylistUnresolvedEntry, LocalSong } from '../../types';
import type { LibraryHomePlaylistImportReport } from '../../library/core/home/homeModel.contract';
import type { LocalPlaylistImportResult } from '../localPlaylistFileService';

// src/services/playlists/playlistImportReport.ts
// Turns the import result into the display-ready rows the report panel draws. Pure: no React, no Dexie.
// The panel only needs "what to show" and "which song id a candidate is"; turning ids into names here
// keeps the dialog free of the library and the core contract free of LocalSong.

const fileNameOf = (path: string): string => {
    const normalized = path.replace(/\\/g, '/');
    return normalized.split('/').pop() || path;
};

/** "艺术家 - 标题 · 文件名"; a missing half falls back to the other, then to the file name alone. */
export const describePlaylistUnresolvedEntry = (
    entry: Pick<LocalPlaylistUnresolvedEntry, 'path' | 'artist' | 'title'>,
): string => {
    const display = [entry.artist, entry.title].filter((part): part is string => Boolean(part)).join(' - ');
    const fileName = fileNameOf(entry.path);
    return display ? `${display} · ${fileName}` : fileName;
};

const describeCandidateSong = (song: LocalSong): string => {
    const artists = song.importedMetadata.artistNames.filter(Boolean);
    return artists.length > 0 ? `${song.title} · ${artists.join(', ')}` : song.title;
};

/**
 * Build the four-group report + the rows the panel lists. Candidate groups arrive in file order and
 * line up one-to-one with the unresolved rows that carry candidate ids, so a single cursor walks both.
 */
export const buildPlaylistImportReport = (
    result: LocalPlaylistImportResult,
    localSongs: readonly LocalSong[],
): LibraryHomePlaylistImportReport => {
    const songsById = new Map(localSongs.map(song => [song.id, song]));
    let candidateGroupIndex = 0;
    const rows = result.unresolved.map(entry => {
        const carriesCandidates = (entry.candidates?.length ?? 0) > 0;
        const group = carriesCandidates ? result.candidates[candidateGroupIndex++] ?? [] : [];
        return {
            path: entry.path,
            label: describePlaylistUnresolvedEntry(entry),
            candidates: group.flatMap(candidate => {
                const song = songsById.get(candidate.songId);
                if (!song) return [];
                return [{ songId: song.id, kind: candidate.kind, label: describeCandidateSong(song) }];
            }),
        };
    });

    return {
        playlistId: result.playlist?.id ?? null,
        playlistName: result.playlist?.name ?? '',
        matched: result.matched,
        candidates: result.candidates.length,
        unmatched: result.unmatched,
        duplicates: result.duplicates,
        rows,
    };
};
