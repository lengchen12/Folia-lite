// @vitest-environment jsdom
import { beforeEach, describe, expect, it } from 'vitest';
import type { LocalPlaylist, LocalSong } from '../../../src/types';
import {
    buildLanRemotePlaylistSummaries,
    buildLanRemoteTrackRow,
    isWritableLanRemotePlaylist,
    LAN_REMOTE_PLAYLIST_SUMMARY_LIMIT,
    resolveLanRemotePlaylistSongs,
} from '../../../src/utils/lanRemoteLibrary';

// test/unit/utils/lanRemoteLibrary.test.ts
// Shared conversions for the LAN remote KTV bridge: playlist visibility/writability,
// summary caps, playlist membership resolution and search row projection.

const song = (id: string, patch: Partial<LocalSong> = {}): LocalSong => ({
    id,
    fileName: `${id}.mp3`,
    filePath: `Music/${id}.mp3`,
    title: `Title ${id}`,
    titleOrigin: 'import',
    importedMetadata: { title: `Title ${id}`, titleSource: 'embedded', artistNames: ['Artist'] },
    duration: 120000,
    fileSize: 1,
    mimeType: 'audio/mpeg',
    addedAt: 1,
    ...patch,
});

const playlist = (id: string, patch: Partial<LocalPlaylist> = {}): LocalPlaylist => ({
    id,
    name: id,
    songIds: [],
    createdAt: 1,
    updatedAt: 1,
    kind: 'manual',
    ...patch,
});

describe('lanRemoteLibrary', () => {
    beforeEach(() => {
        // buildLocalQueue resolves local covers through the preload bridge.
        (window as unknown as { electron?: unknown }).electron = {
            hasLocalCoverAsset: () => false,
        };
    });

    it('only marks non-hidden non-favorite playlists writable', () => {
        expect(isWritableLanRemotePlaylist(playlist('a'))).toBe(true);
        expect(isWritableLanRemotePlaylist(playlist('a', { kind: 'favorite' }))).toBe(false);
        expect(isWritableLanRemotePlaylist(playlist('a', { hidden: true }))).toBe(false);
        for (const stars of [1, 2, 3, 4]) {
            expect(isWritableLanRemotePlaylist(playlist('a', { builtinStars: stars }))).toBe(false);
        }
        expect(isWritableLanRemotePlaylist(playlist('a', { name: '\u2665\u2665\u2665' }))).toBe(false);
        expect(isWritableLanRemotePlaylist(playlist('a', { name: 'My Mix' }))).toBe(true);
    });

    it('omits hidden playlists and caps summaries at 100', () => {
        const playlists = [
            playlist('visible', { name: 'My Mix', songIds: ['s1', 's2'] }),
            playlist('hidden', { hidden: true }),
            playlist('favorite', { kind: 'favorite' }),
            ...Array.from({ length: 120 }, (_, index) => playlist(`p${index}`)),
        ];
        const summaries = buildLanRemotePlaylistSummaries(playlists);
        expect(summaries).toHaveLength(LAN_REMOTE_PLAYLIST_SUMMARY_LIMIT);
        expect(summaries[0]).toEqual({ id: 'visible', name: 'My Mix', trackCount: 2, writable: true });
        expect(summaries[1]).toEqual({ id: 'favorite', name: 'favorite', trackCount: 0, writable: false });
        expect(summaries.find(item => item.id === 'p0')?.writable).toBe(true);
        expect(summaries.some(item => item.id === 'hidden')).toBe(false);
    });

    it('marks built-in star shelves as non-writable in summaries', () => {
        const summaries = buildLanRemotePlaylistSummaries([
            playlist('stars', { builtinStars: 3 }),
            playlist('hearts', { name: '\u2665\u2665' }),
        ]);
        expect(summaries.map(item => item.writable)).toEqual([false, false]);
    });

    it('resolves playlist ids in order and skips unknown entries', () => {
        const songs = [song('s1'), song('s2'), song('s3')];
        const resolved = resolveLanRemotePlaylistSongs(
            playlist('pl', { songIds: ['s3', 'missing', 's1'] }),
            songs,
        );
        expect(resolved.map(item => item.id)).toEqual(['s3', 's1']);
    });

    it('projects a search track row from the unified queue track', () => {
        const row = buildLanRemoteTrackRow(song('s1'));
        expect(row).toMatchObject({
            songId: 's1',
            key: 'local:s1',
            title: 'Title s1',
            artist: 'Artist',
            durationMs: 120000,
        });
        expect(row.album).toBe('');
    });
});
