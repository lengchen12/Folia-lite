import { beforeEach, describe, expect, it, vi } from 'vitest';

// test/unit/services/builtinPlaylists.test.ts
// The seeding rules, with the playlist table and the localStorage marker stood in for. What matters
// here is not Dexie: it is that a shelf is created once, that a shelf the user deleted is not
// resurrected, and that the favourite keeps a name the user chose.

type Row = { id: string; name: string; kind: string; isFavorite?: boolean };

const state = vi.hoisted(() => ({
    playlists: [] as Row[],
    created: [] as string[],
    createdOptions: [] as Array<{ builtin?: boolean; builtinStars?: number }>,
    seeded: false,
}));

vi.mock('@/services/localPlaylistService', () => ({
    getLocalPlaylists: vi.fn(async () => state.playlists.map(row => ({ ...row }))),
    createLocalPlaylist: vi.fn(async (name: string, _songs: unknown[] = [], _unresolved: unknown[] = [],
        options: { builtin?: boolean; builtinStars?: number } = {}) => {
        state.created.push(name);
        state.createdOptions.push(options);
        state.playlists.push({ id: `created-${state.created.length}`, name, kind: 'manual' });
        return { id: `created-${state.created.length}`, name };
    }),
    updateLocalPlaylist: vi.fn(async (id: string, updater: (row: Row) => Row) => {
        const row = state.playlists.find(candidate => candidate.id === id);
        if (row) {
            row.name = updater({ ...row }).name;
        }
        return row ?? null;
    }),
}));

vi.mock('@/stores/storagePrimitives', () => ({
    getStoredBoolean: vi.fn((_key: string, fallback: boolean) => (state.seeded ? true : fallback)),
    setStoredBoolean: vi.fn((_key: string, value: boolean) => { state.seeded = value; }),
}));

import { BUILTIN_STAR_PLAYLISTS, ensureBuiltinPlaylists } from '@/services/builtinPlaylists';

const COPY: Record<string, string> = {
    'localMusic.favoritePlaylist': 'My favourites',
    'localMusic.builtinFourStars': 'Four stars',
    'localMusic.builtinThreeStars': 'Three stars',
    'localMusic.builtinTwoStars': 'Two stars',
    'localMusic.builtinOneStar': 'One star',
};

const t = (key: string) => COPY[key] ?? key;

const names = () => state.playlists.map(row => row.name);
const HEART = '\u2665';
const hearts = (count: number) => HEART.repeat(count);

describe('ensureBuiltinPlaylists', () => {
    beforeEach(() => {
        state.playlists = [];
        state.created = [];
        state.createdOptions = [];
        state.seeded = false;
    });

    it('seeds the four star shelves once, highest first', async () => {
        await ensureBuiltinPlaylists(t);

        expect(state.created).toEqual([hearts(4), hearts(3), hearts(2), hearts(1)]);
        expect(names()).toEqual([hearts(4), hearts(3), hearts(2), hearts(1)]);
        expect(state.seeded).toBe(true);
        expect(state.createdOptions).toEqual([
            { builtin: true, builtinStars: 4 },
            { builtin: true, builtinStars: 3 },
            { builtin: true, builtinStars: 2 },
            { builtin: true, builtinStars: 1 },
        ]);
    });

    it('does not seed again on the next launch', async () => {
        await ensureBuiltinPlaylists(t);
        state.created = [];

        await ensureBuiltinPlaylists(t);

        expect(state.created).toEqual([]);
    });

    it('leaves a shelf the user deleted deleted', async () => {
        state.seeded = true;
        state.playlists = [{ id: 'kept', name: hearts(4), kind: 'manual' }];

        await ensureBuiltinPlaylists(t);

        expect(state.created).toEqual([]);
        expect(names()).toEqual([hearts(4)]);
    });

    it('does not duplicate a shelf that is already there', async () => {
        state.playlists = [{ id: 'extra', name: hearts(1), kind: 'manual' }];

        await ensureBuiltinPlaylists(t);

        expect(state.created).toEqual([hearts(4), hearts(3), hearts(2)]);
        expect(names()).toEqual([hearts(1), hearts(4), hearts(3), hearts(2)]);
    });

    it('renames the favourite that still wears an upstream default', async () => {
        state.seeded = true;
        state.playlists = [{ id: 'fav', name: 'Liked Songs', kind: 'favorite', isFavorite: true }];

        await ensureBuiltinPlaylists(t);

        expect(names()).toEqual([hearts(5)]);
    });

    it('names the favourite with five hearts even after an earlier rename', async () => {
        state.seeded = true;
        state.playlists = [{ id: 'fav', name: '心头好', kind: 'favorite', isFavorite: true }];

        await ensureBuiltinPlaylists(t);

        expect(names()).toEqual([hearts(5)]);
    });

    it('counts stars from four down, matching the seeded order', () => {
        expect(BUILTIN_STAR_PLAYLISTS.map(spec => spec.stars)).toEqual([4, 3, 2, 1]);
    });
});
