import 'fake-indexeddb/auto';

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { SongResult } from '@/types';

// test/unit/components/historyFromPlayback.test.ts
// The history is written by the one place that knows how much of a song really sounded. This drives
// the recorder hook the way the app does and reads back what the history tables received, so the
// seam between playback and the record is covered rather than only each side of it.

const runtime = vi.hoisted(() => ({
    slots: [] as Array<{ current: unknown }>,
    cursor: 0,
    effect: null as null | { deps: unknown[]; stop: void | (() => void) },
}));

vi.mock('react', () => ({
    useRef: (initial: unknown) => {
        const index = runtime.cursor++;
        runtime.slots[index] ??= { current: initial };
        return runtime.slots[index];
    },
    useEffect: (effect: () => void | (() => void), deps: unknown[]) => {
        const before = runtime.effect;
        if (before && before.deps.length === deps.length && before.deps.every((value, index) => Object.is(value, deps[index]))) return;
        before?.stop?.();
        runtime.effect = { deps, stop: effect() };
    },
}));

const playback = vi.hoisted(() => ({ state: { playbackRoute: 'web' } }));
vi.mock('@/stores/usePlaybackStore', () => ({
    usePlaybackStore: Object.assign(
        (selector: (state: typeof playback.state) => unknown) => selector(playback.state),
        { getState: () => playback.state },
    ),
}));

const { usePlayHistoryRecorder } = await import('@/components/app/history/usePlayHistoryRecorder');
const { hifiMediaShim } = await import('@/services/hifi/hifiMediaShim');
const { appDatabase } = await import('@/services/appDatabase');
const { dayOf } = await import('@/services/history/historyDay');
const { resetListenForTests } = await import('@/services/history/playTracker');

const song = (id: string): SongResult => ({
    id, name: `Song ${id}`, durationMs: 200_000, sourceRef: { kind: 'local', mediaId: id },
} as unknown as SongResult);

const player = () => {
    const target = new EventTarget();
    const audio = Object.assign(target, { currentTime: 0, paused: false, duration: 200 }) as unknown as HTMLAudioElement & { currentTime: number; duration: number };
    const play = (seconds: number) => {
        for (let heard = 0; heard < seconds; heard += 1) {
            audio.currentTime += 1;
            target.dispatchEvent(new Event('timeupdate'));
        }
    };
    const finish = () => target.dispatchEvent(new Event('ended'));
    return { audio, play, finish };
};

const audioRef: { current: HTMLAudioElement | null } = { current: null };
const useRecorder = (audio: HTMLAudioElement | null, currentSong: SongResult | null) => {
    runtime.cursor = 0;
    audioRef.current = audio;
    usePlayHistoryRecorder({ audioRef, currentSong, activeDeck: 'a' });
};

/** Lets the writes the hook started finish before the tables are read. */
const settle = () => new Promise(resolve => setTimeout(resolve, 0));

const today = () => dayOf(Date.now());

describe('the history written while songs play', () => {
    beforeEach(async () => {
        runtime.effect?.stop?.();
        Object.assign(runtime, { slots: [], cursor: 0, effect: null });
        playback.state.playbackRoute = 'web';
        hifiMediaShim.reset();
        resetListenForTests();
        await appDatabase.delete();
        await appDatabase.open();
        await appDatabase.local_music.put({ id: 'song-a', name: 'A' } as never);
        await appDatabase.local_music.put({ id: 'song-b', name: 'B' } as never);
    });

    afterEach(() => {
        runtime.effect?.stop?.();
    });

    it('writes one listen for a song played through and left for the next one', async () => {
        const first = player();
        useRecorder(first.audio, song('song-a'));
        first.play(30);

        const second = player();
        useRecorder(second.audio, song('song-b'));
        await settle();

        const events = await appDatabase.play_events.toArray();
        expect(events).toHaveLength(1);
        expect(events[0]).toMatchObject({
            songId: 'song-a',
            heardMs: 30_000,
            durationMs: 200_000,
            completed: 0,
            endReason: 'replaced',
            day: today(),
        });
        expect(await appDatabase.play_daily.get(`${today()}:song-a`)).toMatchObject({ plays: 1, skipped: 1 });
        expect(await appDatabase.local_music.get('song-a')).toMatchObject({ playCount: 1, skipCount: 1, totalHeardMs: 30_000 });
    });

    it('writes nothing for a song skipped in its first seconds', async () => {
        const first = player();
        useRecorder(first.audio, song('song-a'));
        first.play(2);

        const second = player();
        useRecorder(second.audio, song('song-b'));
        await settle();

        expect(await appDatabase.play_events.count()).toBe(0);
        expect(await appDatabase.play_daily.count()).toBe(0);
    });

    it('counts a song that reaches its end as completed, as soon as it ends', async () => {
        const first = player();
        useRecorder(first.audio, song('song-a'));
        first.play(30);

        first.finish();
        await settle();

        expect((await appDatabase.play_events.toArray())[0]).toMatchObject({ songId: 'song-a', completed: 1, endReason: 'ended' });
        expect((await appDatabase.local_music.get('song-a'))?.completedCount).toBe(1);
    });
    it('keeps one listen open when the same song is handed to another route mid-way', async () => {
        const first = player();
        useRecorder(first.audio, song('song-a'));
        first.play(30);

        // The same song carries on through the HiFi route: the effect is torn down and built again.
        // Nothing is written at that moment, and the listen it was counting is still open.
        playback.state.playbackRoute = 'hifi';
        useRecorder(first.audio, song('song-a'));
        await settle();
        expect(await appDatabase.play_events.count()).toBe(0);

        const second = player();
        useRecorder(second.audio, song('song-b'));
        await settle();

        const events = await appDatabase.play_events.toArray();
        expect(events).toHaveLength(1);
        expect(events[0]).toMatchObject({ songId: 'song-a', heardMs: 30_000, endReason: 'replaced' });
        expect((await appDatabase.local_music.get('song-a'))?.playCount).toBe(1);
    });

    it('writes a second listen when the same song is played again', async () => {
        const first = player();
        useRecorder(first.audio, song('song-a'));
        first.play(30);

        // Playing it again loads its file into the same element: the position jumps to the top and
        // the element reports a new source.
        first.audio.currentTime = 0;
        first.audio.dispatchEvent(new Event('timeupdate'));
        first.audio.dispatchEvent(new Event('loadstart'));
        first.play(40);

        const second = player();
        useRecorder(second.audio, song('song-b'));
        await settle();

        const events = await appDatabase.play_events.toArray();
        expect(events).toHaveLength(2);
        expect(events.map(event => event.heardMs).sort((left, right) => left - right)).toEqual([30_000, 40_000]);
        expect((await appDatabase.local_music.get('song-a'))?.playCount).toBe(2);
    });
});
