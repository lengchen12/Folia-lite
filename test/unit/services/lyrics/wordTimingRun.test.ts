import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { LyricData, SongResult } from '@/types';
import { parseFoliaLyricDocument } from '@/utils/lyrics/foliaLyricDocument';

// test/unit/services/lyrics/wordTimingRun.test.ts
// The word-timing entry keeps its own public contract (failure codes, progress phases, `.fia`
// output) after the shared alignment engine moved to textTimingRun; only the engine is mocked here.

const { runLineAlignment } = vi.hoisted(() => ({ runLineAlignment: vi.fn() }));
vi.mock('@/services/lyrics/textTimingRun', () => ({ runLineAlignment }));

const { getLocalSong } = vi.hoisted(() => ({ getLocalSong: vi.fn() }));
vi.mock('@/services/db', () => ({ getLocalSong }));

const { resolveLocalSongLyrics } = vi.hoisted(() => ({ resolveLocalSongLyrics: vi.fn() }));
vi.mock('@/utils/lyrics/localSongLyrics', () => ({ resolveLocalSongLyrics }));

const { asrWindowsFor } = vi.hoisted(() => ({ asrWindowsFor: vi.fn() }));
vi.mock('@/services/lyrics/asrLineWindows', () => ({
    asrWindowsFor,
    asrLineRequests: () => [],
}));

const { cancelWordTimingGeneration, generateWordTimingLyrics } = await import('@/services/lyrics/wordTimingRun');

const song = {
    id: 'song-1',
    name: 'Test Song',
    artists: [{ name: 'Artist' }],
    album: { name: 'Album' },
    durationMs: 120_000,
    isLocal: true,
    localRef: { songId: 'local-1' },
} as unknown as SongResult;

const lyricsOf = (texts: ReadonlyArray<string>): LyricData => ({
    lines: texts.map((fullText, index) => ({
        fullText,
        startTime: 10 + index * 10,
        endTime: 12 + index * 10,
        words: [],
    })),
});

const answersOf = (texts: ReadonlyArray<string>): { aligned: unknown[] } => ({
    aligned: texts.map((fullText, index) => ({
        words: fullText.split(' ').map((word, wordIndex) => ({
            text: word,
            start: 10 + index * 10 + wordIndex,
            end: 10 + index * 10 + wordIndex + 0.8,
        })),
        coverage: 1,
    })),
});

describe('generateWordTimingLyrics', () => {
    beforeEach(() => {
        vi.clearAllMocks();
        getLocalSong.mockResolvedValue({ id: 'local-1' } as never);
        resolveLocalSongLyrics.mockResolvedValue({ lyrics: lyricsOf(['Hello world', 'Second line']) } as never);
    });

    it('writes word timings onto the current lyrics and reports the old progress phases', async () => {
        runLineAlignment.mockImplementation(async (_song, _requests, language, options) => {
            options?.onProgress?.({ phase: 'vocals', value: 0.5, done: 1, count: 2 });
            options?.onProgress?.({ phase: 'align', value: 0 });
            return { ok: true, language, key: 'analysis-key', answers: answersOf(['Hello world', 'Second line']).aligned };
        });

        const phases: string[] = [];
        const result = await generateWordTimingLyrics(song, {
            onProgress: progress => phases.push(progress.phase),
        });

        expect(result.ok).toBe(true);
        if (!result.ok) return;
        expect(result.language).toBe('en');
        expect(result.alignedLines).toBe(2);
        expect(result.totalLines).toBe(2);
        expect(result.fia.length).toBeGreaterThan(0);
        expect(phases).toEqual(['separating', 'aligning', 'writing']);
    });

    it('refuses an instrumental placeholder instead of aligning it', async () => {
        resolveLocalSongLyrics.mockResolvedValue({
            lyrics: lyricsOf(['作曲 : John Williams', '纯音乐，请欣赏']),
        } as never);

        const result = await generateWordTimingLyrics(song);

        expect(result).toEqual({ ok: false, failure: 'instrumental-lyrics' });
        expect(runLineAlignment).not.toHaveBeenCalled();
    });

    it('divides a script we have no model for inside the line it already has times for', async () => {
        resolveLocalSongLyrics.mockResolvedValue({
            lyrics: lyricsOf(['За тебя, моя страна', '歌唱动荡的青春', 'Вперёд, товарищи']),
        } as never);

        const result = await generateWordTimingLyrics(song);

        expect(runLineAlignment).not.toHaveBeenCalled();
        if (!result.ok) throw new Error(`expected a fallback document, got ${result.failure}`);
        expect(result.fallback).toBe('line-window');
        expect(result.alignedLines).toBe(3);
        const document = parseFoliaLyricDocument(result.fia);
        const first = document?.lines[0];
        // 词元按空格切、标点跟着前一个词；行内均分后仍然是 4 个词，且都在这一行的窗口里。
        expect(first?.words?.map(word => word.text)).toEqual(['За ', 'тебя, ', 'моя ', 'страна']);
        expect(first?.words?.[0].startTime).toBeCloseTo(10, 3);
        expect(first?.words?.[3].endTime).toBeCloseTo(12, 3);
    });

    it('still refuses a script we cannot place when the sheet has no line times either', async () => {
        resolveLocalSongLyrics.mockResolvedValue({
            lyrics: {
                lines: ['За тебя, моя страна', '歌唱动荡的青春'].map(fullText => ({
                    fullText,
                    startTime: 0,
                    endTime: 0,
                    words: [],
                })),
            },
        } as never);

        const result = await generateWordTimingLyrics(song);

        expect(result).toEqual({ ok: false, failure: 'unsupported-language', detail: 'cyrillic' });
        expect(runLineAlignment).not.toHaveBeenCalled();
    });

    it('asks about the sung lines only, leaving the translation lines out', async () => {
        resolveLocalSongLyrics.mockResolvedValue({
            lyrics: lyricsOf([
                'Every night in my dreams',
                '每个夜晚在我梦里',
                'I see you, I feel you',
                '我看到你，我感觉到你',
            ]),
        } as never);
        runLineAlignment.mockImplementation(async (_song, _requests, language) => ({
            ok: true,
            language,
            key: 'analysis-key',
            answers: answersOf(['Every night in my dreams', 'I see you, I feel you']).aligned,
        }));

        const result = await generateWordTimingLyrics(song);

        expect(result.ok).toBe(true);
        if (!result.ok) return;
        expect(result.language).toBe('en');
        expect(result.totalLines).toBe(2);
    });

    it('keeps a model failure and its detail exactly as the engine reports it', async () => {
        runLineAlignment.mockResolvedValue({ ok: false, failure: 'model-missing', detail: 'zh' });

        const result = await generateWordTimingLyrics(song);

        expect(result).toEqual({ ok: false, failure: 'model-missing', detail: 'zh' });
    });

    it('reports coverage-low with the aligned/total counters', async () => {
        resolveLocalSongLyrics.mockResolvedValue({
            lyrics: lyricsOf(['one', 'two', 'three']),
        } as never);
        runLineAlignment.mockImplementation(async (_song, _requests, language) => ({
            ok: true,
            language,
            key: 'analysis-key',
            answers: [
                answersOf(['one']).aligned[0],
                { words: [], coverage: 0, reason: 'no model word for this line' },
                { words: [], coverage: 0, reason: 'no model word for this line' },
            ],
        }));

        const result = await generateWordTimingLyrics(song);

        expect(result).toEqual({ ok: false, failure: 'coverage-low', detail: '1/3' });
    });

    it('asks the transcript for windows when the lyrics carry no times', async () => {
        // Zero-width windows are refused by the aligner for every line, which used to end as
        // "coverage too low" on a song whose vocals were perfectly clean.
        resolveLocalSongLyrics.mockResolvedValue({
            lyrics: {
                lines: [
                    { fullText: 'Hello world', startTime: 0, endTime: 0, words: [] },
                    { fullText: 'Second line', startTime: 0, endTime: 0, words: [] },
                ],
            },
        } as never);
        let askedForWindows = false;
        runLineAlignment.mockImplementation(async (_song, _requests, language, options) => {
            askedForWindows = typeof options?.deriveWindows === 'function';
            return { ok: true, language, key: 'analysis-key', answers: answersOf(['Hello world', 'Second line']).aligned };
        });

        const result = await generateWordTimingLyrics(song);

        expect(askedForWindows).toBe(true);
        expect(result.ok).toBe(true);
    });

    it('does not transcribe when every line already has a window', async () => {
        let askedForWindows: boolean | null = null;
        runLineAlignment.mockImplementation(async (_song, _requests, language, options) => {
            askedForWindows = typeof options?.deriveWindows === 'function';
            return { ok: true, language, key: 'analysis-key', answers: answersOf(['Hello world', 'Second line']).aligned };
        });

        const result = await generateWordTimingLyrics(song);

        expect(askedForWindows).toBe(false);
        expect(result.ok).toBe(true);
    });

    it('never asks the aligner about credits or notes', async () => {
        resolveLocalSongLyrics.mockResolvedValue({
            lyrics: lyricsOf(['作词: Someone', 'Hello world', '【正式授权翻唱】', 'Second line']),
        } as never);
        let asked: ReadonlyArray<{ text: string }> = [];
        runLineAlignment.mockImplementation(async (_song, requests, language) => {
            asked = requests;
            return { ok: true, language, key: 'analysis-key', answers: answersOf(['Hello world', 'Second line']).aligned };
        });

        const result = await generateWordTimingLyrics(song);

        expect(asked.map(request => request.text)).toEqual(['Hello world', 'Second line']);
        expect(result.ok).toBe(true);
        if (!result.ok) return;
        // 制作名单还留在文档里，只是没有逐字时间——它们本来就不是唱出来的。
        expect(result.totalLines).toBe(2);
    });

    it('measures the singing again when the sheet\'s own windows place too little', async () => {
        // 整张歌词的时间轴整体偏移：每个窗口都错，覆盖率于是崩掉。引擎第二次被要求用听写窗口。
        const calls: boolean[] = [];
        runLineAlignment.mockImplementation(async (_song, _requests, language, options) => {
            const fromTranscript = typeof options?.deriveWindows === 'function';
            calls.push(fromTranscript);
            if (!fromTranscript) {
                return {
                    ok: true,
                    language,
                    key: 'analysis-key',
                    answers: [
                        { words: [], coverage: 0, reason: 'no model word for this line' },
                        { words: [], coverage: 0, reason: 'no model word for this line' },
                    ],
                    requests: [],
                    windowsFrom: 'caller',
                };
            }
            return {
                ok: true,
                language,
                key: 'analysis-key',
                answers: answersOf(['Hello world', 'Second line']).aligned,
                requests: [],
                windowsFrom: 'asr',
            };
        });

        const result = await generateWordTimingLyrics(song);

        expect(calls).toEqual([false, true]);
        expect(result.ok).toBe(true);
        if (!result.ok) return;
        expect(result.alignedLines).toBe(2);
    });

    it('resolves cancelled when the caller cancels the run', async () => {
        let release = () => {};
        const gate = new Promise<void>(resolve => {
            release = resolve;
        });
        runLineAlignment.mockImplementation(async (_song, _requests, _language, options) => {
            await gate;
            if (options?.signal?.aborted) return { ok: false, failure: 'cancelled' };
            return { ok: true, language: 'en', key: 'analysis-key', answers: answersOf(['Hello world', 'Second line']).aligned };
        });

        const pending = generateWordTimingLyrics(song);
        while (runLineAlignment.mock.calls.length === 0) {
            await new Promise(resolve => setTimeout(resolve, 1));
        }
        cancelWordTimingGeneration();
        release();

        const result = await pending;

        expect(result).toEqual({ ok: false, failure: 'cancelled' });
    });
});

describe('dictation window', () => {
    const untimedLyrics = () => {
        resolveLocalSongLyrics.mockResolvedValue({
            lyrics: {
                lines: [
                    { fullText: 'Hello world', startTime: 0, endTime: 0, words: [] },
                    { fullText: 'Second line', startTime: 0, endTime: 0, words: [] },
                ],
            },
        } as never);
    };

    const captureWindows = () => {
        const derive: Array<(samples: number[]) => Promise<unknown>> = [];
        runLineAlignment.mockImplementation(async (_song, _requests, language, options) => {
            if (typeof options?.deriveWindows === 'function') derive.push(options.deriveWindows);
            return {
                ok: true,
                language,
                key: 'analysis-key',
                answers: answersOf(['Hello world', 'Second line']).aligned,
                windowsFrom: typeof options?.deriveWindows === 'function' ? 'asr' : 'caller',
            };
        });
        return derive;
    };

    it('passes the 5 s window only when the fine transcript is asked for', async () => {
        untimedLyrics();
        asrWindowsFor.mockResolvedValue(null);
        const derive = captureWindows();

        const result = await generateWordTimingLyrics(song, { transcript: 'fine' });

        expect(result.ok).toBe(true);
        await derive[0]([0.1, 0.2]);
        expect(asrWindowsFor).toHaveBeenCalledWith(
            ['Hello world', 'Second line'],
            [0.1, 0.2],
            120,
            { chunkSeconds: 5 },
        );
    });

    it('keeps the default 25 s window when no fine transcript is chosen', async () => {
        untimedLyrics();
        asrWindowsFor.mockResolvedValue(null);
        const derive = captureWindows();

        const result = await generateWordTimingLyrics(song);

        expect(result.ok).toBe(true);
        await derive[0]([0.1, 0.2]);
        expect(asrWindowsFor).toHaveBeenCalledWith(
            ['Hello world', 'Second line'],
            [0.1, 0.2],
            120,
            {},
        );
    });

    it('keeps the fine window on the coverage retry as well', async () => {
        asrWindowsFor.mockResolvedValue(null);
        const derive = captureWindows();
        runLineAlignment.mockImplementationOnce(async (_song, _requests, language) => ({
            ok: true,
            language,
            key: 'analysis-key',
            answers: [
                { words: [], coverage: 0, reason: 'no model word for this line' },
                { words: [], coverage: 0, reason: 'no model word for this line' },
            ],
            requests: [],
            windowsFrom: 'caller',
        }));

        const result = await generateWordTimingLyrics(song, { transcript: 'fine' });

        expect(result.ok).toBe(true);
        // 首次与覆盖率重测走同一个闭包：两边拿到的窗口选项必须是同一份。
        expect(derive).toHaveLength(1);
        await derive[0]([0.1, 0.2]);
        expect(asrWindowsFor).toHaveBeenCalledWith(
            ['Hello world', 'Second line'],
            [0.1, 0.2],
            120,
            { chunkSeconds: 5 },
        );
    });
});

describe('word timing repair', () => {
    const lyricsWith = (lines: ReadonlyArray<{ text: string; start: number; end: number }>): LyricData => ({
        lines: lines.map(line => ({ fullText: line.text, startTime: line.start, endTime: line.end, words: [] })),
    });

    const answer = (tokens: ReadonlyArray<[string, number, number]>) => ({
        words: tokens.map(([text, start, end]) => ({ text, start, end })),
        coverage: 1,
    });

    const run = async (
        lines: ReadonlyArray<{ text: string; start: number; end: number }>,
        answers: unknown[],
        options: { distribution?: 'proportional' | 'aligned' } = {},
    ) => {
        resolveLocalSongLyrics.mockResolvedValue({ lyrics: lyricsWith(lines) } as never);
        runLineAlignment.mockImplementation(async (_song, _requests, language) => ({
            ok: true,
            language,
            key: 'analysis-key',
            answers,
        }));
        const result = await generateWordTimingLyrics(song, options);
        expect(result.ok).toBe(true);
        if (!result.ok) throw new Error(result.failure);
        const document = parseFoliaLyricDocument(result.fia);
        expect(document).not.toBeNull();
        return document!.lines;
    };

    it('keeps every word inside its own line window even when the windows overlap', async () => {
        // The two rows overlap on purpose (11.8 < 12.2): that is what the aligner's padding produces.
        // 行内按字数均摊之后每行只信自己的窗口，所以重叠窗口会产出重叠的词时间——这是有意的：
        // 行首来自歌词本身（实测误差 ~0.01 s），不再为了「上一行末词」把下一行首词往后推。
        const lines = await run(
            [
                { text: '甲乙丙', start: 10, end: 12.2 },
                { text: '丁戊己', start: 11.8, end: 14 },
            ],
            [
                answer([['甲', 10, 11], ['乙', 11, 12], ['丙', 12, 12.2]]),
                answer([['丁', 12.1, 12.4], ['戊', 12.4, 13.2], ['己', 13.2, 13.9]]),
            ],
        );
        const first = lines[0].words!;
        const second = lines[1].words!;
        expect(first[0].startTime).toBe(10);
        expect(first[first.length - 1].endTime).toBe(lines[0].endTime!);
        expect(second[0].startTime).toBe(11.8);
        expect(second[second.length - 1].endTime).toBe(lines[1].endTime!);
        for (const words of [first, second]) {
            for (let index = 1; index < words.length; index += 1) {
                expect(words[index].startTime).toBeGreaterThanOrEqual(words[index - 1].endTime - 0.001);
            }
        }
    });

    it('spreads a line whose words all came back on the same instant', async () => {
        const lines = await run([{ text: '甲乙丙丁', start: 10, end: 10.4 }], [
            // The aligner can report a word that barely lasts; four of them landing on the same start
            // is what a line crushed against its window end looks like (zero lengths are refused earlier).
            answer([['甲', 10, 10.001], ['乙', 10, 10.001], ['丙', 10, 10.001], ['丁', 10, 10.001]]),
        ]);
        const words = lines[0].words!;
        for (let index = 1; index < words.length; index += 1) {
            expect(words[index].startTime - words[index - 1].startTime).toBeGreaterThanOrEqual(0.03 - 0.001);
        }
    });

    it('derives every word end from the next word start', async () => {
        const lines = await run([{ text: '甲乙丙', start: 10, end: 12 }], [
            answer([['甲', 10.2, 10.5], ['乙', 10.5, 11.2], ['丙', 11.2, 11.8]]),
        ]);
        const words = lines[0].words!;
        for (let index = 0; index + 1 < words.length; index += 1) {
            expect(words[index].endTime).toBeCloseTo(words[index + 1].startTime, 6);
        }
    });

    it('spreads each line by word length by default', async () => {
        const lines = await run([{ text: '甲乙丙', start: 10, end: 12 }], [
            answer([['甲', 10.2, 10.5], ['乙', 10.5, 11.2], ['丙', 11.2, 11.8]]),
        ]);
        const words = lines[0].words!;
        // 默认 proportional：每个词按 trim 后字数（这里各 1）均分行窗；行窗取最终落盘的
        // [line.startTime, line.endTime]（上一步修复会把它抬到 12.03 左右）。
        const lineStart = lines[0].startTime!;
        const lineEnd = lines[0].endTime!;
        const share = (lineEnd - lineStart) / 3;
        expect(words[0].startTime).toBe(lineStart);
        expect(words[1].startTime).toBeCloseTo(lineStart + share, 3);
        expect(words[2].startTime).toBeCloseTo(lineStart + share * 2, 3);
        expect(words[words.length - 1].endTime).toBe(lineEnd);
    });

    it('keeps the aligner rhythm when the preference is aligned', async () => {
        const lines = await run(
            [{ text: '甲乙丙', start: 10, end: 12 }],
            [answer([['甲', 10.2, 10.5], ['乙', 10.5, 11.2], ['丙', 11.9, 11.95]])],
            { distribution: 'aligned' },
        );
        const words = lines[0].words!;
        // aligned 沿用对齐器量出来的相对位置（首末词仍被行窗钉住）；不是默认的等分三等份。
        expect(words[0].startTime).toBe(10);
        expect(words[1].startTime).toBeCloseTo(10.353, 3);
        expect(words[2].startTime).toBe(12);
        expect(words[1].startTime).not.toBeCloseTo(10.667, 3);
    });

    it('ends a line where the singing ends, not where the next line starts', async () => {
        // 歌词说这一行到 12 秒，但人声在 10.9 秒就停了；行窗右端应该跟着人声走。
        const rate = 44100;
        const samples = new Float32Array(rate * 16);
        for (let index = Math.round(10 * rate); index < Math.round(10.9 * rate); index += 1) {
            samples[index] = 0.6 * Math.sin((2 * Math.PI * 220 * index) / rate);
        }
        resolveLocalSongLyrics.mockResolvedValue({
            lyrics: lyricsWith([{ text: '甲乙丙', start: 10, end: 12 }]),
        } as never);
        runLineAlignment.mockImplementation(async (_song, _requests, language, options) => {
            options?.onVocals?.(samples);
            return {
                ok: true,
                language,
                key: 'analysis-key',
                answers: [answer([['甲', 10.1, 10.4], ['乙', 10.5, 10.7], ['丙', 10.7, 11]])],
            };
        });

        const result = await generateWordTimingLyrics(song, { distribution: 'aligned' });
        expect(result.ok).toBe(true);
        if (!result.ok) return;
        const lines = parseFoliaLyricDocument(result.fia)!.lines;
        expect(lines[0].endTime).toBeGreaterThan(10.8);
        expect(lines[0].endTime).toBeLessThan(11.2);
        // 行内最后一个字不超过收尾点太多（留 30 ms 的底）。
        expect(lines[0].words![lines[0].words!.length - 1].endTime).toBeLessThan(11.3);
    });

    it('skips the lines that sit outside the sung span', async () => {
        // 前奏里的行与尾奏里的行本来就唱不到：它们既不该进对齐目标，也不该算进覆盖率分母
        // （否则前奏 30 秒的歌会被自己的前奏判成「对齐覆盖率太低」）。
        const rate = 44100;
        const samples = new Float32Array(rate * 32);
        for (let index = Math.round(10 * rate); index < Math.round(20 * rate); index += 1) {
            samples[index] = 0.6 * Math.sin((2 * Math.PI * 220 * index) / rate);
        }
        resolveLocalSongLyrics.mockResolvedValue({
            lyrics: lyricsWith([
                { text: '前奏', start: 0.5, end: 3 },
                { text: '甲乙丙', start: 10, end: 12 },
                { text: '尾声', start: 30, end: 31 },
            ]),
        } as never);
        runLineAlignment.mockImplementation(async (_song, _requests, language, options) => {
            options?.onVocals?.(samples);
            return {
                ok: true,
                language,
                key: 'analysis-key',
                answers: [
                    { words: [], coverage: 0, reason: 'no model word for this line' },
                    answer([['甲', 10.1, 10.4], ['乙', 10.5, 10.7], ['丙', 10.7, 11]]),
                    { words: [], coverage: 0, reason: 'no model word for this line' },
                ],
            };
        });

        const result = await generateWordTimingLyrics(song);

        expect(result.ok).toBe(true);
        if (!result.ok) return;
        expect(result.unsung.lines).toBe(2);
        expect(result.totalLines).toBe(1);
        const lines = parseFoliaLyricDocument(result.fia)!.lines;
        expect(lines[1].words).toHaveLength(3);
        expect(lines[0].words ?? []).toHaveLength(0);
    });
});
