import { describe, expect, it } from 'vitest';
import type { LocalSong } from '../../../src/types';
import {
    TODAY_PICK_REASONS,
    TODAY_PICK_SIZE,
    drawTodayPicks,
    picksOfReason,
    todayPickCounts,
} from '../../../src/services/discover/todayPicks';
import { TODAY_PICK_REASON_KEY } from '../../../src/services/discover/sections';
import { dayKeyOf } from '../../../src/services/discover/seededDraw';

// src/services/discover/todayPicks.ts 的行为契约：
// 二十首、五个理由、每份按份额分配；同一批歌与同一个种子给出同一份名单；
// 池子不够时也要凑够二十首，并且同一天里不重复。今日推荐是**一个**歌单，所以二十首之外
// 不再分块——分块只发生在展示层。

const DAY_MS = 24 * 60 * 60 * 1000;
const NOW = Date.UTC(2026, 11, 4, 3, 0, 0);

let nextId = 0;

const song = (patch: Record<string, unknown> = {}): LocalSong => {
    nextId += 1;
    return {
        id: `song-${nextId}`,
        title: `title-${nextId}`,
        addedAt: NOW - 400 * DAY_MS,
        playCount: 0,
        totalHeardMs: 0,
        ...patch,
    } as unknown as LocalSong;
};

/** 每桶分别造歌：听旧了的、刚入库的、从没播过的、熟悉歌手的生歌、正喜欢的。 */
const library = () => {
    const missed = Array.from({ length: 12 }, () => song({
        playCount: 8,
        lastPlayedAt: NOW - 120 * DAY_MS,
        totalHeardMs: 600_000,
        completedCount: 6,
    }));
    const fresh = Array.from({ length: 12 }, () => song({
        addedAt: NOW - 2 * DAY_MS,
        playCount: 0,
    }));
    const stranger = Array.from({ length: 40 }, () => song({
        playCount: 0,
        addedAt: NOW - 400 * DAY_MS,
    }));
    // 熟悉歌手：每个艺术家名下 4 首，其中一首播过，其余是没听过的生歌。
    const deepCut = Array.from({ length: 12 }, (_, index) => song({
        importedMetadata: { artistNames: [`Familiar Artist ${Math.floor(index / 4)}`] },
        totalHeardMs: 900_000,
        playCount: index % 4 === 0 ? 6 : 0,
        addedAt: NOW - 400 * DAY_MS,
    }));
    const loved = Array.from({ length: 40 }, () => song({
        playCount: 30,
        completedCount: 28,
        totalHeardMs: 5_000_000,
        lastPlayedAt: NOW - 1 * DAY_MS,
    }));
    return { missed, fresh, stranger, deepCut, loved };
};

const LIB = library();
const EVERYTHING = Object.values(LIB).flat();

describe('the daily pick counts', () => {
    it('splits twenty songs five ways by the stated shares', () => {
        expect(todayPickCounts()).toEqual({ missed: 2, fresh: 2, stranger: 2, 'deep-cut': 4, loved: 10 });
        const counts = todayPickCounts();
        expect(TODAY_PICK_REASONS.reduce((total, reason) => total + counts[reason], 0)).toBe(TODAY_PICK_SIZE);
    });

    it('adds up to the batch whatever the batch size', () => {
        [5, 12, 33].forEach(size => {
            const counts = todayPickCounts(size);
            expect(TODAY_PICK_REASONS.reduce((total, reason) => total + counts[reason], 0)).toBe(size);
            expect(TODAY_PICK_REASONS.every(reason => counts[reason] >= 0)).toBe(true);
        });
        // 二十首时每份都分得到歌，最大的两份是「正喜欢的」和「熟悉歌手的生歌」。
        const counts = todayPickCounts();
        expect(TODAY_PICK_REASONS.every(reason => counts[reason] >= 1)).toBe(true);
        expect(counts.loved).toBeGreaterThan(counts['deep-cut']);
    });
});

describe('drawing the day', () => {
    it('draws exactly twenty, all different', () => {
        const picks = drawTodayPicks({ songs: EVERYTHING, now: NOW, seed: 7 });
        expect(picks).toHaveLength(TODAY_PICK_SIZE);
        expect(new Set(picks.map(pick => pick.song.id)).size).toBe(TODAY_PICK_SIZE);
    });

    it('gives the same day the same list, and another seed another list', () => {
        const first = drawTodayPicks({ songs: EVERYTHING, now: NOW, seed: 11 });
        const again = drawTodayPicks({ songs: EVERYTHING, now: NOW, seed: 11 });
        const other = drawTodayPicks({ songs: EVERYTHING, now: NOW, seed: 12 });
        expect(again.map(pick => pick.song.id)).toEqual(first.map(pick => pick.song.id));
        expect(other.map(pick => pick.song.id)).not.toEqual(first.map(pick => pick.song.id));
    });

    it('fills every reason from its own pool', () => {
        const picks = drawTodayPicks({ songs: EVERYTHING, now: NOW, seed: 3 });
        const idsOf = (songs: LocalSong[]) => new Set(songs.map(entry => entry.id));

        const loved = idsOf(LIB.loved);
        const missed = idsOf(LIB.missed);
        const fresh = idsOf(LIB.fresh);
        const deepCut = idsOf(LIB.deepCut);

        expect(picksOfReason(picks, 'loved').every(entry => loved.has(entry.id))).toBe(true);
        expect(picksOfReason(picks, 'missed').every(entry => missed.has(entry.id))).toBe(true);
        expect(picksOfReason(picks, 'fresh').every(entry => fresh.has(entry.id))).toBe(true);
        expect(picksOfReason(picks, 'deep-cut').every(entry => deepCut.has(entry.id))).toBe(true);
    });

    it('still returns twenty when one pool is empty', () => {
        const picks = drawTodayPicks({
            songs: [...LIB.fresh, ...LIB.stranger, ...LIB.deepCut, ...LIB.loved],
            now: NOW,
            seed: 5,
        });
        expect(picks).toHaveLength(TODAY_PICK_SIZE);
        expect(new Set(picks.map(pick => pick.song.id)).size).toBe(TODAY_PICK_SIZE);
    });

    it('returns nothing for an empty library', () => {
        expect(drawTodayPicks({ songs: [], now: NOW, seed: 1 })).toEqual([]);
    });
});

describe('naming a pick out loud', () => {
    it('has one heading per reason', () => {
        TODAY_PICK_REASONS.forEach(reason => {
            expect(TODAY_PICK_REASON_KEY[reason]).toMatch(/^home\./);
        });
        expect(new Set(TODAY_PICK_REASONS.map(reason => TODAY_PICK_REASON_KEY[reason])).size)
            .toBe(TODAY_PICK_REASONS.length);
    });

    it('names the day the picks were drawn for', () => {
        expect(dayKeyOf(NOW)).toMatch(/^\d{4}-\d{2}-\d{2}$/);
    });
});
