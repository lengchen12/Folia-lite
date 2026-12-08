import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { LyricsDraft } from '../../../src/services/lyrics/lyricsDraftModel';

// The workspace pages were showing the library copy even after a draft was generated, so a freshly
// written word timing was invisible: the page promised "this is the draft you just made" and showed
// the old line-level lyrics. These cases pin the order down: a pending draft wins, the library is
// only the fallback.

const getLyricsDraft = vi.fn();
const getLocalSong = vi.fn();
const resolveLocalSongLyrics = vi.fn();

vi.mock('../../../src/services/lyrics/lyricsDraft', () => ({
    getLyricsDraft: (...args: unknown[]) => getLyricsDraft(...args),
    deleteLyricsDraft: vi.fn(),
    readAllLyricsDrafts: vi.fn(async () => []),
    saveLyricsDraft: vi.fn(),
}));

vi.mock('../../../src/services/db', () => ({
    getLocalSong: (...args: unknown[]) => getLocalSong(...args),
    saveLocalSong: vi.fn(),
    getFromCache: vi.fn(),
    saveToCache: vi.fn(),
    removeFromCache: vi.fn(),
}));

vi.mock('../../../src/services/localMusicService', () => ({
    LOCAL_MUSIC_UPDATED_EVENT: 'folia-local-music-updated',
}));

vi.mock('../../../src/utils/lyrics/localSongLyrics', () => ({
    resolveLocalSongLyrics: (...args: unknown[]) => resolveLocalSongLyrics(...args),
}));

vi.mock('../../../src/utils/lyrics/localLyricsUpload', () => ({
    applyUploadedLocalLyrics: vi.fn(),
}));

const { loadWorkspaceLyrics } = await import('../../../src/services/lyrics/lyricsDraftActions');

const DRAFT: LyricsDraft = {
    songId: 'song-1',
    kind: 'wordTiming',
    fia: '{"lines":[{"fullText":"草稿行"}]}',
    lines: 1,
    chars: 3,
    refined: true,
    createdAt: 1,
};

describe('loadWorkspaceLyrics', () => {
    beforeEach(() => {
        getLyricsDraft.mockReset();
        getLocalSong.mockReset();
        resolveLocalSongLyrics.mockReset();
    });

    it('prefers a pending draft over the library copy', async () => {
        getLyricsDraft.mockResolvedValue(DRAFT);
        const loaded = await loadWorkspaceLyrics('song-1');
        expect(loaded).toEqual({ fia: DRAFT.fia, fromDraft: true, draft: DRAFT });
        expect(getLocalSong).not.toHaveBeenCalled();
    });

    it('falls back to the library lyrics when there is no draft', async () => {
        getLyricsDraft.mockResolvedValue(null);
        getLocalSong.mockResolvedValue({ title: 'Song', localRef: { songId: 'song-1' } });
        resolveLocalSongLyrics.mockResolvedValue({
            lyrics: { lines: [{ fullText: '曲库行', startTime: 0, endTime: 1, words: [] }] },
        });
        const loaded = await loadWorkspaceLyrics('song-1');
        expect(loaded?.fromDraft).toBe(false);
        expect(loaded?.draft).toBeNull();
        expect(loaded?.fia).toContain('曲库行');
    });

    it('returns null when the song has neither a draft nor lyrics', async () => {
        getLyricsDraft.mockResolvedValue(null);
        getLocalSong.mockResolvedValue(undefined);
        expect(await loadWorkspaceLyrics('missing')).toBeNull();
    });
});
