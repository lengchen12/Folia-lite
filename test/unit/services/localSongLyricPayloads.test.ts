import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { LocalSong } from '../../../src/types';

// test/unit/services/localSongLyricPayloads.test.ts
// 首屏列表拿到的是剥掉歌词正文的摘要（stripSongPayloads）；任何一处「把摘要当整行写回」
// 都会把正文擦掉而标志位还留着，症状就是「这首歌以前有歌词，放过几次就没了」。
// 这一层兜底：标志位说「有」而入参没带正文时，沿用库里那一份。

const bulkGet = vi.fn();

vi.mock('../../../src/services/appDatabase', () => ({
    appDatabase: { local_music: { bulkGet: (...args: unknown[]) => bulkGet(...args) } },
}));

const { preserveStoredLyricPayloads } = await import('../../../src/services/repositories/localSongRepository');

const song = (overrides: Partial<LocalSong> = {}): LocalSong => ({
    id: 'song-1',
    fileName: 'song.flac',
    filePath: 'D:/music/song.flac',
    fileSize: 1,
    fileLastModified: 1,
    mimeType: 'audio/flac',
    addedAt: 1,
    title: '葡萄成熟时',
    titleOrigin: 'tag',
    importedMetadata: { title: '葡萄成熟时' },
    hasEmbeddedLyrics: true,
    ...overrides,
} as LocalSong);

describe('preserveStoredLyricPayloads', () => {
    beforeEach(() => {
        bulkGet.mockReset();
    });

    it('carries the stored lyric body when a summary is written back', async () => {
        const stored = song({ embeddedLyricsContent: '[00:01] 正文', hasEmbeddedLyrics: true });
        const summary = song({ hasEmbeddedLyrics: true });
        bulkGet.mockResolvedValue([stored]);

        const [merged] = await preserveStoredLyricPayloads([summary]);
        expect(merged.embeddedLyricsContent).toBe('[00:01] 正文');
        expect(merged.hasEmbeddedLyrics).toBe(true);
    });

    it('keeps the incoming body when the caller already carries one', async () => {
        const stored = song({ embeddedLyricsContent: 'old', hasEmbeddedLyrics: true });
        const fresh = song({ embeddedLyricsContent: 'new', hasEmbeddedLyrics: true });
        bulkGet.mockResolvedValue([stored]);

        const [merged] = await preserveStoredLyricPayloads([fresh]);
        expect(merged.embeddedLyricsContent).toBe('new');
    });

    it('does not resurrect lyrics whose flag says they were removed', async () => {
        const stored = song({ localLyricsContent: 'deleted by the user', hasLocalLyrics: false });
        const summary = song({ hasLocalLyrics: false });
        bulkGet.mockResolvedValue([stored]);

        const [merged] = await preserveStoredLyricPayloads([summary]);
        expect(merged.localLyricsContent).toBeUndefined();
    });

    it('leaves a brand new song untouched', async () => {
        const incoming = song({ hasEmbeddedLyrics: false });
        bulkGet.mockResolvedValue([undefined]);

        const [merged] = await preserveStoredLyricPayloads([incoming]);
        expect(merged).toEqual(incoming);
    });
});
