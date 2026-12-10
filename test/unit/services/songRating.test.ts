import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { LocalPlaylist } from '../../../src/types';

type Row = LocalPlaylist & { songIds: string[] };

const store: { playlists: Row[]; songs: { id: string }[] } = { playlists: [], songs: [] };
/** alias → canonical：测试里按需设置，模拟「同一份文件的两条曲库记录」。 */
let canonicalIndex = new Map<string, string>();

const find = (id: string): Row => {
    const row = store.playlists.find(playlist => playlist.id === id);
    if (!row) throw new Error('missing playlist ' + id);
    return row;
};

const evidence = vi.fn(async (_songId: string, _previous: number | null, _next: number | null) => ({ ok: true as const }));

/** 一次性标记读写的假存储：服务测试跑在 node 环境，没有 window.localStorage。 */
const storedFlags = vi.hoisted(() => new Map<string, string>());

vi.mock('../../../src/stores/storagePrimitives', () => ({
    getStoredBoolean: (key: string, fallback: boolean) => (storedFlags.has(key) ? storedFlags.get(key) === 'true' : fallback),
    setStoredBoolean: (key: string, value: boolean) => {
        storedFlags.set(key, String(value));
    },
}));

/** 让某一次写入失败：用来验证「加失败不动旧的、清理失败不丢评级」。 */
const failure = vi.hoisted(() => ({ add: null as Error | null, remove: null as Error | null }));

vi.mock('../../../src/services/taste/affinityStore', () => ({
    recordRatingChange: (songId: string, previous: number | null, next: number | null) => {
        void evidence(songId, previous, next);
        return Promise.resolve({ ok: true });
    },
}));

vi.mock('../../../src/services/db', () => ({
    getLocalSongs: () => Promise.resolve(store.songs),
}));

vi.mock('../../../src/services/localPlaylistService', () => ({
    getLocalPlaylists: () => Promise.resolve(store.playlists),
    buildCanonicalLocalSongIdIndex: () => canonicalIndex,
    getFavoriteLocalPlaylist: () => Promise.resolve(store.playlists.find(row => row.kind === 'favorite')),
    addSongIdsToLocalPlaylist: (playlistId: string, songIds: string[]) => {
        if (failure.add) {
            const error = failure.add;
            failure.add = null;
            return Promise.reject(error);
        }
        const row = find(playlistId);
        row.songIds = [...row.songIds, ...songIds.filter(id => !row.songIds.includes(id))];
        return Promise.resolve(row);
    },
    removeSongsFromLocalPlaylist: (playlistId: string, songIds: string[]) => {
        if (failure.remove) {
            const error = failure.remove;
            failure.remove = null;
            return Promise.reject(error);
        }
        const row = find(playlistId);
        row.songIds = row.songIds.filter(id => !songIds.includes(id));
        return Promise.resolve(row);
    },
}));

const {
    collectSongRatings,
    nextSongRating,
    normalizeSongRatings,
    rateSong,
    ratingOfPlaylist,
} = await import('../../../src/services/songRating');

type SongRatingLike = 1 | 2 | 3 | 4 | 5;

const makeRow = (id: string, songIds: string[], extra: Partial<Row> = {}): Row => ({
    id,
    name: id,
    songIds: [...songIds],
    createdAt: 0,
    updatedAt: 0,
    kind: 'manual',
    ...extra,
} as Row);

const seedShelves = () => {
    store.playlists = [
        makeRow('fav', [], { kind: 'favorite', builtin: true, builtinStars: 5, name: '\u2665\u2665\u2665\u2665\u2665' }),
        makeRow('four', [], { builtin: true, builtinStars: 4, name: '\u2665\u2665\u2665\u2665' }),
        makeRow('three', [], { builtin: true, builtinStars: 3 }),
        makeRow('two', [], { builtin: true, builtinStars: 2 }),
        makeRow('one', [], { builtin: true, builtinStars: 1 }),
        makeRow('manual', []),
    ];
};

beforeEach(() => {
    seedShelves();
    evidence.mockClear();
    failure.add = null;
    failure.remove = null;
    // 归一现在带一次性标记：每条测试都要从「没归一过」开始。
    storedFlags.clear();
});

describe('ratingOfPlaylist also reads the hearts in a name', () => {
    it('treats a shelf named with three hearts as the three-heart shelf', () => {
        expect(ratingOfPlaylist({ kind: 'manual', name: '\u2665\u2665\u2665' })).toBe(3);
        expect(ratingOfPlaylist({ kind: 'manual', name: 'Road trip' })).toBeNull();
    });
});

describe('ratingOfPlaylist', () => {
    it('reads the favourite as five hearts and the star shelves as four to one', () => {
        expect(ratingOfPlaylist({ kind: 'favorite' })).toBe(5);
        expect(ratingOfPlaylist({ kind: 'manual', builtinStars: 4 })).toBe(4);
        expect(ratingOfPlaylist({ kind: 'manual', builtinStars: 1 })).toBe(1);
    });

    it('leaves ordinary playlists and out-of-range stars alone', () => {
        expect(ratingOfPlaylist({ kind: 'manual' })).toBeNull();
        expect(ratingOfPlaylist({ kind: 'manual', builtinStars: 0 })).toBeNull();
        expect(ratingOfPlaylist({ kind: 'manual', builtinStars: 9 })).toBeNull();
    });
});

describe('collectSongRatings', () => {
    it('keeps the highest heart when a song sits on two shelves', () => {
        store.playlists[0].songIds = ['a'];
        store.playlists[2].songIds = ['a', 'b'];
        const ratings = collectSongRatings(store.playlists);
        expect(ratings.get('a')).toBe(5);
        expect(ratings.get('b')).toBe(3);
        expect(ratings.get('missing')).toBeUndefined();
    });
});

describe('nextSongRating', () => {
    it('gives a never-rated song the strongest heart first', () => {
        expect(nextSongRating(null, null)).toBe(5);
        expect(nextSongRating(4)).toBe(5);
        expect(nextSongRating(5)).toBeNull();
    });

    it('walks 5 → empty → 1 → 2 → 3 → 4 → 5 after a rating was cleared', () => {
        // 「刚把 5 心点空」之后，lastRated 仍是 5，所以再点落在 1 心并往上走。
        let rating = nextSongRating(5);
        const seen: (number | null)[] = [rating];
        let last: SongRatingLike = 5;
        for (let step = 0; step < 6; step += 1) {
            last = (rating ?? last) as SongRatingLike;
            rating = nextSongRating(rating, last);
            seen.push(rating);
        }
        expect(seen).toEqual([null, 1, 2, 3, 4, 5, null]);
    });
});

describe('rateSong', () => {
    it('moves the song between shelves instead of adding it to both', async () => {
        store.playlists[2].songIds = ['song'];
        await rateSong('song', 4);
        expect(store.playlists[2].songIds).toEqual([]);
        expect(store.playlists[1].songIds).toEqual(['song']);
    });

    it('treats five hearts as the favourite playlist', async () => {
        await rateSong('song', 5);
        expect(store.playlists[0].songIds).toEqual(['song']);
        expect(evidence).toHaveBeenCalledWith('song', null, 5);
    });

    it('clears every shelf when the rating is removed, and withdraws the favourite evidence', async () => {
        store.playlists[0].songIds = ['song'];
        await rateSong('song', null);
        expect(store.playlists.every(row => !row.songIds.includes('song'))).toBe(true);
        expect(evidence).toHaveBeenCalledWith('song', 5, null);
    });
});

describe('rateSong when a write fails', () => {
    it('leaves the old shelf alone when the new one cannot be written', async () => {
        store.playlists[2].songIds = ['song'];
        failure.add = new Error('disk full');

        await expect(rateSong('song', 4)).rejects.toThrow('disk full');

        expect(store.playlists[2].songIds).toEqual(['song']);
        expect(store.playlists[1].songIds).toEqual([]);
        expect(evidence).not.toHaveBeenCalled();
    });

    it('keeps the new rating when only the duplicate cleanup fails', async () => {
        store.playlists[2].songIds = ['song'];
        failure.remove = new Error('disk full');

        await expect(rateSong('song', 4)).resolves.toBeUndefined();

        // 评级已经成立；重复项留给 normalizeSongRatings 在下次启动时归一。
        expect(store.playlists[1].songIds).toEqual(['song']);
        expect(evidence).toHaveBeenCalledWith('song', 3, 4);
    });
});

describe('normalizeSongRatings', () => {
    it('drops the weaker duplicate and keeps the strongest heart', async () => {
        store.playlists[0].songIds = ['song'];
        store.playlists[4].songIds = ['song', 'other'];
        const changed = await normalizeSongRatings();
        expect(changed).toBe(1);
        expect(store.playlists[4].songIds).toEqual(['other']);
        expect(store.playlists[0].songIds).toEqual(['song']);
    });

    it('does nothing when every song is on exactly one shelf', async () => {
        store.playlists[3].songIds = ['song'];
        expect(await normalizeSongRatings()).toBe(0);
    });

    it('runs the startup migration once and then stops reading the library', async () => {
        store.playlists[0].songIds = ['song'];
        store.playlists[4].songIds = ['song'];

        expect(await normalizeSongRatings({ once: true })).toBe(1);
        expect(storedFlags.get('song_rating_normalized_v1')).toBe('true');

        // 再放回一份脏数据；标记在，就不该再动它，也不该再读全库。
        store.playlists[0].songIds = ['song'];
        store.playlists[4].songIds = ['song'];
        expect(await normalizeSongRatings({ once: true })).toBe(0);
        expect(store.playlists[4].songIds).toEqual(['song']);
    });

    it('the runtime repair pass still runs after the startup migration', async () => {
        store.playlists[0].songIds = ['song'];
        store.playlists[4].songIds = ['song'];
        expect(await normalizeSongRatings({ once: true })).toBe(1);

        // 运行期补净（收藏快照刷新那条路）不带 once：写失败留下的重复项还要能清掉。
        store.playlists[0].songIds = ['song'];
        store.playlists[4].songIds = ['song'];
        expect(await normalizeSongRatings()).toBe(1);
        expect(store.playlists[4].songIds).toEqual([]);
    });
});

describe('a duplicated import', () => {
    it('writes the canonical copy so the mark and the shelf agree', async () => {
        canonicalIndex = new Map([['alias', 'canonical']]);
        store.songs = [{ id: 'canonical' }, { id: 'alias' }];
        store.playlists = [
            makeRow('four', [], { builtin: true, builtinStars: 4, name: '\u2665\u2665\u2665\u2665' }),
        ];

        await rateSong('alias', 4);

        expect(store.playlists[0].songIds).toEqual(['canonical']);
        canonicalIndex = new Map();
    });
});
