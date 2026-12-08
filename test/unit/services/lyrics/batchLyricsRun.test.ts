import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { LocalSong, SongResult } from '@/types';
import { parseFoliaLyricDocument } from '@/utils/lyrics/foliaLyricDocument';

// test/unit/services/lyrics/batchLyricsRun.test.ts
// 「批量跑歌词」的契约：不联网、幂等、跳过不等于失败、翻译失败不拖垮逐字稿、写进库的是带标记的 .fia。
// 这里把管线两端都换掉（生成器与写库），只测编排本身。

const { getLocalSong, getLocalSongs } = vi.hoisted(() => ({ getLocalSong: vi.fn(), getLocalSongs: vi.fn() }));
vi.mock('@/services/db', () => ({ getLocalSong, getLocalSongs }));

const { getLocalPlaylists } = vi.hoisted(() => ({ getLocalPlaylists: vi.fn() }));
vi.mock('@/services/localPlaylistService', () => ({ getLocalPlaylists }));

const { generateWordTimingLyrics, cancelWordTimingGeneration } = vi.hoisted(() => ({
    generateWordTimingLyrics: vi.fn(),
    cancelWordTimingGeneration: vi.fn(),
}));
vi.mock('@/services/lyrics/wordTimingRun', () => ({ generateWordTimingLyrics, cancelWordTimingGeneration }));

const { saveGeneratedLyrics } = vi.hoisted(() => ({ saveGeneratedLyrics: vi.fn() }));
vi.mock('@/services/lyrics/generatedLyrics', () => ({ saveGeneratedLyrics }));

const { getLyricsDraft, deleteLyricsDraft } = vi.hoisted(() => ({
    getLyricsDraft: vi.fn(),
    deleteLyricsDraft: vi.fn(),
}));
vi.mock('@/services/lyrics/lyricsDraft', () => ({ getLyricsDraft, deleteLyricsDraft }));

const { translateLyricsDraft } = vi.hoisted(() => ({ translateLyricsDraft: vi.fn() }));
vi.mock('@/services/lyrics/lyricsTranslate', () => ({ translateLyricsDraft }));

const { resolveLocalSongLyrics } = vi.hoisted(() => ({ resolveLocalSongLyrics: vi.fn() }));
vi.mock('@/utils/lyrics/localSongLyrics', () => ({ resolveLocalSongLyrics }));

const { buildUnifiedLocalSong } = vi.hoisted(() => ({ buildUnifiedLocalSong: vi.fn() }));
vi.mock('@/services/playbackAdapters', () => ({ buildUnifiedLocalSong }));

const { BATCH_MARKER_TEXT, getBatchLyricsState, keepBatchLyricsState, resetBatchLyricsState, runBatchLyrics } =
    await import('@/services/lyrics/batchLyricsRun');

const localSongOf = (id: string, title: string): LocalSong => ({
    id,
    title,
    fileName: `${title}.flac`,
    filePath: `D:/music/${title}.flac`,
    fileSize: 1,
    fileLastModified: 1,
    mimeType: 'audio/flac',
    addedAt: 1,
    titleOrigin: 'import',
    importedMetadata: { title, artistNames: ['Artist'], albumName: 'Album' },
    trackNumber: 1,
    discNumber: 1,
    folderName: 'Album',
    duration: 120_000,
    hasLocalLyrics: false,
    hasEmbeddedLyrics: false,
} as unknown as LocalSong);

const songOf = (id: string): SongResult => ({
    id,
    name: id,
    artists: [{ name: 'Artist' }],
    album: { name: 'Album' },
    durationMs: 120_000,
    isLocal: true,
    localRef: { songId: id },
} as unknown as SongResult);

/** A `.fia` with three timed lines; `texts` keeps the wording visible to assertions. */
const fiaOf = (texts: ReadonlyArray<string>): string => {
    const lines = texts.map((fullText, index) => ({
        fullText,
        startTime: 10 + index * 10,
        endTime: 12 + index * 10,
        words: [{ text: fullText, startTime: 10 + index * 10, endTime: 12 + index * 10 }],
    }));
    return JSON.stringify({
        format: 'folia-lyricdata',
        version: 1,
        lyrics: { lines, isWordByWord: true },
    });
};

const playlistOf = (...songIds: string[]) => ({ id: 'playlist-1', name: 'Trip', songIds });

const options = { playlistId: 'playlist-1', translateNonChinese: false };

beforeEach(() => {
    vi.clearAllMocks();
    buildUnifiedLocalSong.mockImplementation(({ localSong }: { localSong: LocalSong }) => songOf(localSong.id));
    // 预扫描要先看见「这首歌有可唱的行」，否则每一首都会被当成 no-lyrics 跳过。
    resolveLocalSongLyrics.mockResolvedValue({
        lyrics: { lines: [{ fullText: 'line one' }, { fullText: 'line two' }] },
        source: 'local',
    });
    getLyricsDraft.mockResolvedValue(null);
    deleteLyricsDraft.mockResolvedValue(undefined);
    saveGeneratedLyrics.mockResolvedValue(true);
});

describe('runBatchLyrics', () => {
    it('refuses an empty playlist instead of pretending it ran', async () => {
        getLocalPlaylists.mockResolvedValue([playlistOf()]);
        getLocalSongs.mockResolvedValue([]);

        await expect(runBatchLyrics(options)).resolves.toEqual({ ok: false, failure: 'playlist-empty' });
        expect(generateWordTimingLyrics).not.toHaveBeenCalled();
    });

    it('skips a track whose genre marks it instrumental instead of separating its vocals', async () => {
        // Hedwig's Theme：genre = Soundtrack，歌词只有「纯音乐，请欣赏」。За 不该花一次人声分离。
        getLocalPlaylists.mockResolvedValue([playlistOf('local-1')]);
        getLocalSongs.mockResolvedValue([
            { ...localSongOf('local-1', 'Hedwig'), genres: ['Soundtrack'] } as LocalSong,
        ]);

        await expect(runBatchLyrics(options)).resolves.toEqual({ ok: true, written: 0, skipped: 1, failed: 0 });
        expect(generateWordTimingLyrics).not.toHaveBeenCalled();
        expect(getBatchLyricsState().entries[0]?.reason).toBe('instrumental-genre');
    });

    it('skips a one-line instrumental placeholder even without a genre hint', async () => {
        getLocalPlaylists.mockResolvedValue([playlistOf('local-1')]);
        getLocalSongs.mockResolvedValue([localSongOf('local-1', 'No Genre')]);
        resolveLocalSongLyrics.mockResolvedValue({
            lyrics: { lines: [{ fullText: '纯音乐，请欣赏' }] },
            source: 'local',
        });

        await expect(runBatchLyrics(options)).resolves.toEqual({ ok: true, written: 0, skipped: 1, failed: 0 });
        expect(generateWordTimingLyrics).not.toHaveBeenCalled();
        expect(getBatchLyricsState().entries[0]?.reason).toBe('instrumental-lyrics');
    });

    it('reports an unsupported language as skipped rather than failed', async () => {
        getLocalPlaylists.mockResolvedValue([playlistOf('local-1')]);
        getLocalSongs.mockResolvedValue([localSongOf('local-1', 'Russian')]);
        generateWordTimingLyrics.mockResolvedValue({ ok: false, failure: 'unsupported-language', detail: 'cyrillic' });

        await expect(runBatchLyrics(options)).resolves.toEqual({ ok: true, written: 0, skipped: 1, failed: 0 });
        expect(getBatchLyricsState().entries[0]?.outcome).toBe('skipped');
        expect(getBatchLyricsState().entries[0]?.reason).toBe('unsupported-language');
    });

    it('writes the generated word timings with a batch marker on the first line', async () => {
        const song = localSongOf('local-1', 'First');
        getLocalPlaylists.mockResolvedValue([playlistOf('local-1')]);
        getLocalSongs.mockResolvedValue([song]);
        generateWordTimingLyrics.mockResolvedValue({
            ok: true,
            fia: fiaOf(['first line', 'second line']),
            language: 'zh',
            alignedLines: 2,
            totalLines: 2,
            lineDrift: { lines: 0, worstSeconds: 0 },
        });

        await expect(runBatchLyrics(options)).resolves.toEqual({ ok: true, written: 1, skipped: 0, failed: 0 });

        const [, written] = saveGeneratedLyrics.mock.calls[0];
        const lyrics = parseFoliaLyricDocument(String(written));
        expect(lyrics?.lines[0]?.fullText).toBe(BATCH_MARKER_TEXT);
        expect(lyrics?.lines[0]?.startTime).toBe(0);
        expect(lyrics?.lines.slice(1).map(line => line.fullText)).toEqual(['first line', 'second line']);
        expect(deleteLyricsDraft).not.toHaveBeenCalled();
    });

    it('hands the chosen dictation window to every per-song generation', async () => {
        const song = localSongOf('local-1', 'First');
        getLocalPlaylists.mockResolvedValue([playlistOf('local-1')]);
        getLocalSongs.mockResolvedValue([song]);
        generateWordTimingLyrics.mockResolvedValue({ ok: false, failure: 'coverage-low' });

        await runBatchLyrics({ ...options, transcript: 'fine' });

        expect(generateWordTimingLyrics).toHaveBeenCalledWith(
            expect.anything(),
            expect.objectContaining({ transcript: 'fine' }),
        );
    });

    it('skips a song whose library lyrics already carry the marker', async () => {
        const song = localSongOf('local-1', 'First');
        getLocalPlaylists.mockResolvedValue([playlistOf('local-1')]);
        getLocalSongs.mockResolvedValue([song]);
        getLocalSong.mockResolvedValue({ ...song, localLyricsOrigin: 'upload', localLyricsContent: fiaOf([BATCH_MARKER_TEXT]) });
        resolveLocalSongLyrics.mockResolvedValue({
            lyrics: { lines: [{ fullText: BATCH_MARKER_TEXT, startTime: 0, endTime: 0.5, words: [] }] },
            source: 'local',
        });

        await expect(runBatchLyrics(options)).resolves.toEqual({ ok: true, written: 0, skipped: 1, failed: 0 });
        expect(generateWordTimingLyrics).not.toHaveBeenCalled();
    });

    it('treats missing lyrics as a skip and a broken alignment as a failure', async () => {
        getLocalPlaylists.mockResolvedValue([playlistOf('local-1', 'local-2')]);
        getLocalSongs.mockResolvedValue([localSongOf('local-1', 'First'), localSongOf('local-2', 'Second')]);
        getLocalSong.mockResolvedValue(null);
        // 第一首在预扫描就因为没有歌词被排掉，生成器只该被问第二首一次。
        resolveLocalSongLyrics.mockImplementation(async (song: LocalSong) => (
            song.id === 'local-1'
                ? { lyrics: null, source: null }
                : { lyrics: { lines: [{ fullText: 'line one' }] }, source: 'local' }
        ));
        generateWordTimingLyrics.mockResolvedValue({ ok: false, failure: 'coverage-low' });

        await expect(runBatchLyrics(options)).resolves.toEqual({ ok: true, written: 0, skipped: 1, failed: 1 });
        expect(generateWordTimingLyrics).toHaveBeenCalledTimes(1);
    });

    it('scans the playlist first, so skips show up before the first generation starts', async () => {
        const produced = localSongOf('local-1', 'Produced');
        const silent = localSongOf('local-2', 'Silent');
        const creditsOnly = localSongOf('local-3', 'Credits');
        const fresh = localSongOf('local-4', 'Fresh');
        getLocalPlaylists.mockResolvedValue([playlistOf('local-1', 'local-2', 'local-3', 'local-4')]);
        getLocalSongs.mockResolvedValue([produced, silent, creditsOnly, fresh]);
        getLocalSong.mockImplementation(async (id: string) => (
            id === 'local-1' ? { ...produced, localLyricsOrigin: 'upload', localLyricsContent: fiaOf([BATCH_MARKER_TEXT]) } : null
        ));
        resolveLocalSongLyrics.mockImplementation(async (song: LocalSong) => {
            if (song.id === 'local-1') {
                return { lyrics: { lines: [{ fullText: BATCH_MARKER_TEXT }] }, source: 'local' };
            }
            if (song.id === 'local-2') return { lyrics: null, source: null };
            if (song.id === 'local-3') return { lyrics: { lines: [{ fullText: '作词 : 某人' }] }, source: 'local' };
            return { lyrics: { lines: [{ fullText: 'line one' }] }, source: 'local' };
        });
        generateWordTimingLyrics.mockResolvedValue({
            ok: true,
            fia: fiaOf(['line one']),
            language: 'zh',
            alignedLines: 1,
            totalLines: 1,
            lineDrift: { lines: 0, worstSeconds: 0 },
        });

        const phases: string[] = [];
        const generatedWhileScanning: number[] = [];
        const result = await runBatchLyrics({
            ...options,
            onProgress: progress => {
                phases.push(progress.phase);
                if (progress.phase === 'scanning') generatedWhileScanning.push(generateWordTimingLyrics.mock.calls.length);
            },
        });

        expect(result).toEqual({ ok: true, written: 1, skipped: 3, failed: 0 });
        // 前四次 emit 都在扫描阶段，且扫描期间一次生成都没有发生。
        expect(phases.slice(0, 4)).toEqual(['scanning', 'scanning', 'scanning', 'scanning']);
        expect(generatedWhileScanning.every(count => count === 0)).toBe(true);
        expect(generateWordTimingLyrics).toHaveBeenCalledTimes(1);
        // 跑完之后日志仍然在；面板关掉才清。
        const state = getBatchLyricsState();
        expect(state.running).toBe(false);
        expect(state.entries.map(entry => `${entry.songId}:${entry.outcome}:${entry.reason}`)).toEqual([
            'local-1:skipped:already-produced',
            'local-2:skipped:no-lyrics',
            'local-3:skipped:no-lines',
            'local-4:written:null',
        ]);
    });

    it('keeps the entries after the run and clears them only on request', async () => {
        getLocalPlaylists.mockResolvedValue([playlistOf('local-1')]);
        getLocalSongs.mockResolvedValue([localSongOf('local-1', 'First')]);
        generateWordTimingLyrics.mockResolvedValue({
            ok: true,
            fia: fiaOf(['line one']),
            language: 'zh',
            alignedLines: 1,
            totalLines: 1,
            lineDrift: { lines: 0, worstSeconds: 0 },
        });

        await runBatchLyrics(options);
        expect(getBatchLyricsState().entries).toHaveLength(1);
        expect(getBatchLyricsState().summary).toEqual({ written: 1, skipped: 0, failed: 0 });

        resetBatchLyricsState();
        expect(getBatchLyricsState().entries).toHaveLength(0);
        expect(getBatchLyricsState().summary).toBeNull();
        expect(getBatchLyricsState().running).toBe(false);
    });

    it('does not clear the log when the user comes back before the run ends', async () => {
        getLocalPlaylists.mockResolvedValue([playlistOf('local-1')]);
        getLocalSongs.mockResolvedValue([localSongOf('local-1', 'First')]);
        getLocalSong.mockResolvedValue(null);
        generateWordTimingLyrics.mockResolvedValue({
            ok: true, fia: fiaOf(['hello there', 'goodbye now']), language: 'en', alignedLines: 2, totalLines: 2, lineDrift: { lines: 0, worstSeconds: 0 },
        });

        const run = runBatchLyrics(options);
        // 面板被切走、又在跑完之前切回来：收尾时不该清日志，用户正看着这一轮。
        resetBatchLyricsState();
        keepBatchLyricsState();
        await run;

        expect(getBatchLyricsState().running).toBe(false);
        expect(getBatchLyricsState().entries).toHaveLength(1);
        expect(getBatchLyricsState().summary).toEqual({ written: 1, skipped: 0, failed: 0 });
    });

    it('keeps the word timings when translation fails, and never translates Chinese', async () => {
        getLocalPlaylists.mockResolvedValue([playlistOf('local-1', 'local-2')]);
        getLocalSongs.mockResolvedValue([localSongOf('local-1', 'First'), localSongOf('local-2', 'Second')]);
        getLocalSong.mockResolvedValue(null);
        generateWordTimingLyrics
            .mockResolvedValueOnce({ ok: true, fia: fiaOf(['hello there', 'goodbye now']), language: 'en', alignedLines: 2, totalLines: 2, lineDrift: { lines: 0, worstSeconds: 0 } })
            .mockResolvedValueOnce({ ok: true, fia: fiaOf(['第一句', '第二句']), language: 'zh', alignedLines: 2, totalLines: 2, lineDrift: { lines: 0, worstSeconds: 0 } });
        translateLyricsDraft.mockResolvedValue({ ok: false, failure: 'unavailable' });

        const result = await runBatchLyrics({ ...options, translateNonChinese: true });

        expect(result).toEqual({ ok: true, written: 2, skipped: 0, failed: 0 });
        // 只对英文那首试翻译；中文那首连调用都不该有。
        expect(translateLyricsDraft).toHaveBeenCalledTimes(1);
        expect(deleteLyricsDraft).toHaveBeenCalledWith('local-1');
    });

    it('uses the translated revision when translation succeeds', async () => {
        getLocalPlaylists.mockResolvedValue([playlistOf('local-1')]);
        getLocalSongs.mockResolvedValue([localSongOf('local-1', 'First')]);
        getLocalSong.mockResolvedValue(null);
        generateWordTimingLyrics.mockResolvedValue({
            ok: true, fia: fiaOf(['hello there', 'goodbye now']), language: 'en', alignedLines: 2, totalLines: 2, lineDrift: { lines: 0, worstSeconds: 0 },
        });
        translateLyricsDraft.mockResolvedValue({ ok: true, draft: { fia: fiaOf(['你好', '再见']), lines: 2 }, lines: 2 });

        await expect(runBatchLyrics({ ...options, translateNonChinese: true }))
            .resolves.toEqual({ ok: true, written: 1, skipped: 0, failed: 0 });

        const [, written] = saveGeneratedLyrics.mock.calls[0];
        const lyrics = parseFoliaLyricDocument(String(written));
        expect(lyrics?.lines.slice(1).map(line => line.fullText)).toEqual(['你好', '再见']);
    });

    it('does not translate when the user still has a draft for that song', async () => {
        getLocalPlaylists.mockResolvedValue([playlistOf('local-1')]);
        getLocalSongs.mockResolvedValue([localSongOf('local-1', 'First')]);
        getLocalSong.mockResolvedValue(null);
        getLyricsDraft.mockResolvedValue({ songId: 'local-1' });
        generateWordTimingLyrics.mockResolvedValue({
            ok: true, fia: fiaOf(['hello there', 'goodbye now']), language: 'en', alignedLines: 2, totalLines: 2, lineDrift: { lines: 0, worstSeconds: 0 },
        });

        await runBatchLyrics({ ...options, translateNonChinese: true });

        expect(translateLyricsDraft).not.toHaveBeenCalled();
        expect(deleteLyricsDraft).not.toHaveBeenCalled();
    });
});
