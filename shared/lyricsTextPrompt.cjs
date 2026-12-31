'use strict';

// shared/lyricsTextPrompt.cjs
// CommonJS mirror of shared/lyricsTextPrompt.mjs for Electron's main process.
// Kept textually identical below this header; the unit test asserts the two agree.
// Prompts and response parsers for the two text-only lyric asks: "find the real lyric text for this
// song" and "translate these lines". Neither ever returns a timestamp — the local aligner owns the
// clock — and both hold the line count fixed so a result can be paired with the lines it came from.
// Mirrored in lyricsTextPrompt.cjs for Electron's main process; a unit test holds the two identical.
//
// These are written twice on purpose: the .cjs copy is what the desktop main process requires, the
// .mjs copy is what everything else imports. Keeping them textually parallel is what the test checks.

const LOOKUP_SCHEMA_NAME = 'lyric_text_lookup';
const TRANSLATE_SCHEMA_NAME = 'lyric_text_translation';

// Structured-output schema for the OpenAI path. Every other OpenAI-compatible provider gets
// `{ type: 'json_object' }` and is held to this shape by parseLookupResponse instead.
const LOOKUP_JSON_SCHEMA = {
    type: 'object',
    additionalProperties: false,
    properties: {
        found: { type: 'boolean' },
        confidence: { type: 'string', enum: ['high', 'low'] },
        lines: { type: 'array', items: { type: 'string' } },
        notes: { type: 'string' },
    },
    required: ['found', 'confidence', 'lines'],
};

// Gemini's schema dialect (uppercase type names, no additionalProperties).
const LOOKUP_GEMINI_SCHEMA = {
    type: 'OBJECT',
    properties: {
        found: { type: 'BOOLEAN', description: 'Whether you actually know this song and gave its real lyrics.' },
        confidence: { type: 'STRING', enum: ['high', 'low'] },
        lines: {
            type: 'ARRAY',
            description: 'One entry per sung line, in order. Empty when found is false.',
            items: { type: 'STRING' },
        },
        notes: { type: 'STRING', description: 'Optional: what you were unsure about, or which version this is.' },
    },
    required: ['found', 'confidence', 'lines'],
};

const TRANSLATE_JSON_SCHEMA = {
    type: 'object',
    additionalProperties: false,
    properties: {
        translations: { type: 'array', items: { type: 'string' } },
    },
    required: ['translations'],
};

const TRANSLATE_GEMINI_SCHEMA = {
    type: 'OBJECT',
    properties: {
        translations: {
            type: 'ARRAY',
            description: 'One translation per input line, in order and with the same count.',
            items: { type: 'STRING' },
        },
    },
    required: ['translations'],
};

// Whole lyrics are long: 60 Chinese lines fit well inside this, and the lookup ask can return a
// full song in one answer because it is copying text, not reasoning about it.
const TEXT_MAX_OUTPUT_TOKENS = 8192;

// Lines per translation request, same reasoning as the polish chunk size.
const TRANSLATE_CHUNK_LINES = 60;

// Plausibility window for "how many lines does a song of this length have": one sung phrase per
// 2-6 seconds. A lookup answer far outside it is a hallucination, not a version difference.
const LOOKUP_SECONDS_PER_LINE_MIN = 2;
const LOOKUP_SECONDS_PER_LINE_MAX = 6;

const LOOKUP_LINE_MAX_CHARS = 400;

const buildLookupSystemPrompt = () => [
    'You are given one song: its title, its artist and how long it lasts. Your job is to recall that',
    "song's real lyric text.",
    '',
    'Rules, in order of importance:',
    '1. Only answer with lyrics you actually know for this exact song. If you are guessing, or you',
    '   only know a cover, a translation, a remix with different words, or nothing at all, set',
    '   "found" to false and return an empty "lines" array. A wrong lyric is much worse than none.',
    '2. Never invent, complete or paraphrase lines. Do not translate, romanize or reorder anything.',
    '3. Return one entry per sung line, in the order they are sung. Do not merge, split or number',
    '   them, and do not add timestamps, section labels ("chorus", "verse 2"), headings or markdown.',
    '4. The number of lines must fit the duration: roughly one line every 2-6 seconds. If your',
    '   version is much shorter or longer than that, set "found" to false.',
    '5. Breathing, humming and other non-verbal lines are dropped rather than written down.',
    '6. Keep the original language and script of the song.',
    '',
    'Answer with JSON only: {"found": true, "confidence": "high", "lines": ["first line", ...]}.',
    'When unsure use {"found": false, "confidence": "low", "lines": []}.',
].join('\n');

/**
 * @param {{ title?: string | null; artist?: string | null; durationMs?: number | null }} meta
 */
const buildLookupSourcePrompt = (meta = {}) => {
    const title = typeof meta.title === 'string' && meta.title.trim() ? meta.title.trim() : '';
    const artist = typeof meta.artist === 'string' && meta.artist.trim() ? meta.artist.trim() : '';
    const heading = title && artist ? `Song: ${title} — ${artist}` : title ? `Song: ${title}` : 'Song: (title unknown)';
    const seconds = Number.isFinite(meta.durationMs) && meta.durationMs > 0 ? Math.round(meta.durationMs / 1000) : 0;
    const lines = [
        heading,
        seconds ? `Duration: ${Math.floor(seconds / 60)}m ${String(seconds % 60).padStart(2, '0')}s` : 'Duration: unknown',
    ];
    if (seconds) {
        const min = Math.max(4, Math.floor(seconds / LOOKUP_SECONDS_PER_LINE_MAX));
        const max = Math.max(min + 4, Math.ceil(seconds / LOOKUP_SECONDS_PER_LINE_MIN));
        lines.push(`Expected line count: between ${min} and ${max}.`);
    }
    if (artist) {
        lines.push('If several songs share this title, answer for the one by this artist.');
    }
    lines.push('', 'Give this song\'s lyric text as JSON.');
    return lines.join('\n');
};

const usableContext = (context) => {
    if (!context || typeof context !== 'object') return null;
    const title = typeof context.title === 'string' ? context.title.trim() : '';
    const artist = typeof context.artist === 'string' ? context.artist.trim() : '';
    const album = typeof context.album === 'string' ? context.album.trim() : '';
    if (!title && !artist && !album) return null;
    return { title, artist, album };
};

const describeContext = (context) => {
    const parts = [];
    if (context.title) parts.push(`《${context.title}》`);
    if (context.artist) parts.push(`by ${context.artist}`);
    if (context.album) parts.push(`from ${context.album}`);
    return parts.join(' ');
};

/**
 * @param {string} targetLanguage
 * @param {{ title?: string; artist?: string; album?: string } | null} [context]
 */
const buildTranslateSystemPrompt = (targetLanguage, context = null) => {
    const song = usableContext(context);
    return [
        `You translate song lyrics into ${targetLanguage}, line by line.`,
        '',
        ...(song ? [
            `This is ${describeContext(song)}. Use the title, artist and album only to disambiguate`,
            'names, references and the source language; do not mention them in the translations.',
            '',
        ] : []),
        'Rules, in order of importance:',
        '1. Output exactly one translation per input line, in the same order. Never add, drop, merge or',
        '   split lines: the caller pairs them with the original lines and their timings.',
        '2. The lyrics may be in any language or a mix of languages (including Russian, Indonesian,',
        '   Japanese, Korean and other less common languages in Latin or non-Latin scripts). Identify the',
        '   source language from the lyrics themselves; never assume a Latin-script line is English, and',
        '   translate what the words actually mean in that language.',
        '3. Translate what the line means as sung, not word for word. Keep it short enough to read while',
        '   that line plays.',
        '4. Keep proper nouns, band names and place names as they are commonly written in the target',
        '   language, but do not transliterate the whole line.',
        '5. A line that is only breathing or vocalisation ("嗯", "啊", "oh") gets an empty string.',
        '6. Do not add explanations, romanization, the original text, numbering or markdown.',
        '',
        'Answer with JSON only: {"translations": ["...", "..."]}.',
    ].join('\n');
};

/**
 * @param {readonly string[]} lines
 * @param {string} targetLanguage
 * @param {{ title?: string; artist?: string; album?: string } | null} [context]
 */
const buildTranslateSourcePrompt = (lines, targetLanguage, context = null) => {
    const numbered = lines.map((line, index) => `${index + 1}. ${String(line ?? '')}`).join('\n');
    const song = usableContext(context);
    return [
        `Translate these ${lines.length} lyric lines into ${targetLanguage}.`,
        'Identify the source language from the lyrics themselves; they may be in any language.',
        ...(song ? [`Song: ${describeContext(song)}.`] : []),
        `Return exactly ${lines.length} strings, in order.`,
        '',
        numbered,
    ].join('\n');
};

/** Trim, drop wrapping quotes and numbering prefixes, collapse spaces; never returns null. */
const normalizeTextLine = (value) => String(value ?? '')
    .replace(/^\s*\d+\s*[.)、]\s*/, '')
    .replace(/^\s*["'“”‘’]+|["'“”‘’]+\s*$/g, '')
    .replace(/[ \t]{2,}/g, ' ')
    .trim();

/**
 * Unwrap a JSON answer. Providers wrap JSON in a fenced block often enough that unwrapping it is
 * cheaper than failing.
 *
 * @param {unknown} raw
 * @returns {unknown}
 */
const extractTextPayload = (raw) => {
    if (raw && typeof raw === 'object') {
        return raw;
    }
    if (typeof raw !== 'string') {
        throw new Error('Text response was not text');
    }
    const withoutFence = raw.trim().replace(/^```(?:json)?\s*/i, '').replace(/```\s*$/i, '').trim();
    try {
        return JSON.parse(withoutFence);
    } catch {
    // Some models prepend a sentence; fall back to the outermost braces.
        const start = withoutFence.indexOf('{');
        const end = withoutFence.lastIndexOf('}');
        if (start >= 0 && end > start) {
            return JSON.parse(withoutFence.slice(start, end + 1));
        }
        throw new Error('Text response was not JSON');
    }
};

/**
 * Validate a lookup answer and decide whether it is trustworthy enough to show as a lyric.
 *
 * @param {unknown} raw
 * @param {{ durationMs?: number | null }} [meta]
 * @returns {{ ok: true; lines: string[]; confidence: 'high' | 'low'; notes: string | null }
 *   | { ok: false; failure: 'not-found' | 'unusable' }}
 */
const parseLookupResponse = (raw, meta = {}) => {
    let payload;
    try {
        payload = extractTextPayload(raw);
    } catch {
        return { ok: false, failure: 'unusable' };
    }
    if (!payload || typeof payload !== 'object') {
        return { ok: false, failure: 'unusable' };
    }
    const found = payload.found;
    const rawLines = Array.isArray(payload.lines) ? payload.lines : [];
    if (found === false) {
        return { ok: false, failure: 'not-found' };
    }
    if (found !== true && rawLines.length === 0) {
        return { ok: false, failure: 'not-found' };
    }
    const lines = rawLines
        .map(normalizeTextLine)
        .filter((line) => line.length > 0 && line.length <= LOOKUP_LINE_MAX_CHARS);
    if (lines.length < 2) {
        return { ok: false, failure: 'not-found' };
    }
    const seconds = Number.isFinite(meta.durationMs) && meta.durationMs > 0 ? meta.durationMs / 1000 : 0;
    if (seconds > 0) {
        const shortest = Math.max(1, Math.floor(seconds / LOOKUP_SECONDS_PER_LINE_MAX / 2));
        const longest = Math.max(shortest + 8, Math.ceil((seconds / LOOKUP_SECONDS_PER_LINE_MIN) * 2));
        if (lines.length < shortest || lines.length > longest) {
            return { ok: false, failure: 'unusable' };
        }
    }
    const confidence = payload.confidence === 'low' ? 'low' : 'high';
    const notes = typeof payload.notes === 'string' && payload.notes.trim() ? payload.notes.trim().slice(0, 200) : null;
    return { ok: true, lines, confidence, notes };
};

/**
 * Pair a translation answer with the lines it was asked about. A wrong count is a whole-answer
 * failure: shifting the pairing by one line would be worse than showing nothing.
 *
 * @param {unknown} raw
 * @param {readonly string[]} sourceLines
 * @returns {{ ok: true; translations: string[] } | { ok: false; failure: 'unusable' }}
 */
const parseTranslateResponse = (raw, sourceLines) => {
    let payload;
    try {
        payload = extractTextPayload(raw);
    } catch {
        return { ok: false, failure: 'unusable' };
    }
    const list = payload && typeof payload === 'object' && Array.isArray(payload.translations)
        ? payload.translations
        : null;
    if (!list || list.length !== sourceLines.length) {
        return { ok: false, failure: 'unusable' };
    }
    const translations = list.map((value, index) => {
        const line = normalizeTextLine(value);
        // An empty answer for a silent source line is legitimate; anything else must be non-empty.
        if (!line && String(sourceLines[index] ?? '').trim()) {
            return '';
        }
        return line.slice(0, LOOKUP_LINE_MAX_CHARS);
    });
    if (translations.every((line) => line.length === 0)) {
        return { ok: false, failure: 'unusable' };
    }
    return { ok: true, translations };
};

// "Write the reading of each line" — the romanization layer of a lyric. The language is detected
// per line by the model (Japanese gets romaji, Korean revised romanization, Chinese pinyin); the
// count is held fixed so each reading pairs with the line it belongs to, and an empty string means
// "this line has nothing to pronounce" (instrumental, a marker like "♪").
const ROMANIZE_SCHEMA_NAME = 'lyric_text_romanization';

const ROMANIZE_JSON_SCHEMA = {
    type: 'object',
    additionalProperties: false,
    properties: {
        romanizations: { type: 'array', items: { type: 'string' } },
    },
    required: ['romanizations'],
};

const ROMANIZE_GEMINI_SCHEMA = {
    type: 'OBJECT',
    properties: {
        romanizations: { type: 'ARRAY', items: { type: 'STRING' } },
    },
    required: ['romanizations'],
};

const buildRomanizeSystemPrompt = () => [
    'You write the reading (romanization) of lyric lines, one reading per line.',
    'Detect the language of each line yourself: Japanese lyrics get Hepburn romaji, Korean lyrics get the Revised Romanization, Chinese lyrics get Hanyu Pinyin without tone marks, and any other language gets a plain ASCII-friendly reading.',
    'Return exactly one entry per input line, in the same order.',
    'Return an empty string for lines that cannot be pronounced (instrumental markers, symbols, empty lines).',
    'Do not translate and do not explain. Romanize only what is there; never invent words.',
    'Do not add line numbers, quotes or notes to the entries.',
].join('\n');

const buildRomanizeSourcePrompt = (lines) => [
    'Lines:',
    ...lines.map((line, index) => `${index + 1}. ${line}`),
].join('\n');

/**
 * Pairs the model's readings with the lines that were sent. Any count mismatch fails the chunk:
 * a shifted reading would be worse than none.
 *
 * @param {unknown} rawAnswer the model's answer (object, JSON string, or fenced JSON)
 * @param {readonly string[]} sourceLines the lines that were sent
 * @returns {{ ok: true; romanizations: string[] } | { ok: false; failure: 'unusable' }}
 */
const parseRomanizeResponse = (rawAnswer, sourceLines) => {
    const payload = extractTextPayload(rawAnswer);
    if (!payload || !Array.isArray(payload.romanizations)) {
        return { ok: false, failure: 'unusable' };
    }
    if (payload.romanizations.length !== sourceLines.length) {
        return { ok: false, failure: 'unusable' };
    }
    const romanizations = payload.romanizations.map((entry) => (
        typeof entry === 'string' ? normalizeTextLine(entry).slice(0, 400) : ''
    ));
    return { ok: true, romanizations };
};

const SPLIT_BILINGUAL_SCHEMA_NAME = 'lyric_bilingual_split';

const SPLIT_BILINGUAL_JSON_SCHEMA = {
    type: 'object',
    additionalProperties: false,
    properties: {
        rows: {
            type: 'array',
            items: {
                type: 'object',
                additionalProperties: false,
                properties: {
                    kind: { type: 'string', enum: ['lyric', 'info'] },
                    source: { type: 'string' },
                    translation: { type: 'string' },
                },
                required: ['kind', 'source', 'translation'],
            },
        },
    },
    required: ['rows'],
};

const SPLIT_BILINGUAL_GEMINI_SCHEMA = {
    type: 'OBJECT',
    properties: {
        rows: {
            type: 'ARRAY',
            items: {
                type: 'OBJECT',
                properties: {
                    kind: { type: 'STRING', enum: ['lyric', 'info'] },
                    source: { type: 'STRING' },
                    translation: { type: 'STRING' },
                },
                required: ['kind', 'source', 'translation'],
            },
        },
    },
    required: ['rows'],
};

const splitTargetName = (targetLanguage) => {
    const code = typeof targetLanguage === 'string' ? targetLanguage.trim().toLowerCase() : '';
    const names = {
        zh: 'Chinese',
        ja: 'Japanese',
        ko: 'Korean',
        en: 'English',
        id: 'Indonesian',
        ru: 'Russian',
    };
    return names[code] || (targetLanguage || 'the listener language');
};

const buildBilingualSplitSystemPrompt = (targetLanguage = 'Chinese') => [
    'You inspect the complete lyric document of one song and separate original song lyrics from translations that are already present in the text.',
    `The existing translation is expected to be in ${splitTargetName(targetLanguage)}.`,
    'Each input line is one row of the song document. Some rows are actual sung lyrics; some are non-lyric information lines (credits, titles, notes, labels, copyright lines) that need no translation.',
    'For every row decide kind: "lyric" for sung lyrics, "info" for a non-lyric information line that needs no translation.',
    'A lyric row may contain original lyrics only, a translation only, or original lyrics immediately followed by their existing translation (often with no separator). A mixed lyric row is one containing two complete phrases in different languages that say the same thing.',
    'Separate only text that is already present. Never translate, rewrite, invent, reorder, drop or duplicate words. Copy characters exactly as written. Do not split a lyric row that contains only one language.',
    'Decide by meaning and language, not by script alone. Japanese lyrics contain kanji and kana; a Chinese-looking phrase inside a Japanese line is not automatically a translation. A line is mixed only when a complete phrase in another language expresses the same meaning as the other part.',
    'For kind "info": put the entire input line unchanged in source and "" in translation. Never treat an information line as mixed lyrics.',
    'Return exactly one row per input line, in the same order.',
    'source: the original lyric text (or the full unchanged information line), or "" when a lyric row contains only a translation.',
    'translation: the existing translation text, or "" when the lyric row has no translation (and always "" for info rows).',
    'Remove only the separator spaces between the two parts; keep punctuation inside each part.',
    'Do not add labels, explanations, quotes or markdown. Answer with JSON only: {"rows":[{"kind":"lyric","source":"...","translation":"..."},{"kind":"info","source":"...","translation":""}]}.',
].join('\n');

const buildBilingualSplitSourcePrompt = (lines) => [
    `Inspect all ${lines.length} rows of this song (sung lyrics and information lines). Decide which rows are lyrics and which are information lines that need no translation, then split only the mixed lyric rows that already contain their translation:`,
    ...lines.map((line, index) => `${index + 1}. ${line}`),
].join('\n');

/**
 * Pairs the model's split rows with the lines that were sent. Any count mismatch fails the chunk:
 * a shifted split would attach a translation to the wrong line.
 *
 * @param {unknown} rawAnswer the model's answer (object, JSON string, or fenced JSON)
 * @param {readonly string[]} sourceLines the lines that were sent
 * @returns {{ ok: true; rows: Array<{ kind: 'lyric' | 'info'; source: string; translation: string }> } | { ok: false; failure: 'unusable' }}
 */
const parseBilingualSplitResponse = (rawAnswer, sourceLines) => {
    let payload;
    try {
        payload = extractTextPayload(rawAnswer);
    } catch {
        return { ok: false, failure: 'unusable' };
    }
    if (!payload || !Array.isArray(payload.rows) || payload.rows.length !== sourceLines.length) {
        return { ok: false, failure: 'unusable' };
    }
    const rows = [];
    for (const entry of payload.rows) {
        if (!entry || typeof entry !== 'object' || (entry.kind !== 'lyric' && entry.kind !== 'info')) {
            return { ok: false, failure: 'unusable' };
        }
        rows.push({
            kind: entry.kind,
            source: typeof entry.source === 'string' ? normalizeTextLine(entry.source).slice(0, 800) : '',
            translation: typeof entry.translation === 'string' ? normalizeTextLine(entry.translation).slice(0, 800) : '',
        });
    }
    return { ok: true, rows };
};

/**
 * Split lines into request-sized runs. Returned as `[start, end)` index pairs so the caller can put
 * each answer back where it came from without copying the array around.
 *
 * @param {number} count
 * @param {number} [size]
 * @returns {Array<{ start: number; end: number }>}
 */
const planTextChunks = (count, size = TRANSLATE_CHUNK_LINES) => {
    const chunks = [];
    const step = Math.max(1, Math.floor(size));
    for (let start = 0; start < count; start += step) {
        chunks.push({ start, end: Math.min(count, start + step) });
    }
    return chunks;
};

module.exports = {
    LOOKUP_SCHEMA_NAME,
    TRANSLATE_SCHEMA_NAME,
    LOOKUP_JSON_SCHEMA,
    LOOKUP_GEMINI_SCHEMA,
    TRANSLATE_JSON_SCHEMA,
    TRANSLATE_GEMINI_SCHEMA,
    TEXT_MAX_OUTPUT_TOKENS,
    TRANSLATE_CHUNK_LINES,
    LOOKUP_SECONDS_PER_LINE_MIN,
    LOOKUP_SECONDS_PER_LINE_MAX,
    LOOKUP_LINE_MAX_CHARS,
    buildLookupSystemPrompt,
    buildLookupSourcePrompt,
    buildTranslateSystemPrompt,
    buildTranslateSourcePrompt,
    normalizeTextLine,
    parseLookupResponse,
    parseTranslateResponse,
    planTextChunks,
    ROMANIZE_SCHEMA_NAME,
    ROMANIZE_JSON_SCHEMA,
    ROMANIZE_GEMINI_SCHEMA,
    buildRomanizeSystemPrompt,
    buildRomanizeSourcePrompt,
    parseRomanizeResponse,
    SPLIT_BILINGUAL_SCHEMA_NAME,
    SPLIT_BILINGUAL_JSON_SCHEMA,
    SPLIT_BILINGUAL_GEMINI_SCHEMA,
    buildBilingualSplitSystemPrompt,
    buildBilingualSplitSourcePrompt,
    parseBilingualSplitResponse,
};
