'use strict';

// shared/lyricsPolishPrompt.cjs
// CommonJS mirror of shared/lyricsPolishPrompt.mjs for Electron's main process.
// Kept textually identical below this header; the unit test asserts the two agree.
// Prompt and response parser for "polish this machine-transcribed lyric draft": punctuation,
// spacing and obvious homophone fixes, with the line count held fixed so the timings we already
// derived stay valid. Shared by the Electron main process (mirrored in the .cjs file, which a unit
// test holds to the same behaviour) and by anything that wants to ask the model itself.

const POLISH_SCHEMA_NAME = 'lyric_text_polish';

// Structured-output schema for the OpenAI path. Every other OpenAI-compatible provider gets
// `{ type: 'json_object' }` and is held to this shape by parsePolishResponse instead.
const POLISH_JSON_SCHEMA = {
    type: 'object',
    additionalProperties: false,
    properties: {
        lines: {
            type: 'array',
            items: { type: 'string' },
        },
    },
    required: ['lines'],
};

// Gemini's schema dialect (uppercase type names, no additionalProperties). Sending only
// `responseMimeType` lets the model invent its own shape: the segmentation task measured the same
// request returning 7KB, 14KB and 37KB on consecutive runs once nothing constrained it.
const POLISH_GEMINI_SCHEMA = {
    type: 'OBJECT',
    properties: {
        lines: {
            type: 'ARRAY',
            description: 'One entry per input line, in order: the same line with punctuation and obvious transcription errors fixed.',
            items: { type: 'STRING' },
        },
    },
    required: ['lines'],
};

// A draft line costs noticeably more output tokens than a segmentation index (it is the whole line
// again), so the cap is generous; POLISH_CHUNK_LINES keeps any single request far below it.
const POLISH_MAX_OUTPUT_TOKENS = 8192;

// Lines per request. 60 Chinese lines is roughly 2-3k output tokens, well inside the cap, and keeps
// latency and the damage from one bad response small. The caller issues the chunks one at a time.
const POLISH_CHUNK_LINES = 60;

/**
 * How the model is told what this job is. The rules are mostly prohibitions, because the failure
 * modes that matter here are editorial (merging lines, translating, tidying away what was sung).
 */
const buildPolishSystemPrompt = () => [
    'You are proofreading the text of one song, line by line.',
    'The text was produced by an automatic speech recogniser, so it may be missing punctuation,',
    'run words together, or contain homophone mistakes (for example 再/在, 的/得/地, 他/她/它).',
    '',
    'Your job is to fix exactly that: punctuation, spacing between Chinese and Latin text, and',
    'mistakes that are clearly the same sound written with the wrong characters.',
    '',
    'Rules, in order of importance:',
    '1. Output exactly one string per input line, in the same order. Never add, drop, merge or split',
    '   lines: the timings of every line are already fixed.',
    '2. Keep what the singer actually sang. Do not translate, do not rewrite for style, do not add',
    '   words that were never there, and do not censor anything.',
    '3. A line that is already correct must be returned unchanged, character for character.',
    '4. If a line is only breathing or filler sounds ("嗯", "啊", "oh"), return it as it is.',
    '5. Do not add a song title, a heading, numbering, explanations or markdown.',
    '',
    'Answer with JSON only: {"lines": ["first line", "second line", ...]}.',
].join('\n');

/**
 * The user message: what the song is called plus the numbered lines. Numbering is what makes a
 * dropped or duplicated line visible to parsePolishResponse later.
 *
 * @param {readonly string[]} lines
 * @param {{ title?: string | null; artist?: string | null }} [meta]
 */
const buildPolishSourcePrompt = (lines, meta = {}) => {
    const title = typeof meta.title === 'string' && meta.title.trim() ? meta.title.trim() : '';
    const artist = typeof meta.artist === 'string' && meta.artist.trim() ? meta.artist.trim() : '';
    const heading = title && artist ? `Song: ${title} — ${artist}` : title ? `Song: ${title}` : 'Song: (title unknown)';
    const numbered = lines.map((line, index) => `${index + 1}. ${String(line ?? '')}`).join('\n');
    return [
        heading,
        '',
        `Proofread these ${lines.length} lyric lines and return exactly ${lines.length} strings, in order.`,
        '',
        numbered,
    ].join('\n');
};

const POLISHED_LINE_MAX_CHARS = 400;

/** Trim, drop wrapping quotes and collapse runs of spaces; never returns null. */
const normalizePolishedLine = (value) => String(value ?? '')
    .replace(/^\s*["'“”‘’]+|["'“”‘’]+\s*$/g, '')
    .replace(/[ \t]{2,}/g, ' ')
    .trim();

/**
 * Pull the array out of whatever the model answered. Providers wrap JSON in a fenced block often
 * enough that unwrapping it is cheaper than failing.
 *
 * @param {unknown} raw
 * @returns {unknown}
 */
const extractPolishPayload = (raw) => {
    if (raw && typeof raw === 'object') {
        return raw;
    }
    if (typeof raw !== 'string') {
        throw new Error('Polish response was not text');
    }
    const withoutFence = raw.trim().replace(/^```(?:json)?\s*/i, '').replace(/```\s*$/i, '').trim();
    try {
        return JSON.parse(withoutFence);
    } catch {
    // Some models prepend a sentence; fall back to the outermost braces.
        const start = withoutFence.indexOf('{');
        const end = withoutFence.lastIndexOf('}');
        if (start >= 0 && end > start) {
            try {
                return JSON.parse(withoutFence.slice(start, end + 1));
            } catch {
                // fall through to the error below
            }
        }
        throw new Error('Polish response was not JSON');
    }
};

/**
 * Validate and normalise one answer against the lines that were sent.
 *
 * Rejects only on a structural problem (not JSON, not an array, wrong length) because those mean
 * the answer cannot be mapped onto timings at all. A line that comes back unchanged is reported
 * through `changed`, not through `rejections`: leaving a good line alone is the instruction.
 *
 * @param {unknown} raw
 * @param {readonly string[]} expectedLines
 * @returns {{ lines: string[]; changed: number; rejections: string[] }}
 */
const parsePolishResponse = (raw, expectedLines) => {
    const payload = extractPolishPayload(raw);
    const rows = Array.isArray(payload) ? payload : (payload && Array.isArray(payload.lines) ? payload.lines : null);
    if (!rows) {
        throw new Error('Polish response had no lines array');
    }
    if (rows.length !== expectedLines.length) {
        throw new Error(`Polish changed the line count: expected ${expectedLines.length}, got ${rows.length}`);
    }

    const lines = [];
    const rejections = [];
    let changed = 0;
    rows.forEach((row, index) => {
        const original = String(expectedLines[index] ?? '');
        if (typeof row !== 'string') {
            rejections.push(`line ${index + 1}: not a string`);
            lines.push(original);
            return;
        }
        const cleaned = normalizePolishedLine(row);
        if (!cleaned || cleaned.length > POLISHED_LINE_MAX_CHARS) {
            rejections.push(`line ${index + 1}: ${cleaned ? 'too long' : 'empty'}`);
            lines.push(original);
            return;
        }
        if (cleaned !== original) {
            changed += 1;
        }
        lines.push(cleaned);
    });

    return { lines, changed, rejections };
};

/**
 * Split the lines into request-sized runs. Returned as `[start, end)` index pairs so the caller can
 * put each answer back where it came from without copying the array around.
 *
 * @param {number} count
 * @param {number} [size]
 * @returns {Array<{ start: number; end: number }>}
 */
const planPolishChunks = (count, size = POLISH_CHUNK_LINES) => {
    const chunks = [];
    const step = Math.max(1, Math.floor(size));
    for (let start = 0; start < count; start += step) {
        chunks.push({ start, end: Math.min(count, start + step) });
    }
    return chunks;
};

module.exports = {
    POLISH_SCHEMA_NAME,
    POLISH_JSON_SCHEMA,
    POLISH_GEMINI_SCHEMA,
    POLISH_MAX_OUTPUT_TOKENS,
    POLISH_CHUNK_LINES,
    POLISHED_LINE_MAX_CHARS,
    buildPolishSystemPrompt,
    buildPolishSourcePrompt,
    parsePolishResponse,
    planPolishChunks,
    normalizePolishedLine,
};
