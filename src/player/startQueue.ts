// src/player/startQueue.ts
// Drawing and installing a machine queue, as a plain function. Buttons reach it through useModePlay
// (which only adds a stable identity); launch-time generation calls it directly, because it runs in
// an effect that must not depend on a hook's return value.
//
// Cost: a press used to read the library and convert all of it into playable songs before drawing,
// which on a large library is a visible stall right where the click should feel instant. Now the draw
// happens on the raw records and only the handful that were picked are converted.

import { makeSongCurrent } from '../components/app/playback/currentSong';
import { getLocalSongs } from '../services/db';
import { familiarityOf, DISCOVER_STRANGER_STALE_MS } from '../services/discover/familiarity';
import { buildLocalQueue } from '../services/playbackAdapters';
import { getLocalLibraryCatalogSnapshot } from '../services/localLibraryEntityRepository';
import { withLocalAlbumCovers } from '../library/core/collection/cover/localAlbumCovers.service';
import { localCollectionCovers } from '../library/core/collection/cover/localCollectionCovers.service';
import { drawQueue } from '../services/queueDraw/draw';
import { recordMachineDraw } from '../services/queueDraw/drawTrace';
import { drawAffinityQueue } from '../services/taste/affinityQueue';
import { QUEUE_DRAW_TIERS } from '../services/queueDraw/sizes';
import { useAudioSettingsStore } from '../stores/useAudioSettingsStore';
import { setPlayQueue, setQueueSource } from '../stores/usePlaybackStore';
import type { LocalSong } from '../types';
import type { MachineQueueMode } from '../types/playback';
import { playSongNow } from './playerCommands';

export type ModePlayResult =
    | { started: true; mode: MachineQueueMode; count: number; totalMs: number }
    | { started: false; mode: MachineQueueMode; reason: 'empty-library' | 'nothing-drawn' };

/** The key a drawn song would have once converted, so history can be matched before the conversion. */
const keyOfLocalSong = (song: LocalSong): string => `local:${song.id}`;

/**
 * 「熟悉」的分数线：与「熟悉的」歌单页、「最喜爱的」共用 `familiarityOf` 这一份打分
 * （播放次数 40 + 完播率 25 + 累计听时 20 + 新鲜度 15）。45 分大约是「播了十来次、
 * 完播率过半、最近听过」，只被划过去一两次的歌到不了这里。
 */
export const FAMILIAR_QUEUE_MIN_SCORE = 45;
/** 池的上限是抽取量的这么多倍：池太大等于没挑。 */
const FAMILIAR_POOL_SHARE = 8;
/** 池至少留这么多首，短曲库里也能凑一队。 */
const FAMILIAR_POOL_FLOOR = 9;

/**
 * Which records a mode may draw from (M3-02c: the counters, not the recent-play list).
 * - shuffle: the whole library;
 * - familiar: the songs `familiarityOf` calls familiar — the same score the smart playlist page and
 *   the taste ranking read, so the queue and the page cannot disagree about what "familiar" means;
 * - stranger: everything never played plus everything silent for half a year — the same union the
 *   page splits into 「从没播过 / 很久没听 / 新入库未播」;
 * - with no history at all both come down to the whole library.
 * The pool decides *what*, never *how many* — that is `drawQueue`'s job.
 */
export const poolForMode = (
    mode: MachineQueueMode,
    library: readonly LocalSong[],
    size = 0,
): Promise<LocalSong[]> => {
    if (mode === 'shuffle') return Promise.resolve(library.slice());

    const now = Date.now();

    if (mode === 'familiar') {
        const scored = library
            .map(song => ({ song, score: familiarityOf(song, now) }))
            .filter(entry => entry.score >= FAMILIAR_QUEUE_MIN_SCORE)
            .sort((left, right) => (
                right.score - left.score
                || (right.song.lastPlayedAt ?? 0) - (left.song.lastPlayedAt ?? 0)
                || left.song.id.localeCompare(right.song.id)
            ));
        const limit = Math.max(size * FAMILIAR_POOL_SHARE, FAMILIAR_POOL_FLOOR);
        // 不再拿「播过一次但到不了熟悉线」的歌补位：一条叫「熟悉」的队列宁可短，也不该混进
        // 陌生歌——补位正是这个模式过去感觉像随机的原因。库刚导入、还没有一首过线时，
        // 才退回全库（那时「熟悉」就是「分数最高的那些」，也就是播放最多的那些）。
        const core = scored.length > 0 ? scored.map(entry => entry.song) : (() => {
            const ranked = library
                .map(song => ({ song, score: familiarityOf(song, now) }))
                .sort((left, right) => (
                    right.score - left.score
                    || (right.song.playCount ?? 0) - (left.song.playCount ?? 0)
                    || left.song.id.localeCompare(right.song.id)
                ));
            return ranked.map(entry => entry.song);
        })();
        return Promise.resolve(core.slice(0, Math.min(core.length, limit)));
    }

    const fresh = library
        .filter(song => (
            (song.playCount ?? 0) === 0
            || (song.lastPlayedAt ?? 0) < now - DISCOVER_STRANGER_STALE_MS
        ))
        .sort((left, right) => (
            (left.playCount ?? 0) - (right.playCount ?? 0)
            || (left.lastPlayedAt ?? 0) - (right.lastPlayedAt ?? 0)
            || left.id.localeCompare(right.id)
        ));
    // Everything has been played recently: rather than draw nothing, let the whole library stand in.
    return Promise.resolve(fresh.length > 0 ? fresh : library.slice());
};

/** Lets the browser paint the press before the library read starts. */
const yieldToPaint = (): Promise<void> => new Promise(resolve => {
    requestAnimationFrame(() => resolve());
});

/**
 * Draws one of the three machine queues and installs it. The queue and its origin land together;
 * whether the sound starts is a separate decision (`autoPlayGeneratedQueue`).
 */
export const startMachineQueue = async (mode: MachineQueueMode): Promise<ModePlayResult> => {
    const settings = useAudioSettingsStore.getState();
    const size = settings.shuffleQueueSize;
    // The click's own feedback belongs on screen before the read; two frames is enough for the press
    // state to land and is imperceptible as a delay.
    await yieldToPaint();
    await yieldToPaint();

    const [localSongs, snapshot] = await Promise.all([
        getLocalSongs(),
        getLocalLibraryCatalogSnapshot(),
        localCollectionCovers.hydrate(),
    ]);
    if (localSongs.length === 0) return { started: false, mode, reason: 'empty-library' };
    // Songs without a cover of their own show the one their album lends them (#1507), as any other local queue.
    const catalog = withLocalAlbumCovers(snapshot, localSongs);

    const tier = QUEUE_DRAW_TIERS[size];

    // 池子只有一个定义：熟悉/陌生/随机各自允许抽哪些歌。喜爱度队列与按次数抽都读它，
    // 所以开着「按喜爱度抽取队列」时，「熟悉」也不会从全库抽到陌生歌。
    const pool = await poolForMode(mode, localSongs, tier.songs);

    // 喜爱度队列是可选的一条路：开关关着、随机模式、或抽不出来，都落回下面按次数抽的老路。
    const affinitySongs = await drawAffinityQueue({
        mode,
        library: localSongs,
        pool,
        size: tier.songs,
    });
    if (affinitySongs) {
        const songs = buildLocalQueue(affinitySongs, undefined, catalog);
        if (songs.length > 0) {
            recordMachineDraw({
                mode,
                size,
                tier,
                library: localSongs,
                drawn: affinitySongs,
                poolSize: pool.length,
                familiarThreshold: FAMILIAR_QUEUE_MIN_SCORE,
                source: 'taste-queue',
            });
            setPlayQueue(songs);
            makeSongCurrent(songs[0]);
            if (settings.autoPlayGeneratedQueue) playSongNow(songs[0], songs);
            // Stamped after the autoplay: playing hands the same array back in, which now means "the
            // listener's own queue" and clears the source. The draw is the mode's, so it goes last.
            setQueueSource(mode);
            const totalMs = affinitySongs.reduce((sum, song) => sum + song.duration, 0);
            return { started: true, mode, count: songs.length, totalMs };
        }
    }

    const picked = drawQueue({
        pool,
        target: tier,
        durationMsOf: song => song.duration,
        keyOf: keyOfLocalSong,
    });
    if (!picked || picked.songs.length === 0) return { started: false, mode, reason: 'nothing-drawn' };

    recordMachineDraw({
        mode,
        size,
        tier,
        library: localSongs,
        drawn: picked.songs,
        poolSize: pool.length,
        familiarThreshold: FAMILIAR_QUEUE_MIN_SCORE,
    });

    // Only now does the library get converted, and only the songs that were actually drawn.
    const songs = buildLocalQueue(picked.songs, undefined, catalog);
    if (songs.length === 0) return { started: false, mode, reason: 'nothing-drawn' };

    // Same two writes the queue controller does for a hand-picked queue; the controller repairs its
    // cursor from the queue length on the next step, so nothing else has to be threaded through here.
    setPlayQueue(songs);
    makeSongCurrent(songs[0]);

    if (settings.autoPlayGeneratedQueue) playSongNow(songs[0], songs);
    // Same order as above: the autoplay clears the source, so the mode is stamped on it afterwards.
    setQueueSource(mode);
    return { started: true, mode, count: songs.length, totalMs: picked.totalMs };
};
