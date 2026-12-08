import type { SongResult, UnifiedSong } from '../../../types';
import type { BravaisItem } from './bravaisLayer';

// src/library/suites/bravais/bravaisPlaylistOrder.ts
// M2-09 刀 B 的两条纯规则，单独放一份好单测：
// - applyPlaylistOrderDraft：把 songId 顺序草稿套到条目上。认不出的条目（曲库已经不在了、
//   或者草稿还没覆盖到）保持原相对顺序排在后面，绝不因为一次排序把它们丢掉。
// - moveEntryByDelta：把某一项往前/后挪一格，越界返回 null（调用方据此禁用按钮）。

export const songIdOf = (track: SongResult | undefined): string | null => {
    const localRef = (track as UnifiedSong | undefined)?.localRef;
    return localRef?.songId ?? null;
};

export const applyPlaylistOrderDraft = (
    items: readonly BravaisItem[],
    draft: readonly string[] | undefined,
    trackOf: (key: string) => SongResult | undefined,
): readonly BravaisItem[] => {
    if (!draft || draft.length === 0) return items;
    const rank = new Map<string, number>();
    draft.forEach((songId, index) => rank.set(songId, index));
    const ranked: BravaisItem[] = [];
    const rest: BravaisItem[] = [];
    for (const item of items) {
        const songId = songIdOf(trackOf(item.key));
        if (songId && rank.has(songId)) ranked.push(item);
        else rest.push(item);
    }
    ranked.sort((a, b) => (rank.get(songIdOf(trackOf(a.key)) ?? '') ?? 0) - (rank.get(songIdOf(trackOf(b.key)) ?? '') ?? 0));
    return [...ranked, ...rest];
};

export const moveEntryByDelta = <T,>(list: readonly T[], from: number, delta: number): T[] | null => {
    const to = from + delta;
    if (from < 0 || from >= list.length || to < 0 || to >= list.length) return null;
    const next = [...list];
    const [moved] = next.splice(from, 1);
    if (moved === undefined) return null;
    next.splice(to, 0, moved);
    return next;
};
