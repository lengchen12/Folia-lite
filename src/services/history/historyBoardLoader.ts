import {
    hourHistogram,
    listeningStreak,
    loadLibraryCredits,
    loadLongestSessionMs,
    loadPlayCounts,
    loadPlayDaily,
    loadPlayEventsSince,
    weekdayDailyHistogram,
    weekdayHistogram,
} from './historyStats';
import { dayOf } from './historyDay';
import { buildListeningHeatmap } from './historyHeatmap';
import { buildHistoryTopCloud } from './historyCloud';
import { readLocalSongs } from '../repositories/localSongRepository';
import { getPreferredLocalSongCoverUrl } from '../localCoverAssetUrl';
import type { LocalSong } from '../../types';
import {
    DEFAULT_HISTORY_WINDOW_DAYS,
    dailyInWindow,
    historyWindowStartDay,
    isHistoryWindowDays,
    rankHistoryEntities,
    rankHistorySongs,
    type HistoryBoardSnapshot,
    type HistoryCredits,
    type HistoryDayPlayback,
    type HistoryEntityCard,
    type HistoryWindowDays,
} from './historyBoard';

// src/library/suites/bravais/history/loadHistoryBoard.ts
// 看板墙的取数口：读一次库，把它折成一块看板要画的全部数字。
//
// 口径固定在这里，不散到组件里：明细表（`play_events`）只负责 24 小时 / 周几两张图，
// 因为它是三年就剪的；月条、总计、连续天数、榜单一律看按天表（`play_daily`），它永不剪。

/** 一天里「播完」的不同的歌少于五首就不值得单独成一张卡。 */
const DAY_PLAYBACK_MIN_SONGS = 5;

/** 这类「某一天」的虚拟专辑最多五张。 */
const DAY_PLAYBACK_CARDS = 5;

/** 最常听的专辑 / 艺人各最多三张卡。 */
const TOP_ENTITY_CARDS = 3;

/** 明细表只服务两张图，窗口再大也只读「窗口起点」之后的行；一次读全量比按天循环查询便宜。 */
const eventsSince = (startedAt: number): Promise<Awaited<ReturnType<typeof loadPlayEventsSince>>> =>
    loadPlayEventsSince(startedAt);

/** 某一天播完了哪些歌：按天表里 `completed > 0` 的行去重，昨天往前取。 */
const dayPlaybacksOf = (
    daily: readonly { day: number; songId: string; plays: number; completed: number }[],
    todayDay: number,
): HistoryDayPlayback[] => {
    const perDay = new Map<number, Map<string, number>>();
    for (const row of daily) {
        if (row.day >= todayDay || row.completed <= 0) continue;
        const songs = perDay.get(row.day) ?? new Map<string, number>();
        songs.set(row.songId, (songs.get(row.songId) ?? 0) + row.plays);
        perDay.set(row.day, songs);
    }
    return [...perDay]
        .filter(([, songs]) => songs.size >= DAY_PLAYBACK_MIN_SONGS)
        .sort((left, right) => right[0] - left[0])
        .slice(0, DAY_PLAYBACK_CARDS)
        .map(([day, songs]) => ({
            day,
            songIds: [...songs]
                .sort((left, right) => (right[1] - left[1]) || left[0].localeCompare(right[0]))
                .map(([songId]) => songId),
        }));
};

/** 一张实体卡的名字：取这组歌里出现最多的那个名字（多歌手合唱时按第一位艺人算）。 */
const nameOfEntity = (kind: 'artist' | 'album', songs: readonly LocalSong[]): string => {
    const tally = new Map<string, number>();
    for (const song of songs) {
        const name = kind === 'artist'
            ? song.importedMetadata.artistNames.at(0)?.trim() ?? ''
            : song.importedMetadata.albumName?.trim() ?? '';
        if (name) tally.set(name, (tally.get(name) ?? 0) + 1);
    }
    let best = '';
    let bestCount = 0;
    for (const [name, count] of tally) {
        if (count > bestCount) {
            best = name;
            bestCount = count;
        }
    }
    return best;
};

/**
 * 最常听的专辑 / 艺人，各一张卡。
 *
 * 口径与榜单一致：先按窗口内的播放次数把实体排出来，再把这个实体在**库里**的全部歌装进卡里——
 * 卡片要能点开成它自己的专辑 / 艺人页，那一页列的是整张专辑，不是「榜单里那几首」。
 */
const entityCardsOf = (
    kind: 'artist' | 'album',
    ranked: readonly { id: string; plays: number }[],
    songs: readonly LocalSong[],
    credits: HistoryCredits,
    limit: number,
): HistoryEntityCard[] => {
    const playsById = new Map<string, number>();
    for (const item of ranked) {
        const ids = kind === 'artist'
            ? credits.artistIdsBySong.get(item.id) ?? []
            : [credits.albumIdBySong.get(item.id)].filter((id): id is string => typeof id === 'string');
        for (const id of new Set(ids)) playsById.set(id, (playsById.get(id) ?? 0) + item.plays);
    }
    const songsById = new Map<string, LocalSong[]>();
    for (const song of songs) {
        const ids = kind === 'artist'
            ? credits.artistIdsBySong.get(song.id) ?? []
            : [credits.albumIdBySong.get(song.id)].filter((id): id is string => typeof id === 'string');
        for (const id of new Set(ids)) {
            const list = songsById.get(id) ?? [];
            list.push(song);
            songsById.set(id, list);
        }
    }
    return [...playsById]
        .sort((left, right) => (right[1] - left[1]) || left[0].localeCompare(right[0]))
        .slice(0, limit)
        .map(([id]) => {
            const list = songsById.get(id) ?? [];
            return { id, name: nameOfEntity(kind, list) || id, songIds: list.map(song => song.id) };
        })
        .filter(card => card.songIds.length > 0);
};

export type HistoryBoardInput = {
    days: number;
    now: number;
};

/**
 * 读库并折叠。
 *
 * `days` 来自设置（7 / 30 / 90 / 365），按天算：起点 = 今天 - days。
 */
export const loadHistoryBoard = async (
    input: Partial<HistoryBoardInput> = {},
): Promise<HistoryBoardSnapshot> => {
    const days: HistoryWindowDays = isHistoryWindowDays(input.days) ? input.days : DEFAULT_HISTORY_WINDOW_DAYS;
    const now = input.now ?? Date.now();
    const todayDay = dayOf(now);
    const startDay = historyWindowStartDay(todayDay, days);
    const windowStartMs = startDay * 24 * 60 * 60 * 1000;

    const [daily, counts, credits, events, songs, longestSessionMs] = await Promise.all([
        loadPlayDaily(),
        loadPlayCounts(),
        loadLibraryCredits(),
        eventsSince(windowStartMs),
        // 海报 TOP5 的五张小封面；多读一次歌曲表，比让组件自己去曲库里翻便宜。
        readLocalSongs(),
        // 单次最长收听要看明细表（按天表只存到「一首歌一天」这一级）。
        loadLongestSessionMs(),
    ]);
    const songsById = new Map(songs.map(song => [song.id, song]));

    const windowDaily = dailyInWindow(daily, startDay);
    const historyCredits: HistoryCredits = {
        artistIdsBySong: credits.artistIdsBySong,
        albumIdBySong: credits.albumIdBySong,
    };

    let plays = 0;
    let completed = 0;
    let heardMs = 0;

    for (const row of windowDaily) {
        plays += row.plays;
        completed += row.completed;
        heardMs += row.heardMs;
    }

    const days_ = [...new Set(daily.map(row => row.day))];
    const topSongs = rankHistorySongs(windowDaily, counts, startDay, 'top', 100);
    const recent = rankHistorySongs(windowDaily, counts, startDay, 'recent', 100);

    return {
        days,
        plays,
        completed,
        heardMs,
        streak: listeningStreak(days_, todayDay),
        // 热力图不跟统计窗口走：铺满最近一年，和面板里的「年度」口径一致。
        heatmap: buildListeningHeatmap(daily, todayDay),
        hourBuckets: hourHistogram(events),
        weekdayBuckets: weekdayHistogram(events),
        lifetimeWeekdayPlays: weekdayDailyHistogram(daily),
        longestSessionMs,
        topSongs,
        topArtists: rankHistoryEntities(topSongs, historyCredits, 'artist', 20),
        topAlbums: rankHistoryEntities(topSongs, historyCredits, 'album', 20),
        recent,
        dayPlaybacks: dayPlaybacksOf(daily, todayDay),
        topAlbumCards: entityCardsOf('album', topSongs, songs, historyCredits, TOP_ENTITY_CARDS),
        topArtistCards: entityCardsOf('artist', topSongs, songs, historyCredits, TOP_ENTITY_CARDS),
        topCloud: buildHistoryTopCloud({
            ranked: topSongs,
            songsById,
            coverFor: song => getPreferredLocalSongCoverUrl(song) ?? undefined,
        }),
        topTracks: topSongs.slice(0, 5).map(item => {
            const song = songsById.get(item.id);
            return {
                id: item.id,
                title: counts.get(item.id)?.name ?? song?.title ?? item.id,
                artist: counts.get(item.id)?.artist ?? '',
                plays: item.plays,
                coverUrl: song ? getPreferredLocalSongCoverUrl(song) ?? undefined : undefined,
            };
        }),
    };
};
