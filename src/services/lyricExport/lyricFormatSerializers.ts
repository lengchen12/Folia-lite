import type { Line, LyricData } from '../../types';

// src/services/lyricExport/lyricFormatSerializers.ts
// Subtitle / timed-lyric formats understood by other players, written from the same `LyricData`
// the rest of the export pipeline uses. These are pure string builders: no DOM, no filesystem, so
// they can be unit-tested and used from a worker later if the export grows.
//
// Deliberate scope: line and word timing, translations. Chorus ranges, background vocals and Folia
// render hints have no home in these formats and are simply not written — that is what `.fia` is
// for. Empty or untimed lines are dropped: an untimed line in a VTT cue would land at 00:00:00.

export type ExtraLyricExportFormat = 'vtt' | 'ttml' | 'qrc' | 'yrc' | 'krc';

export interface LyricFormatMeta {
    title?: string;
    artist?: string;
    album?: string;
    /** Language tag; only TTML uses it, and only as a hint for the reader. */
    language?: string;
}

export interface LyricFormatOptions {
    includeTranslation: boolean;
}

const seconds = (value: number): number => (Number.isFinite(value) && value > 0 ? value : 0);

const ms = (value: number): number => Math.round(seconds(value) * 1000);

const wordsOf = (line: Line): Array<{ text: string; startTime: number; endTime: number }> => {
    const words = Array.isArray(line.words) ? line.words : [];
    const usable = words.filter(word => typeof word.text === 'string' && word.text.length > 0);
    if (usable.length > 0) {
        return usable.map(word => ({ text: word.text, startTime: seconds(word.startTime), endTime: seconds(word.endTime) }));
    }
    return line.fullText ? [{ text: line.fullText, startTime: seconds(line.startTime), endTime: seconds(line.endTime) }] : [];
};

const timedLines = (lyrics: LyricData): Array<{ index: number; line: Line; startMs: number; endMs: number }> => (
    lyrics.lines
        .map((line, index) => ({ index, line, startMs: ms(line.startTime), endMs: ms(line.endTime) }))
        // A line with no words has nothing to show; a line with no times cannot be placed.
        .filter(entry => entry.endMs > entry.startMs && entry.line.fullText.trim().length > 0)
);

const translatePair = (line: Line, options: LyricFormatOptions): string[] => (
    options.includeTranslation && line.translation ? [line.translation] : []
);

const pad = (value: number, width: number): string => String(Math.trunc(value)).padStart(width, '0');

/** `HH:MM:SS.mmm` — VTT and TTML both accept it. */
const clockTime = (value: number): string => {
    const total = ms(value);
    const hours = Math.floor(total / 3_600_000);
    const minutes = Math.floor((total % 3_600_000) / 60_000);
    const secs = Math.floor((total % 60_000) / 1000);
    return `${pad(hours, 2)}:${pad(minutes, 2)}:${pad(secs, 2)}.${pad(total % 1000, 3)}`;
};

/** `[mm:ss.xx]` — the LRC clock, also used inside TTML-free tools. */
const lrcClock = (value: number): string => {
    const total = ms(value);
    const minutes = Math.floor(total / 60_000);
    const secs = Math.floor((total % 60_000) / 1000);
    const centis = Math.floor((total % 1000) / 10);
    return `[${pad(minutes, 2)}:${pad(secs, 2)}.${pad(centis, 2)}]`;
};

const xml = (text: string): string => (
    text
        .replace(/&/g, '&amp;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;')
        .replace(/"/g, '&quot;')
        .replace(/'/g, '&apos;')
);

/** WebVTT: one cue per line, translation as a second line inside the same cue. */
export const serializeVtt = (lyrics: LyricData, options: LyricFormatOptions): string => {
    const blocks = timedLines(lyrics).map(({ line, startMs, endMs }) => (
        [
            `${clockTime(startMs / 1000)} --> ${clockTime(endMs / 1000)}`,
            [line.fullText.trim(), ...translatePair(line, options)].join('\n'),
        ].join('\n')
    ));
    return ['WEBVTT', ...blocks].join('\n\n') + '\n';
};

/** TTML: one `<p>` per line, `<span>` per word when the line has word timing. */
export const serializeTtml = (lyrics: LyricData, meta: LyricFormatMeta, options: LyricFormatOptions): string => {
    const paragraphs = timedLines(lyrics).map(({ line, startMs, endMs }) => {
        const words = wordsOf(line);
        const wordy = words.length > 1 && words.some(word => word.startTime > 0 || word.endTime > 0);
        const body = wordy
            ? words.map(word => (
                `<span begin="${clockTime(word.startTime)}" end="${clockTime(word.endTime)}">${xml(word.text)}</span>`
            )).join('')
            : xml(line.fullText.trim());
        const translation = options.includeTranslation && line.translation
            ? `\n      <span ttm:role="x-translation">${xml(line.translation)}</span>`
            : '';
        return `    <p begin="${clockTime(startMs / 1000)}" end="${clockTime(endMs / 1000)}">${body}${translation}</p>`;
    });
    const head = [
        '<?xml version="1.0" encoding="UTF-8"?>',
        `<tt xmlns="http://www.w3.org/ns/ttml" xmlns:ttm="http://www.w3.org/ns/ttml#metadata"${
            meta.language ? ` xml:lang="${xml(meta.language)}"` : ''
        }>`,
        '  <head>',
        '    <metadata>',
        meta.title ? `      <ttm:title>${xml(meta.title)}</ttm:title>` : '',
        meta.artist ? `      <ttm:copyright>${xml(meta.artist)}</ttm:copyright>` : '',
        '    </metadata>',
        '    <styling>',
        '      <style xml:id="lyrics" tts:fontFamily="sansSerif" tts:textAlign="center"/>',
        '    </styling>',
        '  </head>',
        '  <body>',
        '    <div style="lyrics">',
    ].filter(Boolean);
    return [...head, ...paragraphs, '    </div>', '  </body>', '</tt>'].join('\n') + '\n';
};

const headerLines = (meta: LyricFormatMeta, album = true): string[] => [
    meta.title ? `[ti:${meta.title}]` : '',
    meta.artist ? `[ar:${meta.artist}]` : '',
    album && meta.album ? `[al:${meta.album}]` : '',
    '[by:Folia]',
    '[offset:0]',
].filter(Boolean);

/**
 * QRC (QQ Music): `[lineStart,lineDuration]text(wordStart,wordDuration)word...`, where a word's
 * start is relative to its line. Multi-word lines keep their spaces inside the text run.
 */
export const serializeQrc = (lyrics: LyricData, meta: LyricFormatMeta, options: LyricFormatOptions): string => {
    const lines = timedLines(lyrics).map(({ line, startMs, endMs }) => {
        const lineStart = startMs;
        const lineDuration = endMs - startMs;
        const text = line.fullText.trim();
        const words = wordsOf(line);
        const timed = words.length > 1 && words.some(word => word.endTime > word.startTime);
        const body = timed
            ? words.map((word) => {
                const relative = Math.max(0, ms(word.startTime) - lineStart);
                const duration = Math.max(0, ms(word.endTime) - ms(word.startTime));
                return `(${relative},${duration})${word.text}`;
            }).join('')
            : text;
        const translation = options.includeTranslation && line.translation
            ? `\n[${lineStart},${lineDuration}]${line.translation}`
            : '';
        return `[${lineStart},${lineDuration}]${body}${translation}`;
    });
    return [...headerLines(meta), ...lines].join('\n') + '\n';
};

/**
 * YRC (NetEase Cloud Music): `[lineStart,lineDuration](wordStart,wordDuration,0)word...`, the third
 * field reserved by the format. Word starts are relative to the line, as in QRC.
 */
export const serializeYrc = (lyrics: LyricData, meta: LyricFormatMeta, options: LyricFormatOptions): string => {
    const lines = timedLines(lyrics).map(({ line, startMs, endMs }) => {
        const lineStart = startMs;
        const lineDuration = endMs - startMs;
        const words = wordsOf(line);
        const body = words.map((word) => {
            const relative = Math.max(0, ms(word.startTime) - lineStart);
            const duration = Math.max(0, ms(word.endTime) - ms(word.startTime));
            return `(${relative},${duration},0)${word.text}`;
        }).join('');
        const translation = options.includeTranslation && line.translation
            ? `\n[${lineStart},${lineDuration}]${line.translation}`
            : '';
        return `[${lineStart},${lineDuration}]${body}${translation}`;
    });
    return [...headerLines(meta), ...lines].join('\n') + '\n';
};

/**
 * KRC (Kugou): a `[krc]` marker, the same bracketed headers, then
 * `[lineStart,lineDuration]<wordStart,wordDuration,0>word...` with word starts relative to the
 * line. Kugou wraps real files in an XOR/zip container; this is the plain-text body, which is what
 * other players and converters read.
 */
export const serializeKrc = (lyrics: LyricData, meta: LyricFormatMeta, options: LyricFormatOptions): string => {
    const total = timedLines(lyrics).reduce((last, entry) => Math.max(last, entry.endMs), 0);
    const head = ['[krc]', ...headerLines(meta), `[total:${total}]`];
    const lines = timedLines(lyrics).map(({ line, startMs, endMs }) => {
        const lineStart = startMs;
        const lineDuration = endMs - startMs;
        const words = wordsOf(line);
        const body = words.map((word) => {
            const relative = Math.max(0, ms(word.startTime) - lineStart);
            const duration = Math.max(0, ms(word.endTime) - ms(word.startTime));
            return `<${relative},${duration},0>${word.text}`;
        }).join('');
        const translation = options.includeTranslation && line.translation
            ? `\n[${lineStart},${lineDuration}]${line.translation}`
            : '';
        return `[${lineStart},${lineDuration}]${body}${translation}`;
    });
    return [...head, ...lines].join('\n') + '\n';
};

/** Plain text fallback: one line per lyric line, nothing else. Used by tests and by "copy text". */
export const serializePlainText = (lyrics: LyricData, options: LyricFormatOptions): string => (
    timedLines(lyrics)
        .flatMap(({ line }) => [line.fullText.trim(), ...translatePair(line, options)])
        .join('\n') + '\n'
);

/** LRC clock exposed for callers that build enhanced LRC from their own loops. */
export const formatLrcTimestamp = (value: number): string => lrcClock(value);
