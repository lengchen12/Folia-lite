import { describe, expect, it } from 'vitest'
import {
    diagnoseEvents,
    evaluateReplay,
    medianOf,
    replayAffinity,
    sliceWindow,
    splitPointAt,
    summarizeBucket,
} from '@/services/taste/replayEvaluation'
import type { ReplayEvent } from '@/services/taste/replayEvaluation'
import { DEFAULT_AFFINITY_OPTIONS, SESSION_IDLE_MS } from '@/services/taste/affinityModel'

const MINUTE = 60_000
const DAY = 86_400_000
const START = 1_700_000_000_000
/** 2023-11-14 前后的本地日号：和 dayOf 用同一套「凌晨 4 点换日」。 */
const dayOf = (at: number): number =>
    Math.floor((at - new Date(at).getTimezoneOffset() * MINUTE - 4 * 3_600_000) / DAY)

const makeEvent = (
    songId: string,
    at: number,
    overrides: Partial<ReplayEvent> = {},
): ReplayEvent => ({
    songId,
    startedAt: at,
    endedAt: at + 200_000,
    heardMs: 200_000,
    durationMs: 200_000,
    completed: 1,
    endReason: 'ended',
    seekCount: 0,
    day: dayOf(at),
    ...overrides,
})

describe('summarizeBucket', () => {
    it('returns zeros for an empty bucket instead of NaN', () => {
        const bucket = summarizeBucket([])
        expect(bucket.events).toBe(0)
        expect(bucket.songs).toBe(0)
        expect(bucket.completionRate).toBe(0)
        expect(bucket.quickSkipRate).toBe(0)
        expect(Number.isNaN(bucket.heardShare)).toBe(false)
    })

    it('counts songs once and separates quick skips from finished listens', () => {
        const bucket = summarizeBucket([
            makeEvent('a', START),
            makeEvent('a', START + MINUTE),
            makeEvent('b', START + 2 * MINUTE, {
                completed: 0,
                endReason: 'skipped',
                heardMs: 1_000,
            }),
        ])
        expect(bucket.events).toBe(3)
        expect(bucket.songs).toBe(2)
        expect(bucket.completed).toBe(2)
        expect(bucket.completionRate).toBeCloseTo(2 / 3, 5)
        expect(bucket.quickSkips).toBe(1)
        expect(bucket.quickSkipRate).toBeCloseTo(1 / 3, 5)
    })
})

describe('splitPointAt', () => {
    it('splits by event count so both halves have events', () => {
        const events = Array.from({ length: 10 }, (_, index) =>
            makeEvent('a', START + index * DAY))
        expect(splitPointAt(events, 0.2)).toBe(START + 8 * DAY)
    })

    it('returns 0 when there is nothing to replay', () => {
        expect(splitPointAt([])).toBe(0)
    })
})

describe('sliceWindow', () => {
    it('keeps only the last N days relative to the newest event', () => {
        const events = [
            makeEvent('a', START),
            makeEvent('b', START + 5 * DAY),
            makeEvent('c', START + 10 * DAY),
        ]
        expect(sliceWindow(events, 3).map(event => event.songId)).toEqual(['c'])
        expect(sliceWindow(events, 0)).toHaveLength(3)
    })
})

describe('replayAffinity', () => {
    it('counts a new session after a long silence, and resets the session caps', () => {
        const sameSession = replayAffinity([
            makeEvent('a', START),
            makeEvent('a', START + 2 * MINUTE),
        ], DEFAULT_AFFINITY_OPTIONS)
        expect(sameSession.sessions).toBe(1)

        const splitSessions = replayAffinity([
            makeEvent('a', START),
            makeEvent('a', START + SESSION_IDLE_MS + MINUTE),
        ], DEFAULT_AFFINITY_OPTIONS)
        expect(splitSessions.sessions).toBe(2)

        // 同一个词：一次会话里连听 6 遍会被会话帽压住，分两次会话则能加上去。
        const crowded = replayAffinity(
            Array.from({ length: 6 }, (_, index) => makeEvent('a', START + index * MINUTE)),
            DEFAULT_AFFINITY_OPTIONS,
        )
        const spread = replayAffinity(
            Array.from({ length: 6 }, (_, index) =>
                makeEvent('a', START + index * (SESSION_IDLE_MS + MINUTE))),
            DEFAULT_AFFINITY_OPTIONS,
        )
        expect(spread.rows.get('a')!.recent).toBeGreaterThan(crowded.rows.get('a')!.recent)
    })
})

describe('evaluateReplay', () => {
    const replayEvents = [
        makeEvent('liked', START),
        makeEvent('liked', START + 3 * DAY),
        makeEvent('liked', START + 6 * DAY),
    ]
    const splitAt = START + 7 * DAY
    const holdoutEvents = [
        makeEvent('liked', START + 8 * DAY),
        makeEvent('stranger', START + 9 * DAY, {
            completed: 0,
            endReason: 'skipped',
            heardMs: 2_000,
        }),
    ]

    it('puts scored songs in the history bucket and unknown songs in first play', () => {
        const report = evaluateReplay({
            events: [...replayEvents, ...holdoutEvents],
            splitAt,
            opts: DEFAULT_AFFINITY_OPTIONS,
            tasteBasis: 0.5,
            familiarLimit: 1,
        })
        expect(report.replayed).toBe(3)
        expect(report.holdout).toBe(2)
        expect(report.thresholds).toEqual({ historyHigh: 60, historyLow: 55, recentHigh: 65 })
        expect(report.historyHigh.events).toBe(1)
        expect(report.firstPlay.events).toBe(1)
        expect(report.repeatPlay.events).toBe(1)
        // 熟悉池取前 1 首：分数最高的那首被听完，池外那首被秒切。
        expect(report.familiarSize).toBe(1)
        expect(report.familiar.events).toBe(1)
        expect(report.unfamiliar.events).toBe(1)
        expect(report.familiar.completionRate).toBeGreaterThan(report.unfamiliar.completionRate)
    })

    it('survives an empty history without NaN', () => {
        const report = evaluateReplay({
            events: [],
            splitAt: START,
            opts: DEFAULT_AFFINITY_OPTIONS,
            tasteBasis: 0.5,
            familiarLimit: 60,
        })
        expect(report.replayed).toBe(0)
        expect(report.holdout).toBe(0)
        expect(report.familiarSize).toBe(0)
        expect(Number.isNaN(report.overall.completionRate)).toBe(false)
        expect(Number.isNaN(report.overall.quickSkipRate)).toBe(false)
        expect(report.diagnostics.events).toBe(0)
        expect(report.diagnostics.endReasons).toHaveLength(0)
    })
})

describe('history diagnostics', () => {
    it('sorts the end reasons and gives their share', () => {
        const events = [
            makeEvent('a', START, { endReason: 'replaced', completed: 0 }),
            makeEvent('b', START + 1, { endReason: 'replaced', completed: 0 }),
            makeEvent('c', START + 2, { endReason: 'ended', completed: 1 }),
        ]
        const report = diagnoseEvents(events)
        expect(report.events).toBe(3)
        expect(report.songs).toBe(3)
        expect(report.endReasons[0]).toEqual({ reason: 'replaced', events: 2, share: 2 / 3 })
        expect(report.endReasons[1].reason).toBe('ended')
        expect(report.completedShare).toBeCloseTo(1 / 3, 5)
    })

    it('reports the median heard share so a sampler dump is recognisable', () => {
        // 四条：听满、听一半、秒切、秒切 —— 中位应当落在两次秒切之间。
        const events = [
            makeEvent('a', START, { heardMs: 200_000, durationMs: 200_000, completed: 1, endReason: 'ended' }),
            makeEvent('b', START + 1, { heardMs: 100_000, durationMs: 200_000, endReason: 'replaced' }),
            makeEvent('c', START + 2, { heardMs: 4_000, durationMs: 200_000, endReason: 'replaced' }),
            makeEvent('d', START + 3, { heardMs: 2_000, durationMs: 200_000, endReason: 'replaced' }),
        ]
        const report = diagnoseEvents(events)
        expect(report.medianHeardShare).toBeCloseTo((0.02 + 0.5) / 2, 3)
        expect(report.endReasons[0].reason).toBe('replaced')
    })

    it('counts the span in days and never drops below one', () => {
        expect(diagnoseEvents([makeEvent('a', START)]).spanDays).toBe(1)
        const spread = [
            makeEvent('a', START),
            makeEvent('b', START + 3 * DAY),
        ]
        expect(diagnoseEvents(spread).spanDays).toBe(3)
    })

    it('handles a zero-duration row without dividing by zero', () => {
        const report = diagnoseEvents([makeEvent('a', START, { durationMs: 0, heardMs: 0 })])
        expect(report.medianHeardShare).toBe(0)
    })

    it('median takes the middle of a sorted copy and averages pairs', () => {
        expect(medianOf([])).toBe(0)
        expect(medianOf([3, 1, 2])).toBe(2)
        expect(medianOf([4, 1, 3, 2])).toBe(2.5)
    })
})
