// src/player/songSourcePrefetch.ts
//
// 为「下一首」提前把要交给播放器的东西备好：曲库记录 → 读文件 → blob URL → 封面资源。
// 容量只有一首：同一时刻只保留一个槽，换目标会取消并回收旧 URL。
// 所有权：预取出来的 blob URL 在 `takePrefetchedSongSource()` 之后归调用方（`playSong`），
// 没被取走就被取消/换歌/卸载时由这里 `URL.revokeObjectURL` 回收。

import type { LocalSong, SongResult } from '../types';
import { getLocalSong } from '../services/db';
import { classifyAudioFile } from '../services/formatSupport';
import { isLocalPlaybackSong } from '../utils/appPlaybackGuards';
import { usePlaybackStore } from '../stores/usePlaybackStore';
import { loadLocalSongAudio } from '../components/app/playback/source/songAudioSource';

/** 预取好的一份源，结构与 `loadLocalSongAudio` 的返回值一致，只差 `recoveredCopy`。 */
export type PrefetchedSongSource = {
    localSong: LocalSong;
    blobUrl: string;
};

/** 被 `playSong` 取走的一次预取：记录与源各自的 promise，可能还在路上。 */
export type PrefetchedSongSourceHandle = {
    localSong: Promise<LocalSong | null>;
    loaded: Promise<PrefetchedSongSource | null>;
};

type PrefetchSlot = {
    songId: string;
    cancelled: boolean;
    localSong: Promise<LocalSong | null>;
    loaded: Promise<PrefetchedSongSource | null>;
    settled: PrefetchedSongSource | null;
};

let slot: PrefetchSlot | null = null;

const songIdOf = (song: SongResult | null | undefined): string | null => (
    song && isLocalPlaybackSong(song) ? song.localRef.songId : null
);

/** 开始（或继续）为 `song` 预取。同一首歌已有槽就什么都不做；换成别的歌会先取消旧的。 */
export const prefetchSongSource = (song: SongResult): void => {
    const songId = songIdOf(song);
    if (!songId) return;
    if (usePlaybackStore.getState().playbackRoute === 'hifi') {
        cancelPrefetchedSongSource();
        return;
    }
    if (slot?.songId === songId) return;
    cancelPrefetchedSongSource();

    const created: PrefetchSlot = {
        songId,
        cancelled: false,
        localSong: Promise.resolve(null),
        loaded: Promise.resolve(null),
        settled: null,
    };
    const cancelledNow = () => created.cancelled;
    created.localSong = getLocalSong(songId).then(localSong => localSong ?? null).catch(() => null);
    created.loaded = created.localSong
        .then(async (localSong) => {
            if (!localSong || cancelledNow()) return null;
            // 只能交给 mpv 解码的格式不预取：网页引擎拿到也只会得到 needs-hifi。
            if (classifyAudioFile(localSong.fileName) === 'hifi-only') return null;
            const loaded = await loadLocalSongAudio(localSong);
            if (!loaded) return null;
            const source: PrefetchedSongSource = { localSong: loaded.localSong, blobUrl: loaded.blobUrl };
            created.settled = source;
            if (cancelledNow()) {
                created.settled = null;
                URL.revokeObjectURL(source.blobUrl);
                return null;
            }
            return source;
        })
        .catch(() => null);
    slot = created;
};

/**
 * `song` 正是预取的那一首时取走它（槽立即清空，之后不再被取消回收）；否则返回 null。
 * 取走后 blob URL 归调用方所有，用不上时由调用方自己 `URL.revokeObjectURL`。
 */
export const takePrefetchedSongSource = (song: SongResult): PrefetchedSongSourceHandle | null => {
    const songId = songIdOf(song);
    if (!songId || !slot || slot.songId !== songId) return null;
    const taken = slot;
    slot = null;
    return { localSong: taken.localSong, loaded: taken.loaded };
};

/** 丢弃当前预取（换目标、队列变化、切 HiFi、库更新、卸载）：在途的落地时回收 URL，已落地的立刻回收。 */
export const cancelPrefetchedSongSource = (): void => {
    const dying = slot;
    slot = null;
    if (!dying) return;
    dying.cancelled = true;
    if (dying.settled) {
        URL.revokeObjectURL(dying.settled.blobUrl);
        dying.settled = null;
    }
};

/** 当前槽里预取的是哪一首（没有则为 null）。队列变化时用来判断旧目标还要不要。 */
export const prefetchedSongSourceId = (): string | null => slot?.songId ?? null;
