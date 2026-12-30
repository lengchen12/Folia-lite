// src/services/yearReview/yearReviewStore.ts
//
// 年度总结的读写层：把日行/明细/曲库取出来、把记录存回去。
// 年度与生涯记录都永久保留，不再做按年份清理。
import { appDatabase } from '../appDatabase';
import { dayOf } from '../history/historyDay';
import { getLocalSongs } from '../db';
import { buildCanonicalLocalSongIdIndex, getLocalPlaylists } from '../localPlaylistService';
import type { PlayDaily, PlayEvent } from '../../types/localHistory';
import type { YearReviewRecord, YearReviewScope } from '../../types/yearReview';
import { yearBounds, type YearReviewSources } from './buildYearReview';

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

/** 全部仍保留的播放明细（最近三年），供生涯汇总使用。 */
export const loadRetainedReviewEvents = async (): Promise<PlayEvent[]> => appDatabase.play_events.toArray();

/** 曲库与歌单：每一页都要用（封面、名字、评级），所以和明细一起读。 */
export const loadReviewLibrary = async (): Promise<Pick<YearReviewSources, 'songs' | 'playlists' | 'canonicalIds'>> => {
    const songs = await getLocalSongs();
    const playlists = await getLocalPlaylists();
    return { songs, playlists, canonicalIds: buildCanonicalLocalSongIdIndex(songs) };
};

/** 生成一件总结要的全部输入：日行 + 目标范围的明细 + 曲库与歌单 + canonical 映射。 */
export const loadReviewSources = async (
    year: number,
    scope: YearReviewScope = 'year',
): Promise<YearReviewSources> => {
    const [daily, events, library] = await Promise.all([
        loadReviewDaily(),
        scope === 'career' ? loadRetainedReviewEvents() : loadReviewEvents(year),
        loadReviewLibrary(),
    ]);
    return { daily, events, ...library };
};

/** 旧记录没有 scope：读取时归一化为年度记录，旧 id 与冻结数据保持不变。 */
export const normalizeYearReviewRecord = (
    record: YearReviewRecord | undefined | null,
): YearReviewRecord | null => {
    if (!record) return null;
    const scope = record.scope === 'career' || record.id === 'career' ? 'career' : 'year';
    return { ...record, scope };
};

export const readYearReview = async (year: number): Promise<YearReviewRecord | null> => (
    normalizeYearReviewRecord(await appDatabase.year_reviews.get(String(year)))
);

export const readCareerReview = async (): Promise<YearReviewRecord | null> => (
    normalizeYearReviewRecord(await appDatabase.year_reviews.get('career'))
);

/** 可选的年度年份：只列年度记录，不把生涯记录当成某一年。 */
export const readSavedReviewYears = async (): Promise<number[]> => {
    const rows = await appDatabase.year_reviews.toArray();
    return [...new Set(rows
        .filter(row => row.scope !== 'career' && row.id !== 'career')
        .map(row => row.year))]
        .sort((left, right) => right - left);
};

export const saveYearReview = async (record: YearReviewRecord): Promise<void> => {
    await appDatabase.year_reviews.put(record);
};

export const deleteYearReview = async (year: number): Promise<void> => {
    await appDatabase.year_reviews.delete(String(year));
};
