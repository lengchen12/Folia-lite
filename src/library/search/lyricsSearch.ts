import { normalizeSearchText, tokenizeSearchQuery } from './searchLocalLibrary';

// src/library/search/lyricsSearch.ts
// Searching the lyrics that are already in memory (M3-07). Pure: songs come in with their lyric
// text, results go out; no Dexie, no React, no store.
//
// The text is whatever the import stored: `.lrc` line tags, enhanced-lrc word tags, TTML/VTT markup,
// QQ/KuGou/NetEase per-character tags. All of it is stripped first and the plain lines are what get
// matched, NFKC + lowercased, one substring test per token, every token somewhere in the song (AND) -
// the same tokenizing the metadata search uses.
//
// A hit is a song, not a line: the caller shows one or two of the matching lines and how many there
// are. Line start times are kept where the file had them, so a click can seek to the line.

/** What the scan needs from a song: its id and the lyric text the import kept. */
export interface LyricsSearchInput {
    songId: string;
    /** `localLyricsContent` or `embeddedLyricsContent`; null/blank when the song has none. */
    text: string | null | undefined;
}

/** One line of a hit, plain text, with the time the sidecar gave it (or null). */
export interface LyricsHitLine {
    text: string;
    /** Seconds from the start of the track; null when the format had no line time. */
    startTime: number | null;
}

export interface LyricsSearchSongResult {
    songId: string;
    /** How many lines matched (not capped). */
    hitCount: number;
    /** At most `LYRICS_SEARCH_MAX_LINES`, in the file's order. */
    lines: LyricsHitLine[];
    /** Lines that contain every token, not just one: the strongest kind of hit, used for ordering. */
    strongHitCount: number;
}

/** The window only keeps aggregated results; this is that ceiling. */
export const LYRICS_SEARCH_MAX_SONGS = 50;

/** At most two lines per song, as the design asks. */
export const LYRICS_SEARCH_MAX_LINES = 2;

/** Below two characters a lyric query matches nearly every song; the design sets the same floor. */
export const LYRICS_SEARCH_MIN_QUERY_LENGTH = 2;

const METADATA_TAG = /^\[(ti|ar|al|au|by|offset|length|re|ve|tool|kana|language|id|hash|sign|qq|total|encoding):[^\]]*\]$/iu;
const LINE_TIME_TAG = /^\[(\d{1,3}):(\d{1,2})(?:[.:](\d{1,3}))?\]/u;
const NUMERIC_PAIR_TAG = /^\[(\d+),(\d+)\]/u;
const WORD_TIME_TAG = /<\d{1,3}:\d{1,2}(?:[.:]\d{1,3})?>/gu;
/** QRC / YRC per-character tags: `(start,dur)` or `(start,dur,0)`. */
const QRC_WORD_TAG = /\(\d+,\d+(?:,\d+)?\)/gu;
/** KRC per-character tags: `<start,dur,0>`. */
const KRC_WORD_TAG = /<\d+,\d+(?:,\d+)?>/gu;
/** VTT cue timings and settings. */
const VTT_TIMING_LINE = /-->\s*\d{1,2}:\d{2}/u;
const VTT_SETTINGS_LINE = /^(align|line|position|size|region|vertical):/iu;
const MARKUP_TAG = /<[^>]*>/gu;
const XML_ENTITY = /&(amp|lt|gt|quot|apos|#39|#x27);/giu;

export interface StrippedLyricLine {
    text: string;
    startTime: number | null;
}

/** A parsed pair of numbers in a numeric tag is milliseconds when it has to be: YRC's is. */
const numericTagSeconds = (value: string): number | null => {
    const number = Number(value);
    if (!Number.isFinite(number) || number < 0) return null;
    return number / 1000;
};

const lineTimeSeconds = (match: RegExpMatchArray): number | null => {
    const minutes = Number(match[1]);
    const seconds = Number(match[2]);
    const fraction = match[3] ? Number(match[3].padEnd(3, '0').slice(0, 3)) / 1000 : 0;
    if (!Number.isFinite(minutes) || !Number.isFinite(seconds)) return null;
    return minutes * 60 + seconds + fraction;
};

const unescapeXml = (value: string): string => value.replace(XML_ENTITY, (_whole, name: string) => {
    switch (name.toLowerCase()) {
        case 'amp': return '&';
        case 'lt': return '<';
        case 'gt': return '>';
        case 'quot': return '"';
        case 'apos': return '\'';
        case '#39':
        case '#x27': return '\'';
        default: return _whole;
    }
});

/**
 * One raw lyric file as plain lines. Metadata tags go, time tags go (the first one is kept as the
 * line's start), per-character tags go, TTML/VTT markup goes, and lines left empty are dropped.
 * Interludes (`......`) stay: they are what the file says, they just never match.
 */
export const stripLyricMarkup = (raw: string): StrippedLyricLine[] => {
    const lines: StrippedLyricLine[] = [];
    for (const rawLine of raw.split(/\r?\n/)) {
        let line = rawLine.trim();
        if (!line) continue;

        // Metadata-only lines, and the file-level headers that are not lyrics.
        if (METADATA_TAG.test(line)) continue;
        if (/^(WEBVTT|NOTE|STYLE|REGION)\b/iu.test(line)) continue;
        if (VTT_TIMING_LINE.test(line) || VTT_SETTINGS_LINE.test(line)) continue;

        let startTime: number | null = null;

        // The formats disagree on what the leading tag is; take whichever this line starts with.
        const lineTime = line.match(LINE_TIME_TAG);
        if (lineTime) {
            startTime = lineTimeSeconds(lineTime);
            line = line.slice(lineTime[0].length);
        } else {
            const numeric = line.match(NUMERIC_PAIR_TAG);
            if (numeric) {
                startTime = numericTagSeconds(numeric[1]);
                line = line.slice(numeric[0].length);
            }
        }

        // Enhanced LRC repeats a word tag before every word; the remaining styles put their per-char
        // tags inline.
        line = line
            .replace(WORD_TIME_TAG, '')
            .replace(KRC_WORD_TAG, '')
            .replace(QRC_WORD_TAG, '')
            .replace(MARKUP_TAG, '');
        line = unescapeXml(line).trim();

        if (!line) continue;
        lines.push({ text: line, startTime });
    }
    return lines;
};

export interface LyricsTextMatch {
    hitCount: number;
    strongHitCount: number;
    lines: LyricsHitLine[];
}

/**
 * One song's plain lines against the query's tokens. Every token has to appear in the song (AND,
 * as the metadata search does); a line is a hit when it holds at least one of them, and a strong hit
 * when it holds all of them. Null when the song has no lyric text at all.
 */
export const matchLyricLines = (
    lines: readonly StrippedLyricLine[],
    tokens: readonly string[],
): LyricsTextMatch | null => {
    if (lines.length === 0 || tokens.length === 0) return null;
    const matched: Array<{ line: LyricsHitLine; strong: boolean; contained: number }> = [];
    const tokenSeen = tokens.map(() => false);

    for (const line of lines) {
        const normalized = normalizeSearchText(line.text);
        let contained = 0;
        tokens.forEach((token, index) => {
            if (normalized.includes(token)) {
                contained += 1;
                tokenSeen[index] = true;
            }
        });
        if (contained === 0) continue;
        matched.push({
            line: { text: line.text, startTime: line.startTime },
            strong: contained === tokens.length,
            contained,
        });
    }

    // 每个词都至少在一行里出现过才算命中；缺一个就整首不匹配。
    if (tokenSeen.some((seen) => !seen)) return null;

    const strongHitCount = matched.filter((entry) => entry.strong).length;
    const order = (
        left: { contained: number; strong: boolean; line: LyricsHitLine },
        right: { contained: number; strong: boolean; line: LyricsHitLine },
    ) => (
        Number(right.strong) - Number(left.strong)
        || right.contained - left.contained
        // Two equally good lines: the earlier one is the one worth showing.
        || (left.line.startTime ?? Number.MAX_SAFE_INTEGER) - (right.line.startTime ?? Number.MAX_SAFE_INTEGER)
    );
    const picked = [...matched]
        .sort(order)
        .slice(0, LYRICS_SEARCH_MAX_LINES)
        .sort((left, right) => (left.line.startTime ?? Number.MAX_SAFE_INTEGER) - (right.line.startTime ?? Number.MAX_SAFE_INTEGER));

    return {
        hitCount: matched.length,
        strongHitCount,
        lines: picked.map((entry) => entry.line),
    };
};

/** Every song with lyrics, matched and ordered by how strong the hit is; not capped. */
const collectLyricHits = (
    songs: readonly LyricsSearchInput[],
    query: string,
): LyricsSearchSongResult[] => {
    const tokens = tokenizeSearchQuery(query);
    if (tokens.length === 0) return [];
    const compactLength = query.replace(/\s+/gu, '').length;
    if (compactLength < LYRICS_SEARCH_MIN_QUERY_LENGTH) return [];

    const hits: LyricsSearchSongResult[] = [];
    for (const song of songs) {
        if (!song.text) continue;
        const lines = stripLyricMarkup(song.text);
        const match = matchLyricLines(lines, tokens);
        if (!match) continue;
        hits.push({ songId: song.songId, ...match });
    }

    hits.sort((left, right) => (
        right.strongHitCount - left.strongHitCount
        || right.hitCount - left.hitCount
        || left.songId.localeCompare(right.songId, undefined, { numeric: true })
    ));
    return hits;
};

/**
 * The whole scan: every song with lyrics is parsed and matched, results come back ordered by how
 * strong the hit is (a line holding the whole query first, then more matching lines), capped at
 * `LYRICS_SEARCH_MAX_SONGS`. A query shorter than `LYRICS_SEARCH_MIN_QUERY_LENGTH` matches nothing.
 */
export const searchLyrics = (
    songs: readonly LyricsSearchInput[],
    query: string,
    maxSongs: number = LYRICS_SEARCH_MAX_SONGS,
): LyricsSearchSongResult[] => collectLyricHits(songs, query).slice(0, maxSongs);

export interface LyricsSearchScan {
    results: LyricsSearchSongResult[];
    /** Songs that actually carried lyric text (the ones the scan had to parse). */
    scanned: number;
    /** Songs that matched, before the cap. */
    matched: number;
}

/** What the worker runs: the same scan, plus the two counts the UI needs to say what it did. */
export const runLyricsSearchScan = (
    songs: readonly LyricsSearchInput[],
    query: string,
    maxSongs: number = LYRICS_SEARCH_MAX_SONGS,
): LyricsSearchScan => {
    let scanned = 0;
    for (const song of songs) {
        if (song.text) scanned += 1;
    }
    const all = collectLyricHits(songs, query);
    return { results: all.slice(0, maxSongs), scanned, matched: all.length };
};
