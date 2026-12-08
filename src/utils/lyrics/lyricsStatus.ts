import type { LocalSong, LyricData } from '../../types';
import { FOLIA_LYRIC_DOCUMENT_FORMAT } from './foliaLyricDocument';

// src/utils/lyrics/lyricsStatus.ts
// 一首歌的歌词「状态」：粒度（行级 / 逐字）和来源（本应用 / 外部）。
//
// 为什么要有这一层：库里只存原始文本，`isWordByWord` 是解析期的事实（`LyricData`），而
// `localLyricsOrigin` 表达的是「哪一条路写进来的」（upload / sidecar），不是「谁产出的」。
// 界面要画角标、播放要按粒度选源，都需要一个能存进 `local_music`、也能从旧数据推导出来的
// 二元描述，于是集中在这里收口，别在每个调用点各写一份判断。
//
// 两个维度是正交的：
//   粒度：line（只有行首时间）/ word（有逐字时间）
//   来源：app（本应用生成或校对过的产物）/ external（从外部文件读来的）
// 「没有歌词」用 `granularity === null` 表示，不额外造一个 none 值。

export type LyricsGranularity = 'line' | 'word';
export type LyricsProvenance = 'app' | 'external';

/** 播放时可能被选中的三份正文（不是三个槽位：本应用与外挂共用 `localLyrics*` 槽位）。 */
export type LyricsCandidateKind = 'app' | 'sidecar' | 'embedded';

export type LyricsSourceOrder = readonly LyricsCandidateKind[];

export interface LyricsStatus {
    granularity: LyricsGranularity | null;
    provenance: LyricsProvenance | null;
}

export const NO_LYRICS_STATUS: LyricsStatus = { granularity: null, provenance: null };

/**
 * 默认顺序：用户校对过的产物 > 用户找来的外挂 > 文件自带的内嵌。
 * 粒度不是顺序的一部分——逐字优先是一个独立的开关（见 `rankLyricsCandidates`）。
 */
export const DEFAULT_LYRICS_SOURCE_ORDER: LyricsSourceOrder = ['app', 'sidecar', 'embedded'];

const KINDS: readonly LyricsCandidateKind[] = ['app', 'sidecar', 'embedded'];

/** 设置页那一个下拉的六个选项（三个来源的全排列）。 */
export const LYRICS_SOURCE_ORDER_OPTIONS: readonly LyricsSourceOrder[] = [
    ['app', 'sidecar', 'embedded'],
    ['app', 'embedded', 'sidecar'],
    ['sidecar', 'app', 'embedded'],
    ['sidecar', 'embedded', 'app'],
    ['embedded', 'app', 'sidecar'],
    ['embedded', 'sidecar', 'app'],
];

const isCandidateKind = (value: unknown): value is LyricsCandidateKind => (
    value === 'app' || value === 'sidecar' || value === 'embedded'
);

/**
 * 把持久化读回来的值收成一个合法的全排列：丢掉不认识的值、去重，缺的按默认顺序补在末尾。
 * 这是唯一允许把「半个数组」变成「完整顺序」的地方，调用方不要自己补。
 */
export const normalizeLyricsSourceOrder = (value: unknown): LyricsCandidateKind[] => {
    const raw = Array.isArray(value) ? value : [];
    const seen = new Set<LyricsCandidateKind>();
    const order: LyricsCandidateKind[] = [];
    for (const entry of raw) {
        if (isCandidateKind(entry) && !seen.has(entry)) {
            seen.add(entry);
            order.push(entry);
        }
    }
    for (const kind of DEFAULT_LYRICS_SOURCE_ORDER) {
        if (!seen.has(kind)) order.push(kind);
    }
    return order;
};

/** 正文是不是本应用写出来的 `folia-lyricdata`（工作台产物都以这个格式落库）。 */
export const isFoliaLyricDocument = (content: string | undefined): boolean => (
    Boolean(content && content.includes(FOLIA_LYRIC_DOCUMENT_FORMAT))
);

/**
 * 来源的推导线：
 *   1. 记录里有显式字段就用它（新数据）；
 *   2. `upload` 槽位 + folia 文档 ⇒ 本应用；否则从文件来的 ⇒ 外部；
 *   3. `sidecar` ⇒ 外部；
 *   4. 没有 origin 的老记录，只能看内容像不像我们自己的产物。
 */
export const deriveLyricsProvenance = (song: Pick<LocalSong, 'localLyricsOrigin' | 'localLyricsContent' | 'localLyricsProvenance'>): LyricsProvenance | null => {
    if (song.localLyricsProvenance === 'app' || song.localLyricsProvenance === 'external') {
        return song.localLyricsProvenance;
    }
    if (song.localLyricsOrigin === 'sidecar') return 'external';
    if (song.localLyricsOrigin === 'upload') {
        return isFoliaLyricDocument(song.localLyricsContent) ? 'app' : 'external';
    }
    if (song.localLyricsContent) {
        return isFoliaLyricDocument(song.localLyricsContent) ? 'app' : 'external';
    }
    return null;
};

/** 解析结果的粒度：只有解析器自己标了 `isWordByWord` 才算逐字，没标的旧数据一律按行级。 */
export const granularityOfLyrics = (lyrics: LyricData | null | undefined): LyricsGranularity | null => {
    if (!lyrics || lyrics.lines.length === 0) return null;
    return lyrics.isWordByWord === true ? 'word' : 'line';
};

/**
 * 一条记录的歌词状态：粒度只能从解析结果拿（库里存的是原始文本），来源可以从字段推。
 * 解析还没发生（首屏快照没有正文）时粒度返回 null，调用方应当把它当「未知」而不是「没有歌词」。
 */
export const statusOfResolvedLyrics = (
    song: Pick<LocalSong, 'localLyricsOrigin' | 'localLyricsContent' | 'localLyricsProvenance'>,
    lyrics: LyricData | null,
): LyricsStatus => ({
    granularity: granularityOfLyrics(lyrics),
    provenance: deriveLyricsProvenance(song),
});

/** 已经落库的粒度字段（写库/扫描时填过才有；旧记录没有）。 */
export const storedGranularity = (song: Pick<LocalSong, 'localLyricsGranularity'>): LyricsGranularity | null => (
    song.localLyricsGranularity === 'word' || song.localLyricsGranularity === 'line'
        ? song.localLyricsGranularity
        : null
);

const granularityRank = (granularity: LyricsGranularity | null): number => {
    if (granularity === 'word') return 0;
    if (granularity === 'line') return 1;
    return 2;
};

const orderIndexOf = (kind: LyricsCandidateKind, order: LyricsSourceOrder): number => {
    const index = order.indexOf(kind);
    return index < 0 ? order.length : index;
};

/**
 * 播放选源的排序：手动钉住的那一份由调用方先处理，这里只排「自动选择」的候选。
 *
 * `wordFirst` 打开时粒度是硬规则（逐字 > 行级），关掉时只按用户设的来源顺序。
 * 同粒度、同来源时按来源顺序；仍然打平就按默认顺序，保证结果稳定可测。
 */
export const rankLyricsCandidates = <T extends { kind: LyricsCandidateKind; granularity: LyricsGranularity | null }>(
    candidates: readonly T[],
    order: LyricsSourceOrder,
    wordFirst: boolean,
): T[] => {
    const normalized = normalizeLyricsSourceOrder(order);
    return [...candidates].sort((a, b) => {
        if (wordFirst) {
            const byGranularity = granularityRank(a.granularity) - granularityRank(b.granularity);
            if (byGranularity !== 0) return byGranularity;
        }
        const byOrder = orderIndexOf(a.kind, normalized) - orderIndexOf(b.kind, normalized);
        if (byOrder !== 0) return byOrder;
        return KINDS.indexOf(a.kind) - KINDS.indexOf(b.kind);
    });
};
