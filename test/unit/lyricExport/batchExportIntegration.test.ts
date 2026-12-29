import { describe, expect, it, vi } from 'vitest';
import type { LocalSong } from '@/types';

// test/unit/lyricExport/batchExportIntegration.test.ts
// Exercises the real collect -> adjust -> sidecar-plan chain with a local song whose id differs from
// its (numeric) playback offset key, so the two identities cannot silently collapse again.

vi.mock('@/services/db', () => ({
    getFromCache: vi.fn(async () => null),
    getLocalSong: vi.fn(async () => undefined),
    getLocalSongs: vi.fn(async () => []),
}));
vi.mock('@/utils/lyrics/LyricParserFactory', () => ({
    LyricParserFactory: {
        parse: vi.fn(async () => ({
            isWordByWord: false,
            lines: [{ startTime: 0, endTime: 1000, fullText: 'line from tags', words: [] }],
        })),
    },
}));

const { collectSelectedLyrics } = await import('@/services/lyricExport/collectSelectedLyrics');
const { buildSidecarExportPlan } = await import('@/services/lyricExport/batchSidecarExport');

const localSong = (): LocalSong => ({
    id: 'library-song-uuid',
    fileName: 'Track.flac',
    filePath: 'Music/Album/Track.flac',
    title: 'Track',
    titleOrigin: 'import',
    importedMetadata: { title: 'Track', titleSource: 'embedded', artistNames: ['Artist'] },
    duration: 1000,
    fileSize: 1,
    mimeType: 'audio/flac',
    addedAt: 0,
    hasEmbeddedLyrics: true,
    embeddedLyricsContent: '[00:00.00]line from tags',
});

describe('batch export pipeline with real local song identities', () => {
    it('collects adjusted entries and plans sidecar targets for the real local song', async () => {
        const song = localSong();
        const collected = await collectSelectedLyrics([song], 'embedded');
        expect(collected.skipped).toEqual([]);
        expect(collected.entries).toHaveLength(1);
        const entry = collected.entries[0];
        expect(entry.localSongId).toBe(song.id);
        expect(typeof entry.offsetKey).toBe('number');
        expect(entry.offsetKey).not.toBe(song.id);

        const plan = buildSidecarExportPlan(
            collected.entries,
            new Map([[song.id, song]]),
            ['lrc'],
            { includeTranslation: false, includeRomanization: false },
        );
        expect(plan.failures).toEqual([]);
        expect(plan.duplicates).toEqual([]);
        expect(plan.targets.map(target => [target.songId, target.relativePath])).toEqual([
            ['library-song-uuid', 'Album/Track.lrc'],
        ]);
    });
});
