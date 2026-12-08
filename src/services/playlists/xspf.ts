import type { LocalPlaylist, LocalSong } from '../../types';
import type { PlaylistMatchEntry } from './playlistMatching';

// src/services/playlists/xspf.ts
// XSPF — the Xiph playlist format — read and written without a dependency.
//
// It is XML, but a small and flat corner of XML: a playlist title and a list of tracks, each a handful
// of leaf elements. Rather than pull in a DOM just to walk that, this reads the leaf elements it
// knows, decodes the five XML entities, and leaves everything else (namespaces, `<meta>`, extensions
// written by other players) alone. Writing escapes the same five entities and nothing else.
//
// `duration` is milliseconds in XSPF and seconds everywhere else in this codebase; the conversion
// happens here, once, in both directions. `fileSize` has no standard element, so it travels in a
// namespaced `<meta>` of our own — other players ignore it, and re-importing our own file keeps the
// strong fingerprint that the M3-09 matcher uses.

/** The XSPF namespace our private `<meta rel>` uses; other players ignore unknown rels. */
export const FOLIA_XSPF_META_NAMESPACE = 'https://folia.local/ns/xspf/1';

const ENTITIES: Readonly<Record<string, string>> = {
    amp: '&',
    lt: '<',
    gt: '>',
    quot: '"',
    apos: "'",
};

/** Decodes `&amp;` and friends, numeric references included; an unknown reference is left as written. */
export const decodeXmlText = (value: string): string => value.replace(/&(#x[0-9a-f]+|#[0-9]+|[a-z]+);/gi, (match, body: string) => {
    if (body.startsWith('#x') || body.startsWith('#X')) {
        const code = Number.parseInt(body.slice(2), 16);
        return Number.isFinite(code) ? String.fromCodePoint(code) : match;
    }
    if (body.startsWith('#')) {
        const code = Number.parseInt(body.slice(1), 10);
        return Number.isFinite(code) ? String.fromCodePoint(code) : match;
    }
    return ENTITIES[body.toLowerCase()] ?? match;
});

export const encodeXmlText = (value: string): string => value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');

const CDATA = /^\s*<!\[CDATA\[([\s\S]*?)\]\]>\s*$/;

/** The text of one leaf element inside `scope`, entity-decoded; null when the element is absent or empty. */
const leafText = (scope: string, name: string): string | null => {
    const pattern = new RegExp(`<(?:[\\w.-]+:)?${name}(?:\\s[^>]*)?>([\\s\\S]*?)</(?:[\\w.-]+:)?${name}\\s*>`, 'i');
    const match = pattern.exec(scope);
    if (!match) return null;
    const raw = match[1];
    const cdata = CDATA.exec(raw);
    const text = (cdata ? cdata[1] : decodeXmlText(raw.replace(/<[^>]*>/g, ''))).replace(/\s+/g, ' ').trim();
    return text || null;
};

/** Tracks, in file order, as the matcher's entry shape (seconds, artist, title, path). */
const TRACK_BLOCK = /<(?:[\w.-]+:)?track(?:\s[^>]*)?>([\s\S]*?)<\/(?:[\w.-]+:)?track\s*>/gi;

/** The `<meta rel="…">` value we write ourselves; other players' rels are not ours to guess. */
const ourMeta = (scope: string, suffix: string): string | null => {
    const pattern = /<(?:[\w.-]+:)?meta\s[^>]*rel\s*=\s*"([^"]*)"[^>]*>([\s\S]*?)<\/(?:[\w.-]+:)?meta\s*>|<\w+:\w+\s[^>]*rel\s*=\s*"([^"]*)"[^>]*>([\s\S]*?)<\/\w+:\w+\s*>/gi;
    for (const match of scope.matchAll(pattern)) {
        const rel = (match[1] || match[3] || '').toLowerCase();
        if (!rel.endsWith(suffix)) continue;
        const text = (match[2] || match[4] || '').trim();
        if (text) return decodeXmlText(text);
    }
    return null;
};

export interface ParsedXspfPlaylist {
    /** The playlist `<title>`, empty when the file has none. */
    name: string;
    entries: PlaylistMatchEntry[];
}

/** `file:///D:/music/a%20b.flac` → `D:/music/a b.flac`; a plain path passes through unchanged. */
export const fileUrlToPath = (location: string): string => {
    const trimmed = location.trim();
    const match = /^file:\/\/([^/]*)(\/.*)$/i.exec(trimmed);
    if (!match) return trimmed;
    const host = match[1];
    let pathname = match[2];
    try {
        pathname = decodeURIComponent(pathname);
    } catch {
        // A malformed escape stays as written; the path layer is the one that will say "not found".
    }
    const windowsDrive = /^\/([a-z]:)/i;
    if (!host && windowsDrive.test(pathname)) return pathname.slice(1).replace(/\//g, '/');
    if (host) return `//${host}${pathname}`;
    return pathname;
};

/** `D:\music\a b.flac` → `file:///D:/music/a%20b.flac`, the form every XSPF reader understands. */
export const pathToFileUrl = (path: string): string => {
    const normalized = path.replace(/\\/g, '/');
    if (/^[a-z]:\//i.test(normalized)) return `file:///${encodeURI(normalized).replace(/#/g, '%23').replace(/\?/g, '%3F')}`;
    if (normalized.startsWith('//')) return `file:${encodeURI(normalized)}`;
    if (normalized.startsWith('/')) return `file://${encodeURI(normalized)}`;
    return encodeURI(normalized);
};

export const parseXspfPlaylist = (text: string): ParsedXspfPlaylist => {
    const source = text.replace(/^\uFEFF/, '').replace(/<!--[\s\S]*?-->/g, '');
    const entries: PlaylistMatchEntry[] = [];
    let index = 0;

    for (const match of source.matchAll(TRACK_BLOCK)) {
        index += 1;
        const block = match[1];
        const location = leafText(block, 'location');
        const title = leafText(block, 'title');
        const creator = leafText(block, 'creator');
        const durationMs = Number.parseFloat(leafText(block, 'duration') ?? '');
        const sizeText = ourMeta(block, '#filesize') ?? ourMeta(block, '#size');
        const fileSize = sizeText ? Number.parseInt(sizeText, 10) : Number.NaN;
        const path = location
            ? fileUrlToPath(location)
            : (creator && title ? `${creator} - ${title}` : title || creator || `track ${index}`);

        entries.push({
            path,
            durationSec: Number.isFinite(durationMs) && durationMs >= 0 ? Math.round(durationMs / 1000) : null,
            artist: creator,
            title,
            fileSize: Number.isFinite(fileSize) && fileSize > 0 ? fileSize : null,
        });
    }

    // The playlist title is the first `<title>` outside the tracks; removing the blocks first keeps a
    // track's title from being read as the playlist's.
    const withoutTracks = source.replace(TRACK_BLOCK, '');
    const name = leafText(withoutTracks, 'title') ?? '';

    return { name, entries };
};

const artistsOf = (song: LocalSong): string[] => {
    const online = song.onlineMetadata?.artists.map(artist => artist.name).filter(Boolean) ?? [];
    return online.length > 0 ? online : song.importedMetadata.artistNames;
};

/** One track element; `location` first because that is what a reader without tags keys on. */
const trackXml = (song: LocalSong): string => {
    const artists = artistsOf(song);
    const album = song.importedMetadata.albumName || song.onlineMetadata?.album?.name || '';
    const durationMs = Math.max(0, Math.round(song.duration));
    const lines = [
        '    <track>',
        `      <location>${encodeXmlText(pathToFileUrl(song.filePath))}</location>`,
        `      <title>${encodeXmlText(song.title)}</title>`,
    ];
    if (artists.length > 0) lines.push(`      <creator>${encodeXmlText(artists.join(', '))}</creator>`);
    if (album) lines.push(`      <album>${encodeXmlText(album)}</album>`);
    if (durationMs > 0) lines.push(`      <duration>${durationMs}</duration>`);
    if (typeof song.fileSize === 'number' && song.fileSize > 0) {
        lines.push(`      <meta rel="${FOLIA_XSPF_META_NAMESPACE}#fileSize">${song.fileSize}</meta>`);
    }
    lines.push('    </track>');
    return lines.join('\n');
};

export const serializeLocalPlaylistToXspf = (
    playlist: LocalPlaylist,
    localSongs: LocalSong[],
): string => {
    const songsById = new Map(localSongs.map(song => [song.id, song]));
    const songs = playlist.songIds
        .map(songId => songsById.get(songId))
        .filter((song): song is LocalSong => Boolean(song));

    const lines = [
        '<?xml version="1.0" encoding="UTF-8"?>',
        '<playlist version="1" xmlns="http://xspf.org/ns/0/">',
        `  <title>${encodeXmlText(playlist.name)}</title>`,
        '  <trackList>',
        ...songs.map(trackXml),
        '  </trackList>',
        '</playlist>',
        '',
    ];
    return lines.join('\n');
};
