// src/library/suites/bravais/playlistRemovalRun.ts
// 歌单「批量移除」真正碰库的那一层：拍快照 + 调 service。
//
// 纯逻辑在 core/collection/playlistRemoval（model 是叶子，不调 service——dedicatus D203），
// 这里只负责「取数据 → 让纯函数算快照 → 照快照执行」，deps 可注入，单测不用碰真库。

import { getLocalSongs } from '../../../services/db';
import {
    addSongIdsToLocalPlaylist,
    buildCanonicalLocalSongIdIndex,
    getLocalPlaylists,
    removeSongsFromLocalPlaylist,
    reorderLocalPlaylistSongs,
} from '../../../services/localPlaylistService';
import { collectSongRatings, rateSong } from '../../../services/songRating';
import type { LocalPlaylist, LocalSong } from '../../../types';
import type { SongRating } from '../../../services/ratingNames';
import {
    planExternalRemoval,
    planExternalUndo,
    planRatingRemoval,
    planRatingUndo,
} from '../../core/collection/playlistRemoval';
import type { PlaylistRemovalSnapshot } from '../../core/collection/playlistRemoval';

export type PlaylistRemovalDeps = {
    getLocalPlaylists: () => Promise<LocalPlaylist[]>;
    /** 当前曲库里还在的歌（用来把旧 id 换回 canonical id）。 */
    getLocalSongs: () => Promise<LocalSong[]>;
    /** 旧 id → canonical id；默认按曲库快照建一次。 */
    buildCanonicalIndex: (songs: LocalSong[]) => Map<string, string>;
    rateSong: (songId: string, rating: SongRating | null) => Promise<void>;
    addSongIds: (playlistId: string, songIds: string[]) => Promise<void>;
    removeSongs: (playlistId: string, songIds: string[]) => Promise<void>;
    reorderSongs: (playlistId: string, order: string[]) => Promise<void>;
};

export const defaultPlaylistRemovalDeps = (): PlaylistRemovalDeps => ({
    getLocalPlaylists: () => getLocalPlaylists(),
    getLocalSongs: () => getLocalSongs(),
    buildCanonicalIndex: songs => buildCanonicalLocalSongIdIndex(songs),
    rateSong: async (songId, rating) => {
        await rateSong(songId, rating);
    },
    addSongIds: async (playlistId, songIds) => {
        await addSongIdsToLocalPlaylist(playlistId, songIds);
    },
    removeSongs: async (playlistId, songIds) => {
        await removeSongsFromLocalPlaylist(playlistId, songIds);
    },
    reorderSongs: async (playlistId, order) => {
        await reorderLocalPlaylistSongs(playlistId, order);
    },
});

/**
 * 执行一次批量移除，返回撤销用的快照；没有可移除的东西时返回 null（调用方不弹撤销）。
 * 评分歌单：清零评分；外部歌单：摘成员。
 */
export const applyPlaylistRemoval = async (
    playlistId: string,
    songIds: readonly string[],
    deps: PlaylistRemovalDeps = defaultPlaylistRemovalDeps(),
): Promise<PlaylistRemovalSnapshot | null> => {
    if (songIds.length === 0) return null;

    const playlists = await deps.getLocalPlaylists();
    const playlist = playlists.find(item => item.id === playlistId);
    if (!playlist) return null;

    // 旧 id（重扫换过 canonical id 的歌单成员）先折回 canonical，否则摘不到、清不掉。
    const songs = await deps.getLocalSongs();
    const canonical = deps.buildCanonicalIndex(songs);
    const targets = [...new Set(songIds.map(songId => canonical.get(songId) ?? songId))];

    if (playlist.kind === 'favorite' || playlist.builtinStars) {
        const snapshot = planRatingRemoval(playlistId, targets, collectSongRatings(playlists));
        if (!snapshot) return null;
        for (const target of snapshot.songIds) await deps.rateSong(target, null);
        return snapshot;
    }

    const snapshot = planExternalRemoval(playlistId, targets, playlist.songIds);
    if (!snapshot) return null;
    await deps.removeSongs(playlistId, [...snapshot.songIds]);
    return snapshot;
};

/** 撤销：评分歌单把原档位写回；外部歌单加回成员并按移除前的顺序重排。 */
export const undoPlaylistRemoval = async (
    snapshot: PlaylistRemovalSnapshot,
    deps: PlaylistRemovalDeps = defaultPlaylistRemovalDeps(),
): Promise<void> => {
    if (snapshot.kind === 'rating') {
        for (const { songId, rating } of planRatingUndo(snapshot)) {
            await deps.rateSong(songId, rating);
        }
        return;
    }

    const { add, order } = planExternalUndo(snapshot);
    await deps.addSongIds(snapshot.playlistId, add);
    await deps.reorderSongs(snapshot.playlistId, order);
};
