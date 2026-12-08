// src/services/yearReview/yearReviewStore.ts
//
// 年度总结的读写层：把日行/明细/曲库取出来、把记录存回去、清理三年以外。
// 数字与页面在 buildYearReview.ts 里算（纯函数），这里不做任何统计。
import { appDatabase } from '../appDatabase';
import { dayOf } from '../history/historyDay';
import { getLocalSongs } from '../db';
import { buildCanonicalLocalSongIdIndex, getLocalPlaylists } from '../localPlaylistService';
import type { PlayDaily, PlayEvent } from '../../types/localHistory';
import type { YearReviewRecord } from '../../types/yearReview';
import { REVIEW_RETENTION_YEARS, yearBounds, type YearReviewSources } from './buildYearReview';

/** 今天的听众日序号（凌晨 4 点换日，与历史看板同一口径）。 */
export const todayDayNumber = (): number => dayOf(Date.now());

export const loadReviewDaily = async (): Promise<PlayDaily[]> => appDatabase.play_daily.toArray();

/**
 * 某一年的播放明细。play_events 只留三年，更早的年份拿到的就是空数组
 * （所以更早年份的「作息」页会缺席，而不是画一张全零的柱状图）。
 */
export const loadReviewEvents = async (year: number): Promise<PlayEvent[]> => {
    const { from, to } = yearBounds(year);
    return appDatabase.play_events.where('day').between(from, to, true, true).toArray();
};

/** 曲库与歌单：每一页都要用（封面、名字、评级），所以和明细一起读。 */
export const loadReviewLibrary = async (): Promise<Pick<YearReviewSources, 'songs' | 'playlists' | 'canonicalIds'>> => {
    const songs = await getLocalSongs();
    const playlists = await getLocalPlaylists();
    return { songs, playlists, canonicalIds: buildCanonicalLocalSongIdIndex(songs) };
};

/** 生成一件总结要的全部输入：日行 + 该年明细 + 曲库与歌单 + canonical 映射。 */
export const loadReviewSources = async (year: number): Promise<YearReviewSources> => {
    const [daily, events, library] = await Promise.all([
        loadReviewDaily(),
        loadReviewEvents(year),
        loadReviewLibrary(),
    ]);
    return { daily, events, ...library };
};

export const readYearReview = async (year: number): Promise<YearReviewRecord | null> => (
    (await appDatabase.year_reviews.get(String(year))) ?? null
);

export const readSavedReviewYears = async (): Promise<number[]> => {
    const rows = await appDatabase.year_reviews.toArray();
    return rows.map(row => row.year).sort((left, right) => right - left);
};

export const saveYearReview = async (record: YearReviewRecord): Promise<void> => {
    await appDatabase.year_reviews.put(record);
};

export const deleteYearReview = async (year: number): Promise<void> => {
    await appDatabase.year_reviews.delete(String(year));
};

/**
 * 只留「当前年 + 最近三年」。过期记录是用户产物，删之前不提示——它当年能被重算，
 * 而三年之外的明细本来就已经被剪掉了，留着也拼不回来。
 */
export const pruneYearReviews = async (currentYear: number): Promise<number> => {
    const rows = await appDatabase.year_reviews.toArray();
    const stale = rows
        .filter(row => row.year < currentYear - REVIEW_RETENTION_YEARS || row.year > currentYear)
        .map(row => row.id);
    if (stale.length > 0) await appDatabase.year_reviews.bulkDelete(stale);
    return stale.length;
};
