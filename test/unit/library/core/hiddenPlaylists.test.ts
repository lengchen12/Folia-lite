import { describe, expect, it } from 'vitest';
import type { TFunction } from 'i18next';
import type { LocalPlaylist, LocalSong } from '@/types';
import { buildLocalHomeGroups } from '@/library/core/home/localHomeModel';

// test/unit/library/core/hiddenPlaylists.test.ts
// A hidden playlist keeps its songs and its place on disk; it just stops appearing on the home
// page's playlist shelf. The built-in shelves are hidden this way instead of being deleted.

const t = ((key: string) => key) as unknown as TFunction;

const song = (id: string): LocalSong => ({
    id,
    title: `Title ${id}`,
    folderName: 'Music',
    fileName: `${id}.mp3`,
    importedMetadata: { title: id, titleSource: 'filename', albumName: 'Album', artistNames: ['Artist'] },
    addedAt: 1,
} as LocalSong);

const playlist = (id: string, songIds: string[], patch: Partial<LocalPlaylist> = {}): LocalPlaylist => ({
    id,
    name: id,
    songIds,
    createdAt: 1,
    updatedAt: 1,
    kind: 'manual',
    ...patch,
});

const groups = (playlists: LocalPlaylist[]) => buildLocalHomeGroups(
    [song('s1')],
    playlists,
    t,
    { entities: [], assignments: [] },
    () => null,
);

describe('hidden playlists', () => {
    it('keeps a hidden playlist off the home shelf', () => {
        const built = groups([
            playlist('shown', ['s1']),
            playlist('hidden', ['s1'], { hidden: true }),
        ]);

        expect(built.playlists.map(group => group.name)).toEqual(['shown']);
    });

    it('still lists an unhidden built-in shelf', () => {
        const built = groups([
            playlist('four', [], { builtin: true, builtinStars: 4 }),
        ]);

        expect(built.playlists.map(group => group.name)).toEqual(['four']);
    });
});
