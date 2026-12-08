import { describe, expect, it } from 'vitest';
import {
    buildPlaylistImportReport,
    describePlaylistUnresolvedEntry,
} from '@/services/playlists/playlistImportReport';
import type { LocalPlaylistImportResult } from '@/services/localPlaylistFileService';
import type { LocalSong } from '@/types';

// test/unit/services/playlists/playlistImportReport.test.ts
// The panel is drawn from this pure transform, so the four counts, the row labels and the
// "rows === unmatched + candidate groups" invariant are pinned here rather than through the DOM.

const createSong = (id: string, title: string, artists: string[]): LocalSong => ({
    id,
    title,
    importedMetadata: {
        title,
        titleSource: 'embedded',
        artistNames: artists,
    },
} as unknown as LocalSong);

describe('describePlaylistUnresolvedEntry', () => {
    it('joins artist and title, then appends the file name', () => {
        expect(describePlaylistUnresolvedEntry({ path: 'Nowhere/Track.mp3', artist: 'Artist', title: 'Twin' }))
            .toBe('Artist - Twin · Track.mp3');
    });

    it('falls back to whichever half exists', () => {
        expect(describePlaylistUnresolvedEntry({ path: 'Nowhere/Track.mp3', artist: null, title: 'Twin' }))
            .toBe('Twin · Track.mp3');
        expect(describePlaylistUnresolvedEntry({ path: 'Nowhere/Track.mp3', artist: 'Artist', title: null }))
            .toBe('Artist · Track.mp3');
    });

    it('falls back to the file name when both halves are missing, even for Windows paths', () => {
        expect(describePlaylistUnresolvedEntry({ path: 'C:\\Music\\Missing.flac', artist: null, title: null }))
            .toBe('Missing.flac');
    });
});

describe('buildPlaylistImportReport', () => {
    const result: LocalPlaylistImportResult = {
        playlist: {
            id: 'playlist-1',
            name: 'Road Trip',
            songIds: ['one'],
            createdAt: 1,
            updatedAt: 1,
            kind: 'manual',
        },
        matchedSongIds: ['one'],
        unmatchedPaths: ['Nowhere/Missing.mp3'],
        ambiguousPaths: ['Nowhere/Track.mp3'],
        matched: 30,
        candidates: [[
            { songId: 'twin-a', kind: 'metadata', score: 0.9 },
            { songId: 'twin-b', kind: 'metadata', score: 0.9 },
        ]],
        unmatched: 1,
        duplicates: 3,
        unresolved: [
            {
                path: 'Nowhere/Track.mp3',
                durationSec: 200,
                artist: 'Artist',
                title: 'Twin',
                addedAt: 1,
                candidates: ['twin-a', 'twin-b'],
            },
            {
                path: 'Nowhere/Missing.mp3',
                durationSec: null,
                artist: null,
                title: null,
                addedAt: 2,
            },
        ],
    };
    const songs = [createSong('one', 'One', ['Artist']), createSong('twin-a', 'Twin', ['Artist A']), createSong('twin-b', 'Twin', ['Artist B'])];

    it('carries the four counts and the playlist identity', () => {
        const report = buildPlaylistImportReport(result, songs);

        expect(report).toMatchObject({
            playlistId: 'playlist-1',
            playlistName: 'Road Trip',
            matched: 30,
            candidates: 1,
            unmatched: 1,
            duplicates: 3,
        });
    });

    it('keeps one row per unresolved entry and one candidate label per song', () => {
        const report = buildPlaylistImportReport(result, songs);

        expect(report.rows).toHaveLength(2);
        expect(report.rows[0]).toEqual({
            path: 'Nowhere/Track.mp3',
            label: 'Artist - Twin · Track.mp3',
            candidates: [
                { songId: 'twin-a', kind: 'metadata', label: 'Twin · Artist A' },
                { songId: 'twin-b', kind: 'metadata', label: 'Twin · Artist B' },
            ],
        });
        expect(report.rows[1]).toEqual({ path: 'Nowhere/Missing.mp3', label: 'Missing.mp3', candidates: [] });
    });

    it('keeps the invariant the panel is built on: rows === unmatched + candidate groups', () => {
        const report = buildPlaylistImportReport(result, songs);

        expect(report.rows).toHaveLength(report.unmatched + report.candidates);
    });

    it('drops a candidate whose song left the library instead of drawing an empty button', () => {
        const report = buildPlaylistImportReport(result, [createSong('twin-b', 'Twin', ['Artist B'])]);

        expect(report.rows[0]?.candidates.map(candidate => candidate.songId)).toEqual(['twin-b']);
        expect(report.rows[0]?.candidates[0]?.label).toBe('Twin · Artist B');
    });

    it('survives a null playlist and a library whose artist list is empty', () => {
        const report = buildPlaylistImportReport(
            { ...result, playlist: null, candidates: [[{ songId: 'twin-a', kind: 'fuzzy-single', score: 0.8 }]] },
            [createSong('twin-a', 'Twin', [])],
        );

        expect(report.playlistId).toBeNull();
        expect(report.playlistName).toBe('');
        expect(report.rows[0]?.candidates[0]?.label).toBe('Twin');
    });
});
