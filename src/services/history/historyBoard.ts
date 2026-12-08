import type { PlayDaily } from '../../types/localHistory';
import type { HistoryHeatmap } from './historyHeatmap';
import type { HistoryTopCloud } from './historyCloud';
import type { SongPlayCount } from './historyStats';

// src/library/suites/bravais/history/historyCollections.ts
// 历史看板墙的数据层：五个虚拟集合怎么从「按天计数」里长出来，以及无限循环下卡片 key 怎么编。
//
// 这个文件只做纯计算，不读库、不读时钟、不碰 React——榜单口径要能被单测钉住，
// 而「从哪儿取数」由调用方（`loadHistoryBoardInput`）负责。
//
// 为什么 key 要带轮次：B 墙的门卡墙是无限循环的，同一个条目会在右手边反复出现，
// 但 React 的 key 必须唯一，否则重复卡会互相当成同一张（高亮、动画、焦点全会串）。
// 所以 key = `history:<组>:<条目id>:<第几轮>`；而「正在播放 / 已收藏」这类高亮只认条目 id，
// 且只亮第一轮那张——同屏多张同名卡同时亮是 B 墙旧假设（一个条目只出现一次）留下的破口。

/** 看板墙上的一组分栏；也是卡片 key 里的「组」。 */
export type HistoryBoardGroup = 'top' | 'artists' | 'albums' | 'recent';

/** 六个门卡 + 看板本身。id 会进路由（集合地址），改了就等于换集合，不要重命名。 */
export type HistoryCollectionId =
    | 'history-board'
    | 'history-top10'
    | 'history-top30'
    | 'history-top100'
    | 'history-artists'
    | 'history-albums'
    | 'history-recent';

/** 看板海报与门卡墙的固定顺序：门卡墙按这个顺序铺，六张一组。 */
export const HISTORY_COLLECTION_ORDER: readonly HistoryCollectionId[] = [
    'history-top10',
    'history-top30',
    'history-top100',
    'history-artists',
    'history-albums',
    'history-recent',
];

import { HISTORY_BOARD_ID } from '../../types/localHistory';

export { HISTORY_BOARD_ID };

// 窗口的四档与换算住在 services（stores 也要用，而 stores 不能反向依赖 suites），这里只转出去。
export {
    DEFAULT_HISTORY_WINDOW_DAYS,
    HISTORY_WINDOW_DAYS_OPTIONS,
    historyWindowStartDay,
    isHistoryWindowDays,
    type HistoryWindowDays,
} from './historyWindow';

const TOP_COUNTS: Readonly<Record<'history-top10' | 'history-top30' | 'history-top100', number>> = {
    'history-top10': 10,
    'history-top30': 30,
    'history-top100': 100,
};

/** 门卡 id 是不是「TOP N」那一族；是就返回 N。 */
export const topCountOf = (id: HistoryCollectionId): number | null => {
    switch (id) {
        case 'history-top10':
        case 'history-top30':
        case 'history-top100':
            return TOP_COUNTS[id];
        case 'history-board':
        case 'history-artists':
        case 'history-albums':
        case 'history-recent':
            return null;
    }
};

export const isHistoryCollectionId = (value: string): value is HistoryCollectionId =>
    value === HISTORY_BOARD_ID || HISTORY_COLLECTION_ORDER.includes(value as HistoryCollectionId);

/** 一条榜单行：条目 id + 窗口内的次数；`lastPlayedAt` 只给「最近收听」排序用。 */
export type HistoryRankedItem = {
    id: string;
    plays: number;
    lastPlayedAt: number;
};

/** 看板要画的所有数字，全部由纯函数从按天计数里算出来。 */
/** 海报 TOP5 的一行：名次按数组顺序给，这里只带要写的字。 */
export type HistoryTopTrack = {
    id: string;
    title: string;
    artist: string;
    plays: number;
    /** 封面（海报 TOP5 行左边那张 32×32）。解析不到就是没有，界面退到渐变首字块。 */
    coverUrl?: string;
};

/** 某一天「播完」的清单：每天一张卡，曲目按当天播放次数降序。 */
export type HistoryDayPlayback = {
    day: number;
    songIds: string[];
};

/** 榜单上的单张实体卡（专辑 / 艺人）：id 是曲库实体 id，名字就是卡片的标题。 */
export type HistoryEntityCard = {
    id: string;
    name: string;
    songIds: string[];
};

export type HistoryBoardSnapshot = {
    days: number;
    plays: number;
    completed: number;
    heardMs: number;
    streak: { current: number; longest: number };
    /** 年度收听热力图（最近 12 个月，按真实日期排周与星期）。 */
    heatmap: HistoryHeatmap;
    hourBuckets: number[];
    weekdayBuckets: number[];
    /** 全历史周度播放量（index 0 = 星期日），与统计窗口无关。 */
    lifetimeWeekdayPlays: number[];
    /** 有史以来单次收听的最长时长（毫秒）。 */
    longestSessionMs: number;
    topSongs: ReadonlyArray<HistoryRankedItem>;
    topArtists: ReadonlyArray<HistoryRankedItem>;
    topAlbums: ReadonlyArray<HistoryRankedItem>;
    recent: ReadonlyArray<HistoryRankedItem>;
    /** 榜单前五（带文字），海报的 TOP5 名单直接用，不在组件里再查库。 */
    topTracks: ReadonlyArray<HistoryTopTrack>;
    /** 「您常听这些」词云的三份榜单（歌曲 / 艺人 / 专辑，各十个，带封面）。 */
    topCloud: HistoryTopCloud;
    /** 昨天往前、每天播完至少五首的那几天（新的在前，最多五张）。 */
    dayPlaybacks: ReadonlyArray<HistoryDayPlayback>;
    /** 最常播放的专辑，各一张卡（最多三张），曲目是这张专辑在库里的全部歌。 */
    topAlbumCards: ReadonlyArray<HistoryEntityCard>;
    /** 最常播放的艺人，各一张卡（最多三张）。 */
    topArtistCards: ReadonlyArray<HistoryEntityCard>;
};

/**
 * 卡片 key。组不同、条目不同、轮次不同 → key 一定不同。
 * 轮次从 0 开始，0 就是「第一轮那张」，只有它允许亮高亮。
 */
export const historyCardKey = (group: HistoryBoardGroup, itemId: string, round: number): string =>
    `history:${group}:${itemId}:${Math.max(0, Math.floor(round))}`;

/** 从卡片 key 里取回条目 id（高亮判据用）；取不出来返回 null。 */
export const historyCardItemId = (key: string): string | null => {
    const parts = key.split(':');
    if (parts.length < 4 || parts[0] !== 'history') return null;
    // 条目 id 自己可能带冒号（`local:xxx`），所以从第二段之后、最后一段之前全部拼回。
    return parts.slice(2, -1).join(':') || null;
};

/** 从卡片 key 里取轮次；取不出来返回 0。 */
export const historyCardRound = (key: string): number => {
    const parts = key.split(':');
    if (parts.length < 4 || parts[0] !== 'history') return 0;
    const round = Number(parts[parts.length - 1]);
    return Number.isFinite(round) && round > 0 ? Math.floor(round) : 0;
};

/**
 * 无限循环下「这张卡该不该亮」。
 *
 * 只认三件事：条目 id 对上、且是第 0 轮、且面板上确实有人在问高亮。
 * 重复卡（第 1 轮往后）永远不亮——这是 B 墙旧假设的补丁。
 */
export const shouldHighlightHistoryCard = (
    key: string,
    highlightedItemId: string | null | undefined,
): boolean => {
    if (!highlightedItemId) return false;
    if (historyCardRound(key) !== 0) return false;
    return historyCardItemId(key) === highlightedItemId;
};

/** 把一组卡片按顺序排进无限循环，返回 `[key, 轮次]`；用来生成/校验门卡墙。 */
export const repeatHistoryCards = (
    group: HistoryBoardGroup,
    itemIds: readonly string[],
    rounds: number,
): Array<{ id: string; round: number; key: string }> => {
    const out: Array<{ id: string; round: number; key: string }> = [];
    if (itemIds.length === 0 || rounds <= 0) return out;
    for (let round = 0; round < rounds; round += 1) {
        for (const id of itemIds) out.push({ id, round, key: historyCardKey(group, id, round) });
    }
    return out;
};

/**
 * 门卡可见性：一首都没有时整面墙只剩空态；不足 N 首时不出「TOP N」那张
 * （TOP 10 只要有一首就出——它本来就是「现在最常听的十首」，不足十首也照样是答案）。
 */
export const visibleHistoryCollections = (trackCount: number): HistoryCollectionId[] => {
    if (trackCount <= 0) return [];
    return HISTORY_COLLECTION_ORDER.filter(id => trackCount >= minimumTracksOf(id));
};

/** 每张门卡至少要几首歌才值得出现。 */
const minimumTracksOf = (id: HistoryCollectionId): number => {
    switch (id) {
        case 'history-top10':
        case 'history-board':
        case 'history-artists':
        case 'history-albums':
        case 'history-recent':
            return 1;
        case 'history-top30':
            return 30;
        case 'history-top100':
            return 100;
    }
};

/** 窗口内的按天计数（含起点那天）。 */
export const dailyInWindow = (
    daily: readonly PlayDaily[],
    startDay: number,
): PlayDaily[] => daily.filter(row => row.day >= startDay);

/**
 * 榜单：`top` 按窗口内次数降序（同分按 lastPlayedAt 近的在前），`recent` 按最后收听时间降序。
 * 只算窗口内的行，窗口外的一次都不算——「近 90 天」得真的是近 90 天。
 */
export const rankHistorySongs = (
    daily: readonly PlayDaily[],
    counts: ReadonlyMap<string, SongPlayCount>,
    startDay: number,
    mode: 'top' | 'recent',
    limit: number,
): HistoryRankedItem[] => {
    const plays = new Map<string, number>();
    for (const row of daily) {
        if (row.day < startDay) continue;
        plays.set(row.songId, (plays.get(row.songId) ?? 0) + row.plays);
    }
    const rows: HistoryRankedItem[] = [];
    for (const [id, count] of plays) {
        if (count <= 0) continue;
        rows.push({ id, plays: count, lastPlayedAt: counts.get(id)?.lastPlayedAt ?? 0 });
    }
    rows.sort((left, right) => {
        if (mode === 'recent' && right.lastPlayedAt !== left.lastPlayedAt) return right.lastPlayedAt - left.lastPlayedAt;
        if (right.plays !== left.plays) return right.plays - left.plays;
        if (right.lastPlayedAt !== left.lastPlayedAt) return right.lastPlayedAt - left.lastPlayedAt;
        return left.id.localeCompare(right.id);
    });
    return rows.slice(0, Math.max(0, limit));
};

/** 归属表：条目 → 它挂在哪些艺人/专辑实体上（窗口内的次数按实体累加）。 */
export type HistoryCredits = {
    artistIdsBySong: ReadonlyMap<string, readonly string[]>;
    albumIdBySong: ReadonlyMap<string, string>;
};

/**
 * 按实体汇总。合作曲给每位署名艺人各记一次——拆半会报一个没有任何记录支持的数。
 */
export const rankHistoryEntities = (
    songs: readonly HistoryRankedItem[],
    credits: HistoryCredits,
    kind: 'artist' | 'album',
    limit: number,
): HistoryRankedItem[] => {
    const totals = new Map<string, { plays: number; lastPlayedAt: number }>();
    for (const song of songs) {
        const entityIds =
            kind === 'artist'
                ? credits.artistIdsBySong.get(song.id) ?? []
                : [credits.albumIdBySong.get(song.id)].filter((id): id is string => typeof id === 'string');
        for (const entityId of entityIds) {
            const previous = totals.get(entityId);
            totals.set(entityId, {
                plays: (previous?.plays ?? 0) + song.plays,
                lastPlayedAt: Math.max(previous?.lastPlayedAt ?? 0, song.lastPlayedAt),
            });
        }
    }
    return [...totals]
        .map(([id, value]) => ({ id, plays: value.plays, lastPlayedAt: value.lastPlayedAt }))
        .sort((left, right) => right.plays - left.plays || right.lastPlayedAt - left.lastPlayedAt || left.id.localeCompare(right.id))
        .slice(0, Math.max(0, limit));
};

/** 门卡的副标题用得上：「TOP 10 · 10 首」「艺人和专辑榜 · 5 位 + 6 张」。 */
export const historyCollectionTrackCount = (
    id: HistoryCollectionId,
    snapshot: HistoryBoardSnapshot,
): number => {
    switch (id) {
        case 'history-top10':
        case 'history-top30':
        case 'history-top100':
            return Math.min(TOP_COUNTS[id], snapshot.topSongs.length);
        case 'history-artists':
            return snapshot.topArtists.length;
        case 'history-albums':
            return snapshot.topAlbums.length;
        case 'history-recent':
            return snapshot.recent.length;
        case 'history-board':
            return snapshot.topSongs.length;
    }
};

/** 门卡要展示的那串条目 id（艺人/专辑榜给的是实体 id，TOP/最近给的是歌曲 id）。 */
export const historyCollectionItemIds = (
    id: HistoryCollectionId,
    snapshot: HistoryBoardSnapshot,
): string[] => {
    switch (id) {
        case 'history-top10':
        case 'history-top30':
        case 'history-top100':
            return snapshot.topSongs.slice(0, TOP_COUNTS[id]).map(item => item.id);
        case 'history-artists':
            return snapshot.topArtists.map(item => item.id);
        case 'history-albums':
            return snapshot.topAlbums.map(item => item.id);
        case 'history-recent':
            return snapshot.recent.map(item => item.id);
        case 'history-board':
            return [];
    }
};

/**
 * 虚拟专辑：把 TOP10 / TOP30 / TOP100 / 最近收听包成「像专辑一样的集合」。
 *
 * 为什么要包成专辑形状：专辑海报、专辑墙的曲目列表、以及「每首自带封面 ⇒ 墙面自动拼贴出封面」
 * 那条既有路径全都认专辑这个形状。另起一套「榜单页」等于把海报、马赛克、播放全部再写一遍。
 *
 * 口径（与门卡完全一致，测试钉住）：
 *  - 曲目顺序 = `historyCollectionItemIds` 的顺序（次数降序，最近收听是时间倒序）；
 *  - 不足 10 首不出 TOP30 / TOP100；一首都没有就一张都不出；
 *  - 最近收听取 50 首（再长就不是「最近」了，而且 400 卡上限也装不下）。
 */
export type HistoryVirtualAlbum = {
    id: HistoryCollectionId;
    kind: 'album';
    isVirtual: true;
    title: string;
    facts: string;
    trackIds: string[];
    trackCount: number;
};

/** 最近收听的条数上限：门卡与虚拟专辑用同一个数。 */
export const HISTORY_RECENT_LIMIT = 50;

const VIRTUAL_ALBUM_TITLES: Partial<Record<HistoryCollectionId, string>> = {
    'history-top10': 'historyBoard.albumTop10',
    'history-top30': 'historyBoard.albumTop30',
    'history-top100': 'historyBoard.albumTop100',
    'history-recent': 'historyBoard.albumRecent',
};

/** 这张虚拟专辑现在是否该出现（与门卡的可见规则同一套）。 */
export const isHistoryVirtualAlbumVisible = (id: HistoryCollectionId, trackCount: number): boolean => {
    const top = topCountOf(id);
    if (top === 30) return trackCount >= 30;
    if (top === 100) return trackCount >= 100;
    if (top !== null) return trackCount > 0;
    if (id === 'history-recent') return trackCount > 0;
    return false;
};

export const buildHistoryVirtualAlbums = (
    snapshot: HistoryBoardSnapshot,
    t: (key: string, options?: Record<string, unknown>) => string,
): HistoryVirtualAlbum[] => {
    const albums: HistoryVirtualAlbum[] = [];
    for (const id of HISTORY_COLLECTION_ORDER) {
        const titleKey = VIRTUAL_ALBUM_TITLES[id];
        if (!titleKey) continue;
        const trackIds = historyCollectionItemIds(id, snapshot)
            .slice(0, id === 'history-recent' ? HISTORY_RECENT_LIMIT : undefined);
        if (!isHistoryVirtualAlbumVisible(id, trackIds.length)) continue;
        const title = t(titleKey);
        albums.push({
            id,
            kind: 'album',
            isVirtual: true,
            title,
            facts: t('historyBoard.albumFacts', { count: trackIds.length }),
            trackIds,
            trackCount: trackIds.length,
        });
    }
    return albums;
};
