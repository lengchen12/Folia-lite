import { describe, expect, it } from 'vitest';
import type { SongResult } from '@/types';
import { playbackKindOfSong, resolvePlaybackRoute, resolvePlaybackRouteDecision, type HifiRouteContext } from '@/services/hifi/hifiEligibility';

// test/unit/hifi/hifiEligibility.test.ts
// Which songs the HiFi engine may play, and every gate that keeps a song on the Web engine.
// Offline build: the only kind that can reach mpv is a file from the local library.

const song = (fields: Record<string, unknown>) => ({ id: 1, name: 'Song', ar: [], al: {}, dt: 0, ...fields }) as unknown as SongResult;

const localSong = song({ isLocal: true, localRef: { songId: 'local-1' } });
const plainSong = song({ sourceRef: { kind: 'local', mediaId: '1' } });

const open: HifiRouteContext = {
    supported: true,
    enabled: true,
    runtimeAvailable: true,
    circuitOpen: false,
    forcedWeb: false,
};

describe('playbackKindOfSong', () => {
    it('tells songs in the local library from everything else', () => {
        expect(playbackKindOfSong(localSong)).toBe('local');
        expect(playbackKindOfSong(plainSong)).toBe('other');
    });
});

describe('resolvePlaybackRoute', () => {
    it('sends local songs to HiFi', () => {
        expect(resolvePlaybackRoute('local', open)).toBe('hifi');
    });

    it('keeps everything else on the Web engine', () => {
        expect(resolvePlaybackRoute('other', open)).toBe('web');
    });

    it.each([
        ['unsupported', { supported: false }],
        ['disabled', { enabled: false }],
        ['without a runtime', { runtimeAvailable: false }],
        ['with the circuit open', { circuitOpen: true }],
        ['after a per-song fallback', { forcedWeb: true }],
    ] as const)('falls back to Web when %s', (_label, gate) => {
        expect(resolvePlaybackRoute('local', { ...open, ...gate })).toBe('web');
    });
});

describe('resolvePlaybackRouteDecision', () => {
    it('says HiFi when nothing is in the way', () => {
        expect(resolvePlaybackRouteDecision('local', open)).toMatchObject({ route: 'hifi', reason: 'hifi', needsHifi: false });
    });

    it('marks a file only mpv can decode even when the route is already HiFi', () => {
        expect(resolvePlaybackRouteDecision('local', open, 'hifi-only')).toMatchObject({
            route: 'hifi',
            reason: 'hifi',
            needsHifi: true,
        });
    });

    it.each([
        ['unsupported', { supported: false }],
        ['disabled', { enabled: false }],
        ['without a runtime', { runtimeAvailable: false }],
        ['with the circuit open', { circuitOpen: true }],
        ['after a per-song fallback', { forcedWeb: true }],
    ] as const)('blames the format, not the gate, for an mpv-only file when %s', (_label, gate) => {
        // The listener can act on "this format needs the engine"; a gate name would only confuse them.
        expect(resolvePlaybackRouteDecision('local', { ...open, ...gate }, 'hifi-only')).toMatchObject({
            route: 'web',
            reason: 'format-needs-hifi',
            needsHifi: true,
        });
    });

    it.each([
        ['unsupported', { supported: false }, 'unsupported'],
        ['disabled', { enabled: false }, 'disabled'],
        ['without a runtime', { runtimeAvailable: false }, 'runtime-missing'],
        ['with the circuit open', { circuitOpen: true }, 'circuit-open'],
        ['after a per-song fallback', { forcedWeb: true }, 'forced-web'],
    ] as const)('keeps the gate reason for an unknown format when %s', (_label, gate, reason) => {
        expect(resolvePlaybackRouteDecision('local', { ...open, ...gate }, 'unknown')).toMatchObject({
            route: 'web',
            reason,
            needsHifi: false,
        });
    });

    it('keeps other song kinds off the engine without blaming the format', () => {
        expect(resolvePlaybackRouteDecision('other', open, 'hifi-only')).toMatchObject({
            route: 'web',
            reason: 'not-local',
            needsHifi: false,
        });
    });
});
