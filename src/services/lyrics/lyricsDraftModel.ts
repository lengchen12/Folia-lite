// src/services/lyrics/lyricsDraftModel.ts
// 歌词草稿的纯逻辑：形状校验、可用性（有效期/大小）、清理计划。只有类型和函数，不碰数据库——
// 这样单测不需要 IndexedDB，也让「哪些草稿该删」变成可以逐条断言的东西。
//
// 草稿是「用户还没接受的一版歌词」：听写（M3-23）与逐字生成（M3-04）都先落草稿，接受时才写进
// 曲库记录。它的家和 analysis 缓存同层（同一张 Dexie 表），但清缓存时被显式保住。

export const LYRICS_DRAFT_TTL_MS = 7 * 24 * 60 * 60 * 1000;
export const LYRICS_DRAFT_MAX_COUNT = 200;
export const LYRICS_DRAFT_MAX_BYTES = 512 * 1024;

export type LyricsDraftKind = 'asr' | 'wordTiming' | 'import';

export type LyricsDraftParams = {
    /** Which recognizer produced an ASR draft. */
    transcribeKind?: 'auto' | 'sensevoice' | 'qwen3-asr';
    /** Language the aligner used for a word-timing draft. */
    language?: string;
    /** Who made a word-timing draft: the aligner, or a person tapping along in 3b. */
    origin?: 'auto' | 'manual';
};

export type LyricsDraft = {
    songId: string;
    kind: LyricsDraftKind;
    /** The whole `.fia` document, ready to be written into the library on accept. */
    fia: string;
    lines: number;
    chars: number;
    refined: boolean;
    createdAt: number;
    params?: LyricsDraftParams;
};

export const isLyricsDraftKind = (value: unknown): value is LyricsDraftKind => (
    value === 'asr' || value === 'wordTiming' || value === 'import'
);

const isFiniteNumber = (value: unknown): value is number => (
    typeof value === 'number' && Number.isFinite(value)
);

/** Shape check for a row read back out of the cache; anything malformed is treated as no draft. */
export const isLyricsDraft = (value: unknown): value is LyricsDraft => {
    if (!value || typeof value !== 'object') return false;
    const draft = value as Partial<LyricsDraft>;
    return (
        typeof draft.songId === 'string' && draft.songId.length > 0
    && isLyricsDraftKind(draft.kind)
    && typeof draft.fia === 'string'
    && isFiniteNumber(draft.lines)
    && isFiniteNumber(draft.chars)
    && typeof draft.refined === 'boolean'
    && isFiniteNumber(draft.createdAt)
    );
};

/** A draft that is older than the TTL, empty, or too big is not worth offering. */
export const isDraftUsable = (
    draft: LyricsDraft,
    now: number = Date.now(),
    ttlMs: number = LYRICS_DRAFT_TTL_MS,
): boolean => {
    if (draft.fia.length === 0 || draft.fia.length > LYRICS_DRAFT_MAX_BYTES) return false;
    if (draft.createdAt > now) return false;
    return now - draft.createdAt <= ttlMs;
};

/** Newest first: the list the workbench shows and the order cleanup keeps. */
export const byNewestDraft = (left: LyricsDraft, right: LyricsDraft): number => (
    right.createdAt - left.createdAt
);

export type LyricsDraftPrunePlan = {
    keep: LyricsDraft[];
    /** Keys (song ids) whose rows should go: expired, unusable, or beyond the count limit. */
    drop: string[];
};

/**
 * What to delete, given every draft on disk: expired/unusable ones first, then everything past
 * `maxCount` (oldest goes). Pure, so the policy can be asserted without a database.
 */
export const planLyricsDraftPrune = (
    drafts: readonly LyricsDraft[],
    now: number = Date.now(),
    maxCount: number = LYRICS_DRAFT_MAX_COUNT,
): LyricsDraftPrunePlan => {
    const sorted = [...drafts].sort(byNewestDraft);
    const keep: LyricsDraft[] = [];
    const drop: string[] = [];
    for (const draft of sorted) {
        if (isDraftUsable(draft, now) && keep.length < maxCount) keep.push(draft);
        else drop.push(draft.songId);
    }
    return { keep, drop };
};
