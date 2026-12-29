#!/usr/bin/env node
/**
 * Shared helpers for the "word-by-word lyrics accuracy vs an independent reference" experiment.
 *
 * The reference is an LDDC-enhanced LRC file (`[line]<word>word…`), NOT ground truth: it is itself
 * algorithm-generated. Everything here therefore measures *agreement with an independent reference*,
 * never "error against truth".
 *
 * Used by: wordref-reference.mjs, wordref-offline.mjs, wordref-cdp.mjs, wordref-report.mjs.
 */
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

/** The eight reference files, and the library titles they should be matched to. */
export const REFERENCE_SONGS = [
    { key: 'my-heart', file: 'Celine Dion - My Heart Will Go on.lrc', title: 'My Heart Will Go on', artist: 'Celine Dion' },
    { key: 'qinggewang', file: '古巨基 - 情歌王.lrc', title: '情歌王', artist: '古巨基' },
    { key: 'nanniandejing', file: '周华健 - 难念的经.lrc', title: '难念的经', artist: '周华健' },
    { key: 'kuailechongbai', file: '张韶涵;潘玮柏 - 快乐崇拜.lrc', title: '快乐崇拜', artist: '张韶涵' },
    { key: 'shanqiu', file: '李宗盛 - 山丘.lrc', title: '山丘', artist: '李宗盛' },
    { key: 'ruyuan', file: '王菲 - 如愿.lrc', title: '如愿', artist: '王菲' },
    { key: 'fukua', file: '陈奕迅 - 浮夸.lrc', title: '浮夸', artist: '陈奕迅' },
    { key: 'putaochengshushi', file: '陈奕迅 - 葡萄成熟时.lrc', title: '葡萄成熟时', artist: '陈奕迅' },
];

// ---- LDDC parsing ---------------------------------------------------------------------------

const META_LINE = /^\[([a-z]+):(.*)\]$/iu;
const WORD_TAG = /<(\d+):(\d+(?:\.\d+)?)>([\s\S]*?)(?=<\d+:\d|$)/gu;

const stampSeconds = (minutes, seconds) => Number(minutes) * 60 + Number(seconds);

/**
 * Parses an LDDC enhanced LRC file.
 * Returns `{ meta, lines, issues }` where each line is `{ start, end, tokens: [{ text, start }] }`.
 * `end` is the last tag on the line (the empty tag LDDC writes after the final word); it falls back
 * to the next line's start when the file omits it.
 */
export const parseEnhancedLrc = (text, { file = '' } = {}) => {
    const meta = {};
    const issues = [];
    const rawLines = [];
    for (const raw of String(text).replace(/\r\n?/gu, '\n').split('\n')) {
        const trimmed = raw.trim();
        if (!trimmed) continue;
        const asMeta = META_LINE.exec(trimmed);
        if (asMeta && !/^\d+$/u.test(asMeta[1])) {
            meta[asMeta[1].toLowerCase()] = asMeta[2].trim();
            continue;
        }
        const startMatch = /^\[(\d+):(\d+(?:\.\d+)?)\]/u.exec(trimmed);
        if (!startMatch) {
            issues.push({ kind: 'unparsed-line', raw: trimmed.slice(0, 80) });
            continue;
        }
        const start = stampSeconds(startMatch[1], startMatch[2]);
        const body = trimmed.slice(startMatch[0].length);
        const tokens = [];
        let lastTag;
        WORD_TAG.lastIndex = 0;
        for (let match = WORD_TAG.exec(body); match !== null; match = WORD_TAG.exec(body)) {
            const at = stampSeconds(match[1], match[2]);
            const value = match[3];
            if (value.trim().length === 0) continue; // the line-end marker carries no text
            tokens.push({ text: value, start: at });
        }
        if (!body.includes('<')) issues.push({ kind: 'line-without-word-tags', raw: trimmed.slice(0, 80) });
        const bodyTags = [...body.matchAll(/<(\d+):(\d+(?:\.\d+)?)>/gu)];
        if (bodyTags.length === 0) lastTag = null;
        else lastTag = stampSeconds(bodyTags[bodyTags.length - 1][1], bodyTags[bodyTags.length - 1][2]);
        rawLines.push({ start, end: lastTag, tokens });
    }
    for (let index = 0; index < rawLines.length; index += 1) {
        const line = rawLines[index];
        const next = rawLines[index + 1];
        if (line.end === null || !(line.end > line.start)) line.end = next ? next.start : line.start;
    }
    return { file, meta, lines: rawLines, issues };
};

// ---- text normalisation / classification ----------------------------------------------------

/** Everything that is not a letter, a digit or a CJK character: used for the character alignment. */
export const normalizeText = text => String(text ?? '').normalize('NFKC').toLowerCase().replace(/[^\p{L}\p{N}]/gu, '');

const CREDIT_WORDS = /(作词|作曲|编曲|填词|原唱|演唱|翻唱|出品|制作|监制|混音|母带|和声|和音|Bvox|吉他|贝斯|贝司|鼓|钢琴|弦乐|提琴|大提琴|小提琴|中提琴|小号|大号|长号|圆号|萨克斯|长笛|单簧管|双簧管|打击乐|合成器|编程|录音|统筹|企划|营销|发行|OP|SP|ISRC|版权|授权|策划|设计|美术|封面|导演|剪辑|摄影|配唱|人声|音频|后期|词|曲|lyrics?\s*by|composed?\s*by|composer|producer|produced|arranged?|arranger|written?\s*by|writer|mixed?\s*by|mixer|mastered?\s*by|mastering|vocal\s*(?:edit|edite|editing|producer|director)|recorded?\s*by|recording|engineer|programming|guitars?|bass|drums?|piano|keyboards?|strings?|violin|viola|cello|synthesizer|orchestrat|artwork|design|cover|photograph|publisher|publishing|copyright|studio)/iu;
export const isCreditLine = text => {
    const prefix = /^([^:：]{0,26})[:：]/u.exec(String(text).trim());
    return prefix !== null && CREDIT_WORDS.test(prefix[1]);
};
export const NOTE_LINE = /^[【[][^】\]]*[】\]]$/u;
export const PLACEHOLDER_LINE = /^[\s.·•…—\-_~*＊、,，。!！?？]+$/u;
export const SPEAKER_LINE = /^(?:男|女|合|合唱|对唱|独唱|伴唱|主唱|和声|旁白|rap|RAP)\s*[:：]?\s*$/u;
export const BATCH_MARKER_LINE = /^(?:机器批量生成|machine[\s-]*generated)$/iu;

/** "珊瑚海 - 周杰伦 / 梁心颐" at the top of a tagged file is a title card, not a sung line. */
export const isTitleCard = (line, index, lines) => {
    if (index > 2 || !/[-–—]/u.test(line.text ?? '')) return false;
    const next = lines[index + 1];
    return !next || next.start - line.start > 4;
};

const SPEAKER_PREFIX = /^(?:男|女|合|合唱|对唱|独唱|伴唱|主唱|和声|旁白|rap)\s*[:：]\s*/iu;

/** Removes a leading duet/speaker label ("男：", "合：") spread across the first tokens. */
const stripSpeakerPrefix = tokens => {
    const prefix = SPEAKER_PREFIX.exec(tokens.map(token => token.text).join(''));
    if (!prefix) return tokens;
    let remaining = prefix[0].length;
    const stripped = [];
    for (const token of tokens) {
        if (remaining >= token.text.length) {
            remaining -= token.text.length;
            continue;
        }
        const text = remaining > 0 ? token.text.slice(remaining) : token.text;
        remaining = 0;
        if (text.trim()) stripped.push({ ...token, text });
    }
    return stripped;
};

export const isNonSungLine = (text) => {
    const trimmed = String(text).trim();
    if (!trimmed) return true;
    if (isCreditLine(trimmed)) return true;
    if (NOTE_LINE.test(trimmed)) return true;
    if (PLACEHOLDER_LINE.test(trimmed)) return true;
    if (SPEAKER_LINE.test(trimmed)) return true;
    if (BATCH_MARKER_LINE.test(trimmed)) return true;
    return false;
};

/** Dice coefficient on character bigrams, used to decide which of two same-start lines is the real one. */
export const textSimilarity = (left, right) => {
    const a = normalizeText(left);
    const b = normalizeText(right);
    if (!a || !b) return 0;
    if (a === b) return 1;
    if (a.length < 2 || b.length < 2) return a.includes(b) || b.includes(a) ? 0.5 : 0;
    const grams = new Map();
    for (let index = 0; index + 1 < a.length; index += 1) {
        const gram = a.slice(index, index + 2);
        grams.set(gram, (grams.get(gram) ?? 0) + 1);
    }
    let hits = 0;
    let total = 0;
    for (let index = 0; index + 1 < b.length; index += 1) {
        const gram = b.slice(index, index + 2);
        const left = grams.get(gram) ?? 0;
        if (left > 0) {
            grams.set(gram, left - 1);
            hits += 1;
        }
        total += 1;
    }
    const totalA = Math.max(0, a.length - 1);
    return total + totalA === 0 ? 0 : (2 * hits) / (total + totalA);
};

/**
 * Cleans a parsed LDDC file into a line → token reference.
 *
 * - drops credits / notes / placeholders / speaker-only lines / title cards;
 * - drops duplicate-start lines (the translation of a bilingual file is written on a second
 *   `[start]` line with the same start; keep the line that looks more like the library lyric text,
 *   breaking ties on "has per-word tags", because translations usually get one block token);
 * - drops tokens whose text is only punctuation or whitespace.
 */
export const cleanReference = (parsed, { libraryTexts = [], title = '' } = {}) => {
    const removed = { credit: 0, note: 0, placeholder: 0, speaker: 0, titleCard: 0, translation: 0, emptyToken: 0, emptyLine: 0 };
    const stage = [];
    parsed.lines.forEach((line, index) => {
        const tokens = stripSpeakerPrefix(line.tokens);
        const text = tokens.map(token => token.text).join('').trim();
        const asLine = { ...line, tokens, text };
        if (!text) { removed.emptyLine += 1; return; }
        if (isNonSungLine(text)) {
            if (isCreditLine(text)) removed.credit += 1;
            else if (NOTE_LINE.test(text.trim())) removed.note += 1;
            else if (PLACEHOLDER_LINE.test(text.trim())) removed.placeholder += 1;
            else if (SPEAKER_LINE.test(text.trim())) removed.speaker += 1;
            else removed.emptyLine += 1;
            return;
        }
        stage.push({ line: asLine, index });
    });
    // Title cards are judged after credits are gone but against the original ordering context.
    const afterCards = [];
    stage.forEach((entry, position) => {
        if (isTitleCard(entry.line, position, stage.map(item => item.line))) { removed.titleCard += 1; return; }
        afterCards.push(entry);
    });
    // Duplicate starts: group, keep one.
    const groups = new Map();
    afterCards.forEach(entry => {
        const bucket = Math.round(entry.line.start * 100) / 100;
        if (!groups.has(bucket)) groups.set(bucket, []);
        groups.get(bucket).push(entry);
    });
    const kept = [];
    const libraryScore = text => {
        if (libraryTexts.length === 0) return 0;
        let best = 0;
        for (const candidate of libraryTexts) {
            const score = textSimilarity(text, candidate);
            if (score > best) best = score;
        }
        return best;
    };
    for (const [, entries] of groups) {
        if (entries.length === 1) { kept.push(entries[0]); continue; }
        const scored = entries.map(entry => ({
            entry,
            similar: libraryScore(entry.line.text),
            tokens: entry.line.tokens.length,
        }));
        const winner = scored.slice().sort((left, right) => (
            right.similar - left.similar ||
            right.tokens - left.tokens ||
            left.entry.line.tokens[0]?.start - right.entry.line.tokens[0]?.start ||
            left.entry.index - right.entry.index
        ))[0];
        kept.push(winner.entry);
        removed.translation += entries.length - 1;
    }
    kept.sort((left, right) => left.index - right.index);
    const lines = [];
    for (const entry of kept) {
        const tokens = [];
        for (const token of entry.line.tokens) {
            if (normalizeText(token.text).length === 0) { removed.emptyToken += 1; continue; }
            tokens.push({ text: token.text.trim(), start: token.start });
        }
        if (tokens.length === 0) { removed.emptyLine += 1; continue; }
        lines.push({
            text: entry.line.text,
            start: entry.line.start,
            end: entry.line.end,
            tokens,
        });
    }
    return { title, lines, tokens: lines.flatMap((line, lineIndex) => line.tokens.map((token, tokenIndex) => ({ ...token, line: lineIndex, token: tokenIndex }))), removed, meta: parsed.meta, issues: parsed.issues };
};

// ---- reference statistics -------------------------------------------------------------------

const quantile = (values, q) => {
    if (values.length === 0) return null;
    const sorted = values.slice().sort((left, right) => left - right);
    const position = (sorted.length - 1) * q;
    const low = Math.floor(position);
    const high = Math.ceil(position);
    if (low === high) return sorted[low];
    return sorted[low] + (sorted[high] - sorted[low]) * (position - low);
};

export const referenceStats = (reference, { durationSec = null } = {}) => {
    const intervals = [];
    for (const line of reference.lines) {
        for (let index = 1; index < line.tokens.length; index += 1) {
            intervals.push(line.tokens[index].start - line.tokens[index - 1].start);
        }
    }
    const lastTag = reference.lines.length ? reference.lines[reference.lines.length - 1].end : null;
    const zeroIntervals = intervals.filter(value => value <= 0.001).length;
    const bigIntervals = intervals.filter(value => value > 3).length;
    const lineGaps = reference.lines.slice(1).map((line, index) => line.start - reference.lines[index].end);
    return {
        title: reference.title,
        file: reference.file,
        meta: reference.meta,
        lines: reference.lines.length,
        tokens: reference.tokens.length,
        chars: reference.tokens.reduce((sum, token) => sum + normalizeText(token.text).length, 0),
        firstStartSec: reference.lines[0]?.start ?? null,
        lastEndSec: lastTag === null ? null : Number(lastTag.toFixed(2)),
        durationSec,
        lastTagVsDurationSec: durationSec !== null && lastTag !== null ? Number((durationSec - lastTag).toFixed(2)) : null,
        tokenInterval: {
            medianSec: Number((quantile(intervals, 0.5) ?? 0).toFixed(3)),
            p10Sec: Number((quantile(intervals, 0.1) ?? 0).toFixed(3)),
            p90Sec: Number((quantile(intervals, 0.9) ?? 0).toFixed(3)),
            zeroCount: zeroIntervals,
            above3sCount: bigIntervals,
        },
        lineStartGapMedianSec: Number(((quantile(lineGaps, 0.5) ?? 0)).toFixed(3)),
        removed: reference.removed,
        issues: reference.issues.slice(0, 5),
        issueCount: reference.issues.length,
        reliability: judgeReferenceReliability({ lines: reference.lines.length, tokens: reference.tokens.length, zeroIntervals, bigIntervals, intervals: intervals.length, durationSec, lastTag }),
    };
};

/** A coarse reliability label, so the report can say how much weight each song's numbers deserve. */
export const judgeReferenceReliability = ({ lines, tokens, zeroIntervals, bigIntervals, intervals, durationSec, lastTag }) => {
    const flags = [];
    if (lines < 20) flags.push('few-lines');
    if (tokens < 150) flags.push('few-tokens');
    if (intervals > 0 && zeroIntervals / intervals > 0.2) flags.push('many-zero-intervals');
    if (intervals > 0 && bigIntervals / intervals > 0.08) flags.push('many-large-gaps');
    if (durationSec !== null && lastTag !== null) {
        const delta = durationSec - lastTag;
        if (delta > 60) flags.push('ends-much-before-track');
        if (delta < -5) flags.push('tags-past-track-end');
    }
    return { label: flags.length === 0 ? 'ok' : flags.length <= 1 ? 'fair' : 'weak', flags };
};

// ---- character-level alignment and error metrics --------------------------------------------

/**
 * Aligns the reference token stream to a candidate word stream at character level (LCS), then for
 * every candidate word takes the *first* reference token that shares a matched character with it.
 * Returns per-word `{ delta, lineIndex, wordIndex, refTokenIndex, refStart }` measurements.
 */
export const measureWords = (reference, candidateLines) => {
    const refChars = [];
    const refOwner = [];
    reference.tokens.forEach((token, tokenIndex) => {
        for (const char of normalizeText(token.text)) {
            refChars.push(char);
            refOwner.push(tokenIndex);
        }
    });
    const wordChars = [];
    const wordOwner = [];
    const wordMeta = [];
    candidateLines.forEach((line, lineIndex) => {
        (line.words ?? []).forEach((word, wordIndex) => {
            const metaIndex = wordMeta.length;
            wordMeta.push({ lineIndex, wordIndex, word });
            for (const char of normalizeText(word.text)) {
                wordChars.push(char);
                wordOwner.push(metaIndex);
            }
        });
    });
    const n = refChars.length;
    const m = wordChars.length;
    if (n === 0 || m === 0) return { words: wordMeta.map(meta => ({ ...meta, delta: null })), refChars: n, wordChars: m };
    // LCS length tables, kept as Int32Array rows for traceback.
    const width = m + 1;
    const table = new Int32Array((n + 1) * width);
    for (let i = 1; i <= n; i += 1) {
        const rowBase = i * width;
        const prevBase = (i - 1) * width;
        const charA = refChars[i - 1];
        for (let j = 1; j <= m; j += 1) {
            const best = Math.max(table[prevBase + j], table[rowBase + j - 1], charA === wordChars[j - 1] ? table[prevBase + j - 1] + 1 : 0);
            table[rowBase + j] = best;
        }
    }
    const firstTokenOfWord = new Map();
    const matchedWords = new Set();
    let i = n;
    let j = m;
    while (i > 0 && j > 0) {
        if (refChars[i - 1] === wordChars[j - 1] && table[i * width + j] === table[(i - 1) * width + j - 1] + 1) {
            const wordIndex = wordOwner[j - 1];
            const tokenIndex = refOwner[i - 1];
            matchedWords.add(wordIndex);
            const existing = firstTokenOfWord.get(wordIndex);
            if (existing === undefined || tokenIndex < existing) firstTokenOfWord.set(wordIndex, tokenIndex);
            i -= 1;
            j -= 1;
            continue;
        }
        if (table[(i - 1) * width + j] >= table[i * width + j - 1]) i -= 1;
        else j -= 1;
    }
    const measured = wordMeta.map((meta, wordIndex) => {
        const tokenIndex = firstTokenOfWord.get(wordIndex);
        if (tokenIndex === undefined) return { ...meta, matched: false, delta: null };
        const token = reference.tokens[tokenIndex];
        return {
            ...meta,
            matched: true,
            refTokenIndex: tokenIndex,
            refStart: token.start,
            delta: Number((meta.word.startTime - token.start).toFixed(3)),
        };
    });
    return { words: measured, refChars: n, wordChars: m, coverage: measured.length === 0 ? 0 : matchedWords.size / measured.length };
};

export const errorStats = deltas => {
    const finite = deltas.filter(value => typeof value === 'number' && Number.isFinite(value));
    if (finite.length === 0) return { n: 0 };
    const abs = finite.map(value => Math.abs(value));
    return {
        n: finite.length,
        maeSec: Number((abs.reduce((sum, value) => sum + value, 0) / abs.length).toFixed(3)),
        medianAbsSec: Number((quantile(abs, 0.5) ?? 0).toFixed(3)),
        p90AbsSec: Number((quantile(abs, 0.9) ?? 0).toFixed(3)),
        maxAbsSec: Number(Math.max(...abs).toFixed(3)),
        signedMedianSec: Number((quantile(finite, 0.5) ?? 0).toFixed(3)),
        within50ms: Number((abs.filter(value => value <= 0.05).length / abs.length).toFixed(3)),
        within100ms: Number((abs.filter(value => value <= 0.1).length / abs.length).toFixed(3)),
        within200ms: Number((abs.filter(value => value <= 0.2).length / abs.length).toFixed(3)),
        within500ms: Number((abs.filter(value => value <= 0.5).length / abs.length).toFixed(3)),
        within1000ms: Number((abs.filter(value => value <= 1).length / abs.length).toFixed(3)),
        within2000ms: Number((abs.filter(value => value <= 2).length / abs.length).toFixed(3)),
    };
};

/**
 * Primary metric, exactly as specified for the experiment: for each produced word block, take the
 * *first reference token whose start falls inside that block*; delta = block.start − token.start.
 * This is local (repeated choruses cannot mis-align across the song) but a block that contains no
 * reference token start is unmatched.
 */
export const measureWordsTimeContainment = (reference, candidateLines) => {
    const tokenStarts = reference.tokens.map(token => token.start);
    const measurements = [];
    candidateLines.forEach((line, lineIndex) => {
        (line.words ?? []).forEach((word, wordIndex) => {
            const start = word.startTime;
            const end = word.endTime;
            let tokenIndex = -1;
            if (Number.isFinite(start) && Number.isFinite(end) && end > start) {
                tokenIndex = tokenStarts.findIndex(tokenStart => tokenStart >= start && tokenStart < end);
            }
            if (tokenIndex < 0) {
                measurements.push({ lineIndex, wordIndex, word, matched: false, delta: null });
                return;
            }
            const token = reference.tokens[tokenIndex];
            measurements.push({
                lineIndex,
                wordIndex,
                word,
                matched: true,
                refTokenIndex: tokenIndex,
                refStart: token.start,
                delta: Number((start - token.start).toFixed(3)),
            });
        });
    });
    return { words: measurements };
};

/**
 * Robustness check: pair produced lines with reference lines by text similarity plus time
 * proximity, then align characters inside each pair only. Immune to repeated-chorus mis-alignment
 * and to sections the two lyric versions do not share (those lines simply stay unmatched).
 */
export const measureWordsLineScoped = (reference, candidateLines, { timeToleranceSec = 20, minLineSimilarity = 0.5 } = {}) => {
    const referenceLines = reference.lines.map((line, index) => ({
        index,
        line,
        start: line.start,
        chars: normalizeText(line.tokens.map(token => token.text).join('')),
    }));
    const scored = [];
    candidateLines.forEach((candidate, candIndex) => {
        const candText = normalizeText((candidate.words ?? []).map(word => word.text).join(''));
        if (!candText) return;
        for (const ref of referenceLines) {
            if (!ref.chars) continue;
            scored.push({
                candIndex,
                ref,
                score: textSimilarity(candText, ref.chars),
                dt: Math.abs((candidate.startTime ?? 0) - ref.start),
            });
        }
    });
    scored.sort((left, right) => right.score - left.score || left.dt - right.dt);
    const takenCandidates = new Set();
    const takenRefs = new Set();
    const pairs = [];
    for (const item of scored) {
        if (takenCandidates.has(item.candIndex) || takenRefs.has(item.ref.index)) continue;
        if (item.score < minLineSimilarity || item.dt > timeToleranceSec) continue;
        takenCandidates.add(item.candIndex);
        takenRefs.add(item.ref.index);
        pairs.push(item);
    }
    pairs.sort((left, right) => left.candIndex - right.candIndex);

    const measurements = [];
    let unmatchedLines = 0;
    let unmatchedWords = 0;
    for (let candIndex = 0; candIndex < candidateLines.length; candIndex += 1) {
        const candidate = candidateLines[candIndex];
        const pair = pairs.find(item => item.candIndex === candIndex);
        if (!pair) {
            unmatchedLines += 1;
            unmatchedWords += candidate.words?.length ?? 0;
            continue;
        }
        const refTokens = pair.ref.line.tokens;
        const refChars = [];
        const refOwner = [];
        refTokens.forEach((token, tokenIndex) => {
            for (const char of normalizeText(token.text)) {
                refChars.push(char);
                refOwner.push(tokenIndex);
            }
        });
        const wordChars = [];
        const wordOwner = [];
        (candidate.words ?? []).forEach((word, wordIndex) => {
            for (const char of normalizeText(word.text)) {
                wordChars.push(char);
                wordOwner.push(wordIndex);
            }
        });
        const n = refChars.length;
        const m = wordChars.length;
        const firstTokenOfWord = new Map();
        if (n > 0 && m > 0) {
            const width = m + 1;
            const table = new Int32Array((n + 1) * width);
            for (let i = 1; i <= n; i += 1) {
                const rowBase = i * width;
                const prevBase = (i - 1) * width;
                for (let j = 1; j <= m; j += 1) {
                    const best = Math.max(table[prevBase + j], table[rowBase + j - 1], refChars[i - 1] === wordChars[j - 1] ? table[prevBase + j - 1] + 1 : 0);
                    table[rowBase + j] = best;
                }
            }
            let i = n;
            let j = m;
            while (i > 0 && j > 0) {
                if (refChars[i - 1] === wordChars[j - 1] && table[i * width + j] === table[(i - 1) * width + j - 1] + 1) {
                    const wordIndex = wordOwner[j - 1];
                    const tokenIndex = refOwner[i - 1];
                    const existing = firstTokenOfWord.get(wordIndex);
                    if (existing === undefined || tokenIndex < existing) firstTokenOfWord.set(wordIndex, tokenIndex);
                    i -= 1;
                    j -= 1;
                    continue;
                }
                if (table[(i - 1) * width + j] >= table[i * width + j - 1]) i -= 1;
                else j -= 1;
            }
        }
        (candidate.words ?? []).forEach((word, wordIndex) => {
            const tokenIndex = firstTokenOfWord.get(wordIndex);
            if (tokenIndex === undefined) {
                unmatchedWords += 1;
                measurements.push({ lineIndex: candIndex, wordIndex, word, matched: false, delta: null });
                return;
            }
            const token = refTokens[tokenIndex];
            measurements.push({
                lineIndex: candIndex,
                wordIndex,
                word,
                matched: true,
                refTokenIndex: tokenIndex,
                refStart: token.start,
                delta: Number((word.startTime - token.start).toFixed(3)),
            });
        });
    }
    return { words: measurements, unmatchedLines, unmatchedWords, matchedLines: pairs.length };
};

/** Splits a measurement set into line-head words (first word of the line) and inner words. */
export const splitHeadInner = measurements => {
    const head = [];
    const inner = [];
    for (const item of measurements) {
        if (!item.matched) continue;
        if (item.wordIndex === 0) head.push(item.delta);
        else inner.push(item.delta);
    }
    return { head: errorStats(head), inner: errorStats(inner), headCount: head.length, innerCount: inner.length };
};

// ---- enhanced LRC serializer (for human spot checks) ---------------------------------------

const formatClock = seconds => {
    const value = Math.max(0, seconds);
    const minutes = Math.floor(value / 60);
    const rest = value - minutes * 60;
    return `${String(minutes).padStart(2, '0')}:${rest.toFixed(2).padStart(5, '0')}`;
};

export const serializeEnhancedLrc = (lines, meta = {}) => {
    const header = Object.entries(meta).map(([key, value]) => `[${key}:${value}]`);
    const body = lines.map(line => {
        const words = line.words ?? [];
        const tags = words.map(word => `<${formatClock(word.startTime)}>${word.text}`).join('');
        const end = words.length ? formatClock(words[words.length - 1].endTime) : formatClock(line.endTime ?? line.startTime ?? 0);
        return `[${formatClock(line.startTime ?? 0)}]${tags}<${end}>`;
    });
    return `${header.join('\n')}\n\n${body.join('\n')}\n`;
};

// ---- file discovery -------------------------------------------------------------------------

export const listReferenceFiles = directory => {
    const entries = readdirSync(directory).filter(name => name.toLowerCase().endsWith('.lrc'));
    return REFERENCE_SONGS.map(song => ({ ...song, path: join(directory, song.file), exists: entries.includes(song.file) }));
};

export const readReference = (path, options) => {
    const text = readFileSync(path, 'utf8');
    return cleanReference(parseEnhancedLrc(text, { file: path }), options);
};

/** The ten word-timed sidecars found in the music library (8 LDDC enhanced LRC + 2 AMLL TTML). */
export const SIDECAR_SONGS = [
    { ...REFERENCE_SONGS[0], sidecar: 'Celine Dion/Céline Dion - My Heart Will Go on.lrc' },
    { ...REFERENCE_SONGS[1], sidecar: '古巨基/古巨基 - 情歌王.lrc' },
    { ...REFERENCE_SONGS[2], sidecar: '周华健/周华健 - 难念的经.lrc' },
    { ...REFERENCE_SONGS[3], sidecar: '张韶涵/张韶涵; 潘玮柏 - 快乐崇拜.lrc' },
    { ...REFERENCE_SONGS[4], sidecar: '李宗盛/李宗盛 - 山丘.lrc' },
    { ...REFERENCE_SONGS[5], sidecar: '王菲/王菲 - 如愿.lrc' },
    { ...REFERENCE_SONGS[6], sidecar: '陈奕迅/2005-06-07 U87/陈奕迅 - 浮夸.lrc' },
    { ...REFERENCE_SONGS[7], sidecar: '陈奕迅/2005-06-07 U87/陈奕迅 - 葡萄成熟时.lrc' },
    { key: 'zhuiguangzhe', title: '追光者', artist: '岑宁儿', sidecar: '岑宁儿/岑宁儿 - 追光者.ttml' },
    { key: 'ribuluo', title: '日不落', artist: '蔡依林', sidecar: '蔡依林/蔡依林 - 日不落.ttml' },
];

const XML_ENTITY = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'" };
const decodeXml = text => String(text).replace(/&(#x?[0-9a-f]+|amp|lt|gt|quot|apos);/giu, (match, body) => {
    if (body[0] === '#') {
        const code = body[1].toLowerCase() === 'x' ? Number.parseInt(body.slice(2), 16) : Number(body.slice(1));
        return Number.isFinite(code) ? String.fromCodePoint(code) : match;
    }
    return XML_ENTITY[body.toLowerCase()] ?? match;
});
const clockSeconds = value => {
    const text = String(value ?? '').trim();
    const parts = text.split(':').map(Number);
    if (parts.length === 1) return Number.isFinite(parts[0]) ? parts[0] : null;
    if (parts.some(part => !Number.isFinite(part)) || parts.length < 2 || parts.length > 3) return null;
    return parts.length === 3 ? parts[0] * 3600 + parts[1] * 60 + parts[2] : parts[0] * 60 + parts[1];
};
const xmlAttr = (attrs, name) => {
    const match = new RegExp(`(?:^|\\s)${name}\\s*=\\s*"([^"]*)"`, 'u').exec(attrs);
    return match ? decodeXml(match[1]) : null;
};

/**
 * Parses an AMLL-style TTML into the same `{ lines: [{ start, end, tokens }] }` shape as
 * parseEnhancedLrc. Every timed `<span>` becomes one token; paragraph text is their join.
 */
export const parseTtml = (text, { file = '' } = {}) => {
    const source = String(text).replace(/\r\n?/gu, '\n');
    const lines = [];
    const issues = [];
    for (const paragraph of source.matchAll(/<p\b([^>]*)>([\s\S]*?)<\/p>/gu)) {
        const attrs = paragraph[1];
        const start = clockSeconds(xmlAttr(attrs, 'begin'));
        let end = clockSeconds(xmlAttr(attrs, 'end'));
        if (start === null) {
            issues.push({ kind: 'ttml-p-without-begin', raw: paragraph[0].slice(0, 80) });
            continue;
        }
        const tokens = [];
        for (const span of paragraph[2].matchAll(/<span\b([^>]*)>([\s\S]*?)<\/span>/gu)) {
            const at = clockSeconds(xmlAttr(span[1], 'begin'));
            const spanEnd = clockSeconds(xmlAttr(span[1], 'end'));
            const value = decodeXml(span[2].replace(/<[^>]*>/gu, ''));
            if (at === null) continue;
            tokens.push({ text: value, start: at, ...(spanEnd !== null ? { end: spanEnd } : {}) });
        }
        if (tokens.length === 0) {
            const plain = decodeXml(paragraph[2].replace(/<[^>]*>/gu, '')).trim();
            if (plain) tokens.push({ text: plain, start, ...(end !== null ? { end } : {}) });
        }
        if (end === null) end = tokens.reduce((last, token) => Math.max(last, token.end ?? token.start), start);
        lines.push({ start, end, tokens });
    }
    for (let index = 0; index < lines.length; index += 1) {
        const line = lines[index];
        const next = lines[index + 1];
        if (!(line.end > line.start)) line.end = next ? Math.max(line.start, next.start) : line.start;
    }
    return { file, meta: {}, lines, issues };
};

export const readSidecarReference = (path, options) => {
    const text = readFileSync(path, 'utf8');
    const parsed = path.toLowerCase().endsWith('.ttml') ? parseTtml(text, { file: path }) : parseEnhancedLrc(text, { file: path });
    return cleanReference(parsed, options);
};

/** `--key=value` / `--flag` argument parsing shared by the CLIs. */
export const parseArgs = argv => {
    const options = {};
    for (let index = 0; index < argv.length; index += 1) {
        const arg = argv[index];
        if (!arg.startsWith('--')) continue;
        const body = arg.slice(2);
        const eq = body.indexOf('=');
        if (eq >= 0) {
            options[body.slice(0, eq)] = body.slice(eq + 1);
            continue;
        }
        const next = argv[index + 1];
        if (next !== undefined && !next.startsWith('--')) {
            options[body] = next;
            index += 1;
        } else {
            options[body] = true;
        }
    }
    return options;
};
