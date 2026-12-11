import { getFromCache, removeFromCache, saveToCache } from '../db';
import { readCacheEntriesByPrefix } from '../repositories/cacheRepository';
import { LYRICS_DRAFT_KEY_PREFIX } from '../repositories/cacheUsage';
import {
    byNewestDraft,
    isLyricsDraft,
    LYRICS_DRAFT_MAX_BYTES,
    LYRICS_DRAFT_TTL_MS,
    planLyricsDraftPrune,
    type LyricsDraft,
    type LyricsDraftKind,
    type LyricsDraftParams,
    type LyricsDraftSource,
} from './lyricsDraftModel';

// src/services/lyrics/lyricsDraftModel.ts 之上的存储层：草稿住在缓存表里（与 analysis 行同层），
// 键是 `lyrics_draft_v1_<songId>`。清缓存时 cacheRepository.clearCacheTables 会显式保住这个前缀，
// 分类清理（matchesCategory）也匹配不到它——草稿是用户还没接受的工作，不能被「清歌词缓存」带走。

export const lyricsDraftKey = (songId: string): string => `${LYRICS_DRAFT_KEY_PREFIX}${songId}`;

export type LyricsDraftInput = {
    songId: string;
    kind: LyricsDraftKind;
    fia: string;
    lines: number;
    chars: number;
    refined: boolean;
    params?: LyricsDraftParams;
    /** 翻译草稿取自哪个歌词来源（第 2 步的页签），见 `LyricsDraft.source`。 */
    source?: LyricsDraftSource;
    /** 用户手工还原过的行（正文），识别时要跳过它们，见 `LyricsDraft.restored`。 */
    restored?: readonly string[];
};

const asDraft = (value: unknown): LyricsDraft | null => (isLyricsDraft(value) ? value : null);

export const getLyricsDraft = async (songId: string): Promise<LyricsDraft | null> => {
    const draft = asDraft(await getFromCache<unknown>(lyricsDraftKey(songId)));
    if (!draft) return null;
    if (Date.now() - draft.createdAt > LYRICS_DRAFT_TTL_MS) {
        await deleteLyricsDraft(songId);
        return null;
    }
    return draft;
};

export const deleteLyricsDraft = async (songId: string): Promise<void> => {
    await removeFromCache(lyricsDraftKey(songId));
};

/** Every draft on disk, newest first, malformed rows thrown away (they are overwritten later). */
export const readAllLyricsDrafts = async (): Promise<LyricsDraft[]> => {
    const rows = await readCacheEntriesByPrefix<unknown>(LYRICS_DRAFT_KEY_PREFIX);
    return rows.map(asDraft).filter((draft): draft is LyricsDraft => draft !== null).sort(byNewestDraft);
};

/**
 * Saves one draft and prunes the rest (TTL, size, count). Returns the saved draft, or null when it
 * was too big / empty — callers then simply do not offer a draft.
 */
export const saveLyricsDraft = async (input: LyricsDraftInput, now: number = Date.now()): Promise<LyricsDraft | null> => {
    const fia = input.fia.trim();
    if (!fia || fia.length > LYRICS_DRAFT_MAX_BYTES) return null;
    const draft: LyricsDraft = {
        songId: input.songId,
        kind: input.kind,
        fia,
        lines: input.lines,
        chars: input.chars,
        refined: input.refined,
        createdAt: now,
        ...(input.params ? { params: input.params } : {}),
        ...(input.source ? { source: input.source } : {}),
        ...(input.restored && input.restored.length > 0 ? { restored: [...input.restored] } : {}),
    };
    await saveToCache(lyricsDraftKey(input.songId), draft);
    await pruneLyricsDrafts(now);
    return draft;
};

/** Drops expired drafts and everything past the count limit; returns how many rows went. */
export const pruneLyricsDrafts = async (now: number = Date.now()): Promise<number> => {
    const drafts = await readAllLyricsDrafts();
    if (drafts.length === 0) return 0;
    const plan = planLyricsDraftPrune(drafts, now);
    await Promise.all(plan.drop.map(songId => removeFromCache(lyricsDraftKey(songId))));
    return plan.drop.length;
};
