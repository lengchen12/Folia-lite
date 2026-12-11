// src/services/instrumentalGenres.ts
// Which genres mean "there are no words in this recording". A soundtrack album is the usual case:
// the row still has a title and an artist, so nothing else in the library can tell it apart from a
// song, and the lyric lookup would spend a model request to come back empty. The setting is a list
// of genre names the user maintains (a comma-separated field on the 歌词 page); a song whose
// genres contain one of them is marked as instrumental and skips the lookup.
//
// Pure helpers only: the store that persists the list lives in src/stores/useLyricSettingsStore.ts
// and the scan that fills `genres` lives in src/services/localMusicService.ts.

/** Stands in for "no list saved yet": the kinds of files people keep in a music library that carry no lyrics. */
export const DEFAULT_INSTRUMENTAL_GENRES: readonly string[] = [
    'Soundtrack',
    'Original Soundtrack',
    'OST',
    'Score',
    'BGM',
    'Instrumental',
];

/** How many markers a saved list may hold, and how long one may be. A list is not a text field. */
export const INSTRUMENTAL_GENRE_LIMIT = 32;
export const INSTRUMENTAL_GENRE_MAX_LENGTH = 40;

// Comma, Chinese comma, ideographic comma, semicolon, slash, pipe, newline: people paste from anywhere.
const GENRE_SEPARATORS = /[,，、;；/|]+|\r?\n/;

const compact = (value: string): string => value.toLowerCase().replace(/[^a-z0-9\u4e00-\u9fff]+/g, '');

const wordsOf = (value: string): string[] => value.toLowerCase().split(/[^a-z0-9\u4e00-\u9fff]+/).filter(Boolean);

/**
 * Reads what the user typed into the setting. Empty entries go, case and spacing duplicates go
 * (the first spelling wins), and the list is capped so a paste of a whole tag dump cannot turn into
 * hundreds of substring tests per song.
 */
export const normalizeInstrumentalGenres = (input: string | readonly string[] | null | undefined): string[] => {
    const parts = typeof input === 'string' ? input.split(GENRE_SEPARATORS) : Array.isArray(input) ? input : [];
    const seen = new Set<string>();
    const result: string[] = [];

    for (const part of parts) {
        if (typeof part !== 'string') continue;
        const label = part.trim().replace(/\s+/g, ' ').slice(0, INSTRUMENTAL_GENRE_MAX_LENGTH);
        const key = compact(label);
        if (key.length < 2 || seen.has(key)) continue;
        seen.add(key);
        result.push(label);
        if (result.length >= INSTRUMENTAL_GENRE_LIMIT) break;
    }

    return result;
};

/**
 * The first genre of `genres` that one of `markers` stands for, or null.
 *
 * A marker matches a whole genre ("Original Soundtrack"), a whole word of one ("Rock / Soundtrack"
 * has the word `Soundtrack`), or the beginning of a word, so a tag written "Soundtracks" still
 * counts. A marker of six letters or more may also end a word. Shorter markers only match whole
 * words: "OST" must not make "Ghost" instrumental, and "Score" must not catch "Underscore".
 */
export const matchedInstrumentalGenre = (
    genres: readonly string[] | null | undefined,
    markers: readonly string[] | null | undefined,
): string | null => {
    if (!genres || genres.length === 0 || !markers || markers.length === 0) return null;

    const needles = markers.map(compact).filter(needle => needle.length >= 2);
    if (needles.length === 0) return null;

    for (const genre of genres) {
        if (typeof genre !== 'string') continue;
        const whole = compact(genre);
        if (!whole) continue;
        const words = wordsOf(genre);

        for (const needle of needles) {
            if (whole === needle) return genre;
            if (words.includes(needle)) return genre;
            if (words.some(word => word.startsWith(needle))) return genre;
            if (needle.length >= 6 && words.some(word => word.endsWith(needle))) return genre;
        }
    }

    return null;
};

export const isInstrumentalGenre = (
    genres: readonly string[] | null | undefined,
    markers: readonly string[] | null | undefined,
): boolean => matchedInstrumentalGenre(genres, markers) !== null;

/** The marker that makes this song instrumental, or null. The metadata panel shows it as the reason. */
export const instrumentalGenreOfSong = (
    song: { genres?: readonly string[] } | null | undefined,
    markers: readonly string[] | null | undefined,
): string | null => matchedInstrumentalGenre(song?.genres, markers);

/**
 * 「这首歌按纯音乐对待」的唯一判据，两处来源合起来看：
 * ①用户手动标的 `markedPureMusic`（元数据面板那个开关）；②流派命中设置里的纯音乐流派白名单。
 * 自动匹配、播放时的歌词来源、翻译工作台的清点都用这一条，避免三处各写一半。
 */
export const isInstrumentalSong = (
    song: { genres?: readonly string[]; markedPureMusic?: boolean } | null | undefined,
    markers: readonly string[] | null | undefined,
): boolean => Boolean(song?.markedPureMusic) || isInstrumentalGenre(song?.genres, markers);
