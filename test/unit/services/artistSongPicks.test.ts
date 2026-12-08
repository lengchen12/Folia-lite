import { describe, expect, it } from 'vitest';
import { librarySongTitles, pickArtistSongs } from '../../../src/services/metadata/artistSongPicks';
import type { LocalSong } from '../../../src/types';

const song = (overrides: Partial<LocalSong> & { id: string; title: string }): LocalSong => ({
    ...overrides,
    id: overrides.id,
    title: overrides.title,
    album: 'Album',
    artist: 'Artist',
    path: 'x.flac',
}) as LocalSong;

describe('pickArtistSongs', () => {
    it('prefers a favourite over a song played more often', () => {
        const picks = pickArtistSongs(
            [song({ id: 'a', title: 'Played a lot', playCount: 40 }), song({ id: 'b', title: 'Starred', playCount: 1 })],
            new Set(['b']),
        );
        expect(picks.map(pick => pick.title)).toEqual(['Starred', 'Played a lot']);
        expect(picks[0].liked).toBe(true);
    });

    it('orders by finished plays before started ones', () => {
        const picks = pickArtistSongs(
            [
                song({ id: 'a', title: 'Started often', playCount: 20, completedCount: 1 }),
                song({ id: 'b', title: 'Finished often', playCount: 5, completedCount: 4 }),
            ],
            new Set(),
        );
        expect(picks.map(pick => pick.title)).toEqual(['Finished often', 'Started often']);
    });

    it('keeps one entry per title and takes the better ranking', () => {
        const picks = pickArtistSongs(
            [
                song({ id: 'lp', title: 'Same song', playCount: 2 }),
                song({ id: 'single', title: 'Same song', playCount: 9 }),
            ],
            new Set(),
        );
        expect(picks).toHaveLength(1);
        expect(picks[0].songId).toBe('single');
        expect(picks[0].playCount).toBe(9);
    });

    it('stops at the limit and drops songs without a title', () => {
        const songs = ['one', 'two', 'three', 'four', 'five', 'six'].map((title, index) =>
            song({ id: `s${index}`, title, playCount: 6 - index }),
        );
        songs.push(song({ id: 'blank', title: '   ', playCount: 99 }));
        expect(pickArtistSongs(songs, new Set())).toHaveLength(5);
        expect(pickArtistSongs(songs, new Set())[0].title).toBe('one');
    });

    it('returns nothing for an empty library', () => {
        expect(pickArtistSongs([], new Set())).toEqual([]);
    });
});

describe('librarySongTitles', () => {
    it('dedupes titles and caps the list', () => {
        const songs = Array.from({ length: 20 }, (_, index) =>
            song({ id: `s${index}`, title: index < 15 ? `Song ${index}` : 'Song 0' }),
        );
        const titles = librarySongTitles(songs);
        expect(titles).toHaveLength(12);
        expect(new Set(titles).size).toBe(12);
    });
});
