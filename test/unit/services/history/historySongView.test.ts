import { describe, expect, it } from 'vitest';
import { buildHistorySongView } from '../../../../src/services/history/historyRows';
import type { PlayEvent } from '../../../../src/types/localHistory';

// test/unit/components/historySongView.test.ts
// The panel's "history" tab draws one song's own rows: newest first, capped by the read, with the
// unfinished ones counted rather than hidden. These pin that fold — the read itself is a Dexie call.

const event = (id: string, startedAt: number, heardMs: number, completed: 0 | 1): PlayEvent => ({
    id,
    songId: 'song-1',
    startedAt,
    day: 0,
    heardMs,
    completed,
    endReason: 'ended',
    endedAt: startedAt + heardMs,
    durationMs: 240_000,
    seekCount: 0,
});


describe('buildHistorySongView', () => {
    it('keeps the newest row first', () => {
        const view = buildHistorySongView({
            songId: 'song-1',
            events: [event('a', 1_000, 60_000, 0), event('b', 3_000, 120_000, 1), event('c', 2_000, 30_000, 0)],
        });
        expect(view.listens.map(row => row.id)).toEqual(['b', 'c', 'a']);
        expect(view.plays).toBe(3);
        expect(view.heardMs).toBe(210_000);
        expect(view.finished).toBe(1);
    });

    it('marks each row as finished or not', () => {
        const view = buildHistorySongView({
            songId: 'song-1',
            events: [event('a', 1_000, 60_000, 1), event('b', 2_000, 60_000, 0)],
        });
        expect(view.listens.map(row => row.finished)).toEqual([false, true]);
    });

    it('reads as an empty list when the song was never played', () => {
        const view = buildHistorySongView({ songId: 'song-1', events: [] });
        expect(view).toEqual({ songId: 'song-1', listens: [], plays: 0, heardMs: 0, finished: 0 });
    });
});
