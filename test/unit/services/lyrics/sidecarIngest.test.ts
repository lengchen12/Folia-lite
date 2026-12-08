import { describe, expect, it, vi } from 'vitest';

// 解析器在生产里走 worker（浏览器里才有），这里按内容造一份最小的 LyricData：
// 有 <mm:ss.xx> 就是逐字稿，否则行级。要断言的只是「谁更细」，不是解析本身。
vi.mock('../../../../src/utils/lyrics/LyricParserFactory', () => ({
    LyricParserFactory: {
        parse: async (source: { lrcContent?: string }) => {
            const content = source.lrcContent ?? '';
            const lines = content.split('\n').filter(Boolean).map((text, index) => ({
                fullText: text,
                startTime: index * 1000,
                endTime: index * 1000 + 900,
                words: [],
            }));
            return lines.length === 0 ? null : { lines, isWordByWord: content.includes('<') };
        },
    },
}));
import type { LocalSong } from '../../../../src/types';
import {
    applySidecarToLibraryRecord,
    classifySidecarIngest,
    describeLibraryCopy,
    describeSidecarCopy,
    scanSidecarSync,
} from '../../../../src/services/lyrics/sidecarIngest';

// src/services/lyrics/sidecarIngest 的单元测试。
// 这里只用纯函数：解析（LRC / 增强 LRC）是真实的，数据库是假的（传对象进来）。

const song = (patch: Partial<LocalSong> = {}): LocalSong => ({
    id: 'song-1',
    title: 'Track',
    fileName: 'Track.flac',
    filePath: 'Music/Track.flac',
    fileSize: 1,
    fileLastModified: 1,
    mimeType: 'audio/flac',
    duration: 180_000,
    addedAt: 1,
    importedMetadata: { artistNames: ['Track Artist'] },
    ...patch,
} as LocalSong);

const LINE_LRC = '[00:01.00]first line\n[00:05.00]second line';
const WORD_LRC = '[00:01.00]<00:01.00>first <00:01.60>line\n[00:05.00]<00:05.00>second <00:05.70>line';

describe('sidecar ingest: what is on each side', () => {
    it('reads the library copy and says line or word', async () => {
        // 这些行是 LRC 文本（不是 .fia）且来源记的是 upload：应用写进来的。
        const line = await describeLibraryCopy(song({ hasLocalLyrics: true, localLyricsContent: LINE_LRC, localLyricsOrigin: 'upload', localLyricsProvenance: 'app' }));
        expect(line.granularity).toBe('line');
        expect(line.provenance).toBe('app');
        expect(line.lines).toBe(2);

        const word = await describeLibraryCopy(song({ hasLocalLyrics: true, localLyricsContent: WORD_LRC, localLyricsOrigin: 'upload', localLyricsProvenance: 'app' }));
        expect(word.granularity).toBe('word');
        expect(word.lines).toBe(2);
    });

    it('reads the sidecar mirror and calls it external', async () => {
        const facts = await describeSidecarCopy(song({ localSidecarLyricsContent: WORD_LRC }));
        expect(facts.granularity).toBe('word');
        expect(facts.provenance).toBe('external');
    });

    it('treats a missing copy as no lyrics at all', async () => {
        expect((await describeLibraryCopy(song())).granularity).toBeNull();
        expect((await describeSidecarCopy(song())).granularity).toBeNull();
    });
});

describe('sidecar ingest: is it worth taking', () => {
    const line = { granularity: 'line' as const, provenance: 'app' as const, lines: 24 };
    const word = { granularity: 'word' as const, provenance: 'external' as const, lines: 24 };

    it('upgrades when the sidecar has word timings', () => {
        expect(classifySidecarIngest(line, word)).toBe('safe');
    });

    it('upgrades when the library has nothing', () => {
        expect(classifySidecarIngest({ granularity: null, provenance: null, lines: 0 }, line)).toBe('safe');
    });

    it('calls it a downgrade when the sidecar is only line-level', () => {
        expect(classifySidecarIngest(word, line)).toBe('downgrade');
    });

    it('calls it the same when both sides match', () => {
        expect(classifySidecarIngest(line, line)).toBe('same');
    });

    it('refuses when there is no sidecar', () => {
        expect(classifySidecarIngest(line, { granularity: null, provenance: null, lines: 0 })).toBe('no-sidecar');
    });
});

describe('sidecar ingest: writing it into the library', () => {
    it('writes the sidecar copy, its granularity, and marks it external', async () => {
        const target = song({ localSidecarLyricsContent: WORD_LRC });
        const facts = await describeSidecarCopy(target);
        const written = applySidecarToLibraryRecord(target, target, facts);

        expect(written.localLyricsContent).toBe(WORD_LRC);
        expect(written.hasLocalLyrics).toBe(true);
        expect(written.localLyricsOrigin).toBe('upload');
        expect(written.localLyricsGranularity).toBe('word');
        expect(written.localLyricsProvenance).toBe('external');
        expect(written.lyricsSource).toBe('local');
        // 外挂镜像不能被这次写入抹掉：它还是「旁边那份」的证据。
        expect(written.localSidecarLyricsContent).toBe(WORD_LRC);
    });
});

describe('sidecar ingest: the whole library at once', () => {
    it('only looks at songs that actually have a sidecar mirror', async () => {
        const songs = [
            song({ id: 'has', hasLocalLyrics: true, localLyricsContent: LINE_LRC, localSidecarLyricsContent: WORD_LRC }),
            song({ id: 'none', hasLocalLyrics: true, localLyricsContent: LINE_LRC }),
        ];
        const progress: number[] = [];
        const result = await scanSidecarSync(songs, done => progress.push(done));

        expect(result.total).toBe(2);
        expect(result.noSidecar).toBe(1);
        expect(result.rows.map(row => row.songId)).toEqual(['has']);
        expect(result.rows[0]?.verdict).toBe('safe');
        expect(progress).toEqual([1]);
    });
});
