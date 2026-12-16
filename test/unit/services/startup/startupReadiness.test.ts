import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('../../../../src/services/debug/startupTrace', () => ({
    markStartupOnce: vi.fn(),
}));

import {
    markStartupHomeRowApplied,
    markStartupLibraryLoaded,
    markStartupRestoreQueueDecided,
    markStartupRestoreSettled,
    markStartupSurfaceReady,
    resetStartupReadinessForTests,
    snapshotStartupReadiness,
    subscribeStartupReadiness,
} from '../../../../src/services/startup/startupReadiness';
import { markStartupOnce } from '../../../../src/services/debug/startupTrace';

describe('startupReadiness', () => {
    beforeEach(() => {
        resetStartupReadinessForTests();
        vi.mocked(markStartupOnce).mockClear();
    });

    it('starts with every signal false and keeps a stable snapshot reference', () => {
        const first = snapshotStartupReadiness();
        const second = snapshotStartupReadiness();
        expect(first).toBe(second);
        expect(first.surfaces).toEqual({ home: false, discover: false, queue: false, player: false });
        expect(first.libraryLoaded).toBe(false);
        expect(first.restoreQueueKnown).toBe(false);
        expect(first.restoreHasQueue).toBe(false);
        expect(first.restoreSettled).toBe(false);
        expect(first.homeRowApplied).toBe(false);
    });

    it('marks a surface once, emits a new snapshot, and writes the timeline point', () => {
        const before = snapshotStartupReadiness();
        markStartupSurfaceReady('home');
        const after = snapshotStartupReadiness();
        expect(after).not.toBe(before);
        expect(after.surfaces.home).toBe(true);
        expect(after.surfaces.discover).toBe(false);
        expect(markStartupOnce).toHaveBeenCalledWith('startupReady.home', undefined);

        markStartupSurfaceReady('home', 'again');
        expect(snapshotStartupReadiness()).toBe(after);
        expect(markStartupOnce).toHaveBeenCalledTimes(1);
    });

    it('keeps the first library outcome only', () => {
        markStartupLibraryLoaded('ok');
        markStartupLibraryLoaded('error');
        expect(snapshotStartupReadiness().libraryLoaded).toBe(true);
        expect(markStartupOnce).toHaveBeenCalledTimes(1);
        expect(markStartupOnce).toHaveBeenCalledWith('startupReady.libraryLoaded', 'ok');
    });

    it('keeps the first queue decision only', () => {
        markStartupRestoreQueueDecided(false);
        markStartupRestoreQueueDecided(true);
        const snapshot = snapshotStartupReadiness();
        expect(snapshot.restoreQueueKnown).toBe(true);
        expect(snapshot.restoreHasQueue).toBe(false);
        expect(markStartupOnce).toHaveBeenCalledTimes(1);

        markStartupRestoreQueueDecided(true);
        expect(snapshotStartupReadiness()).toBe(snapshot);
    });

    it('keeps the first restore settled outcome only', () => {
        markStartupRestoreSettled('skipped');
        markStartupRestoreSettled('restored');
        expect(snapshotStartupReadiness().restoreSettled).toBe(true);
        expect(markStartupOnce).toHaveBeenCalledTimes(1);
        expect(markStartupOnce).toHaveBeenCalledWith('startupReady.restoreSettled', 'skipped');
    });

    it('marks home row applied once', () => {
        markStartupHomeRowApplied();
        markStartupHomeRowApplied();
        expect(snapshotStartupReadiness().homeRowApplied).toBe(true);
        expect(markStartupOnce).toHaveBeenCalledTimes(1);
        expect(markStartupOnce).toHaveBeenCalledWith('startupReady.homeRowApplied');
    });

    it('notifies subscribers only when something actually changed, and stops after unsubscribe', () => {
        const listener = vi.fn();
        const unsubscribe = subscribeStartupReadiness(listener);

        markStartupSurfaceReady('discover');
        expect(listener).toHaveBeenCalledTimes(1);

        markStartupSurfaceReady('discover');
        expect(listener).toHaveBeenCalledTimes(1);

        markStartupLibraryLoaded('ok');
        expect(listener).toHaveBeenCalledTimes(2);

        unsubscribe();
        markStartupSurfaceReady('queue');
        expect(listener).toHaveBeenCalledTimes(2);
    });

    it('reset clears every signal', () => {
        markStartupSurfaceReady('player');
        markStartupLibraryLoaded('error');
        markStartupHomeRowApplied();
        markStartupRestoreQueueDecided(true);
        markStartupRestoreSettled('restored');

        resetStartupReadinessForTests();
        const snapshot = snapshotStartupReadiness();
        expect(snapshot.surfaces).toEqual({ home: false, discover: false, queue: false, player: false });
        expect(snapshot.libraryLoaded).toBe(false);
        expect(snapshot.homeRowApplied).toBe(false);
        expect(snapshot.restoreQueueKnown).toBe(false);
        expect(snapshot.restoreHasQueue).toBe(false);
        expect(snapshot.restoreSettled).toBe(false);
    });
});
