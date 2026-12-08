import { describe, expect, it } from 'vitest';
import type { LocalSong } from '../../../../src/types';
import type { LocalLibraryAssignment, LocalLibraryEntity } from '../../../../src/types/localLibrary';
import {
    SEARCH_LIMITS,
    normalizeSearchText,
    searchLocalLibrary,
    tokenizeSearchQuery,
} from '../../../../src/library/search/searchLocalLibrary';

// test/unit/library/search/searchLocalLibrary.test.ts
// 查询层（M2-08 A）：五字段、四模式、五排序、上限与截断。这里只碰纯函数，不读 Dexie、不渲染。

const makeSong = (overrides: {
    id: string;
    title?: string;
    fileName?: string;
    folderName?: string;
    artistNames?: string[];
    albumName?: string;
    addedAt?: number;
    cover?: boolean;
    year?: number;
}): LocalSong => {
    const title = overrides.title ?? overrides.id;
    const fileName = overrides.fileName ?? `${title}.mp3`;
    const artistNames = overrides.artistNames ?? [];
    const albumName = overrides.albumName;
    return {
        id: overrides.id,
        fileName,
        filePath: `/music/${fileName}`,
        duration: 180_000,
        fileSize: 1024,
        mimeType: 'audio/mpeg',
        addedAt: overrides.addedAt ?? 1_000,
        title,
        titleOrigin: 'import',
        importedMetadata: {
            title,
            titleSource: 'embedded',
            artistNames,
            ...(albumName ? { albumName } : {}),
        },
        folderName: overrides.folderName,
        ...(overrides.year ? { releaseYear: overrides.year } : {}),
        ...(overrides.cover ? { localCoverAssetId: `cover-${overrides.id}` } : {}),
    } as LocalSong;
};

const entity = (
    id: string,
    kind: 'artist' | 'album',
    displayName: string,
    extra: Partial<LocalLibraryEntity> = {},
): LocalLibraryEntity => ({
    id,
    kind,
    displayName,
    aliases: [],
    normalizedAliases: [],
    createdAt: 1,
    updatedAt: 1,
    ...extra,
});

const assignment = (songId: string, extra: Partial<LocalLibraryAssignment>): LocalLibraryAssignment => ({
    songId,
    artistEntityIds: [],
    artistOrigin: 'import',
    albumOrigin: 'import',
    updatedAt: 1,
    ...extra,
});

const titles = (result: { tracks: Array<{ song: LocalSong }> }) => result.tracks.map(track => track.song.title);

describe('normalisation', () => {
    it('folds NFKC and case so full-width and half-width text match', () => {
        expect(normalizeSearchText('ＡＢＣ　Ｄｅｆ')).toBe('abc def');
        expect(tokenizeSearchQuery('  Hello   WORLD  ')).toEqual(['hello', 'world']);
    });
});

describe('the five fields', () => {
    const song = makeSong({
        id: 'one',
        title: 'Midnight Train',
        fileName: 'artist - midnight-train.mp3',
        folderName: 'Jazz 1998',
        artistNames: ['Nina Simone'],
        albumName: 'Pastel Blues',
    });

    it.each([
        ['title', 'midnight'],
        ['file name', 'midnight-train'],
        ['folder', 'jazz 1998'],
        ['artist', 'nina'],
        ['album', 'pastel'],
    ])('finds a song by its %s', (_field, query) => {
        const result = searchLocalLibrary({ songs: [song], query });
        expect(titles(result)).toEqual(['Midnight Train']);
    });

    it('requires every space-separated token to match', () => {
        expect(titles(searchLocalLibrary({ songs: [song], query: 'nina pastel' }))).toEqual(['Midnight Train']);
        expect(titles(searchLocalLibrary({ songs: [song], query: 'nina reggae' }))).toEqual([]);
    });

    it('scores a title hit above a file-name-only hit', () => {
        const byTitle = makeSong({ id: 't', title: 'Blue', folderName: 'x' });
        const byFile = makeSong({ id: 'f', title: 'Unrelated', fileName: 'blue.mp3' });
        const result = searchLocalLibrary({ songs: [byFile, byTitle], query: 'blue' });
        expect(result.tracks.map(track => track.song.id)).toEqual(['t', 'f']);
    });

    it('breaks score ties by the newest song first', () => {
        const older = makeSong({ id: 'old', title: 'Same', addedAt: 10 });
        const newer = makeSong({ id: 'new', title: 'Same', addedAt: 20 });
        const result = searchLocalLibrary({ songs: [older, newer], query: 'same' });
        expect(result.tracks.map(track => track.song.id)).toEqual(['new', 'old']);
    });
});

describe('modes', () => {
    const songs = [
        makeSong({ id: 's1', title: 'Alpha', artistNames: ['Zeal'], albumName: 'Beta' }),
    ];
    const catalog = {
        entities: [entity('a-zeal', 'artist', 'Zeal'), entity('b-beta', 'album', 'Beta')],
        assignments: [assignment('s1', { artistEntityIds: ['a-zeal'], albumEntityId: 'b-beta' })],
    };

    it('all returns the three kinds', () => {
        const result = searchLocalLibrary({ songs, catalog, query: 'e' });
        expect(result.tracks).toHaveLength(1);
        expect(result.albums).toHaveLength(1);
        expect(result.artists).toHaveLength(1);
    });

    it('track only returns songs', () => {
        const result = searchLocalLibrary({ songs, catalog, query: 'e', mode: 'track' });
        expect(result.tracks).toHaveLength(1);
        expect(result.albums).toHaveLength(0);
        expect(result.artists).toHaveLength(0);
    });

    it('album only returns albums', () => {
        const result = searchLocalLibrary({ songs, catalog, query: 'beta', mode: 'album' });
        expect(result.albums.map(album => album.name)).toEqual(['Beta']);
        expect(result.tracks).toHaveLength(0);
    });

    it('artist only returns artists', () => {
        const result = searchLocalLibrary({ songs, catalog, query: 'zeal', mode: 'artist' });
        expect(result.artists.map(artist => artist.name)).toEqual(['Zeal']);
        expect(result.albums).toHaveLength(0);
    });
});

describe('sorts', () => {
    const songs = [
        makeSong({ id: 'c', title: 'Cherry', artistNames: ['Amy'], albumName: 'Zebra', addedAt: 3 }),
        makeSong({ id: 'a', title: 'Apple', artistNames: ['Zoe'], albumName: 'Yellow', addedAt: 1 }),
        makeSong({ id: 'b', title: 'Banana', artistNames: ['Mike'], albumName: 'Xylophone', addedAt: 2 }),
    ];

    it('title sorts by name', () => {
        const result = searchLocalLibrary({ songs, query: 'a', sort: 'title' });
        expect(titles(result)).toEqual(['Apple', 'Banana', 'Cherry']);
    });

    it('artist sorts by artist name', () => {
        const result = searchLocalLibrary({ songs, query: 'a', sort: 'artist' });
        expect(result.tracks.map(track => track.song.importedMetadata.artistNames[0])).toEqual(['Amy', 'Mike', 'Zoe']);
    });

    it('album sorts by album name', () => {
        const result = searchLocalLibrary({ songs, query: 'a', sort: 'album' });
        expect(result.tracks.map(track => track.song.importedMetadata.albumName))
            .toEqual(['Xylophone', 'Yellow', 'Zebra']);
    });

    it('addedAt puts the newest first', () => {
        const two = [
            makeSong({ id: 'older', title: 'Banana', addedAt: 2 }),
            makeSong({ id: 'newer', title: 'Canary', addedAt: 3 }),
        ];
        const result = searchLocalLibrary({ songs: two, query: 'an', sort: 'addedAt' });
        expect(titles(result)).toEqual(['Canary', 'Banana']);
    });

    it('default ranks by score before anything else', () => {
        const exact = makeSong({ id: 'exact', title: 'Blue', addedAt: 1 });
        const contains = makeSong({ id: 'contains', title: 'Bluebird', addedAt: 99 });
        const result = searchLocalLibrary({ songs: [contains, exact], query: 'blue' });
        expect(result.tracks.map(track => track.song.id)).toEqual(['exact', 'contains']);
    });
});

describe('albums and artists', () => {
    it('groups songs under their catalog entities and keeps the newest added time', () => {
        const songs = [
            makeSong({ id: 's1', title: 'One', folderName: 'f', albumName: 'Beta', addedAt: 5 }),
            makeSong({ id: 's2', title: 'Two', folderName: 'f', albumName: 'Beta', addedAt: 9 }),
        ];
        const catalog = {
            entities: [entity('b-beta', 'album', 'Beta')],
            assignments: [
                assignment('s1', { albumEntityId: 'b-beta' }),
                assignment('s2', { albumEntityId: 'b-beta' }),
            ],
        };
        const result = searchLocalLibrary({ songs, catalog, query: 'beta', mode: 'album' });
        expect(result.albums).toHaveLength(1);
        expect(result.albums[0].songIds).toEqual(['s2', 's1']);
        expect(result.albums[0].addedAt).toBe(9);
        expect(result.albums[0].key).toBe('album:b-beta');
    });

    it('derives a stable key from the album name when the catalog has no entity', () => {
        const songs = [makeSong({ id: 's1', title: 'One', albumName: 'Roots', addedAt: 5 })];
        const result = searchLocalLibrary({ songs, query: 'roots', mode: 'album' });
        expect(result.albums[0].key).toBe('album-name:roots');
        expect(result.albums[0].entityId).toBeNull();
    });

    it('derives artist keys from the song names when there is no assignment', () => {
        const songs = [makeSong({ id: 's1', title: 'One', artistNames: ['Solo Act'] })];
        const result = searchLocalLibrary({ songs, query: 'solo', mode: 'artist' });
        expect(result.artists[0].key).toBe('artist-name:solo act');
        expect(result.artists[0].name).toBe('Solo Act');
    });

    it('follows a merged entity to the one that absorbed it', () => {
        const songs = [makeSong({ id: 's1', title: 'One', artistNames: ['Old Name'] })];
        const catalog = {
            entities: [
                entity('gone', 'artist', 'Old Name', { mergedInto: 'kept' }),
                entity('kept', 'artist', 'New Name'),
            ],
            assignments: [assignment('s1', { artistEntityIds: ['gone'] })],
        };
        const result = searchLocalLibrary({ songs, catalog, query: 'new name', mode: 'artist' });
        expect(result.artists.map(artist => artist.name)).toEqual(['New Name']);
        expect(result.artists[0].key).toBe('artist:kept');
    });

    it('matches an artist by an alias', () => {
        const songs = [makeSong({ id: 's1', title: 'One', artistNames: ['Alias Artist'] })];
        const catalog = {
            entities: [entity('a1', 'artist', 'Real Name', { aliases: ['Alias Artist'] })],
            assignments: [assignment('s1', { artistEntityIds: ['a1'] })],
        };
        const result = searchLocalLibrary({ songs, catalog, query: 'alias', mode: 'artist' });
        expect(result.artists.map(artist => artist.name)).toEqual(['Real Name']);
    });

    it('skips songs that name no album', () => {
        const songs = [makeSong({ id: 's1', title: 'One' })];
        const result = searchLocalLibrary({ songs, query: 'one', mode: 'album' });
        expect(result.albums).toEqual([]);
    });
});

describe('limits', () => {
    const many = Array.from({ length: 260 }, (_, index) => makeSong({
        id: `song-${index}`,
        title: `Track ${index}`,
        addedAt: index,
    }));

    it('caps tracks at 200 and reports the truncation', () => {
        const result = searchLocalLibrary({ songs: many, query: 'track' });
        expect(result.tracks).toHaveLength(SEARCH_LIMITS.track);
        expect(result.matchedTotal).toBe(260);
        expect(result.truncated).toBe(true);
    });

    it('does not flag truncation when everything fits', () => {
        const result = searchLocalLibrary({ songs: many.slice(0, 10), query: 'track' });
        expect(result.tracks).toHaveLength(10);
        expect(result.truncated).toBe(false);
    });
});

describe('empty input', () => {
    it('returns nothing for a blank query', () => {
        const result = searchLocalLibrary({ songs: [makeSong({ id: 's1', title: 'One' })], query: '   ' });
        expect(result.tracks).toEqual([]);
        expect(result.albums).toEqual([]);
        expect(result.artists).toEqual([]);
        expect(result.truncated).toBe(false);
    });

    it('returns nothing for an empty library', () => {
        const result = searchLocalLibrary({ songs: [], query: 'anything' });
        expect(result.matchedTotal).toBe(0);
    });
});

describe('fileName scope', () => {
    const songs = [
        makeSong({ id: 'a', title: '四季', fileName: '陈奕迅 - 四季.flac', artistNames: ['陈奕迅'] }),
        makeSong({ id: 'b', title: '今天等我来', fileName: 'Eason - 02 今天等我来.mp3', artistNames: ['陈奕迅'] }),
        makeSong({ id: 'c', title: '无题', fileName: 'track-007.wav' }),
    ];

    it('only looks at the file name, so a track number still finds the song', () => {
        const result = searchLocalLibrary({ songs, query: '007', mode: 'fileName', sort: 'default' });
        expect(result.tracks.map(track => track.song.id)).toEqual(['c']);
    });

    it('leaves albums and artists out of the result even when the artist matches', () => {
        const result = searchLocalLibrary({ songs, query: '陈奕迅', mode: 'fileName', sort: 'default' });
        expect(result.tracks.map(track => track.song.id)).toEqual(['a']);
        expect(result.albums).toHaveLength(0);
        expect(result.artists).toHaveLength(0);
    });

    it('does not fall back to the title when the file name has nothing to do with it', () => {
        const result = searchLocalLibrary({ songs, query: '无题', mode: 'fileName', sort: 'default' });
        expect(result.tracks).toHaveLength(0);
    });
});

describe('sorts by release year', () => {
    const songs = [
        makeSong({ id: 'a', title: 'Alpha', year: 1998, addedAt: 3 }),
        makeSong({ id: 'b', title: 'Bravo', year: 2016, addedAt: 2 }),
        makeSong({ id: 'c', title: 'Charlie', year: 2007, addedAt: 1 }),
        makeSong({ id: 'd', title: 'Delta', addedAt: 9 }),
    ];

    it('puts the newest year first and the untagged last', () => {
        const results = searchLocalLibrary({ songs, catalog: { entities: [], assignments: [] }, query: 'a', mode: 'track', sort: 'year' });
        expect(results.tracks.map(track => track.song.id)).toEqual(['b', 'c', 'a', 'd']);
        expect(results.tracks.map(track => track.year)).toEqual([2016, 2007, 1998, null]);
    });

    it('can also run the other way round for the same three songs', () => {
        const results = searchLocalLibrary({ songs, catalog: { entities: [], assignments: [] }, query: 'a', mode: 'track', sort: 'yearAsc' });
        // 旧 → 新；没年份的仍然沉底（它们既不算最老也不算最新）
        expect(results.tracks.map(track => track.song.id)).toEqual(['a', 'c', 'b', 'd']);
    });

    it('falls back to the default order when neither has a year', () => {
        const noYears = [
            makeSong({ id: 'x', title: 'Xylophone', addedAt: 1 }),
            makeSong({ id: 'y', title: 'Yonder', addedAt: 5 }),
        ];
        const results = searchLocalLibrary({ songs: noYears, catalog: { entities: [], assignments: [] }, query: 'o', mode: 'track', sort: 'year' });
        expect(results.tracks.map(track => track.song.id)).toEqual(['y', 'x']);
    });

    it('gives an album the newest year among its songs', () => {
        const albumSongs = [
            makeSong({ id: 'a1', title: 'Old Song', albumName: 'Record', artistNames: ['Band'], year: 1999, addedAt: 2 }),
            makeSong({ id: 'a2', title: 'New Song', albumName: 'Record', artistNames: ['Band'], year: 2011, addedAt: 1 }),
        ];
        const results = searchLocalLibrary({ songs: albumSongs, catalog: { entities: [], assignments: [] }, query: 'record', mode: 'album', sort: 'year' });
        expect(results.albums.map(album => album.name)).toEqual(['Record']);
        expect(results.albums[0].year).toBe(2011);
    });
});

describe('lyrics in the result list (M3-07)', () => {
    const withLyrics = (songId: string, text: string) => ({
        hitCount: 1,
        strongHitCount: 1,
        lines: [{ text, startTime: 12 }],
    });

    it('adds a song the metadata does not match, tagged with its lyric hit', () => {
        const songs = [makeSong({ id: 'a', title: 'Night Train' }), makeSong({ id: 'b', title: 'Another Day' })];
        const lyricsMatches = new Map([['b', withLyrics('b', 'riding the night train home')]]);
        const results = searchLocalLibrary({ songs, query: 'night train', lyricsMatches });
        const ids = results.tracks.map(track => track.song.id);
        // 元数据命中排在前面，只有歌词命中的那首在后面且带 lyricsHit。
        expect(ids).toEqual(['a', 'b']);
        expect(results.tracks[0].lyricsHit).toBeUndefined();
        expect(results.tracks[1].lyricsHit?.lines[0].text).toBe('riding the night train home');
        expect(results.matchedTotal).toBe(2);
    });

    it('attaches the hit to a song that also matched by metadata', () => {
        const songs = [makeSong({ id: 'a', title: 'Night Train' })];
        const results = searchLocalLibrary({
            songs,
            query: 'night train',
            lyricsMatches: new Map([['a', withLyrics('a', 'the night train')]]),
        });
        expect(results.tracks[0].lyricsHit?.hitCount).toBe(1);
    });

    it('ignores the lyric map outside the All and Tracks scopes', () => {
        const songs = [makeSong({ id: 'a', title: 'Night Train', albumName: 'Blue Hour' })];
        const lyricsMatches = new Map([['a', withLyrics('a', 'night train')]]);
        for (const mode of ['album', 'artist'] as const) {
            const results = searchLocalLibrary({ songs, query: 'night train', mode, lyricsMatches });
            expect(results.tracks).toEqual([]);
        }
        // 文件名那一档仍然出单曲，但按文件名命中，不带歌词命中。
        const byFileName = searchLocalLibrary({ songs, query: 'night train', mode: 'fileName', lyricsMatches });
        expect(byFileName.tracks).toHaveLength(1);
        expect(byFileName.tracks[0].lyricsHit).toBeUndefined();
    });

    it('changes nothing when no lyric map is given', () => {
        const songs = [makeSong({ id: 'a', title: 'Night Train' })];
        const results = searchLocalLibrary({ songs, query: 'night train' });
        expect(results.tracks).toHaveLength(1);
        expect(results.tracks[0].lyricsHit).toBeUndefined();
    });
});
