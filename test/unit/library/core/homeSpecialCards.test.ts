import { describe, expect, it } from 'vitest';
import type { TFunction } from 'i18next';
import type { LocalPlaylist, LocalSong } from '@/types';
import { buildLocalHomeCards, buildLocalHomeGroups } from '@/library/core/home/localHomeModel';
import { resolveLibraryHomeSpecial } from '@/library/core/home/homeSpecialCards';

// test/unit/library/core/homeSpecialCards.test.ts
// 首页特殊集合的判定：只看身份字段（id、type、isVirtual），不看显示名；来源不同时同样的字段含义不同。

const t = ((key: string) => `t:${key}`) as unknown as TFunction;

const song = (id: string, folderName: string): LocalSong => ({
    id,
    fileName: `${id}.mp3`,
    filePath: `${folderName}/${id}.mp3`,
    folderName,
    addedAt: 1,
    importedMetadata: { title: id, artistNames: ['A'], albumName: 'Al' },
} as unknown as LocalSong);

describe('home special cards', () => {
    it('local: All Songs and the favourite playlist; the unknown album / artist buckets are not special', () => {
        const songs = [song('s1', 'F1'), song('s2', 'F2')];
        const playlists: LocalPlaylist[] = [
            { id: 'fav', name: 'Liked', songIds: ['s1'], isFavorite: true, createdAt: 1, updatedAt: 1 } as LocalPlaylist,
            { id: 'mix', name: 'Mix', songIds: ['s2'], createdAt: 1, updatedAt: 1 } as LocalPlaylist,
        ];
        const groups = buildLocalHomeGroups(songs, playlists, t, { entities: [], assignments: [] }, () => null);
        const special = (list: typeof groups.folders) => buildLocalHomeCards(list).map(card => resolveLibraryHomeSpecial(card, 'local'));
        expect(special(groups.folders)).toEqual(['all-songs', null, null]);
        expect(special(groups.playlists)).toEqual(['local-favorites', null]);
        expect(special(groups.albums).every(kind => kind === null)).toBe(true);
        expect(special(groups.artists).every(kind => kind === null)).toBe(true);
    });

});
