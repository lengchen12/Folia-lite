import { describe, expect, it } from 'vitest';
import { buildHistoryTopCloud } from '@/services/history/historyCloud';
import type { LocalSong } from '@/types';

const song = (id: string, title: string, artist: string, album: string): LocalSong => ({
    id,
    title,
    duration: 200_000,
    importedMetadata: { artistNames: [artist], albumName: album },
} as unknown as LocalSong);

const ranked = (entries: ReadonlyArray<[string, number]>) => entries.map(([id, plays]) => ({
    id,
    plays,
    lastPlayedAt: 0,
}));

const library = new Map<string, LocalSong>([
    ['a', song('a', '晴天', '周杰伦', '叶惠美')],
    ['b', song('b', '安静', '周杰伦', '范特西')],
    ['c', song('c', '后来', '刘若英', '我等你')],
    ['d', song('d', '未知', '', '')],
]);

describe('buildHistoryTopCloud', () => {
    it('keeps the ranked order and the play counts of the songs', () => {
        const cloud = buildHistoryTopCloud({ ranked: ranked([['a', 9], ['c', 5], ['b', 3]]), songsById: library });
        expect(cloud.songs.map(entry => entry.label)).toEqual(['晴天', '后来', '安静']);
        expect(cloud.songs.map(entry => entry.plays)).toEqual([9, 5, 3]);
    });

    it('folds the songs into artists and albums by name', () => {
        const cloud = buildHistoryTopCloud({ ranked: ranked([['a', 9], ['b', 3], ['c', 5]]), songsById: library });
        expect(cloud.artists.map(entry => entry.label)).toEqual(['周杰伦', '刘若英']);
        expect(cloud.artists.map(entry => entry.plays)).toEqual([12, 5]);
        expect(cloud.albums.map(entry => entry.label)).toEqual(['叶惠美', '我等你', '范特西']);
    });

    it('skips songs without an artist or an album instead of bucketing them under an empty name', () => {
        const cloud = buildHistoryTopCloud({ ranked: ranked([['d', 7], ['a', 2]]), songsById: library });
        expect(cloud.artists.map(entry => entry.label)).toEqual(['周杰伦']);
        expect(cloud.albums.map(entry => entry.label)).toEqual(['叶惠美']);
    });

    it('takes at most ten of each and keeps the first cover it finds', () => {
        const many = ranked(Array.from({ length: 14 }, (_, index) => [`s${index}`, 20 - index]));
        const songsById = new Map<string, LocalSong>(many.map(entry => [
            entry.id,
            song(entry.id, `曲${entry.id}`, `艺人${entry.id}`, `专辑${entry.id}`),
        ]));
        const cloud = buildHistoryTopCloud({
            ranked: many,
            songsById,
            coverFor: target => `cover://${target.id}`,
        });
        expect(cloud.songs).toHaveLength(10);
        expect(cloud.artists).toHaveLength(10);
        expect(cloud.albums).toHaveLength(10);
        expect(cloud.songs[0].coverUrl).toBe('cover://s0');
    });

    it('is empty when nothing was played', () => {
        expect(buildHistoryTopCloud({ ranked: [], songsById: library })).toEqual({ songs: [], artists: [], albums: [] });
    });
});
