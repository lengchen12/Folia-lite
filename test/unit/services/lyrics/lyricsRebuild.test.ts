// @vitest-environment jsdom
import { beforeEach, describe, expect, it, vi } from 'vitest';

// 解析器在生产里走 worker：这里按内容造最小 LyricData（含 `<` 视为逐字稿），只验证「谁覆盖谁」。
vi.mock('../../../../src/utils/lyrics/LyricParserFactory', () => ({
    LyricParserFactory: {
        parse: async (source: { lrcContent?: string; textContent?: string }) => {
            const content = source.lrcContent ?? source.textContent ?? '';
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

const store = vi.hoisted(() => new Map<string, Record<string, unknown>>());
vi.mock('../../../../src/services/db', () => ({
    getLocalSong: async (id: string) => store.get(id) ?? null,
    getLocalSongs: async () => [...store.values()],
    saveLocalSong: async (song: Record<string, unknown>) => {
        store.set(String(song.id), song);
    },
}));
const readDisk = vi.hoisted(() => vi.fn(async (..._args: unknown[]): Promise<unknown> => null));
vi.mock('../../../../src/services/localMusicService', () => ({
    LOCAL_MUSIC_UPDATED_EVENT: 'folia-local-music-updated',
    readSongLyricsFromDisk: readDisk,
}));

import type { LocalSong } from '../../../../src/types';
import {
    applyLyricsRebuild,
    loadLyricsRebuildPreview,
    scanLyricsRebuild,
} from '../../../../src/services/lyrics/lyricsRebuild';

// src/services/lyrics/lyricsRebuild 的单元测试：矩阵的每一档、取消、写入契约。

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

const scanOne = async (target: LocalSong, options = {}) => {
    store.set(target.id, target as unknown as Record<string, unknown>);
    const summary = await scanLyricsRebuild([target], { force: true, ...options });
    return summary.rows[0];
};

beforeEach(() => {
    store.clear();
    readDisk.mockReset();
    readDisk.mockResolvedValue(null);
});

describe('scanLyricsRebuild', () => {
    it('takes a sidecar that is finer than the library copy directly', async () => {
        const row = await scanOne(song({
            localLyricsContent: '[00:01.00]one\n[00:02.00]two\n[00:03.00]three\n[00:04.00]four',
            localSidecarLyricsContent: '[00:01.00]<00:01.00>one\n[00:02.00]<00:02.00>two',
        }));
        expect(row.candidate).toBe('sidecar');
        expect(row.current.tier).toBe('line');
        expect(row.next.tier).toBe('word');
        expect(row.verdict).toBe('direct');
    });

    it('asks the listener when the sidecar would downgrade an app-made word sheet', async () => {
        const row = await scanOne(song({
            localLyricsContent: '[00:01.00]<00:01.00>one <00:01.40>two',
            localLyricsProvenance: 'app',
            localLyricsGranularity: 'word',
            localSidecarLyricsContent: '[00:01.00]one\n[00:02.00]two',
        }));
        expect(row.verdict).toBe('decide');
        expect(row.issues).toContain('downgrade');
    });

    it('explains a word-for-word overwrite of an app sheet as that, not as a coarsening', async () => {
        // 两边都是逐字时不能报「会比现在更粗」——那会让面板显示一条不成立的「逐字 → 行级」。
        const row = await scanOne(song({
            localLyricsContent: '[00:01.00]<00:01.00>one <00:01.40>two',
            localLyricsProvenance: 'app',
            localLyricsGranularity: 'word',
            localSidecarLyricsContent: '[00:02.00]<00:02.00>one <00:02.60>two',
        }));
        expect(row.current.tier).toBe('word');
        expect(row.next.tier).toBe('word');
        expect(row.verdict).toBe('decide');
        expect(row.issues).toEqual(['inAppWordSheet']);
    });

    it('calls an identical sheet same, so a second run writes nothing', async () => {
        const content = '[00:01.00]one\n[00:02.00]two';
        const row = await scanOne(song({
            localLyricsContent: content,
            localSidecarLyricsContent: content,
        }));
        expect(row.verdict).toBe('same');
    });

    it('uses the embedded tag when there is no sidecar', async () => {
        const row = await scanOne(song({
            localLyricsContent: '[00:01.00]one',
            embeddedLyricsContent: '[00:01.00]a\n[00:02.00]b',
            hasEmbeddedLyrics: true,
        }));
        expect(row.candidate).toBe('embedded');
        expect(row.verdict).toBe('direct');
    });

    it('protects a legacy app-made word sheet whose provenance field is empty', async () => {
        // 旧数据没有 localLyricsProvenance，只有 origin 与 folia 文档签名；按「外部逐字」覆盖会静默盖掉用户的逐字稿。
        const row = await scanOne(song({
            localLyricsOrigin: 'upload',
            localLyricsContent: 'folia-lyricdata\n<w>one',
            embeddedLyricsContent: '<w>a\n<w>b',
            hasEmbeddedLyrics: true,
        }));
        expect(row.current.tier).toBe('word');
        expect(row.verdict).toBe('decide');
    });

    it('classifies against the full record even when the list entry is a stripped summary', async () => {
        // 首屏列表的行删掉了正文（stripSongPayloads）。用摘要分类会把「库里已有」读成空，
        // 于是整库都变成默认勾选的 direct。
        const full = song({
            localLyricsContent: '[00:01.00]one\n[00:02.00]two\n[00:03.00]three\n[00:04.00]four',
            localSidecarLyricsContent: '[00:01.00]one',
        });
        store.set('song-1', full as unknown as Record<string, unknown>);
        const summaryRow = { ...full } as Record<string, unknown>;
        delete summaryRow.localLyricsContent;
        delete summaryRow.localSidecarLyricsContent;
        const summary = await scanLyricsRebuild([summaryRow as unknown as LocalSong], { force: true });
        const row = summary.rows[0];
        expect(row.current.tier).toBe('line');
        expect(row.verdict).toBe('decide');
        expect(row.issues).toContain('fewer-lines');
    });

    it('falls back to the embedded tag when the sidecar parses to nothing', async () => {
        const row = await scanOne(song({
            localLyricsContent: '[00:01.00]one',
            localSidecarLyricsContent: '   ',
            embeddedLyricsContent: '[00:01.00]a\n[00:02.00]b',
            hasEmbeddedLyrics: true,
        }));
        expect(row.candidate).toBe('embedded');
        expect(row.next.tier).toBe('line');
    });


    it('does not list songs with no external copy as decisions', async () => {
        store.set('song-1', song({ localLyricsContent: '[00:01.00]one' }) as unknown as Record<string, unknown>);
        const summary = await scanLyricsRebuild([song({ localLyricsContent: '[00:01.00]one' })], { force: true });
        expect(summary.rows).toHaveLength(0);
        expect(summary.counts.noCandidate).toBe(1);
    });

    it('stops early when cancelled and keeps what it scanned', async () => {
        const first = song({ id: 'a', title: 'A', localSidecarLyricsContent: '[00:01.00]x' });
        const second = song({ id: 'b', title: 'B', localSidecarLyricsContent: '[00:01.00]y' });
        store.set('a', first as unknown as Record<string, unknown>);
        store.set('b', second as unknown as Record<string, unknown>);
        const summary = await scanLyricsRebuild([first, second], { force: true, signal: { aborted: true } });
        expect(summary.cancelled).toBe(true);
        expect(summary.rows).toHaveLength(0);
    });
});

describe('applyLyricsRebuild', () => {
    it('writes the previewed sheet, records where it came from, and clears the old translation', async () => {
        const target = song({
            localLyricsContent: '[00:01.00]one',
            localTranslationLyricsContent: '[00:01.00]译文',
            hasLocalTranslationLyrics: true,
        });
        const row = await scanOne({
            ...target,
            localSidecarLyricsContent: '[00:01.00]<00:01.00>uno <00:01.30>dos',
        });
        const events: string[] = [];
        window.addEventListener('folia-local-music-updated', () => events.push('updated'));

        const result = await applyLyricsRebuild([row]);
        expect(result.written).toBe(1);

        const saved = store.get('song-1') as unknown as LocalSong;
        expect(saved.localLyricsContent).toContain('<00:01.00>');
        expect(saved.localLyricsGranularity).toBe('word');
        expect(saved.localLyricsProvenance).toBe('external');
        expect(saved.localLyricsOrigin).toBe('upload');
        expect(typeof saved.localLyricsIngestedAt).toBe('number');
        expect(saved.lyricsSource).toBe('local');
        expect(saved.hasLocalTranslationLyrics).toBe(false);
        expect(saved.localTranslationLyricsContent).toBeUndefined();
        expect(events).toEqual(['updated']);
    });

    it('refuses to write a sheet that went missing between the scan and the write', async () => {
        const row = await scanOne(song({ localSidecarLyricsContent: '[00:01.00]x' }));
        // 扫描之后外挂消失了：写入前会重读两侧，不能拿扫描时的旧事实硬写。
        store.set('song-1', song({ localLyricsContent: '[00:01.00]x' }) as unknown as Record<string, unknown>);
        const result = await applyLyricsRebuild([row]);
        expect(result.written).toBe(0);
        expect(result.failed).toBe(1);
    });

    it('never opens a file for a song with no external copy', async () => {
        const target = song({ localLyricsContent: '[00:01.00]only library' });
        store.set(target.id, target as unknown as Record<string, unknown>);
        const summary = await scanLyricsRebuild([target], { force: true });
        expect(readDisk).not.toHaveBeenCalled();
        expect(summary.rows).toHaveLength(0);
        expect(summary.counts.noCandidate).toBe(1);
    });

    it('opens the file only when the tag claims text the library does not cache', async () => {
        readDisk.mockResolvedValueOnce({ embeddedLyrics: '[00:01.00]<00:01.00>tag', sidecarLyrics: null });
        const target = song({ hasEmbeddedLyrics: true, localLyricsContent: '[00:01.00]lib' });
        store.set(target.id, target as unknown as Record<string, unknown>);
        const summary = await scanLyricsRebuild([target], { force: true });
        expect(readDisk).toHaveBeenCalledTimes(1);
        expect(summary.rows[0].candidate).toBe('embedded');
    });

    it('keeps the library order while reading several songs at once', async () => {
        const songs = ['a', 'b', 'c', 'd', 'e'].map(id => song({
            id,
            title: id,
            localSidecarLyricsContent: `[00:01.00]${id}`,
        }));
        for (const target of songs) store.set(target.id, target as unknown as Record<string, unknown>);
        const summary = await scanLyricsRebuild(songs, { force: true, concurrency: 2 });
        expect(summary.rows.map(row => row.songId)).toEqual(['a', 'b', 'c', 'd', 'e']);
        // 侧车镜像已经在库里，所以这一轮一次盘都不用读。
        expect(readDisk).not.toHaveBeenCalled();
    });
});

describe('loadLyricsRebuildPreview', () => {
    it('loads both panes on demand instead of keeping them in the scan', async () => {
        const target = song({
            localLyricsContent: '[00:01.00]one',
            localSidecarLyricsContent: '[00:01.00]<00:01.00>uno',
        });
        const row = await scanOne(target);
        // 扫描行只留事实：整库的正文不留在内存里。
        expect(row.current).not.toHaveProperty('text');
        expect(row.next).not.toHaveProperty('text');

        const preview = await loadLyricsRebuildPreview('song-1');
        expect(preview?.current).toContain('one');
        expect(preview?.next).toContain('uno');
    });

    it('returns null for a song that is gone', async () => {
        expect(await loadLyricsRebuildPreview('missing')).toBeNull();
    });
});
