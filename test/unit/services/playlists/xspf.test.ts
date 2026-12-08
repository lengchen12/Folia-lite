import { describe, expect, it } from 'vitest';
import type { LocalPlaylist, LocalSong } from '@/types';
import {
    decodeXmlText,
    encodeXmlText,
    fileUrlToPath,
    parseXspfPlaylist,
    pathToFileUrl,
    serializeLocalPlaylistToXspf,
} from '@/services/playlists/xspf';

// test/unit/services/playlists/xspf.test.ts
// M3-11: XSPF is read and written without a DOM. These cases cover what other players actually emit
// (namespaces, CDATA, entities, file: URLs) and the round trip through our own writer.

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

const playlistOf = (songIds: string[], name = 'Mix'): LocalPlaylist => ({
    id: 'playlist-1',
    name,
    songIds,
    createdAt: 1,
    updatedAt: 1,
    kind: 'manual',
});

describe('xspf', () => {
    it('reads the playlist title and each track, converting duration to seconds', () => {
        const parsed = parseXspfPlaylist([
            '<?xml version="1.0" encoding="UTF-8"?>',
            '<playlist version="1" xmlns="http://xspf.org/ns/0/">',
            '  <title>精选</title>',
            '  <trackList>',
            '    <track>',
            '      <location>file:///D:/Music/a%20b.flac</location>',
            '      <title>Second</title>',
            '      <creator>Someone</creator>',
            '      <album>Record</album>',
            '      <duration>215400</duration>',
            '    </track>',
            '  </trackList>',
            '</playlist>',
        ].join('\n'));

        expect(parsed.name).toBe('精选');
        expect(parsed.entries).toEqual([{
            path: 'D:/Music/a b.flac',
            durationSec: 215,
            artist: 'Someone',
            title: 'Second',
            fileSize: null,
        }]);
    });

    it('accepts namespace prefixes, CDATA and entities inside track fields', () => {
        const parsed = parseXspfPlaylist([
            '<xspf:playlist xmlns:xspf="http://xspf.org/ns/0/">',
            '  <xspf:title>R&amp;D</xspf:title>',
            '  <xspf:trackList>',
            '    <xspf:track>',
            '      <xspf:location><![CDATA[file:///E:/x/y.mp3]]></xspf:location>',
            '      <xspf:title><![CDATA[A < B & C]]></xspf:title>',
            '      <xspf:creator>Q &amp; A</xspf:creator>',
            '    </xspf:track>',
            '  </xspf:trackList>',
            '</xspf:playlist>',
        ].join('\n'));

        expect(parsed.name).toBe('R&D');
        expect(parsed.entries[0]).toMatchObject({
            path: 'E:/x/y.mp3',
            artist: 'Q & A',
            title: 'A < B & C',
            durationSec: null,
        });
    });

    it('falls back to artist - title when a track has no location, and keeps the file order', () => {
        const parsed = parseXspfPlaylist([
            '<playlist xmlns="http://xspf.org/ns/0/">',
            '<trackList>',
            '<track><creator>A</creator><title>One</title></track>',
            '<track><title>Two</title></track>',
            '<track><creator>B</creator></track>',
            '</trackList>',
            '</playlist>',
        ].join(''));

        expect(parsed.entries.map(entry => entry.path)).toEqual(['A - One', 'Two', 'B']);
    });

    it('does not mistake a track title for the playlist title', () => {
        const parsed = parseXspfPlaylist([
            '<playlist xmlns="http://xspf.org/ns/0/">',
            '<trackList><track><title>Track Only</title></track></trackList>',
            '</playlist>',
        ].join(''));

        expect(parsed.name).toBe('');
    });

    it('converts file URLs in both directions and leaves plain paths alone', () => {
        expect(fileUrlToPath('file:///D:/Music/a%20b.flac')).toBe('D:/Music/a b.flac');
        expect(fileUrlToPath('file://server/share/x.mp3')).toBe('//server/share/x.mp3');
        expect(fileUrlToPath('D:\\Music\\a.flac')).toBe('D:\\Music\\a.flac');
        expect(fileUrlToPath('file:///D:/bad%zz')).toBe('D:/bad%zz');

        expect(pathToFileUrl('D:\\Music\\a b.flac')).toBe('file:///D:/Music/a%20b.flac');
        expect(pathToFileUrl('D:\\Music\\a#b.flac')).toBe('file:///D:/Music/a%23b.flac');
        expect(pathToFileUrl('\\\\server\\share\\x.mp3')).toBe('file://server/share/x.mp3');
        expect(pathToFileUrl('/home/x/a.flac')).toBe('file:///home/x/a.flac');
    });

    it('round-trips its own output: name, artists, album, seconds and the fileSize meta', () => {
        const first = createSong('one', 'D:/Music/a b.flac', {
            title: 'A & B',
            fileSize: 1234,
            importedMetadata: { title: 'A & B', titleSource: 'embedded', artistNames: ['X', 'Y'], albumName: 'R&D <deluxe>' },
        });
        const second = createSong('two', 'D:/Music/c.mp3', { title: 'C' });

        const text = serializeLocalPlaylistToXspf(playlistOf(['one', 'two'], 'Mix & Match'), [first, second]);
        const parsed = parseXspfPlaylist(text);

        expect(parsed.name).toBe('Mix & Match');
        expect(parsed.entries).toHaveLength(2);
        expect(parsed.entries[0]).toMatchObject({
            path: 'D:/Music/a b.flac',
            artist: 'X, Y',
            title: 'A & B',
            durationSec: 215,
            fileSize: 1234,
        });
        expect(parsed.entries[1]).toMatchObject({ path: 'D:/Music/c.mp3', artist: 'Artist', title: 'C' });
    });

    it('skips song ids the library no longer has, and writes an empty track list without complaint', () => {
        const text = serializeLocalPlaylistToXspf(playlistOf(['gone']), []);
        const parsed = parseXspfPlaylist(text);

        expect(parsed.name).toBe('Mix');
        expect(parsed.entries).toEqual([]);
    });

    it('decodes the five entities and numeric references, and leaves unknown ones as written', () => {
        expect(decodeXmlText('&amp;&lt;&gt;&quot;&apos;')).toBe('&<>"\'');
        expect(decodeXmlText('&#65;&#x42;')).toBe('AB');
        expect(decodeXmlText('&nbsp;')).toBe('&nbsp;');
        expect(encodeXmlText('&<>"\'')).toBe('&amp;&lt;&gt;&quot;&apos;');
    });
});
