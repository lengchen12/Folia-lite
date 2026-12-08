import { describe, expect, it } from 'vitest';
import { buildHistoryDayView } from '../../../../src/services/history/historyRows';
import type { SongPlayCount } from '../../../../src/services/history/historyStats';
import type { PlayEvent, PlayEndReason } from '../../../../src/types/localHistory';

// src/services/history/historyRows.ts 的「那一天」口径测试。
// 这里钉的是四件容易被顺手改坏的事：只留那一天的行、最新的在最上面、播放次数按行计而
// 曲目数按 id 去重、名字找不到时回退 songId。

const DAY = 20_000;

const event = (
    id: string,
    songId: string,
    startedAt: number,
    heardMs = 120_000,
    completed: 0 | 1 = 0,
    endReason: PlayEndReason = 'replaced',
): PlayEvent => ({
    id,
    songId,
    startedAt,
    endedAt: startedAt + heardMs,
    heardMs,
    durationMs: 240_000,
    completed,
    endReason,
    seekCount: 0,
    day: DAY,
});

const count = (name: string, plays = 1): SongPlayCount => ({
    name,
    artist: '',
    plays,
    lastPlayedAt: 0,
});

describe('buildHistoryDayView', () => {
    it('keeps only that day and puts the newest listen first', () => {
        const events = [
            event('a', 's1', 1_000),
            event('b', 's2', 3_000),
            event('c', 's3', 2_000),
        ];
        const view = buildHistoryDayView({ day: DAY, events, counts: new Map() });
        expect(view.day).toBe(DAY);
        expect(view.listens.map(row => row.id)).toEqual(['b', 'c', 'a']);
    });

    it('counts plays per row but songs per distinct id', () => {
        const events = [
            event('a', 's1', 1_000, 60_000),
            event('b', 's1', 2_000, 90_000),
            event('c', 's2', 3_000, 30_000),
        ];
        const view = buildHistoryDayView({ day: DAY, events, counts: new Map() });
        expect(view.plays).toBe(3);
        expect(view.songCount).toBe(2);
        expect(view.heardMs).toBe(180_000);
    });

    it('falls back to the song id when the song is gone, and marks unfinished rows', () => {
        const counts = new Map<string, SongPlayCount>([['s1', count('Known')]]);
        const view = buildHistoryDayView({
            day: DAY,
            events: [event('a', 's1', 1_000, 120_000, 1, 'ended'), event('b', 'gone', 2_000, 10_000)],
            counts,
        });
        expect(view.listens[0]).toMatchObject({ name: 'gone', finished: false });
        expect(view.listens[1]).toMatchObject({ name: 'Known', finished: true });
    });

    it('reads an empty day as zeroes rather than failing', () => {
        const view = buildHistoryDayView({ day: DAY, events: [], counts: new Map() });
        expect(view).toEqual({ day: DAY, listens: [], plays: 0, heardMs: 0, songCount: 0 });
    });
});
