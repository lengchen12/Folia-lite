import { describe, expect, it } from 'vitest';
import {
    evaluateStartupSplash,
    isStartupSplashTargetReady,
    resolveStartupSplashTarget,
    type StartupSplashInputs,
} from '../../../../src/services/startup/startupSplashGate';
import type { StartupReadinessSnapshot, StartupSurface } from '../../../../src/services/startup/startupReadiness';

const baseInputs: StartupSplashInputs = {
    openPlayerOnLaunch: false,
    playbackEntryView: 'player',
    isFmMode: false,
    startupPage: 'folders',
    hasSearchRoute: false,
    restoreQueueKnown: false,
    restoreHasQueue: false,
    currentView: 'home',
};

const readinessWith = (overrides: Omit<Partial<StartupReadinessSnapshot>, 'surfaces'> & {
    surfaces?: Partial<Record<StartupSurface, boolean>>;
} = {}): StartupReadinessSnapshot => ({
    surfaces: { home: false, discover: false, queue: false, player: false, ...overrides.surfaces },
    libraryLoaded: overrides.libraryLoaded ?? false,
    restoreQueueKnown: overrides.restoreQueueKnown ?? false,
    restoreHasQueue: overrides.restoreHasQueue ?? false,
    restoreSettled: overrides.restoreSettled ?? false,
    homeRowApplied: overrides.homeRowApplied ?? false,
});

const readySnapshotFor = (surface: StartupSurface): StartupReadinessSnapshot => {
    if (surface === 'home') {
        return readinessWith({ libraryLoaded: true, homeRowApplied: true, surfaces: { home: true } });
    }
    if (surface === 'discover') return readinessWith({ surfaces: { discover: true } });
    if (surface === 'queue') return readinessWith({ restoreQueueKnown: true, surfaces: { queue: true } });
    return readinessWith({ restoreSettled: true, surfaces: { player: true } });
};

describe('resolveStartupSplashTarget', () => {
    it('maps the home rows to home', () => {
        for (const startupPage of ['folders', 'albums', 'artists', 'playlists', 'history'] as const) {
            expect(resolveStartupSplashTarget({ ...baseInputs, startupPage })).toBe('home');
        }
    });

    it('maps explore to discover and queue to the queue wall', () => {
        expect(resolveStartupSplashTarget({ ...baseInputs, startupPage: 'explore' })).toBe('discover');
        expect(resolveStartupSplashTarget({ ...baseInputs, startupPage: 'queue' })).toBe('queue');
    });

    it('falls back to home for the queue page in FM mode', () => {
        expect(resolveStartupSplashTarget({ ...baseInputs, startupPage: 'queue', isFmMode: true })).toBe('home');
    });

    it('maps open-player-on-launch with the player entry view to the player', () => {
        expect(resolveStartupSplashTarget({
            ...baseInputs,
            openPlayerOnLaunch: true,
            playbackEntryView: 'player',
        })).toBe('player');
    });

    it('waits for the restore conclusion on a deferred lattice launch', () => {
        const deferred = {
            ...baseInputs,
            openPlayerOnLaunch: true,
            playbackEntryView: 'lattice' as const,
        };
        expect(resolveStartupSplashTarget(deferred)).toBeNull();
        expect(resolveStartupSplashTarget({ ...deferred, restoreQueueKnown: true, restoreHasQueue: true })).toBe('queue');
        expect(resolveStartupSplashTarget({
            ...deferred,
            restoreQueueKnown: true,
            restoreHasQueue: false,
            currentView: 'player',
        })).toBe('player');
        expect(resolveStartupSplashTarget({
            ...deferred,
            restoreQueueKnown: true,
            restoreHasQueue: false,
            currentView: 'lattice',
        })).toBe('queue');
    });

    it('treats FM as not deferred for a lattice entry view', () => {
        expect(resolveStartupSplashTarget({
            ...baseInputs,
            openPlayerOnLaunch: true,
            playbackEntryView: 'lattice',
            isFmMode: true,
        })).toBe('player');
    });

    it('forces home when a search route is in the address', () => {
        expect(resolveStartupSplashTarget({
            ...baseInputs,
            openPlayerOnLaunch: true,
            playbackEntryView: 'lattice',
            startupPage: 'explore',
            hasSearchRoute: true,
        })).toBe('home');
    });
});

describe('isStartupSplashTargetReady', () => {
    it('requires every condition of the home surface', () => {
        expect(isStartupSplashTargetReady('home', readinessWith({ surfaces: { home: true } }))).toBe(false);
        expect(isStartupSplashTargetReady('home', readinessWith({
            libraryLoaded: true,
            surfaces: { home: true },
        }))).toBe(false);
        expect(isStartupSplashTargetReady('home', readinessWith({
            libraryLoaded: true,
            homeRowApplied: true,
        }))).toBe(false);
        expect(isStartupSplashTargetReady('home', readySnapshotFor('home'))).toBe(true);
    });

    it('only needs the discover surface for discover', () => {
        expect(isStartupSplashTargetReady('discover', readinessWith())).toBe(false);
        expect(isStartupSplashTargetReady('discover', readySnapshotFor('discover'))).toBe(true);
    });

    it('requires the queue decision and the queue surface', () => {
        expect(isStartupSplashTargetReady('queue', readinessWith({ surfaces: { queue: true } }))).toBe(false);
        expect(isStartupSplashTargetReady('queue', readinessWith({ restoreQueueKnown: true }))).toBe(false);
        expect(isStartupSplashTargetReady('queue', readySnapshotFor('queue'))).toBe(true);
    });

    it('requires settled restore and the player surface', () => {
        expect(isStartupSplashTargetReady('player', readinessWith({ surfaces: { player: true } }))).toBe(false);
        expect(isStartupSplashTargetReady('player', readinessWith({ restoreSettled: true }))).toBe(false);
        expect(isStartupSplashTargetReady('player', readySnapshotFor('player'))).toBe(true);
    });
});

describe('evaluateStartupSplash', () => {
    const evaluate = (
        target: StartupSurface | null,
        readiness: StartupReadinessSnapshot,
        elapsedMs: number,
        minVisibleMs = 600,
        maxWaitMs = 8000,
    ) => evaluateStartupSplash({ target, readiness, elapsedMs, minVisibleMs, maxWaitMs });

    it('waits while the landing surface is not ready', () => {
        expect(evaluate('home', readinessWith(), 700)).toBe('wait');
    });

    it('waits while a null target has no conclusion', () => {
        expect(evaluate(null, readinessWith(), 700)).toBe('wait');
    });

    it('does not release before the minimum visible time', () => {
        expect(evaluate('home', readySnapshotFor('home'), 599)).toBe('wait');
    });

    it('releases once the minimum passed and the target is ready', () => {
        expect(evaluate('home', readySnapshotFor('home'), 600)).toBe('ready');
        expect(evaluate('home', readySnapshotFor('home'), 5000)).toBe('ready');
    });

    it('releases immediately when reduced motion zeroes the minimum', () => {
        expect(evaluate('home', readySnapshotFor('home'), 0, 0)).toBe('ready');
    });

    it('times out at max wait, even when would otherwise be ready', () => {
        expect(evaluate('home', readinessWith(), 8000)).toBe('timeout');
        expect(evaluate('home', readySnapshotFor('home'), 8000)).toBe('timeout');
        expect(evaluate(null, readinessWith(), 8000)).toBe('timeout');
    });
});
