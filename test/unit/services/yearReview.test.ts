import { describe, expect, it } from 'vitest';
import type { LocalSong } from '../../../src/types';
import type { PlayDaily, PlayEvent } from '../../../src/types/localHistory';
import {
    MIN_REVIEW_DAILY_ROWS,
    TOP_CREDITS_LIMIT,
    TOP_SONGS_LIMIT,
    buildCareerPages,
    buildCareerReviewRecord,
    buildCareerStats,
    buildYearPages,
    buildYearReviewRecord,
    buildYearStats,
    canGenerateReview,
    dayToDate,
    listeningDaysOfYear,
    monthOfDay,
    reviewSignature,
    reviewYearOf,
    reviewYearsFromDaily,
    yearBounds,
    yearOfDay,
    type YearReviewSources,
} from '../../../src/services/yearReview/buildYearReview';
import { dayOf } from '../../../src/services/history/historyDay';

// 年度总结的纯函数：所有断言都只吃「日行 + 明细 + 曲库快照 + 歌单」，不碰数据库。
const DAY_MS = 86_400_000;
const dayIn = (year: number, month: number, date: number): number => Date.UTC(year, month - 1, date) / DAY_MS;

const row = (day: number, songId: string, plays = 1, heardMs = 180_000): PlayDaily => ({
    id: `${day}:${songId}`,
    day,
    songId,
    plays,
    completed: plays,
    skipped: 0,
    heardMs,
    legacy: 0,
});

// 作息页读的是本机时钟的小时（new Date(...).getHours()），所以测试也要按本机构造时刻。
const event = (year: number, month: number, date: number, hour: number, songId: string, heardMs = 120_000): PlayEvent => {
    const startedAt = new Date(year, month - 1, date, hour, 0, 0, 0).getTime();
    return {
        id: `${year}-${month}-${date}:${hour}:${songId}`,
        songId,
        startedAt,
        endedAt: startedAt + heardMs,
        heardMs,
        durationMs: 200_000,
        completed: 1,
        endReason: 'ended',
        seekCount: 0,
        day: dayIn(year, month, date),
    };
};

const song = (id: string, extra: Partial<LocalSong> = {}): LocalSong => ({
    id,
    fileName: `${id}.flac`,
    filePath: `Music/${id}.flac`,
    fileSize: 1,
    fileLastModified: 1,
    mimeType: 'audio/flac',
    duration: 200_000,
    addedAt: 0,
    title: id,
    titleOrigin: 'embedded',
    importedMetadata: {
        title: id,
        titleSource: 'embedded',
        artistNames: ['Artist A'],
        albumName: 'Album A',
    },
    ...extra,
} as LocalSong);

const sources = (patch: Partial<YearReviewSources> = {}): YearReviewSources => ({
    daily: [],
    events: [],
    songs: [],
    playlists: [],
    canonicalIds: new Map<string, string>(),
    ...patch,
});

describe('year boundaries', () => {
    it('maps a day number to its calendar year under the listener-day rule', () => {
        const day = dayIn(2024, 3, 12);
        expect(yearOfDay(day)).toBe(2024);
        expect(dayToDate(day).toISOString().slice(0, 10)).toBe('2024-03-12');
        const bounds = yearBounds(2024);
        expect(yearOfDay(bounds.from)).toBe(2024);
        expect(yearOfDay(bounds.to)).toBe(2024);
        expect(bounds.to - bounds.from + 1).toBe(366); // 2024 is a leap year
    });

    it('reads a month back from the day number', () => {
        expect(monthOfDay(dayIn(2024, 1, 1))).toBe('2024-01');
        expect(monthOfDay(dayIn(2024, 12, 31))).toBe('2024-12');
    });

    it('calls the current year by the listener day on this device, not by UTC', () => {
        // 凌晨 4 点前仍属于前一天，所以跨年夜与天亮后是两个年份。
        const lateEvening = new Date(2025, 11, 31, 23, 30, 0, 0).getTime();
        const stillNewYearsEve = new Date(2026, 0, 1, 3, 59, 59, 0).getTime();
        const afterDawn = new Date(2026, 0, 1, 4, 0, 0, 0).getTime();
        expect(reviewYearOf(lateEvening)).toBe(2025);
        expect(reviewYearOf(stillNewYearsEve)).toBe(2025);
        expect(reviewYearOf(afterDawn)).toBe(2026);
    });

    it('keeps the year consistent with the listener day across the 04:00 boundary', () => {
        const before = new Date(2025, 11, 31, 23, 59, 0, 0).getTime();
        const after = new Date(2026, 0, 1, 4, 0, 0, 0).getTime();
        expect(reviewYearOf(before)).toBe(2025);
        expect(reviewYearOf(after)).toBe(2026);
        expect(reviewYearOf(before)).toBe(yearOfDay(dayOf(before)));
        expect(reviewYearOf(after)).toBe(yearOfDay(dayOf(after)));
    });

    it('uses the same listener year across UTC, UTC+7 and UTC+8', () => {
        const original = Intl.DateTimeFormat().resolvedOptions().timeZone;
        try {
            for (const zone of ['UTC', 'Asia/Bangkok', 'Asia/Shanghai']) {
                process.env.TZ = zone;
                const newYearBeforeDawn = new Date(2026, 0, 1, 3, 59, 0, 0).getTime();
                const newYearAfterDawn = new Date(2026, 0, 1, 4, 0, 0, 0).getTime();
                expect(reviewYearOf(newYearBeforeDawn), zone).toBe(2025);
                expect(reviewYearOf(newYearAfterDawn), zone).toBe(2026);
                expect(reviewYearOf(newYearBeforeDawn), zone).toBe(yearOfDay(dayOf(newYearBeforeDawn)));
                expect(reviewYearOf(newYearAfterDawn), zone).toBe(yearOfDay(dayOf(newYearAfterDawn)));
            }
        } finally {
            process.env.TZ = original;
        }
    });
});

describe('buildYearStats', () => {
    const daily = [
        row(dayIn(2023, 12, 30), 'old'),
        row(dayIn(2024, 1, 5), 'a'),
        row(dayIn(2024, 1, 6), 'b'),
        row(dayIn(2024, 1, 7), 'a', 2, 600_000),
        row(dayIn(2024, 7, 1), 'c'),
        row(dayIn(2025, 1, 2), 'next'),
    ];
    const today = dayIn(2024, 12, 31);

    it('adds up only the chosen year and fills twelve months', () => {
        const stats = buildYearStats(daily, 2024, today);
        expect(stats.plays).toBe(5);
        expect(stats.songs).toBe(3);
        expect(stats.heardMs).toBe(180_000 * 3 + 600_000);
        expect(stats.daysListened).toBe(4);
        expect(stats.dailyRows).toBe(4);
        expect(stats.throughDay).toBe(dayIn(2024, 12, 31));
    });

    it('keeps the encounter day global, not the first row of the year', () => {
        const stats = buildYearStats(daily, 2024, today);
        expect(stats.encounterDay).toBe(dayIn(2023, 12, 30));
    });

    it('counts the longest run of consecutive listening days', () => {
        const stats = buildYearStats(daily, 2024, today);
        expect(stats.longestStreak).toBe(3); // Jan 5, 6, 7
    });

    it('never counts a day twice', () => {
        const doubled = [...daily, row(dayIn(2024, 1, 5), 'zzz')];
        expect(listeningDaysOfYear(doubled, 2024)).toHaveLength(4);
    });

    it('caps an unfinished year at today', () => {
        const stats = buildYearStats(daily, 2025, dayIn(2025, 6, 1));
        expect(stats.throughDay).toBe(dayIn(2025, 6, 1));
    });
});

describe('the generation gate', () => {
    const today = dayIn(2024, 12, 31);
    const rowsOf = (count: number): PlayDaily[] => Array.from({ length: count }, (_, index) => (
        row(dayIn(2024, 1, 1) + index, `song-${index % 7}`)
    ));

    it('refuses a year that is too quiet', () => {
        const stats = buildYearStats(rowsOf(MIN_REVIEW_DAILY_ROWS), 2024, today);
        expect(canGenerateReview(stats)).toBe(false);
    });

    it('allows one more row than the floor', () => {
        const stats = buildYearStats(rowsOf(MIN_REVIEW_DAILY_ROWS + 1), 2024, today);
        expect(canGenerateReview(stats)).toBe(true);
    });
});

describe('pages', () => {
    const daily = [
        row(dayIn(2022, 5, 1), 'first'),
        row(dayIn(2024, 2, 10), 'a'),
        row(dayIn(2024, 2, 11), 'b', 3, 500_000),
    ];
    const today = dayIn(2024, 12, 31);

    it('opens with the encounter and then how long the year was', () => {
        const stats = buildYearStats(daily, 2024, today);
        const pages = buildYearPages(stats, sources({ daily }), today);
        expect(pages.slice(0, 2).map(page => page.key)).toEqual(['encounter', 'span']);
        const [encounter, span] = pages;
        if (encounter.kind !== 'encounter' || span.kind !== 'span') throw new Error('unexpected page kinds');
        expect(encounter.firstDay).toBe(dayIn(2022, 5, 1));
        expect(encounter.daysListened).toBe(2);
        expect(encounter.daysSinceFirstDay).toBe(today - dayIn(2022, 5, 1));
        expect(span.months).toHaveLength(12);
        expect(span.months[1].plays).toBe(4);
        expect(span.months[11].plays).toBe(0);
        expect(span.songs).toBe(2);
    });

    it('skips the pages it has no data for, and always ends with the letter', () => {
        const stats = buildYearStats(daily, 2024, today);
        const pages = buildYearPages(stats, sources({ daily }), today);
        // 没有明细 ⇒ 没有作息页；曲库里没有这些歌 ⇒ 榜单/年代/遗珠缺席；没有评级 ⇒ 收藏缺席。
        expect(pages.map(page => page.key)).toEqual(['encounter', 'span', 'letter']);
    });

    it('freezes a record that can be redrawn without the library', () => {
        const record = buildYearReviewRecord(sources({ daily }), 2024, today, 1_700_000_000_000);
        expect(record.id).toBe('2024');
        expect(record.year).toBe(2024);
        expect(record.generatedAt).toBe(1_700_000_000_000);
        expect(record.pages.length).toBeGreaterThan(0);
        expect(record.prose.source).toBe('template');
        expect(record.signature).toBe(reviewSignature(record.stats));
    });
});

describe('the pages that need the library', () => {
    const today = dayIn(2024, 12, 31);
    const daily = [
        row(dayIn(2022, 5, 1), 'first'),
        row(dayIn(2024, 3, 1), 'pop', 5, 900_000),
        row(dayIn(2024, 3, 2), 'rock', 3, 500_000),
    ];
    const events = [
        event(2024, 3, 1, 23, 'pop'),
        event(2024, 3, 1, 23, 'pop'),
        event(2024, 3, 2, 9, 'rock'),
    ];
    const songs = [
        song('first', { addedAt: dayIn(2023, 1, 1) * DAY_MS, releaseYear: 1999 }),
        song('pop', { addedAt: dayIn(2024, 1, 10) * DAY_MS, releaseYear: 2016, localCoverAssetId: 'cover-1' }),
        song('rock', { addedAt: dayIn(2020, 1, 10) * DAY_MS, releaseYear: 1979 }),
    ];

    it('puts rhythm between span and the song pages', () => {
        const stats = buildYearStats(daily, 2024, today);
        const pages = buildYearPages(stats, sources({ daily, events, songs }), today);
        expect(pages.map(page => page.key)).toEqual([
            'encounter', 'span', 'rhythm', 'anthem', 'top-songs', 'credits', 'unheard', 'letter',
        ]);
        const rhythm = pages.find(page => page.kind === 'rhythm');
        if (!rhythm || rhythm.kind !== 'rhythm') throw new Error('missing rhythm page');
        expect(rhythm.hours).toHaveLength(24);
        expect(rhythm.weekdays).toHaveLength(7);
        expect(rhythm.lateNightPlays).toBe(0); // 23 点还不算「深夜」，0–6 点才算
        expect(rhythm.peakHour).toBe(23);
        expect(rhythm.peakWeekday).toBe(4); // 2024-03-01 是周五；周一在最前时周五是索引 4
    });

    it('counts the plays that happen after midnight', () => {
        const lateNight = [
            event(2024, 3, 1, 2, 'pop'),
            event(2024, 3, 1, 3, 'pop'),
            event(2024, 3, 2, 23, 'rock'),
        ];
        const stats = buildYearStats(daily, 2024, today);
        const pages = buildYearPages(stats, sources({ daily, events: lateNight, songs }), today);
        const rhythm = pages.find(page => page.kind === 'rhythm');
        if (!rhythm || rhythm.kind !== 'rhythm') throw new Error('missing rhythm page');
        expect(rhythm.lateNightPlays).toBe(2);
        expect(rhythm.peakHour).toBe(2); // 平票时取最早的小时
        expect(rhythm.weekdays[4]).toBe(2); // 2024-03-01 是周五
    });

    it('ranks songs by plays and finds the anthem', () => {
        const stats = buildYearStats(daily, 2024, today);
        const pages = buildYearPages(stats, sources({ daily, events, songs }), today);
        const anthem = pages.find(page => page.kind === 'anthem');
        if (!anthem || anthem.kind !== 'anthem') throw new Error('missing anthem page');
        expect(anthem.song.id).toBe('pop');
        expect(anthem.song.plays).toBe(5);
        expect(anthem.song.coverAssetId).toBe('cover-1');
        expect(anthem.firstPlayedAt).toBe(new Date(2024, 2, 1, 23, 0, 0, 0).getTime());
        const top = pages.find(page => page.kind === 'top-songs');
        if (!top || top.kind !== 'top-songs') throw new Error('missing top page');
        expect(top.songs.map(item => item.id)).toEqual(['pop', 'rock']);
        expect(top.songs.length).toBeLessThanOrEqual(TOP_SONGS_LIMIT);
    });

    it('buckets artists, albums and decades by plays', () => {
        const stats = buildYearStats(daily, 2024, today);
        const pages = buildYearPages(stats, sources({ daily, events, songs }), today);
        const credits = pages.find(page => page.kind === 'credits');
        if (!credits || credits.kind !== 'credits') throw new Error('missing credits page');
        expect(credits.artists[0]).toEqual({ name: 'Artist A', plays: 8 });
        expect(credits.albums[0]).toEqual({ name: 'Album A', artist: 'Artist A', plays: 8 });
        expect(credits.artists.length).toBeLessThanOrEqual(TOP_CREDITS_LIMIT);
        const decades = new Map(credits.decades.map(row => [row.key, row.plays]));
        expect(decades.get('2010s')).toBe(5);
        expect(decades.get('pre-1980')).toBe(3);
        expect(decades.get('unknown')).toBe(0);
    });

    it('reads ratings from the shelves, keeping the highest heart per song', () => {
        const playlists = [
            { kind: 'manual' as const, builtinStars: 3, songIds: ['pop'], createdAt: 0 },
            { kind: 'manual' as const, builtinStars: 2, songIds: ['pop', 'rock'], createdAt: dayIn(2024, 6, 1) * DAY_MS },
            { kind: 'manual' as const, songIds: ['rock'], createdAt: dayIn(2024, 6, 2) * DAY_MS },
        ];
        const stats = buildYearStats(daily, 2024, today);
        const pages = buildYearPages(stats, sources({ daily, events, songs, playlists }), today);
        const ratings = pages.find(page => page.kind === 'ratings');
        if (!ratings || ratings.kind !== 'ratings') throw new Error('missing ratings page');
        const counts = new Map(ratings.counts.map(row => [row.rating, row.songs]));
        expect(counts.get(3)).toBe(1); // pop 在三星与二星都在，取三星
        expect(counts.get(2)).toBe(1); // rock
        expect(counts.get(5)).toBe(0);
        expect(ratings.newPlaylists).toBe(2);
    });

    it('recommends unplayed songs by the artists that were already playing', () => {
        const stats = buildYearStats(daily, 2024, today);
        const pages = buildYearPages(stats, sources({ daily, events, songs }), today);
        const unheard = pages.find(page => page.kind === 'unheard');
        if (!unheard || unheard.kind !== 'unheard') throw new Error('missing unheard page');
        expect(unheard.familiarArtists).toBe(1); // 今年真正在听的只有 Artist A
        expect(unheard.unheardTotal).toBe(1); // 他名下还有一首没播过：first
        expect(unheard.groups ?? []).toHaveLength(1);
        expect((unheard.groups ?? [])[0].artist).toBe('Artist A');
        expect((unheard.groups ?? [])[0].plays).toBe(8);
        expect((unheard.groups ?? [])[0].songs.map(song => song.id)).toEqual(['first']);
    });

    it('skips familiar artists who have nothing left unplayed', () => {
        const playedEverything = [...songs];
        const stats = buildYearStats(daily, 2024, today);
        const pages = buildYearPages(
            stats,
            sources({ daily, events, songs: playedEverything.filter(song => song.id !== 'first') }),
            today,
        );
        // pop 与 rock 都播过了，Artist A 名下没有剩下的歌 ⇒ 这一页不出现，而不是画一张空表。
        expect(pages.some(page => page.kind === 'unheard')).toBe(false);
    });

    it('adds a song through the canonical id when the library has a duplicate', () => {
        const duplicated = [...songs, song('pop-copy', { addedAt: dayIn(2024, 2, 1) * DAY_MS })];
        const canonicalIds = new Map([['pop-copy', 'pop']]);
        const stats = buildYearStats(daily, 2024, today);
        const pages = buildYearPages(stats, sources({ daily, events, songs: duplicated, canonicalIds }), today);
        const top = pages.find(page => page.kind === 'top-songs');
        if (!top || top.kind !== 'top-songs') throw new Error('missing top page');
        // 副本不能单独成行，它的播放量要算在正本上。
        expect(top.songs.map(item => item.id)).toEqual(['pop', 'rock']);
        expect(top.songs[0].plays).toBe(5);
    });
});

describe('signature and available years', () => {
    it('changes when the year gets more rows', () => {
        const today = dayIn(2024, 12, 31);
        const one = reviewSignature(buildYearStats([row(dayIn(2024, 3, 1), 'a')], 2024, today));
        const two = reviewSignature(buildYearStats([
            row(dayIn(2024, 3, 1), 'a'),
            row(dayIn(2024, 3, 2), 'b'),
        ], 2024, today));
        expect(one).not.toBe(two);
    });

    it('lists years newest first and ignores empty rows', () => {
        const daily = [
            row(dayIn(2023, 1, 1), 'a'),
            row(dayIn(2025, 1, 1), 'b'),
            { ...row(dayIn(2022, 1, 1), 'c'), plays: 0 },
        ];
        expect(reviewYearsFromDaily(daily)).toEqual([2025, 2023]);
    });
});

describe('career review', () => {
    const today = dayIn(2026, 12, 31);
    const daily = [
        row(dayIn(2022, 5, 1), 'early'),
        row(dayIn(2024, 3, 1), 'pop', 5, 900_000),
        row(dayIn(2026, 1, 5), 'rock', 3, 500_000),
    ];
    const events = [
        event(2024, 3, 1, 23, 'pop'),
        event(2026, 1, 5, 9, 'rock'),
    ];
    const songs = [
        song('early', { addedAt: dayIn(2022, 1, 1) * DAY_MS, releaseYear: 1999 }),
        song('pop', { addedAt: dayIn(2024, 1, 10) * DAY_MS, releaseYear: 2016 }),
        song('rock', { addedAt: dayIn(2025, 1, 10) * DAY_MS, releaseYear: 1979 }),
        song('unplayed', { addedAt: dayIn(2025, 2, 10) * DAY_MS, releaseYear: 2020 }),
    ];

    it('adds up every year in play_daily and fills the empty years', () => {
        const stats = buildCareerStats(daily, today);
        expect(stats.year).toBe(2022);
        expect(stats.plays).toBe(9);
        expect(stats.songs).toBe(3);
        expect(stats.dailyRows).toBe(3);
        expect(stats.encounterDay).toBe(dayIn(2022, 5, 1));
        expect(stats.throughDay).toBe(today);
        const pages = buildCareerPages(stats, sources({ daily, events, songs }), today);
        const span = pages.find(page => page.kind === 'span');
        if (!span || span.kind !== 'span') throw new Error('missing span page');
        expect(span.months).toEqual([]);
        expect(span.yearBuckets?.map(bucket => [bucket.year, bucket.plays])).toEqual([
            [2022, 1], [2023, 0], [2024, 5], [2025, 0], [2026, 3],
        ]);
        expect(span.longestSessionMs).toBe(120_000);
    });

    it('uses the all-time anthem and its first/last listener day', () => {
        const stats = buildCareerStats(daily, today);
        const pages = buildCareerPages(stats, sources({ daily, events, songs }), today);
        const anthem = pages.find(page => page.kind === 'anthem');
        if (!anthem || anthem.kind !== 'anthem') throw new Error('missing anthem page');
        expect(anthem.song.id).toBe('pop');
        expect(anthem.firstPlayedDay).toBe(dayIn(2024, 3, 1));
        expect(anthem.lastPlayedDay).toBe(dayIn(2024, 3, 1));
    });

    it('counts every non-builtin rating shelf, not only shelves made this year', () => {
        const playlists = [
            { kind: 'manual' as const, builtinStars: 4, songIds: ['pop'], createdAt: 0 },
            { kind: 'manual' as const, songIds: ['rock'], createdAt: 1 },
        ];
        const stats = buildCareerStats(daily, today);
        const pages = buildCareerPages(stats, sources({ daily, events, songs, playlists }), today);
        const ratings = pages.find(page => page.kind === 'ratings');
        if (!ratings || ratings.kind !== 'ratings') throw new Error('missing ratings page');
        expect(ratings.newPlaylists).toBe(2);
    });

    it('freezes a career record with its own id and signature scope', () => {
        const record = buildCareerReviewRecord(sources({ daily, events, songs }), today, 1_700_000_000_000);
        expect(record.id).toBe('career');
        expect(record.scope).toBe('career');
        expect(record.year).toBe(2022);
        expect(record.signature).toBe(reviewSignature(record.stats, 'career'));
        expect(record.signature).not.toBe(reviewSignature(record.stats, 'year'));
        expect(record.pages.map(page => page.key)).toEqual([
            'encounter', 'span', 'rhythm', 'anthem', 'top-songs', 'credits', 'unheard', 'letter',
        ]);
    });
});
