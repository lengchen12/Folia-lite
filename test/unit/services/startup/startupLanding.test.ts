import { describe, expect, it } from 'vitest';
import {
    isStartupLatticeDeferred,
    resolvePlayerCapsuleNavigationTarget,
    resolveStartupLanding,
    resolveStartupView,
} from '../../../../src/services/startup/startupLanding';

// test/unit/services/startup/startupLanding.test.ts
// 启动落点纯规则（与 useAppNavigation 首条历史记录、启动遮罩门共用）：
// 「启动进播放页」先看偏好与队列恢复结果；否则看启动页里只有「探索/队列」会直接落进 Lattice。

describe('resolvePlayerCapsuleNavigationTarget', () => {
    it('always goes to the player from the lattice wall, whatever the entry preference is', () => {
        expect(resolvePlayerCapsuleNavigationTarget('lattice', 'player', false)).toBe('player');
        expect(resolvePlayerCapsuleNavigationTarget('lattice', 'lattice', false)).toBe('player');
        expect(resolvePlayerCapsuleNavigationTarget('lattice', 'stay', false)).toBe('player');
        expect(resolvePlayerCapsuleNavigationTarget('lattice', 'lattice', true)).toBe('player');
    });

    it('opens the lattice queue wall only for the lattice entry preference outside FM', () => {
        expect(resolvePlayerCapsuleNavigationTarget('home', 'lattice', false)).toBe('lattice');
        expect(resolvePlayerCapsuleNavigationTarget('player', 'lattice', false)).toBe('lattice');
    });

    it('opens the player for the player and stay preferences, and for every preference in FM', () => {
        expect(resolvePlayerCapsuleNavigationTarget('home', 'player', false)).toBe('player');
        expect(resolvePlayerCapsuleNavigationTarget('home', 'stay', false)).toBe('player');
        expect(resolvePlayerCapsuleNavigationTarget('home', 'player', true)).toBe('player');
        expect(resolvePlayerCapsuleNavigationTarget('home', 'lattice', true)).toBe('player');
        expect(resolvePlayerCapsuleNavigationTarget('home', 'stay', true)).toBe('player');
    });
});

describe('resolveStartupView', () => {
    const base = { openPlayerOnLaunch: false, playbackEntryView: 'player' as const, isFmMode: false, queueLength: 0 };

    it('lands on home when "open player on launch" is off, whatever the queue holds', () => {
        expect(resolveStartupView({ ...base, queueLength: 3 })).toBe('home');
        expect(resolveStartupView({ ...base, openPlayerOnLaunch: true, queueLength: 0 })).toBe('player');
        expect(resolveStartupView({ ...base, openPlayerOnLaunch: true, queueLength: 3 })).toBe('player');
    });

    it('lands on the player when the restored queue is empty, even with the lattice preference', () => {
        expect(resolveStartupView({
            ...base,
            openPlayerOnLaunch: true,
            playbackEntryView: 'lattice',
            queueLength: 0,
        })).toBe('player');
    });

    it('follows the lattice preference only when the queue can be shown and FM is off', () => {
        expect(resolveStartupView({
            ...base,
            openPlayerOnLaunch: true,
            playbackEntryView: 'lattice',
            queueLength: 2,
        })).toBe('lattice');
        expect(resolveStartupView({
            ...base,
            openPlayerOnLaunch: true,
            playbackEntryView: 'lattice',
            isFmMode: true,
            queueLength: 2,
        })).toBe('player');
        expect(resolveStartupView({
            ...base,
            openPlayerOnLaunch: true,
            playbackEntryView: 'stay',
            queueLength: 2,
        })).toBe('player');
    });
});

describe('isStartupLatticeDeferred', () => {
    it('is true only when a launch asked for the lattice wall outside FM', () => {
        expect(isStartupLatticeDeferred({ openPlayerOnLaunch: true, playbackEntryView: 'lattice', isFmMode: false })).toBe(true);
        expect(isStartupLatticeDeferred({ openPlayerOnLaunch: false, playbackEntryView: 'lattice', isFmMode: false })).toBe(false);
        expect(isStartupLatticeDeferred({ openPlayerOnLaunch: true, playbackEntryView: 'player', isFmMode: false })).toBe(false);
        expect(isStartupLatticeDeferred({ openPlayerOnLaunch: true, playbackEntryView: 'lattice', isFmMode: true })).toBe(false);
    });
});

describe('resolveStartupLanding', () => {
    const base = {
        openPlayerOnLaunch: false,
        playbackEntryView: 'player' as const,
        isFmMode: false,
        queueLength: 0,
        startupPage: 'folders' as const,
    };

    it('gives the home rows to the home wall', () => {
        for (const startupPage of ['folders', 'albums', 'artists', 'playlists', 'history'] as const) {
            expect(resolveStartupLanding({ ...base, startupPage })).toEqual({ view: 'home', latticeSource: 'queue' });
        }
    });

    it('goes straight to the discover wall for the explore startup page', () => {
        expect(resolveStartupLanding({ ...base, startupPage: 'explore' })).toEqual({ view: 'lattice', latticeSource: 'discover' });
    });

    it('goes straight to the queue wall for the queue startup page only outside FM', () => {
        expect(resolveStartupLanding({ ...base, startupPage: 'queue' })).toEqual({ view: 'lattice', latticeSource: 'queue' });
        expect(resolveStartupLanding({ ...base, startupPage: 'queue', isFmMode: true })).toEqual({ view: 'home', latticeSource: 'queue' });
    });

    it('lets "open player on launch" win over the startup page', () => {
        expect(resolveStartupLanding({
            ...base,
            openPlayerOnLaunch: true,
            queueLength: 1,
            playbackEntryView: 'lattice',
            startupPage: 'explore',
        })).toEqual({ view: 'lattice', latticeSource: 'queue' });

        expect(resolveStartupLanding({
            ...base,
            openPlayerOnLaunch: true,
            queueLength: 0,
            startupPage: 'queue',
        })).toEqual({ view: 'player', latticeSource: 'queue' });

        expect(resolveStartupLanding({
            ...base,
            openPlayerOnLaunch: true,
            queueLength: 0,
            startupPage: 'folders',
        })).toEqual({ view: 'player', latticeSource: 'queue' });
    });

    it('keeps the queue wall off in FM even when the population asked for it at launch', () => {
        expect(resolveStartupLanding({
            ...base,
            openPlayerOnLaunch: true,
            queueLength: 2,
            playbackEntryView: 'lattice',
            isFmMode: true,
        })).toEqual({ view: 'player', latticeSource: 'queue' });
    });
});
