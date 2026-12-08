import { describe, expect, it } from 'vitest';
import type { LocalSong } from '@/types';
import { buildPlaylistMatchIndex, matchPlaylistEntries, type PlaylistMatchEntry } from '@/services/playlists/playlistMatching';

// test/unit/services/playlistMatching.test.ts
// Covers the five matching layers of the M3-09 import engine, their priority, ambiguity handling,
// the fingerprint tolerance window, and the cost of indexing a 10k library.

const createSong = (id: string, patch: Partial<LocalSong> = {}): LocalSong => {
    const filePath = patch.filePath ?? `C:\\Music\\Library\\Album\\${id}.flac`;
    const title = patch.title ?? id;
    return {
        id,
        fileName: filePath.split(/[\\/]/).pop() || `${id}.flac`,
        filePath,
        duration: 215000,
        fileSize: 12345,
        mimeType: 'audio/flac',
        addedAt: 1,
        title,
        titleOrigin: 'import',
        importedMetadata: {
            title,
            titleSource: 'embedded',
            artistNames: ['Artist'],
        },
        ...patch,
    };
};

const entry = (patch: Partial<PlaylistMatchEntry> & { path: string }): PlaylistMatchEntry => ({
    durationSec: null,
    artist: null,
    title: null,
    ...patch,
});

describe('playlistMatching', () => {
    it('matches by full path and by an exported root-relative path', () => {
        const song = createSong('song-1', {
            filePath: 'C:\\Music\\Library\\Album\\01 Song.flac',
            title: '01 Song',
            importedMetadata: { title: '01 Song', titleSource: 'embedded', artistNames: ['Artist'] },
        });
        const index = buildPlaylistMatchIndex([song]);

        expect(matchPlaylistEntries([entry({ path: 'C:\\Music\\Library\\Album\\01 Song.flac', artist: 'Artist', title: '01 Song' })], index)).toEqual([
            { status: 'matched', songId: 'song-1', kind: 'path' },
        ]);
        expect(matchPlaylistEntries([entry({ path: 'Album/01 Song.flac' })], index)).toEqual([
            { status: 'matched', songId: 'song-1', kind: 'path' },
        ]);
    });

    it('matches by metadata, ignoring artist order and separators', () => {
        const song = createSong('song-1', {
            title: 'Evening',
            filePath: 'C:\\Music\\Library\\Other\\renamed.flac',
            importedMetadata: { title: 'Evening', titleSource: 'embedded', artistNames: ['A', 'B'] },
        });
        const index = buildPlaylistMatchIndex([song]);

        expect(matchPlaylistEntries([entry({ path: 'D:\\Old\\gone.mp3', artist: 'B, A', title: 'Evening' })], index)).toEqual([
            { status: 'matched', songId: 'song-1', kind: 'metadata' },
        ]);
    });

    it('prefers the path layer over metadata and metadata over fingerprint', () => {
        const byPath = createSong('by-path', {
            filePath: 'C:\\Music\\Library\\Album\\Track.flac',
            title: 'Track',
        });
        const byMetadata = createSong('by-metadata', {
            filePath: 'C:\\Music\\Library\\Album\\Elsewhere.flac',
            title: 'Track',
        });
        const byFingerprint = createSong('by-fingerprint', {
            filePath: 'C:\\Music\\Library\\Album\\Fingerprint.flac',
            title: 'Unrelated',
            duration: 215000,
            fileSize: 777,
            importedMetadata: { title: 'Unrelated', titleSource: 'embedded', artistNames: ['Artist'] },
        });

        const pathFirst = buildPlaylistMatchIndex([byFingerprint, byMetadata, byPath]);
        expect(matchPlaylistEntries([entry({
            path: 'C:\\Music\\Library\\Album\\Track.flac',
            artist: 'Artist',
            title: 'Track',
        })], pathFirst)).toEqual([{ status: 'matched', songId: 'by-path', kind: 'path' }]);

        const metadataFirst = buildPlaylistMatchIndex([byFingerprint, byMetadata]);
        expect(matchPlaylistEntries([entry({
            path: 'D:\\Old\\gone.mp3',
            artist: 'Artist',
            title: 'Track',
        })], metadataFirst)).toEqual([{ status: 'matched', songId: 'by-metadata', kind: 'metadata' }]);
    });

    it('reports same-layer ties as ambiguous instead of picking one', () => {
        const short = createSong('version-short', {
            fileName: 'track.flac',
            filePath: 'C:\\Music\\Library\\Singles\\track.flac',
            title: 'Same',
            duration: 215000,
        });
        const long = createSong('version-long', {
            fileName: 'track.flac',
            filePath: 'C:\\Music\\Library\\Albums\\track.flac',
            title: 'Same',
            duration: 245000,
        });
        const index = buildPlaylistMatchIndex([short, long]);

        const [byMetadata] = matchPlaylistEntries([entry({ path: 'D:\\Old\\gone.mp3', artist: 'Artist', title: 'Same' })], index);
        expect(byMetadata.status).toBe('ambiguous');
        if (byMetadata.status !== 'ambiguous') return;
        expect(byMetadata.candidates).toHaveLength(2);
        expect(byMetadata.candidates.map(candidate => candidate.kind)).toEqual(['metadata', 'metadata']);

        const [byPath] = matchPlaylistEntries([entry({ path: 'track.flac' })], index);
        expect(byPath.status).toBe('ambiguous');
        if (byPath.status !== 'ambiguous') return;
        expect(byPath.candidates).toHaveLength(2);
        expect(byPath.candidates.map(candidate => candidate.kind)).toEqual(['path', 'path']);
    });

    it('uses the fingerprint layer inside the 200 ms tolerance and not outside it', () => {
        const song = createSong('song-1', {
            filePath: 'C:\\Music\\Library\\Album\\a.flac',
            title: 'Fingerprint',
            duration: 215000,
            fileSize: 555,
            importedMetadata: { title: 'Fingerprint', titleSource: 'embedded', artistNames: ['Artist'] },
        });
        const index = buildPlaylistMatchIndex([song]);

        expect(matchPlaylistEntries([entry({
            path: 'D:\\Old\\unknown.mp3',
            durationSec: 215.199,
            fileSize: 555,
            artist: 'Nobody',
            title: 'Nothing',
        })], index)).toEqual([{ status: 'matched', songId: 'song-1', kind: 'fingerprint' }]);

        expect(matchPlaylistEntries([entry({
            path: 'D:\\Old\\unknown.mp3',
            durationSec: 215.201,
            fileSize: 555,
            artist: 'Nobody',
            title: 'Nothing',
        })], index)).toEqual([{ status: 'unmatched' }]);
    });

    it('offers a near artist as a fuzzy-single candidate and never auto-matches it', () => {
        const song = createSong('song-1', {
            filePath: 'C:\\Music\\Library\\The White Album\\Yesterday.flac',
            title: 'Yesterday',
            importedMetadata: { title: 'Yesterday', titleSource: 'embedded', artistNames: ['Beatles'] },
        });
        const index = buildPlaylistMatchIndex([song]);

        const [result] = matchPlaylistEntries([entry({ path: 'D:\\Old\\gone.mp3', artist: 'The Beatles', title: 'Yesterday' })], index);
        expect(result).toEqual({
            status: 'ambiguous',
            candidates: [{ songId: 'song-1', kind: 'fuzzy-single', score: 0.9 }],
        });
    });

    it('offers a fuzzy-both candidate when both sides are close', () => {
        const song = createSong('song-1', {
            filePath: 'C:\\Music\\Library\\The White Album\\Yesterday.flac',
            title: 'Yesterday',
            importedMetadata: { title: 'Yesterday', titleSource: 'embedded', artistNames: ['Beatles'] },
        });
        const index = buildPlaylistMatchIndex([song]);

        const [result] = matchPlaylistEntries([entry({ path: 'D:\\Old\\gone.mp3', artist: 'The Beatles', title: 'Yesterdy' })], index);
        expect(result.status).toBe('ambiguous');
        if (result.status !== 'ambiguous') return;
        expect(result.candidates).toHaveLength(1);
        expect(result.candidates[0].kind).toBe('fuzzy-both');
        expect(result.candidates[0].score).toBeGreaterThan(0);
        expect(result.candidates[0].score).toBeLessThan(0.6);
    });

    it('never matches an unparsable path, an empty index, or an empty entry list', () => {
        const song = createSong('song-1', { title: 'Song' });
        const index = buildPlaylistMatchIndex([song]);

        expect(matchPlaylistEntries([entry({ path: 'https://example.com/song.mp3', artist: 'Artist', title: 'Song' })], index)).toEqual([
            { status: 'unmatched' },
        ]);
        expect(matchPlaylistEntries([entry({ path: 'C:\\Music\\Song.flac', artist: 'Artist', title: 'Song' })], buildPlaylistMatchIndex([]))).toEqual([
            { status: 'unmatched' },
        ]);
        expect(matchPlaylistEntries([], index)).toEqual([]);
    });

    it('indexes 10k songs and matches 1k entries within the smoke budget', () => {
        const songs: LocalSong[] = Array.from({ length: 10000 }, (_, index) => createSong(`song-${index}`, {
            fileName: `Track ${index}.flac`,
            filePath: `C:\\Music\\Library\\Album-${index % 100}\\Track ${index}.flac`,
            title: `Song ${index}`,
            duration: 180000 + (index % 60) * 1000,
            fileSize: 100000 + index,
            importedMetadata: {
                title: `Song ${index}`,
                titleSource: 'embedded',
                artistNames: [`Artist ${index % 50}`],
            },
        }));

        const entries: PlaylistMatchEntry[] = [];
        for (let index = 0; index < 500; index += 1) {
            entries.push(entry({
                path: `C:\\Music\\Library\\Album-${index % 100}\\Track ${index * 10}.flac`,
                durationSec: 180 + (index % 60),
                artist: `Artist ${(index * 10) % 50}`,
                title: `Song ${index * 10}`,
            }));
        }
        for (let index = 0; index < 200; index += 1) {
            entries.push(entry({ path: `Album-${index}\\Track ${index * 7}.flac` }));
        }
        for (let index = 0; index < 150; index += 1) {
            entries.push(entry({
                path: `D:\\Old\\lost ${index}.mp3`,
                artist: `Artist ${index % 50}`,
                title: `Song ${index * 13}`,
            }));
        }
        for (let index = 0; index < 100; index += 1) {
            entries.push(entry({ path: `D:\\Old\\nothing ${index}.mp3`, artist: 'Nobody', title: `Missing ${index}` }));
        }
        for (let index = 0; index < 50; index += 1) {
            entries.push(entry({ path: `D:\\Old\\fuzzy ${index}.mp3`, artist: 'The Nobody', title: `Song ${index * 3}` }));
        }

        const startedAt = performance.now();
        const index = buildPlaylistMatchIndex(songs);
        const results = matchPlaylistEntries(entries, index);
        const elapsedMs = performance.now() - startedAt;

        expect(results).toHaveLength(1000);
        // 500 + 200 path hits (500 full-path, 200 root-relative/file-name), 6 metadata hits, rest unmatched.
        expect(results.filter(result => result.status === 'matched')).toHaveLength(706);
        expect(elapsedMs).toBeLessThan(3000);
        console.info('[playlistMatching] 10k songs + 1k entries:', `${elapsedMs.toFixed(1)} ms`);
    });
});
