import { describe, expect, it } from 'vitest';
import { PlayerState, type SongResult } from '../../src/types';
import {
    buildPlaybackSyncBridgeModel,
    buildRemoteControlSnapshotFromPlaybackSyncBridge,
    buildRemoteVocalState,
    buildTaskbarControlsFromPlaybackSyncBridge,
} from '../../src/utils/playbackSyncBridge';
import { getPlaybackSongKey } from '../../src/utils/appPlaybackGuards';
import { resolvePlaybackNeighbors } from '../../src/utils/playbackNeighbors';

// test/unit/playbackSyncBridge.test.ts
// Verifies shared playback publishing model adapters stay aligned.

const exportState = {
    status: 'idle',
    presetId: null,
    progress: 0,
    elapsed: 0,
    duration: 0,
    countdown: null,
    filePath: null,
    error: null,
} as const;

const makeSong = (id: number, name: string): SongResult => ({
    id,
    name,
    artists: [{ id, name: `Artist ${id}` }],
    album: { id, name: `Album ${id}`, coverUrl: `https://example.com/${id}.jpg` },
    durationMs: 180_000,
});

describe('playbackSyncBridge', () => {
    it('builds aligned remote, stage, and taskbar publisher payloads', () => {
        const currentSong = makeSong(2, 'Current Song');
        const model = buildPlaybackSyncBridgeModel({
            activePlaybackContext: 'main',
            currentSong,
            playQueue: [makeSong(1, 'Previous Song'), currentSong, makeSong(3, 'Next Song')],
            currentTimeSec: 42,
            durationSec: 180,
            playerState: PlayerState.PLAYING,
            coverUrl: null,
            cachedCoverUrl: 'https://example.com/cached.jpg',
            effectiveLoopMode: 'off',
            playMode: 'list-play',
            controlsDisabled: false,
            transparentModeEnabled: true,
            mainWindowClickThroughEnabled: false,
            mainWindowBorderVisible: true,
            playerChromeHidden: false,
            exportState,
            isDaylight: true,
            isLiked: true,
            sampledAt: 1234,
        });

        expect(model.currentIndex).toBe(1);
        expect(model.artist).toBe('Artist 2');
        expect(model.coverUrl).toBe('https://example.com/cached.jpg');

        const trackTransition = { startedAtMs: 10_000, durationSec: 12, crossover: 0.65 };
        expect(buildRemoteControlSnapshotFromPlaybackSyncBridge(model, {
            playerChromeVisibilityMode: 'auto-hide',
            subtitleContentMode: 'both',
            trackTransition,
        })).toMatchObject({
            title: 'Current Song',
            artist: 'Artist 2',
            currentTime: 42,
            duration: 180,
            canGoPrevious: true,
            canGoNext: true,
            trackKey: getPlaybackSongKey(currentSong),
            prevTrackTitle: 'Previous Song',
            prevTrackCoverUrl: 'https://example.com/1.jpg',
            nextTrackKey: getPlaybackSongKey(model.playQueue[2]),
            nextTrackTitle: 'Next Song',
            nextTrackArtist: 'Artist 3',
            nextTrackCoverUrl: 'https://example.com/3.jpg',
            trackTransition,
            playerChromeVisibilityMode: 'auto-hide',
            subtitleContentMode: 'both',
            updatedAt: 1234,
        });
        expect(buildTaskbarControlsFromPlaybackSyncBridge(model)).toEqual({
            hasActiveTrack: true,
            canGoPrevious: true,
            canGoNext: true,
            isPlaying: true,
        });
    });

    it('carries the hearts the song stands on to the remote', () => {
        const model = buildPlaybackSyncBridgeModel({
            activePlaybackContext: 'main',
            currentSong: makeSong(2, 'Current Song'),
            playQueue: [makeSong(2, 'Current Song')],
            currentTimeSec: 0,
            durationSec: 180,
            playerState: PlayerState.PLAYING,
            coverUrl: null,
            effectiveLoopMode: 'off',
            playMode: 'list-play',
            controlsDisabled: false,
            transparentModeEnabled: false,
            mainWindowClickThroughEnabled: false,
            mainWindowBorderVisible: true,
            playerChromeHidden: false,
            exportState,
            isDaylight: true,
            isLiked: true,
            songRating: 4,
            sampledAt: 1,
        });

        expect(buildRemoteControlSnapshotFromPlaybackSyncBridge(model, {
            playerChromeVisibilityMode: 'auto-hide',
            subtitleContentMode: 'translation',
        })).toMatchObject({ isLiked: true, songRating: 4 });
    });

    it('leaves the rating empty when the caller does not know it', () => {
        const model = buildPlaybackSyncBridgeModel({
            activePlaybackContext: 'main',
            currentSong: makeSong(2, 'Current Song'),
            playQueue: [makeSong(2, 'Current Song')],
            currentTimeSec: 0,
            durationSec: 180,
            playerState: PlayerState.PLAYING,
            coverUrl: null,
            effectiveLoopMode: 'off',
            playMode: 'list-play',
            controlsDisabled: false,
            transparentModeEnabled: false,
            mainWindowClickThroughEnabled: false,
            mainWindowBorderVisible: true,
            playerChromeHidden: false,
            exportState,
            isDaylight: true,
            isLiked: false,
            sampledAt: 1,
        });

        expect(buildRemoteControlSnapshotFromPlaybackSyncBridge(model, {
            playerChromeVisibilityMode: 'auto-hide',
            subtitleContentMode: 'translation',
        })).toMatchObject({ songRating: null });
    });

    it('locates the current song by source when numeric ids collide', () => {
        const localSong = {
            ...makeSong(-1, 'Local Song'),
            isLocal: true,
            localRef: { songId: 'local-1' },
        } as SongResult;
        const navidromeSong = {
            ...makeSong(-1, 'Navidrome Song'),
            isNavidrome: true,
            navidromeData: {
                id: 'navi-1',
                streamUrl: 'https://example.com/navi-1',
                albumId: 'album-1',
                artistId: 'artist-1',
                path: 'navi-1.flac',
                suffix: 'flac',
            },
        } as SongResult;

        const model = buildPlaybackSyncBridgeModel({
            activePlaybackContext: 'main',
            currentSong: navidromeSong,
            playQueue: [localSong, navidromeSong],
            currentTimeSec: 0,
            durationSec: 180,
            playerState: PlayerState.PAUSED,
            coverUrl: null,
            effectiveLoopMode: 'off',
            playMode: 'list-play',
            controlsDisabled: false,
            transparentModeEnabled: false,
            mainWindowClickThroughEnabled: false,
            mainWindowBorderVisible: false,
            playerChromeHidden: false,
            exportState,
            isDaylight: false,
            isLiked: false,
        });

        expect(model.currentIndex).toBe(1);
        expect(model.canGoPrevious).toBe(true);
    });
});

describe('playbackSyncBridge KTV fields', () => {
    const baseModel = () => buildPlaybackSyncBridgeModel({
        activePlaybackContext: 'main',
        currentSong: makeSong(2, 'Current Song'),
        playQueue: [makeSong(2, 'Current Song')],
        currentTimeSec: 0,
        durationSec: 180,
        playerState: PlayerState.PLAYING,
        coverUrl: null,
        effectiveLoopMode: 'off',
        playMode: 'list-play',
        controlsDisabled: false,
        transparentModeEnabled: false,
        mainWindowClickThroughEnabled: false,
        mainWindowBorderVisible: true,
        playerChromeHidden: false,
        exportState,
        isDaylight: true,
        isLiked: false,
        sampledAt: 1,
    });

    it('omits KTV fields when the caller supplies none', () => {
        const snapshot = buildRemoteControlSnapshotFromPlaybackSyncBridge(baseModel(), {
            playerChromeVisibilityMode: 'auto-hide',
            subtitleContentMode: 'translation',
        });
        expect(snapshot).not.toHaveProperty('playlists');
        expect(snapshot).not.toHaveProperty('visualizer');
        expect(snapshot).not.toHaveProperty('vocal');
        expect(snapshot).not.toHaveProperty('theme');
        expect(snapshot).not.toHaveProperty('equalizer');
        expect(snapshot).not.toHaveProperty('stemMixer');
    });

    it('carries playlists, visualizer options, and vocal state through the snapshot', () => {
        const playlists = [{ id: 'pl-1', name: 'Mix', trackCount: 2, writable: true }];
        const visualizer = {
            mode: 'bars',
            backgroundMode: null,
            modes: [{ id: 'bars', label: 'Bars' }],
            backgrounds: [{ id: 'latent', label: 'Latent' }],
        };
        const vocal = buildRemoteVocalState({
            active: true,
            block: null,
            gains: [1, 1, 1, 0],
            mode: 'accompaniment',
            phase: 'ready',
            route: 'web',
        });
        const theme = {
            isDaylight: true,
            backgroundColor: '#f5f5f4',
            primaryColor: '#1c1917',
            accentColor: '#ea580c',
            secondaryColor: '#44403c',
        };
        const equalizer = {
            enabled: true,
            available: true,
            gains: [0, 1, 2, 3, 4, 5, 6, 7, 8, 9],
            preset: 'lofi',
            presets: ['flat', 'lofi'],
        };
        const stemMixer = {
            enabled: true,
            available: true,
            gains: [1, 1, 1, 0] as number[],
            preset: 'karaoke',
            presets: ['reset', 'karaoke', 'vocals'],
            blockedReason: null,
            phase: 'ready',
            route: 'web' as const,
        };
        expect(buildRemoteControlSnapshotFromPlaybackSyncBridge(baseModel(), {
            playerChromeVisibilityMode: 'auto-hide',
            subtitleContentMode: 'translation',
            playlists,
            visualizer,
            vocal,
            theme,
            equalizer,
            stemMixer,
        })).toMatchObject({
            playlists,
            visualizer,
            vocal: { muted: true, mode: 'accompaniment', available: true, reason: null, route: 'web' },
            theme,
            equalizer,
            stemMixer,
        });
    });

    it('derives muted and reason from the stem mixer state', () => {
        expect(buildRemoteVocalState({
            active: true, block: null, gains: [1, 1, 1, 0.4], mode: 'original', phase: 'ready', route: 'web',
        })).toEqual({ muted: false, mode: 'original', available: true, reason: null, phase: 'ready', progress: null, route: 'web' });
        expect(buildRemoteVocalState({
            active: false, block: 'automix', gains: [1, 1, 1, 0], mode: 'original', phase: 'idle', route: 'hifi',
        })).toMatchObject({ muted: false, mode: 'original', available: false, reason: 'automix', route: 'hifi' });
        expect(buildRemoteVocalState({
            active: false, block: 'noGpu', gains: [1, 1, 1, 0], mode: 'vocals', phase: 'idle', route: 'web',
        })).toMatchObject({ muted: false, available: false, reason: 'noGpu' });
        expect(buildRemoteVocalState({
            active: true, block: null, gains: [1, 1, 1, 0], mode: 'vocals', phase: 'ready', route: 'web',
        })).toMatchObject({ muted: true, mode: 'vocals', available: true, reason: null });
    });
});

// The remote window and the taskbar enable Previous / Next exactly when the main window's arrows
// do, which is when the press does something.
describe('playbackSyncBridge previous / next availability', () => {
    const [first, second, third] = [makeSong(1, 'First'), makeSong(2, 'Second'), makeSong(3, 'Third')];
    const outsider = makeSong(99, 'Outsider');

    const modelFor = (overrides: Partial<Parameters<typeof buildPlaybackSyncBridgeModel>[0]>) => (
        buildPlaybackSyncBridgeModel({
            activePlaybackContext: 'main',
            currentSong: second,
            playQueue: [first, second, third],
            currentTimeSec: 0,
            durationSec: 180,
            playerState: PlayerState.PLAYING,
            coverUrl: null,
            effectiveLoopMode: 'off',
            playMode: 'list-play',
            controlsDisabled: false,
            transparentModeEnabled: false,
            mainWindowClickThroughEnabled: false,
            mainWindowBorderVisible: false,
            playerChromeHidden: false,
            exportState,
            isDaylight: false,
            isLiked: false,
            ...overrides,
        })
    );
    const flags = (overrides: Parameters<typeof modelFor>[0]) => {
        const model = modelFor(overrides);
        return { previous: model.canGoPrevious, next: model.canGoNext };
    };

    it('enables both on a one-track queue in repeat-all, where the press replays the track', () => {
        expect(flags({ playQueue: [first], currentSong: first, effectiveLoopMode: 'all' }))
            .toEqual({ previous: true, next: true });
        expect(flags({ playQueue: [first], currentSong: first, effectiveLoopMode: 'off' }))
            .toEqual({ previous: false, next: false });
    });

    it('enables next for a current song that is not in the queue, where the press plays the first track', () => {
        expect(flags({ currentSong: outsider, effectiveLoopMode: 'off' })).toEqual({ previous: false, next: true });
        expect(flags({ currentSong: outsider, effectiveLoopMode: 'all' })).toEqual({ previous: true, next: true });
    });

    it('disables both on an empty queue, where the press does nothing', () => {
        expect(flags({ playQueue: [], currentSong: null })).toEqual({ previous: false, next: false });
    });

    it('keeps the answers inside a queue, at its ends and on the last Personal FM track', () => {
        expect(flags({})).toEqual({ previous: true, next: true });
        expect(flags({ currentSong: first })).toEqual({ previous: false, next: true });
        expect(flags({ currentSong: third })).toEqual({ previous: true, next: false });
        expect(flags({ currentSong: third, effectiveLoopMode: 'one' })).toEqual({ previous: true, next: false });
        expect(flags({ currentSong: first, effectiveLoopMode: 'all' })).toEqual({ previous: true, next: true });
        expect(flags({ currentSong: third, effectiveLoopMode: 'all' })).toEqual({ previous: true, next: true });
        expect(flags({ currentSong: null })).toEqual({ previous: false, next: false });
    });

    it('gives every publisher the main window arrows\' answer on every input', () => {
        const tracks = [first, second, third];
        for (let length = 0; length <= tracks.length; length += 1) {
            const playQueue = tracks.slice(0, length);
            for (const currentSong of [null, outsider, ...playQueue]) {
                for (const effectiveLoopMode of ['off', 'all', 'one'] as const) {
                    const label = `${length} tracks, on ${currentSong?.name ?? 'nothing'}, ${effectiveLoopMode}`;
                    const arrows = resolvePlaybackNeighbors({
                        playQueue,
                        currentSong,
                        loopMode: effectiveLoopMode,
                    });
                    const expected = { canGoPrevious: arrows.prev.canGo, canGoNext: arrows.next.canGo };
                    const model = modelFor({ playQueue, currentSong, effectiveLoopMode });

                    expect(buildRemoteControlSnapshotFromPlaybackSyncBridge(model, { playerChromeVisibilityMode: 'auto-hide', subtitleContentMode: 'translation' }), label)
                        .toMatchObject(expected);
                    expect(buildTaskbarControlsFromPlaybackSyncBridge(model), label).toMatchObject(expected);
                }
            }
        }
    });
});
