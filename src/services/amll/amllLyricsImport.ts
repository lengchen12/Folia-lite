// AMLL 候选筛选/排序与 TTML → `.fia` 转换。全部为纯函数，便于单测。
import { parseLyricsByFormat } from '../../utils/lyrics/parserCore';
import {
    buildFoliaLyricDocument,
    serializeFoliaLyricDocument,
} from '../../utils/lyrics/foliaLyricDocument';
import type { LyricData, Line } from '../../types';
import { normalizeSearchText } from '../../library/search/searchLocalLibrary';
import type { AmllSearchCandidate } from './amllApi';

export interface AmllSongMeta {
    key?: string;
    title?: string;
    artist?: string;
    album?: string;
    durationMs?: number;
}

export type AmllImportFailureReason = 'empty' | 'parse-failed' | 'no-lines' | 'untimed';

export interface AmllParsedLyrics {
    fia: string;
    lines: number;
    chars: number;
    lyrics: LyricData;
}

export type AmllImportResult =
    | { ok: true; data: AmllParsedLyrics }
    | { ok: false; reason: AmllImportFailureReason; message?: string };

export interface AmllCandidateQuery {
    title: string;
    artist?: string;
}

const isFiniteTime = (value: unknown): value is number => (
    typeof value === 'number' && Number.isFinite(value) && value >= 0
);

const hasTiming = (line: Line): boolean => (
    isFiniteTime(line.startTime)
    && isFiniteTime(line.endTime)
    && line.endTime > line.startTime
    && (typeof line.fullText !== 'string' || line.fullText.trim().length > 0)
);

/**
 * 解析 AMLL 返回的原始 TTML 文本，校验非空且逐行带有效起止时间，
 * 再按现有 `.fia` 文档格式打包成线上歌词来源。
 */
export const parseAmllRawLyrics = (raw: string, meta: AmllSongMeta = {}): AmllImportResult => {
    if (typeof raw !== 'string' || raw.trim().length === 0) {
        return { ok: false, reason: 'empty' };
    }
    let lyrics: LyricData;
    try {
        lyrics = parseLyricsByFormat('ttml', raw);
    } catch (error) {
        return {
            ok: false,
            reason: 'parse-failed',
            message: error instanceof Error ? error.message : undefined,
        };
    }
    const sourceLines = Array.isArray(lyrics.lines) ? lyrics.lines : [];
    const nonEmptyLines = sourceLines.filter(line => typeof line.fullText === 'string' && line.fullText.trim().length > 0);
    if (nonEmptyLines.length === 0) {
        return { ok: false, reason: 'no-lines' };
    }
    if (!nonEmptyLines.every(hasTiming)) {
        return { ok: false, reason: 'untimed' };
    }
    const normalized: LyricData = { ...lyrics, lines: nonEmptyLines };
    let fia: string;
    try {
        const document = buildFoliaLyricDocument(normalized, {
            source: 'online',
            song: {
                key: meta.key,
                title: meta.title,
                artist: meta.artist,
                album: meta.album,
                durationMs: meta.durationMs,
            },
        });
        fia = serializeFoliaLyricDocument(document);
    } catch (error) {
        return {
            ok: false,
            reason: 'parse-failed',
            message: error instanceof Error ? error.message : undefined,
        };
    }
    return {
        ok: true,
        data: {
            fia,
            lines: nonEmptyLines.length,
            chars: nonEmptyLines.reduce((total, line) => total + line.fullText.trim().length, 0),
            lyrics: normalized,
        },
    };
};

const hasMusicIds = (candidate: AmllSearchCandidate): boolean => (
    typeof candidate.platformId === 'string'
    && candidate.platformId.trim().length > 0
    && (
        candidate.ncmMusicIds.some(id => typeof id === 'string' && id.trim().length > 0)
        || candidate.qqMusicIds.some(id => typeof id === 'string' && id.trim().length > 0)
    )
);

/** 过滤掉拿不到平台歌词 ID 的候选。 */
export const filterAmllCandidates = (candidates: readonly AmllSearchCandidate[]): AmllSearchCandidate[] => (
    candidates.filter(hasMusicIds)
);

const normalizeText = (value: unknown): string => (
    typeof value === 'string' ? normalizeSearchText(value) : ''
);

const bigrams = (value: string): Map<string, number> => {
    const map = new Map<string, number>();
    for (let index = 0; index < value.length - 1; index += 1) {
        const gram = value.slice(index, index + 2);
        map.set(gram, (map.get(gram) ?? 0) + 1);
    }
    return map;
};

/** Dice 系数；长度为 1 的字符串按整串相等比较。 */
const diceCoefficient = (left: string, right: string): number => {
    if (!left || !right) return 0;
    if (left === right) return 1;
    if (left.length < 2 || right.length < 2) return 0;
    const a = bigrams(left);
    const b = bigrams(right);
    let overlap = 0;
    for (const [gram, count] of a) {
        const other = b.get(gram);
        if (other) overlap += Math.min(count, other);
    }
    const total = (left.length - 1) + (right.length - 1);
    return total > 0 ? (2 * overlap) / total : 0;
};

const nameSimilarity = (left: string, right: string): number => {
    if (!left || !right) return 0;
    if (left === right) return 1;
    const dice = diceCoefficient(left, right);
    if (left.includes(right) || right.includes(left)) {
        const shorter = Math.min(left.length, right.length);
        const longer = Math.max(left.length, right.length);
        return Math.max(0.85, 0.6 + 0.4 * (shorter / longer), dice);
    }
    return dice;
};

const bestSimilarity = (targets: readonly string[], names: readonly string[]): number => {
    let best = 0;
    for (const target of targets) {
        if (!target) continue;
        for (const name of names) {
            if (!name) continue;
            const score = nameSimilarity(target, name);
            if (score > best) best = score;
        }
    }
    return best;
};

const normalizedList = (values: readonly string[]): string[] => (
    values.map(normalizeText).filter(Boolean)
);

export const scoreAmllCandidate = (candidate: AmllSearchCandidate, query: AmllCandidateQuery): number => {
    const localTitle = normalizeText(query.title);
    const localArtist = normalizeText(query.artist ?? '');
    const titleNames = [
        ...normalizedList(candidate.musicNames),
        ...normalizedList(candidate.title ? [candidate.title] : []),
    ];
    const artistNames = [
        ...normalizedList(candidate.artistNames),
        ...normalizedList(candidate.artists),
        ...normalizedList(candidate.artists.length > 0 ? [candidate.artists.join(' ')] : []),
    ];
    const titleScore = localTitle ? bestSimilarity([localTitle], titleNames) : 0;
    if (!localArtist) return titleScore;
    const artistScore = bestSimilarity([localArtist], artistNames);
    return titleScore * 0.7 + artistScore * 0.3;
};

/** 过滤 → 相似度降序（同分保持原顺序）→ 截断至 top N。 */
export const rankAmllCandidates = (
    candidates: readonly AmllSearchCandidate[],
    query: AmllCandidateQuery,
    max = 3,
): AmllSearchCandidate[] => {
    const limit = Math.max(0, Math.floor(max));
    if (limit === 0) return [];
    const scored = filterAmllCandidates(candidates).map((candidate, index) => ({
        candidate,
        index,
        score: scoreAmllCandidate(candidate, query),
    }));
    scored.sort((left, right) => (
        right.score - left.score || left.index - right.index
    ));
    return scored.slice(0, limit).map(entry => entry.candidate);
};

/** 内容级去重键：统一换行并去首尾空白。 */
export const rawLyricContentKey = (raw: string): string => (
    raw.replace(/\r\n?/g, '\n').trim()
);

/** 在同一首歌的候选原文之间按内容去重，保留首次出现者。 */
export const dedupeRawLyrics = <T extends { raw: string }>(items: readonly T[]): T[] => {
    const seen = new Set<string>();
    const unique: T[] = [];
    for (const item of items) {
        const key = rawLyricContentKey(item.raw);
        if (!key || seen.has(key)) continue;
        seen.add(key);
        unique.push(item);
    }
    return unique;
};
