import { describe, expect, it } from 'vitest';
import type { PlayEvent } from '@/types/localHistory';
import type { SongAffinity } from '@/types/taste';
import {
    DEFAULT_AFFINITY_OPTIONS,
    NEUTRAL_SCORE,
    affinityWeight,
    applyEvidence,
    classifySkip,
    createSeededRandom,
    decayScores,
    evidenceFromListen,
    longPressDislike,
    manualVote,
    neutralAffinity,
    promoteHistory,
    resetAffinity,
    sampleQueue,
} from '@/services/taste/affinityModel';

const OPTS = DEFAULT_AFFINITY_OPTIONS;
const DAY = 86_400_000;

const row = (overrides: Partial<SongAffinity> = {}): SongAffinity => ({
    ...neutralAffinity('song-1', 20_000),
    ...overrides,
});

const event = (overrides: Partial<PlayEvent> = {}): PlayEvent => ({
    id: 'e1',
    songId: 'song-1',
    startedAt: 1_700_000_000_000,
    endedAt: 1_700_000_180_000,
    heardMs: 180_000,
    durationMs: 180_000,
    completed: 1,
    endReason: 'ended',
    seekCount: 0,
    day: 20_000,
    ...overrides,
});

describe('neutral starting point', () => {
    it('starts at 50/50 with every counter clean', () => {
        const fresh = neutralAffinity('abc', 19_999);
        expect(fresh.songId).toBe('abc');
        expect(fresh.recent).toBe(NEUTRAL_SCORE);
        expect(fresh.history).toBe(NEUTRAL_SCORE);
        expect(fresh.updatedDay).toBe(19_999);
        expect(fresh.recentDayPos).toBe(0);
        expect(fresh.recentSessionPos).toBe(0);
        expect(fresh.manualUpCount).toBe(0);
        expect(fresh.mutedUntil).toBeUndefined();
    });
});

describe('decay', () => {
    it('does nothing on the same day', () => {
        expect(decayScores(row({ recent: 80, history: 70 }), 20_000, OPTS)).toEqual({
            recent: 80,
            history: 70,
        });
    });

    it('halves the distance from neutral after the half-life', () => {
        const decayed = decayScores(row({ recent: 90 }), 20_000 + 14, OPTS);
        // 50 + (90 - 50) * 0.5 = 70
        expect(decayed.recent).toBeCloseTo(70, 5);
    });

    it('fades history by the daily drift', () => {
        const decayed = decayScores(row({ history: 60 }), 20_000 + 10, OPTS);
        expect(decayed.history).toBeCloseTo(59.7, 5);
    });

    it('never fades history below neutral', () => {
        expect(decayScores(row({ history: 50.1 }), 20_000 + 500, OPTS).history).toBe(NEUTRAL_SCORE);
    });
});

describe('daily and session caps', () => {
    it('stops at the daily cap for positive evidence', () => {
        // 会话帽比日帽小，所以先把会话帽抬开，单独验日帽。
        const roomy = { ...OPTS, sessionPosCap: 1000 };
        let current = row();
        for (let index = 0; index < 20; index += 1) {
            current = applyEvidence(current, 'completed', 20_000, roomy, 1_700_000_000_000 + index);
        }
        expect(current.recentDayPos).toBe(OPTS.dailyCap);
    });

    it('stops at the session cap for positive evidence', () => {
        // +6 three times is 18, but the session may only carry 15.
        let current = row();
        for (let index = 0; index < 3; index += 1) {
            current = applyEvidence(current, 'completed', 20_000, OPTS, 1_700_000_000_000 + index);
        }
        expect(current.recentSessionPos).toBe(OPTS.sessionPosCap);
    });

    it('stops at the session cap for negative evidence', () => {
        // -8 three times is 24, but the session may only carry 20.
        let current = row();
        for (let index = 0; index < 3; index += 1) {
            current = applyEvidence(current, 'skip-quick', 20_000, OPTS, 1_700_000_000_000 + index);
        }
        expect(current.recentSessionNeg).toBe(OPTS.sessionNegCap);
    });
});

describe('evidence from a listen', () => {
    it('a finished song is completed', () => {
        expect(evidenceFromListen(event())).toBe('completed');
    });

    it('an unknown length falls back to the end reason', () => {
        expect(evidenceFromListen(event({ completed: 0, durationMs: 0, endReason: 'ended' }))).toBe('completed');
        expect(evidenceFromListen(event({ completed: 0, durationMs: 0, endReason: 'skipped' }))).toBe('skip-early');
    });

    it('two seconds of a song is a quick skip', () => {
        expect(classifySkip({ heardMs: 2_000, durationMs: 200_000 })).toBe('quick');
        expect(evidenceFromListen(event({ completed: 0, heardMs: 2_000, endReason: 'skipped' }))).toBe('skip-quick');
    });

    it('a quarter of the song is a mid skip', () => {
        expect(classifySkip({ heardMs: 50_000, durationMs: 200_000 })).toBe('mid');
        expect(evidenceFromListen(event({ completed: 0, heardMs: 50_000, endReason: 'skipped' }))).toBe('skip-mid');
    });

    it('half way through without a skip is half', () => {
        expect(evidenceFromListen(event({ completed: 0, heardMs: 120_000, durationMs: 200_000, endReason: 'quit' }))).toBe('half');
    });

    it('four fifths is listened-through', () => {
        expect(evidenceFromListen(event({ completed: 0, heardMs: 170_000, durationMs: 200_000, endReason: 'quit' }))).toBe('listened-through');
    });
});

describe('history promotion', () => {
    it('lifts history once recent crosses the floor', () => {
        expect(promoteHistory(row({ recent: 70, history: 50 }), OPTS).history).toBe(70);
    });

    it('leaves history alone below the floor', () => {
        expect(promoteHistory(row({ recent: 55, history: 50 }), OPTS).history).toBe(50);
    });

    it('never pulls history down', () => {
        expect(promoteHistory(row({ recent: 70, history: 75 }), OPTS).history).toBe(75);
    });

    it('keeps history when recent fades back', () => {
        const lifted = promoteHistory(row({ recent: 75, history: 50 }), OPTS);
        const later = applyEvidence(lifted, 'half', 20_000 + 14, OPTS, 1_700_000_000_000);
        // history 只会被日常漂移带走（75 - 0.03 × 14），不会被 recent 的下滑拽下来。
        expect(later.history).toBeCloseTo(75 - 0.03 * 14, 5);
        expect(later.recent).toBeLessThan(75);
    });
});

describe('manual votes', () => {
    it('allows ten a day and refuses the eleventh', () => {
        let current = row();
        for (let index = 0; index < 10; index += 1) {
            const vote = manualVote(current, 'like', 20_000, OPTS, 1_700_000_000_000 + index);
            expect(vote.rejected).toBeNull();
            current = vote.row;
        }
        const refused = manualVote(current, 'like', 20_000, OPTS, 1_700_000_000_000 + 20);
        expect(refused.rejected).toBe('quota');
        expect(refused.row).toBe(current);
    });
});

describe('long press dislike', () => {
    it('drops the score hard and mutes the song', () => {
        const at = 1_700_000_000_000;
        const muted = longPressDislike(row({ recent: 80, history: 70 }), 20_000, OPTS, at);
        expect(muted.recent).toBe(20);
        expect(muted.history).toBe(40);
        expect(muted.mutedUntil).toBe(at + 30 * DAY);
    });

    it('ignores evidence while muted', () => {
        const at = 1_700_000_000_000;
        const muted = longPressDislike(row({ recent: 80 }), 20_000, OPTS, at);
        const after = applyEvidence(muted, 'completed', 20_001, OPTS, at + DAY);
        expect(after).toBe(muted);
    });
});

describe('reset', () => {
    it('goes back to neutral with clean counters', () => {
        const reset = resetAffinity(row({ recent: 90, history: 80, recentDayPos: 30 }), 20_100);
        expect(reset.recent).toBe(NEUTRAL_SCORE);
        expect(reset.history).toBe(NEUTRAL_SCORE);
        expect(reset.recentDayPos).toBe(0);
        expect(reset.updatedDay).toBe(20_100);
    });
});

describe('weight', () => {
    it('follows recent when the taste basis is zero', () => {
        expect(affinityWeight(row({ recent: 80, history: 20 }), 20_000, OPTS, 0)).toBeCloseTo(0.8, 5);
    });

    it('follows history when the taste basis is one', () => {
        expect(affinityWeight(row({ recent: 20, history: 80 }), 20_000, OPTS, 1)).toBeCloseTo(0.8, 5);
    });

    it('never returns zero', () => {
        expect(affinityWeight(row({ recent: 0, history: 50 }), 20_000, OPTS, 0)).toBe(0.02);
    });
});

describe('sampling a queue', () => {
    const candidates = Array.from({ length: 12 }, (_, index) => ({
        songId: `song-${index}`,
        artist: `artist-${index % 4}`,
        weight: 0.2 + index * 0.05,
        plays: 5,
        lastPlayedAt: Date.now() - DAY,
    }));

    const exploreCandidates = Array.from({ length: 8 }, (_, index) => ({
        songId: `explore-${index}`,
        artist: `stranger-${index}`,
        weight: 0.3,
        plays: 0,
    }));

    it('is deterministic for a seed', () => {
        const first = sampleQueue(candidates, { size: 5, exploration: 0.2, tasteBasis: 0.5, seed: 42 });
        const second = sampleQueue(candidates, { size: 5, exploration: 0.2, tasteBasis: 0.5, seed: 42 });
        expect(first.map(item => item.songId)).toEqual(second.map(item => item.songId));
    });

    it('only exploits when exploration is zero', () => {
        const picked = sampleQueue([...candidates, ...exploreCandidates], { size: 5, exploration: 0, tasteBasis: 0.5, seed: 7 });
        expect(picked.every(item => item.songId.startsWith('song-'))).toBe(true);
    });

    it('only explores when exploration is one', () => {
        const picked = sampleQueue([...candidates, ...exploreCandidates], { size: 4, exploration: 1, tasteBasis: 0.5, seed: 7 });
        expect(picked.every(item => item.songId.startsWith('explore-'))).toBe(true);
    });

    it('accepts an injected day and stays deterministic with it', () => {
        // 调用方（affinityQueue）用 dayOf(now) 传「今天」；同一天同种子必须同结果。
        const withDay = { size: 5, exploration: 0.3, tasteBasis: 0.5, seed: 42, today: 20_000 };
        const first = sampleQueue(candidates, withDay);
        const second = sampleQueue(candidates, withDay);
        expect(first.map(item => item.songId)).toEqual(second.map(item => item.songId));
        expect(first).toHaveLength(5);
    });

    it('does not let one artist run more than twice', () => {
        // 池里至少有两个艺人，连击限制才有意义（只剩一个人时实现会放宽，否则队列会被截断）。
        const mixed = ['a', 'b', 'c'].flatMap(artist =>
            Array.from({ length: 4 }, (_, index) => ({
                songId: `${artist}-${index}`,
                artist,
                weight: 1,
                plays: 5,
                lastPlayedAt: Date.now(),
            })),
        );
        const picked = sampleQueue(mixed, { size: 6, exploration: 0, tasteBasis: 0.5, seed: 3, maxArtistStreak: 2 });
        let streak = 1;
        let worst = 1;
        for (let index = 1; index < picked.length; index += 1) {
            streak = picked[index].artist === picked[index - 1].artist ? streak + 1 : 1;
            worst = Math.max(worst, streak);
        }
        expect(worst).toBeLessThanOrEqual(2);
    });
});

describe('seeded random', () => {
    it('repeats the same sequence', () => {
        const first = createSeededRandom(9);
        const second = createSeededRandom(9);
        const seqA = [first(), first(), first()];
        const seqB = [second(), second(), second()];
        expect(seqA).toEqual(seqB);
    });
});

describe('a write may bring its own size', () => {
    it('applies the override instead of the table value', () => {
        const before = row();
        const after = applyEvidence(before, 'completed', 20_000, { ...OPTS, sessionPosCap: 1000 }, 1_700_000_000_000, 4);
        expect(after.recent - before.recent).toBe(4);
        expect(after.recentDayPos - before.recentDayPos).toBe(4);
    });

    it('still respects the daily cap', () => {
        const capped = applyEvidence(row(), 'completed', 20_000, { ...OPTS, sessionPosCap: 1000 }, 1_700_000_000_000, OPTS.dailyCap * 4);
        expect(capped.recentDayPos).toBe(OPTS.dailyCap);
    });
});

describe('a downgrade takes points away', () => {
    it('subtracts the override instead of adding it', () => {
        const start = { ...row(), recent: 30, history: 30 };
        const after = applyEvidence(start, 'favorite-on', 20_000, { ...OPTS, sessionNegCap: 1000 }, 1_700_000_000_000, -8);
        expect(after.recent).toBe(22);
        expect(after.recentDayNeg).toBe(8);
    });
});
