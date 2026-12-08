import type { PlayEvent } from '../../types/localHistory';
import type { SongPlayCount } from './historyStats';

// src/services/history/historyRows.ts
// Folds detail rows into the two lists the history surfaces draw.
//
// 这里只做「行 → 列表」的折叠，不碰 Dexie：读取在 `historyStats`，界面只负责画。
// 两个列表形状不同、口径也不同：
// - 一天的历史带歌名（同一天里有很多首歌，名字是必须的）；
// - 一首歌的历史不带歌名（面板标题就是那首歌，每行再写一遍歌名只是噪音），带的是日期与时刻。
//
// 这一层曾经住在 `panelTab/history/historyDashboardModel.ts`，看板海报取代总览之后，
// 一天的历史不再属于面板（它变成一个独立的悬浮面板），所以搬到 services，两个界面共用。

/** The two-digit clock digits of an instant, in the listener's own zone. */
export const clockOf = (at: number): string => {
    const date = new Date(at);
    return `${String(date.getHours()).padStart(2, '0')}:${String(date.getMinutes()).padStart(2, '0')}`;
};

/** `MM-DD`, in the listener's own zone. */
export const dayLabelOf = (at: number): string => {
    const date = new Date(at);
    return `${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`;
};

/** `m:ss`, for a listen's real playing time. */
export const lengthOf = (ms: number): string => {
    const total = Math.max(0, Math.round(ms / 1000));
    return `${Math.floor(total / 60)}:${String(total % 60).padStart(2, '0')}`;
};

/** One row of the "what did I listen to that day" list. */
export type HistoryDayListen = {
    id: string;
    songId: string;
    name: string;
    /** The credited artist, kept next to the name so a row reads without a second lookup. */
    artist: string;
    startedAt: number;
    heardMs: number;
    finished: boolean;
};

/** One listening day, as the floating panel shows it after a heat cell is clicked. */
export type HistoryDayView = {
    /** The listening day number (see `historyDay`). */
    day: number;
    /** Newest first. */
    listens: HistoryDayListen[];
    plays: number;
    heardMs: number;
    /** Distinct songs, which is what a person means by "how many songs that day". */
    songCount: number;
};

/**
 * Fold one day of detail rows into the list the panel draws.
 *
 * 一天的行数是个位到几十行，直接排序即可；名字取 `local_music` 的终身计数表（它带着歌名），
 * 曲目已经离开曲库时退回 songId。
 */
export const buildHistoryDayView = ({
    day,
    events,
    counts,
}: {
    day: number;
    events: readonly PlayEvent[];
    counts: Map<string, SongPlayCount>;
}): HistoryDayView => {
    const listens = [...events]
        .sort((left, right) => right.startedAt - left.startedAt)
        .map(event => ({
            id: event.id,
            songId: event.songId,
            name: counts.get(event.songId)?.name || event.songId,
            artist: counts.get(event.songId)?.artist || '',
            startedAt: event.startedAt,
            heardMs: event.heardMs,
            finished: event.completed === 1,
        }));
    let plays = 0;
    let heardMs = 0;
    const songs = new Set<string>();
    for (const listen of listens) {
        plays += 1;
        heardMs += listen.heardMs;
        songs.add(listen.songId);
    }
    return { day, listens, plays, heardMs, songCount: songs.size };
};

/** One row of one song's own history. The name is the panel's song, so rows carry the when only. */
export type HistorySongListen = {
    id: string;
    startedAt: number;
    heardMs: number;
    finished: boolean;
};

/** A single song's recent listens, newest first. */
export type HistorySongView = {
    songId: string;
    listens: HistorySongListen[];
    /** How many rows are drawn — capped by the read, so it is "recent plays", not a lifetime count. */
    plays: number;
    /** Total real listening time across those rows. */
    heardMs: number;
    /** How many of them were finished. */
    finished: number;
};

/**
 * Fold one song's detail rows into the list its panel draws.
 *
 * 只画最近若干条（读取时就截断了），所以这里的 `plays` 是「列出来的次数」而不是终身次数——
 * 终身次数在 `local_music` 的六列里，混进来会让人以为一辈子只听了几次。
 */
export const buildHistorySongView = ({
    songId,
    events,
}: {
    songId: string;
    events: readonly PlayEvent[];
}): HistorySongView => {
    const listens = [...events]
        .sort((left, right) => right.startedAt - left.startedAt)
        .map(event => ({
            id: event.id,
            startedAt: event.startedAt,
            heardMs: event.heardMs,
            finished: event.completed === 1,
        }));
    let heardMs = 0;
    let finished = 0;
    for (const listen of listens) {
        heardMs += listen.heardMs;
        if (listen.finished) finished += 1;
    }
    return { songId, listens, plays: listens.length, heardMs, finished };
};
