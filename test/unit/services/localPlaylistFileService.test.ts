import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { LocalPlaylist, LocalSong } from '@/types';
import { createLocalPlaylist } from '@/services/localPlaylistService';
import {
    importLocalPlaylistFile,
    matchM3uPathsToLocalSongs,
    normalizeM3uPath,
    parseM3uPlaylist,
    serializeLocalPlaylistToM3u8,
} from '@/services/localPlaylistFileService';

// test/unit/services/localPlaylistFileService.test.ts
// Covers portable M3U parsing, path matching, import reporting, and relative-path export.

vi.mock('@/services/localPlaylistService', () => ({
    createLocalPlaylist: vi.fn(),
}));

const createSong = (id: string, filePath: string, patch: Partial<LocalSong> = {}): LocalSong => ({
    id,
    fileName: filePath.split('/').pop() || 'song.mp3',
    filePath,
    duration: 215000,
    fileSize: 100,
    mimeType: 'audio/mpeg',
    addedAt: 1,
    title: patch.title || id,
    titleOrigin: 'import',
    importedMetadata: {
        title: patch.title || id,
        titleSource: 'filename',
        artistNames: ['Artist'],
    },
    folderName: filePath.split('/').slice(0, -1).join('/'),
    ...patch,
});

describe('localPlaylistFileService', () => {
    beforeEach(() => {
        vi.mocked(createLocalPlaylist).mockReset();
    });

    it('parses playlist metadata and keeps the EXTINF metadata of each media path', () => {
        expect(parseM3uPlaylist('\uFEFF#EXTM3U\r\n#PLAYLIST:精选\r\n#EXTINF:1,A - B\r\nAlbum\\Song.mp3\r\n')).toEqual({
            name: '精选',
            entries: [{ path: 'Album\\Song.mp3', durationSec: 1, artist: 'A', title: 'B' }],
        });
    });

    it('reads EXTINF seconds and splits artist/title only at the first separator', () => {
        const parsed = parseM3uPlaylist([
            '#EXTM3U',
            '#EXTINF:245,Artist - Title, With Comma',
            'a.mp3',
            '#EXTINF:-1,Artist - Title - With Dashes',
            'b.mp3',
            '#EXTINF:abc,No Seconds',
            'c.mp3',
            'd.mp3',
        ].join('\r\n'));

        expect(parsed.name).toBe('');
        expect(parsed.entries).toEqual([
            { path: 'a.mp3', durationSec: 245, artist: 'Artist', title: 'Title, With Comma' },
            { path: 'b.mp3', durationSec: null, artist: 'Artist', title: 'Title - With Dashes' },
            { path: 'c.mp3', durationSec: null, artist: null, title: 'No Seconds' },
            { path: 'd.mp3', durationSec: null, artist: null, title: null },
        ]);
    });

    it('ignores comments and blank lines, and lets the last EXTINF before a path win', () => {
        const parsed = parseM3uPlaylist('\uFEFF#EXTM3U\r\n\r\n# a note\r\n#EXTINF:12,Artist - Title\r\n\r\n#EXTINF:30,Orphan - Title\r\nSong.mp3\r\n');

        expect(parsed.entries).toEqual([{ path: 'Song.mp3', durationSec: 30, artist: 'Orphan', title: 'Title' }]);
    });

    it('normalizes Windows and file URL paths', () => {
        expect(normalizeM3uPath('D:\\Music\\Album\\Song.mp3')).toBe('Music/Album/Song.mp3');
        expect(normalizeM3uPath('file:///D:/Music/Album/Song%201.mp3')).toBe('Music/Album/Song 1.mp3');
        expect(normalizeM3uPath('https://example.com/song.mp3')).toBeNull();
    });

    it('matches root-relative and absolute suffix paths without guessing ambiguous tracks', () => {
        const songs = [
            createSong('one', 'Library/Album/Song.mp3'),
            createSong('two', 'Other/Album/Song.mp3'),
            createSong('three', 'Library/Album/Unique.mp3'),
        ];
        const result = matchM3uPathsToLocalSongs([
            'Library/Album/Song.mp3',
            'D:\\Music\\Library\\Album\\Unique.mp3',
            'Album/Song.mp3',
            'Missing.mp3',
        ], songs);

        expect(result.matchedSongIds).toEqual(['one', 'three']);
        expect(result.ambiguousPaths).toEqual(['Album/Song.mp3']);
        expect(result.unmatchedPaths).toEqual(['Missing.mp3']);
    });

    it('matches a filename-only entry only when it has one candidate', () => {
        const result = matchM3uPathsToLocalSongs([
            'Unique.mp3',
            'Song.mp3',
        ], [
            createSong('one', 'Library/Album/Song.mp3'),
            createSong('two', 'Other/Album/Song.mp3'),
            createSong('three', 'Library/Album/Unique.mp3'),
        ]);

        expect(result.matchedSongIds).toEqual(['three']);
        expect(result.ambiguousPaths).toEqual(['Song.mp3']);
    });

    it('imports matched tracks in playlist order and reports skipped paths', async () => {
        const songs = [
            createSong('one', 'Library/A.mp3'),
            createSong('two', 'Library/B.mp3'),
        ];
        const created: LocalPlaylist = {
            id: 'playlist',
            name: 'Road Trip',
            songIds: ['two', 'one'],
            createdAt: 1,
            updatedAt: 1,
            kind: 'manual',
        };
        vi.mocked(createLocalPlaylist).mockResolvedValue(created);

        const result = await importLocalPlaylistFile(
            new File(['#EXTM3U\n#PLAYLIST:Road Trip\nB.mp3\nMissing.mp3\nA.mp3\n'], 'fallback.m3u8'),
            songs,
        );

        expect(createLocalPlaylist).toHaveBeenCalledWith(
            'Road Trip',
            [songs[1], songs[0]],
            [expect.objectContaining({ path: 'Missing.mp3', durationSec: null, artist: null, title: null })],
        );
        expect(result.playlist).toBe(created);
        expect(result.unmatchedPaths).toEqual(['Missing.mp3']);
        expect(result.matched).toBe(2);
        expect(result.unmatched).toBe(1);
        expect(result.candidates).toEqual([]);
        expect(result.duplicates).toBe(0);
        expect(result.unresolved).toHaveLength(1);
    });

    it('reports the four groups and keeps both unmatched and candidate rows unresolved (M3-09)', async () => {
        const songs = [
            createSong('one', 'Library/Album/One.mp3', { title: 'One' }),
            createSong('twin-a', 'Library/Album/Twin.mp3', { title: 'Twin' }),
            createSong('twin-b', 'Other/Album/Twin.mp3', { title: 'Twin' }),
        ];
        const created: LocalPlaylist = {
            id: 'playlist',
            name: 'Report',
            songIds: ['one'],
            createdAt: 1,
            updatedAt: 1,
            kind: 'manual',
        };
        vi.mocked(createLocalPlaylist).mockResolvedValue(created);

        const result = await importLocalPlaylistFile(
            new File([
                '#EXTM3U\n#PLAYLIST:Report\nOne.mp3\n'
                + '#EXTINF:200,Artist - Twin\nNowhere/Track.mp3\n'
                + 'Nowhere/Missing.mp3\n'
                + 'One.mp3\n',
            ], 'report.m3u8'),
            songs,
        );

        expect(result.matchedSongIds).toEqual(['one']);
        expect(result.matched).toBe(1);
        expect(result.duplicates).toBe(1);
        expect(result.candidates).toHaveLength(1);
        expect(result.candidates[0]?.map(candidate => candidate.songId).sort()).toEqual(['twin-a', 'twin-b']);
        expect(result.candidates[0]?.every(candidate => candidate.kind === 'metadata')).toBe(true);
        expect(result.unmatched).toBe(1);
        // The invariant the report panel relies on: one row per thing the user still has to see.
        expect(result.unresolved).toHaveLength(result.unmatched + result.candidates.length);
        expect(result.unresolved.map(entry => entry.path)).toEqual(['Nowhere/Track.mp3', 'Nowhere/Missing.mp3']);
        expect(result.unresolved[0]?.candidates).toEqual(['twin-a', 'twin-b']);
        expect(result.unresolved[0]).toMatchObject({ durationSec: 200, artist: 'Artist', title: 'Twin' });
        expect(result.unresolved[1]?.candidates).toBeUndefined();
        expect(vi.mocked(createLocalPlaylist).mock.calls[0]?.[2]).toHaveLength(2);
    });

    it('creates a playlist that only holds unresolved rows', async () => {
        const created: LocalPlaylist = {
            id: 'playlist',
            name: 'Ghosts',
            songIds: [],
            createdAt: 1,
            updatedAt: 1,
            kind: 'manual',
        };
        vi.mocked(createLocalPlaylist).mockResolvedValue(created);

        const result = await importLocalPlaylistFile(
            new File(['#EXTM3U\n#PLAYLIST:Ghosts\nMissing.mp3\n'], 'ghosts.m3u8'),
            [],
        );

        expect(createLocalPlaylist).toHaveBeenCalledWith('Ghosts', [], [expect.objectContaining({ path: 'Missing.mp3' })]);
        expect(result.playlist).toBe(created);
        expect(result.matched).toBe(0);
        expect(result.unmatched).toBe(1);
    });

    it('does not create a playlist for a file with no entries at all', async () => {
        const result = await importLocalPlaylistFile(new File(['#EXTM3U\n#PLAYLIST:Empty\n'], 'empty.m3u8'), []);

        expect(result.playlist).toBeNull();
        expect(createLocalPlaylist).not.toHaveBeenCalled();
        expect(result.unresolved).toEqual([]);
    });

    it('imports a realistic M3U end to end and prints the record', async () => {
        const songs = Array.from({ length: 40 }, (_, index) => createSong(
            `song-${index}`,
            `Library/Album/${String(index + 1).padStart(2, '0')}.mp3`,
            { title: `Track ${index + 1}` },
        ));
        songs.push(createSong('twin-a', 'Library/Album/Twin.mp3', { title: 'Twin' }));
        songs.push(createSong('twin-b', 'Archive/Twin.mp3', { title: 'Twin' }));
        const lines = ['#EXTM3U', '#PLAYLIST:Road Trip'];
        for (let index = 0; index < 30; index += 1) {
            lines.push(`#EXTINF:215,Artist - Track ${index + 1}`, `D:\\Music\\Library\\Album\\${String(index + 1).padStart(2, '0')}.mp3`);
        }
        lines.push('#EXTINF:200,Artist - Twin', 'Nowhere/Twin.mp3');
        lines.push('Nowhere/Missing A.flac', 'Nowhere/Missing B.flac');
        lines.push('D:\\Music\\Library\\Album\\01.mp3');
        const created: LocalPlaylist = { id: 'e2e', name: 'Road Trip', songIds: [], createdAt: 1, updatedAt: 1, kind: 'manual' };
        vi.mocked(createLocalPlaylist).mockResolvedValue(created);
        const startedAt = performance.now();

        const result = await importLocalPlaylistFile(
            new File([lines.join('\r\n') + '\r\n'], 'road-trip.m3u8'),
            songs,
        );

        const elapsedMs = Math.round((performance.now() - startedAt) * 10) / 10;
        console.log(`[M3U e2e] entries=${result.matched + result.duplicates + result.unmatched + result.candidates.length} matched=${result.matched} duplicates=${result.duplicates} candidates=${result.candidates.length} unmatched=${result.unmatched} unresolved=${result.unresolved.length} elapsed=${elapsedMs}ms`);
        expect(result.matched).toBe(30);
        expect(result.duplicates).toBe(1);
        expect(result.candidates).toHaveLength(1);
        expect(result.unmatched).toBe(2);
        expect(result.unresolved).toHaveLength(3);
    });

    it('exports paths relative to a shared imported root', () => {
        const songs = [
            createSong('one', 'Library/Album/01.mp3', { title: 'First' }),
            createSong('two', 'Library/Album/02.mp3', { title: 'Second' }),
        ];
        const playlist: LocalPlaylist = {
            id: 'playlist',
            name: '精选',
            songIds: ['two', 'one'],
            createdAt: 1,
            updatedAt: 1,
            kind: 'manual',
        };

        const output = serializeLocalPlaylistToM3u8(playlist, songs);

        expect(output).toContain('#PLAYLIST:精选\r\n');
        expect(output).toContain('#EXTINF:215,Artist - Second\r\nAlbum/02.mp3\r\n');
        expect(output.indexOf('Album/02.mp3')).toBeLessThan(output.indexOf('Album/01.mp3'));
        expect(output).not.toContain('Library/Album');
    });

    it('keeps imported root names when a playlist spans multiple roots', () => {
        const songs = [
            createSong('one', 'LibraryA/Album/01.mp3'),
            createSong('two', 'LibraryB/Album/02.mp3'),
        ];
        const playlist: LocalPlaylist = {
            id: 'playlist',
            name: 'Mixed roots',
            songIds: ['one', 'two'],
            createdAt: 1,
            updatedAt: 1,
            kind: 'manual',
        };

        const output = serializeLocalPlaylistToM3u8(playlist, songs);

        expect(output).toContain('LibraryA/Album/01.mp3');
        expect(output).toContain('LibraryB/Album/02.mp3');
    });

    it('keeps drive-letter absolute paths as written when exporting', () => {
        const songs = [
            createSong('one', 'C:\\Music\\Album\\01.mp3', { title: 'First' }),
            createSong('two', 'C:\\Music\\Album\\02.mp3', { title: 'Second' }),
        ];
        const playlist: LocalPlaylist = {
            id: 'playlist',
            name: 'Absolute',
            songIds: ['one', 'two'],
            createdAt: 1,
            updatedAt: 1,
            kind: 'manual',
        };

        const output = serializeLocalPlaylistToM3u8(playlist, songs);

        expect(output).toContain('#EXTINF:215,Artist - First\r\nC:\\Music\\Album\\01.mp3\r\n');
        expect(output).toContain('#EXTINF:215,Artist - Second\r\nC:\\Music\\Album\\02.mp3\r\n');
    });

    it('falls back to GBK when the playlist is not valid UTF-8', async () => {
        const created: LocalPlaylist = {
            id: 'playlist',
            name: 'legacy',
            songIds: ['gbk'],
            createdAt: 1,
            updatedAt: 1,
            kind: 'manual',
        };
        vi.mocked(createLocalPlaylist).mockResolvedValue(created);
        const header = new TextEncoder().encode('#EXTM3U\r\n');
        const gbkLine = new Uint8Array([
            0x43, 0x3a, 0x5c, // C:\
            0xd2, 0xf4, 0xc0, 0xd6, // 音乐
            0x5c,
            0xb8, 0xe8, // 歌
            0x2e, 0x6d, 0x70, 0x33, // .mp3
            0x0d, 0x0a,
        ]);
        const song = createSong('gbk', 'C:\\音乐\\歌.mp3');

        const result = await importLocalPlaylistFile(
            new File([new Uint8Array([...header, ...gbkLine])], 'legacy.m3u8'),
            [song],
        );

        expect(result.matchedSongIds).toEqual(['gbk']);
        expect(createLocalPlaylist).toHaveBeenCalledWith('legacy', [song]);
    });

    it('imports an XSPF playlist through the same matcher, tags and unresolved rows included', async () => {
        const song = createSong('xspf', 'D:/Music/one.flac', { title: 'One' });
        const created: LocalPlaylist = {
            id: 'playlist-xspf',
            name: 'VLC Mix',
            songIds: ['xspf'],
            createdAt: 1,
            updatedAt: 1,
            kind: 'manual',
        };
        vi.mocked(createLocalPlaylist).mockResolvedValue(created);

        const result = await importLocalPlaylistFile(
            new File([[
                '<?xml version="1.0" encoding="UTF-8"?>',
                '<playlist version="1" xmlns="http://xspf.org/ns/0/">',
                '<title>VLC Mix</title>',
                '<trackList>',
                '<track><location>file:///D:/Music/one.flac</location><title>One</title><creator>Artist</creator></track>',
                '<track><location>file:///D:/Music/missing.flac</location><title>Gone</title></track>',
                '</trackList>',
                '</playlist>',
            ].join('\n')], 'vlc.xspf'),
            [song],
        );

        expect(createLocalPlaylist).toHaveBeenCalledWith(
            'VLC Mix',
            [song],
            [expect.objectContaining({ path: 'D:/Music/missing.flac', title: 'Gone' })],
        );
        expect(result.matched).toBe(1);
        expect(result.unmatched).toBe(1);
        expect(result.playlist).toBe(created);
    });
});
