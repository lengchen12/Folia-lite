import type { LocalPlaylistUnresolvedEntry } from '../../../types';

// src/library/suites/bravais/bravaisPlaylistUnresolved.ts
// 歌单「未找到」的纯规则（M3-09）：灰行的文字怎么拼、集合页那头的小字显示「N 首」还是「N 条未找到」。
// 从组件里分出来是为了能在单测里直接断言（组件只负责画）。

/** 一条未解析条目在灰行里要显示的东西（文案键由 seam 换成当前语言）。 */
export type BravaisUnresolvedRowDraft = {
    path: string;
    /** 「艺术家 - 标题 · 文件名」；没有标题/艺术家时退到只剩有的那一半或文件名。 */
    label: string;
    /** 模糊候选数（0 表示没有候选）。 */
    candidates: number;
};

export const describeUnresolvedEntry = (entry: LocalPlaylistUnresolvedEntry): BravaisUnresolvedRowDraft => {
    const fileName = entry.path.split(/[\\/]/).pop() || entry.path;
    const named = entry.artist && entry.title
        ? `${entry.artist} - ${entry.title}`
        : (entry.title || entry.artist || '');
    return {
        path: entry.path,
        label: named ? `${named} · ${fileName}` : fileName,
        candidates: entry.candidates?.length ?? 0,
    };
};

/**
 * 集合页标题旁的小字：过滤中显示「匹配 / 总数」；一首都没解析出来、只剩未找到条目时
 * 显示「N 条未找到」而不是「0 首」；其余时候是「N 首」。
 */
export type BravaisCollectionCountMeta =
    | { kind: 'match'; label: string }
    | { kind: 'unresolved'; count: number }
    | { kind: 'tracks'; count: number };

export const resolveCollectionCountMeta = (input: {
    isFilterActive: boolean;
    matchLabel: string;
    trackCount: number;
    unresolvedCount: number;
}): BravaisCollectionCountMeta => {
    if (input.isFilterActive) return { kind: 'match', label: input.matchLabel };
    if (input.trackCount === 0 && input.unresolvedCount > 0) return { kind: 'unresolved', count: input.unresolvedCount };
    return { kind: 'tracks', count: input.trackCount };
};
