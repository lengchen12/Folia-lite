import type { LocalPlaylist, LocalPlaylistUnresolvedEntry, LocalSong } from '../types';
import { createSafeObjectUrl } from '../utils/blobGuards';
import { sanitizeDownloadFileName } from '../utils/downloadFileName';
import { normalizeM3uPath, stripImportedRoot, stripWrappingQuotes } from './playlists/playlistPath';
import { buildPlaylistMatchIndex, matchPlaylistEntries, type PlaylistCandidate, type PlaylistMatchResult } from './playlists/playlistMatching';
import { parseXspfPlaylist, serializeLocalPlaylistToXspf } from './playlists/xspf';
import { createLocalPlaylist } from './localPlaylistService';

// src/services/localPlaylistFileService.ts
// Parses, matches, imports, and exports portable M3U playlists for the indexed local library.

// Kept re-exported here because parse/match/export all speak the same normalized path form.
export { normalizeM3uPath } from './playlists/playlistPath';

export interface ParsedM3uEntry {
    /** The raw path line, as the file wrote it (still relative, absolute, or a `file://` URL). */
    path: string;
    /** `#EXTINF` seconds, or null when missing / unreadable / negative (foobar writes -1 for unknown). */
    durationSec: number | null;
    /** The part before the first ` - ` of the `#EXTINF` display text, or null when there is none. */
    artist: string | null;
    /** The rest of the `#EXTINF` display text; the whole text when there is no ` - `. */
    title: string | null;
}

export interface ParsedM3uPlaylist {
    /** Empty when the file carries no `#PLAYLIST:` line. */
    name: string;
    entries: ParsedM3uEntry[];
}

export interface LocalPlaylistImportResult {
    playlist: LocalPlaylist | null;
    matchedSongIds: string[];
    unmatchedPaths: string[];
    ambiguousPaths: string[];
    /** The four numbers the report panel shows: written, candidate rows, unmatched rows, merged duplicates. */
    matched: number;
    /** One candidate list (best first, at most three) per ambiguous entry, in file order. */
    candidates: PlaylistCandidate[][];
    unmatched: number;
    /** Entries whose song was already in this batch; their rows are merged, not written twice. */
    duplicates: number;
    /** What went into `playlist.unresolved`: ambiguous rows carry their candidate song ids. */
    unresolved: LocalPlaylistUnresolvedEntry[];
}

const M3U_COMMENT_PREFIX = '#';
const M3U_PLAYLIST_NAME_PREFIX = '#PLAYLIST:';
const M3U_EXTINF_PREFIX = '#EXTINF:';
const M3U_ARTIST_TITLE_SEPARATOR = ' - ';

const sanitizeM3uText = (value: string): string => value.replace(/[\r\n]+/g, ' ').trim();

interface M3uEntryMetadata {
    durationSec: number | null;
    artist: string | null;
    title: string | null;
}

const emptyEntryMetadata = (): M3uEntryMetadata => ({ durationSec: null, artist: null, title: null });

// `#EXTINF:<seconds>,<artist> - <title>`. Only the first comma splits the seconds from the display
// text (titles hold commas), and only the first ` - ` splits artist from title (titles hold dashes).
const parseExtInfMetadata = (line: string): M3uEntryMetadata => {
    const payload = line.slice(line.indexOf(':') + 1);
    const commaIndex = payload.indexOf(',');
    const secondsText = (commaIndex >= 0 ? payload.slice(0, commaIndex) : payload).trim();
    const displayText = commaIndex >= 0 ? payload.slice(commaIndex + 1).trim() : '';
    const seconds = Number.parseFloat(secondsText);
    const durationSec = Number.isFinite(seconds) && seconds >= 0 ? seconds : null;
    const separatorIndex = displayText.indexOf(M3U_ARTIST_TITLE_SEPARATOR);
    if (separatorIndex < 0) {
        return { durationSec, artist: null, title: displayText || null };
    }
    return {
        durationSec,
        artist: displayText.slice(0, separatorIndex).trim() || null,
        title: displayText.slice(separatorIndex + M3U_ARTIST_TITLE_SEPARATOR.length).trim() || null,
    };
};

export const parseM3uPlaylist = (text: string): ParsedM3uPlaylist => {
    let name = '';
    const entries: ParsedM3uEntry[] = [];
    let pending = emptyEntryMetadata();

    text.replace(/^\uFEFF/, '').split(/\r?\n/).forEach(rawLine => {
        const line = rawLine.trim();
        if (!line) return;
        const upperLine = line.toUpperCase();
        if (upperLine.startsWith(M3U_PLAYLIST_NAME_PREFIX)) {
            const candidate = line.slice(M3U_PLAYLIST_NAME_PREFIX.length).trim();
            if (candidate) name = candidate;
            return;
        }
        if (upperLine.startsWith(M3U_EXTINF_PREFIX)) {
            pending = parseExtInfMetadata(line);
            return;
        }
        if (line.startsWith(M3U_COMMENT_PREFIX)) return;
        entries.push({ path: line, ...pending });
        pending = emptyEntryMetadata();
    });

    return { name, entries };
};

const addCandidate = (map: Map<string, LocalSong[]>, path: string, song: LocalSong): void => {
    const key = path.toLocaleLowerCase();
    const current = map.get(key) || [];
    if (!current.some(candidate => candidate.id === song.id)) {
        map.set(key, [...current, song]);
    }
};

/**
 * The pre-M3-09 path-only matcher: it is still exported because tests and older callers speak it, but
 * `importLocalPlaylistFile` now goes through the layered matcher in playlists/playlistMatching (path →
 * metadata → fingerprint → fuzzy), which is what fills the unresolved rows and the report numbers.
 */
export type M3uPathMatch = Pick<LocalPlaylistImportResult, 'matchedSongIds' | 'unmatchedPaths' | 'ambiguousPaths'>;

export const matchM3uPathsToLocalSongs = (
    paths: string[],
    localSongs: LocalSong[],
): M3uPathMatch => {
    const exactCandidates = new Map<string, LocalSong[]>();
    const normalizedSongs = localSongs.flatMap(song => {
        const fullPath = normalizeM3uPath(song.filePath);
        if (!fullPath) return [];
        const relativePath = stripImportedRoot(fullPath);
        addCandidate(exactCandidates, fullPath, song);
        addCandidate(exactCandidates, relativePath, song);
        addCandidate(exactCandidates, fullPath.split('/').pop() || fullPath, song);
        return [{ song, fullPath, relativePath }];
    });
    const matchedSongIds: string[] = [];
    const matchedSongIdSet = new Set<string>();
    const unmatchedPaths: string[] = [];
    const ambiguousPaths: string[] = [];

    paths.forEach(rawPath => {
        const path = normalizeM3uPath(rawPath);
        if (!path) {
            unmatchedPaths.push(rawPath);
            return;
        }

        let candidates = exactCandidates.get(path.toLocaleLowerCase()) || [];
        if (candidates.length === 0 && path.includes('/')) {
            const foldedPath = path.toLocaleLowerCase();
            candidates = normalizedSongs
                .filter(({ fullPath, relativePath }) => {
                    const foldedFullPath = fullPath.toLocaleLowerCase();
                    const foldedRelativePath = relativePath.toLocaleLowerCase();
                    return foldedFullPath.endsWith(`/${foldedPath}`)
                        || foldedPath.endsWith(`/${foldedFullPath}`)
                        || foldedPath.endsWith(`/${foldedRelativePath}`);
                })
                .map(({ song }) => song);
        }

        const uniqueCandidates = Array.from(new Map(candidates.map(song => [song.id, song])).values());
        if (uniqueCandidates.length === 0) {
            unmatchedPaths.push(rawPath);
            return;
        }
        if (uniqueCandidates.length > 1) {
            ambiguousPaths.push(rawPath);
            return;
        }

        const songId = uniqueCandidates[0].id;
        if (!matchedSongIdSet.has(songId)) {
            matchedSongIdSet.add(songId);
            matchedSongIds.push(songId);
        }
    });

    return { matchedSongIds, unmatchedPaths, ambiguousPaths };
};

const getPlaylistNameFromFile = (fileName: string): string => (
    fileName.replace(/\.(?:m3u8?|xspf)$/i, '').trim() || 'Imported Playlist'
);

// XSPF is XML: it either says so on the tin, or it opens with the playlist element itself. An M3U
// file never starts with `<`, so a leading tag is enough to hand it to the other parser.
const looksLikeXspf = (fileName: string, text: string): boolean => (
    /\.xspf$/i.test(fileName)
    || /^\uFEFF?\s*(?:<\?xml[^>]*>\s*)?<playlist\b/i.test(text)
);

// Legacy players write GBK. A replacement character in the UTF-8 decode is the only hint we get, so
// retry once with GBK (no charset sniffing beyond that, per the plan's "at most one attempt" rule).
const readPlaylistText = async (file: File): Promise<string> => {
    const buffer = await file.arrayBuffer();
    const utf8Text = new TextDecoder('utf-8').decode(buffer);
    if (!utf8Text.includes('\uFFFD')) return utf8Text;
    try {
        return new TextDecoder('gbk').decode(buffer);
    } catch {
        return utf8Text;
    }
};

export const importLocalPlaylistFile = async (
    file: File,
    localSongs: LocalSong[],
): Promise<LocalPlaylistImportResult> => {
    const text = await readPlaylistText(file);
    const parsed = looksLikeXspf(file.name, text) ? parseXspfPlaylist(text) : parseM3uPlaylist(text);
    const index = buildPlaylistMatchIndex(localSongs);
    const results: Array<PlaylistMatchResult | undefined> = matchPlaylistEntries(parsed.entries, index);
    const songsById = new Map(localSongs.map(song => [song.id, song]));
    const matchedSongIds: string[] = [];
    const matchedIds = new Set<string>();
    const unmatchedPaths: string[] = [];
    const ambiguousPaths: string[] = [];
    const candidates: PlaylistCandidate[][] = [];
    const unresolved: LocalPlaylistUnresolvedEntry[] = [];
    const addedAt = Date.now();
    let duplicates = 0;
    let unmatched = 0;

    parsed.entries.forEach((entry, position) => {
        const result = results[position];
        if (!result) {
            unmatched += 1;
            unmatchedPaths.push(entry.path);
            unresolved.push({
                path: entry.path,
                durationSec: entry.durationSec,
                artist: entry.artist,
                title: entry.title,
                addedAt,
            });
            return;
        }
        if (result.status === 'matched') {
            if (matchedIds.has(result.songId)) {
                duplicates += 1;
                return;
            }
            matchedIds.add(result.songId);
            matchedSongIds.push(result.songId);
            return;
        }
        if (result.status === 'ambiguous') {
            // A layer-1 tie or any fuzzy hit: the row is kept, with its candidates, and never written
            // into songIds on our own (the report panel asks).
            ambiguousPaths.push(entry.path);
            candidates.push(result.candidates);
            unresolved.push({
                path: entry.path,
                durationSec: entry.durationSec,
                artist: entry.artist,
                title: entry.title,
                addedAt,
                candidates: result.candidates.map(candidate => candidate.songId),
            });
            return;
        }
        unmatched += 1;
        unmatchedPaths.push(entry.path);
        unresolved.push({
            path: entry.path,
            durationSec: entry.durationSec,
            artist: entry.artist,
            title: entry.title,
            addedAt,
        });
    });

    const matchedSongs = matchedSongIds
        .map(songId => songsById.get(songId))
        .filter((song): song is LocalSong => Boolean(song));
    // A playlist with only unresolved rows is still a playlist the user asked for (it shows "N 未找到"),
    // so it is created; a file with no entries at all still produces nothing.
    const playlistName = parsed.name.trim() || getPlaylistNameFromFile(file.name);
    let playlist: LocalPlaylist | null = null;
    if (matchedSongs.length > 0 || unresolved.length > 0) {
        playlist = unresolved.length > 0
            ? await createLocalPlaylist(playlistName, matchedSongs, unresolved)
            : await createLocalPlaylist(playlistName, matchedSongs);
    }

    return {
        playlist,
        matchedSongIds,
        unmatchedPaths,
        ambiguousPaths,
        matched: matchedSongIds.length,
        candidates,
        unmatched,
        duplicates,
        unresolved,
    };
};

// Export keeps drive-letter (and POSIX) absolute paths as written, so re-importing points back at the
// same file. Only relative paths fall back to stripping the one shared library root.
const WINDOWS_ABSOLUTE_PATH_PATTERN = /^(?:[a-z]:[\\/]|\\\\)/i;

const getExportPath = (song: LocalSong, sharedRoot: string | null): string => {
    const rawPath = stripWrappingQuotes(song.filePath).replace(/^\uFEFF/, '');
    if (WINDOWS_ABSOLUTE_PATH_PATTERN.test(rawPath) || rawPath.startsWith('/')) {
        return rawPath;
    }
    const path = normalizeM3uPath(rawPath) || rawPath.replace(/\\/g, '/');
    return sharedRoot && path.startsWith(`${sharedRoot}/`)
        ? path.slice(sharedRoot.length + 1)
        : path;
};

export const serializeLocalPlaylistToM3u8 = (
    playlist: LocalPlaylist,
    localSongs: LocalSong[],
): string => {
    const songsById = new Map(localSongs.map(song => [song.id, song]));
    const songs = playlist.songIds
        .map(songId => songsById.get(songId))
        .filter((song): song is LocalSong => Boolean(song));
    const roots = new Set(songs.map(song => normalizeM3uPath(song.filePath)?.split('/')[0]).filter(Boolean));
    const sharedRoot = roots.size === 1 ? Array.from(roots)[0] || null : null;
    const lines = ['#EXTM3U', `#PLAYLIST:${sanitizeM3uText(playlist.name)}`];

    songs.forEach(song => {
        const onlineArtists = song.onlineMetadata?.artists.map(artist => artist.name).filter(Boolean) || [];
        const artists = onlineArtists.length > 0 ? onlineArtists : song.importedMetadata.artistNames;
        const displayName = sanitizeM3uText([artists.join(', '), song.title].filter(Boolean).join(' - '));
        lines.push(`#EXTINF:${Math.max(0, Math.round(song.duration / 1000))},${displayName}`);
        lines.push(getExportPath(song, sharedRoot));
    });

    return `${lines.join('\r\n')}\r\n`;
};

export const downloadLocalPlaylistM3u8 = (playlist: LocalPlaylist, localSongs: LocalSong[]): void => {
    const content = serializeLocalPlaylistToM3u8(playlist, localSongs);
    const blob = new Blob([content], { type: 'application/vnd.apple.mpegurl;charset=utf-8' });
    const url = createSafeObjectUrl(blob);
    if (!url) throw new Error('Failed to create playlist download');

    const link = document.createElement('a');
    link.href = url;
    link.download = `${sanitizeDownloadFileName(playlist.name, 'playlist')}.m3u8`;
    document.body.appendChild(link);
    link.click();
    link.remove();
    window.setTimeout(() => URL.revokeObjectURL(url), 0);
};

/**
 * The same playlist as XSPF: what VLC / foobar2000 / Clementine read, and what M3-11 promises for
 * moving a playlist between applications. Both formats are offered rather than one replacing the
 * other — M3U8 is what most car stereos and older players take.
 */
export const downloadLocalPlaylistXspf = (playlist: LocalPlaylist, localSongs: LocalSong[]): void => {
    const content = serializeLocalPlaylistToXspf(playlist, localSongs);
    const blob = new Blob([content], { type: 'application/xspf+xml;charset=utf-8' });
    const url = createSafeObjectUrl(blob);
    if (!url) throw new Error('Failed to create playlist download');

    const link = document.createElement('a');
    link.href = url;
    link.download = `${sanitizeDownloadFileName(playlist.name, 'playlist')}.xspf`;
    document.body.appendChild(link);
    link.click();
    link.remove();
    window.setTimeout(() => URL.revokeObjectURL(url), 0);
};
