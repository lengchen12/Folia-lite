import { describe, expect, it, vi } from 'vitest';
import type { LocalPlaylist } from '@/types';
import {
    planExternalRemoval,
    planExternalUndo,
    planRatingRemoval,
    planRatingUndo,
} from '@/library/core/collection/playlistRemoval';
import {
    applyPlaylistRemoval,
    undoPlaylistRemoval,
    type PlaylistRemovalDeps,
} from '@/library/suites/bravais/playlistRemovalRun';

const playlist = (over: Partial<LocalPlaylist>): LocalPlaylist => ({
    id: 'p1',
    name: 'Mix',
    songIds: [],
    createdAt: 0,
    updatedAt: 0,
    kind: 'manual',
    ...over,
});

const fakeDeps = (playlists: LocalPlaylist[]) => {
    const calls = {
        rated: [] as { songId: string; rating: number | null }[],
        removed: [] as { playlistId: string; songIds: string[] }[],
        added: [] as { playlistId: string; songIds: string[] }[],
        reordered: [] as { playlistId: string; order: readonly string[] }[],
    };
    const deps: PlaylistRemovalDeps = {
        getLocalPlaylists: async () => playlists,
        getLocalSongs: async () => [],
        buildCanonicalIndex: () => new Map(),
        rateSong: async (songId, rating) => {
            calls.rated.push({ songId, rating });
        },
        addSongIds: async (playlistId, songIds) => {
            calls.added.push({ playlistId, songIds });
        },
        removeSongs: async (playlistId, songIds) => {
            calls.removed.push({ playlistId, songIds });
        },
        reorderSongs: async (playlistId, order) => {
            calls.reordered.push({ playlistId, order: [...order] });
        },
    };
    return { deps, calls };
};

describe('playlistRemoval · 评分歌单', () => {
    // 收藏货架（kind 'favorite'）= 5 心；成员就是 songIds，评级由它投影出来。
    const fiveStars = playlist({ id: 'fav', name: '♥♥♥♥♥', kind: 'favorite', songIds: ['a'] });

    it('只清零原本有评级的歌，撤销把原档位写回', () => {
        // 评分表由货架投影出来（collectSongRatings），这里直接喂它的结果。
        const ratings = new Map<string, 1 | 2 | 3 | 4 | 5>([['a', 3], ['b', 1]]);
        const snapshot = planRatingRemoval('fav', ['a', 'b', 'c'], ratings);
        expect(snapshot?.songIds).toEqual(['a', 'b']);
        expect(snapshot?.ratingBySong).toEqual({ a: 3, b: 1 });
        expect(planRatingUndo(snapshot!)).toEqual([{ songId: 'a', rating: 3 }, { songId: 'b', rating: 1 }]);
    });

    it('空选 / 全都已经是空档时返回 null', () => {
        expect(planRatingRemoval('fav', [], new Map())).toBeNull();
        expect(planRatingRemoval('fav', ['a'], new Map())).toBeNull();
    });

    it('apply 走 rateSong(null)，undo 走 rateSong(原档位)', async () => {
        const { deps, calls } = fakeDeps([fiveStars]);
        const snapshot = await applyPlaylistRemoval('fav', ['a'], deps);
        expect(calls.rated).toEqual([{ songId: 'a', rating: null }]);
        await undoPlaylistRemoval(snapshot!, deps);
        expect(calls.rated).toEqual([{ songId: 'a', rating: null }, { songId: 'a', rating: 5 }]);
        expect(calls.removed).toEqual([]);
    });
});

describe('playlistRemoval · 外部歌单', () => {
    const external = playlist({ id: 'mix', songIds: ['a', 'b', 'c', 'd'] });

    it('只摘原本在歌单里的歌，快照带移除前的整份顺序', () => {
        const snapshot = planExternalRemoval('mix', ['b', 'z'], external.songIds);
        expect(snapshot?.songIds).toEqual(['b']);
        expect(snapshot?.order).toEqual(['a', 'b', 'c', 'd']);
        expect(planExternalUndo(snapshot!)).toEqual({ add: ['b'], order: ['a', 'b', 'c', 'd'] });
    });

    it('apply 走 removeSongs，undo 先加回再按原序重排', async () => {
        const { deps, calls } = fakeDeps([external]);
        const snapshot = await applyPlaylistRemoval('mix', ['a', 'd'], deps);
        expect(calls.removed).toEqual([{ playlistId: 'mix', songIds: ['a', 'd'] }]);
        await undoPlaylistRemoval(snapshot!, deps);
        expect(calls.added).toEqual([{ playlistId: 'mix', songIds: ['a', 'd'] }]);
        expect(calls.reordered).toEqual([{ playlistId: 'mix', order: ['a', 'b', 'c', 'd'] }]);
        expect(calls.rated).toEqual([]);
    });

    it('空选不动作：没有快照，也不碰任何一条通路', async () => {
        const { deps, calls } = fakeDeps([external]);
        expect(await applyPlaylistRemoval('mix', [], deps)).toBeNull();
        expect(calls.removed).toEqual([]);
        expect(calls.added).toEqual([]);
        expect(calls.reordered).toEqual([]);
    });

    it('歌单不存在 / 全都不在歌单里时返回 null', async () => {
        const { deps } = fakeDeps([external]);
        expect(await applyPlaylistRemoval('missing', ['a'], deps)).toBeNull();
        expect(await applyPlaylistRemoval('mix', ['z'], deps)).toBeNull();
    });

    it('调用方给的是旧 id 时先换成 canonical id', async () => {
        const { deps, calls } = fakeDeps([external]);
        const withCanonical: PlaylistRemovalDeps = {
            ...deps,
            buildCanonicalIndex: () => new Map([['legacy-b', 'b']]),
        };
        const snapshot = await applyPlaylistRemoval('mix', ['legacy-b'], withCanonical);
        expect(snapshot?.songIds).toEqual(['b']);
        expect(calls.removed).toEqual([{ playlistId: 'mix', songIds: ['b'] }]);
    });
});
