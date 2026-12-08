// src/services/discover/limits.ts
// The page's sizes and its section ids, kept apart from `sections.ts` so that the block builders
// and the dispatcher can both read them without importing each other.


/**
 * The three blocks 今日混合 used to hold, each now asked on its own: 新入库, 专辑, 未完成.
 */
export const LIBRARY_SECTION_IDS = [
    'discover-new-arrivals',
    'discover-album',
    'discover-unfinished',
] as const;

/** Per-block cap. */
export const DISCOVER_SECTION_LIMIT = 20;

/**
 * The songs one section's block on the wall wants: a lot has twenty-eight seats, and a section
 * with fewer songs than that repeats them rather than leaving the block half empty.
 */
// One block of the explore wall holds this many entries: a section is repeated up to it and cut
// down to it (exploreLayout.buildStrip), so a section is one block and a block is never half empty.
export const DISCOVER_SECTION_FILL = 12;

/** 播放全部: the merged, de-duplicated page as a queue is cut here. */
export const DISCOVER_PLAY_ALL_LIMIT = 50;

/** 熟悉的: what you have liked enough to want again, and the corners of it you have not heard. */
export const FAMILIAR_SECTION_IDS = [
    'discover-familiar-recent',
    'discover-familiar-past',
    'discover-familiar-album',
    'discover-familiar-artist',
] as const;

/** 陌生的: what you have never touched, or touched once and left for half a year. */
export const STRANGER_SECTION_IDS = [
    'discover-stranger-never',
    'discover-stranger-stale',
    'discover-stranger-album',
    'discover-stranger-new',
] as const;

/** 最喜爱的: the taste model's own ranking. */
export const LOVED_SECTION_IDS = ['discover-loved'] as const;

/** 今日推荐: one block of the day's twenty songs (the five shares decide what is in it). */
export const TODAY_SECTION_IDS = ['discover-today'] as const;

/** Every id any playlist can hand the wall (the wall's own sections are keyed by these). */
export const DISCOVER_SECTION_IDS: ReadonlySet<string> = new Set<string>([
    ...LIBRARY_SECTION_IDS,
    ...FAMILIAR_SECTION_IDS,
    ...STRANGER_SECTION_IDS,
    ...LOVED_SECTION_IDS,
    ...TODAY_SECTION_IDS,
]);
