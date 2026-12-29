import { describe, expect, it, vi } from 'vitest';
import { asrWindowsFor, windowsFromChunks } from '../../../src/services/lyrics/asrLineWindows';
import type { AsrChunk } from '../../../src/utils/lyrics/asrLyrics';

const transcribeMock = vi.hoisted(() => vi.fn());
vi.mock('../../../src/services/analysis/lyricsTranscribe', () => ({
    transcribeLyricAudio: transcribeMock,
}));

// src/utils/lyrics/asrLyrics 的 `AsrChunk` 是听写的形状：一块 = 一段真实语音，只有起止时间。
const chunk = (startSec: number, endSec: number, text: string): AsrChunk => ({ startSec, endSec, text });

describe('windowsFromChunks', () => {
    it('anchors the lines on the transcript, not on the song start', () => {
        // 歌曲 200 秒，人声只在 80-120 秒之间出现（前奏 80 秒、尾奏 80 秒）。
        const windows = windowsFromChunks(
            ['第一句', '第二句'],
            [chunk(80, 100, '第一句'), chunk(100, 120, '第二句')],
            200,
        );
        expect(windows).toHaveLength(2);
        // 均分会把第一句放在 0 秒附近；量出来的时间必须落在语音段里。
        expect(windows[0].start).toBeGreaterThan(79);
        expect(windows[0].end).toBeLessThanOrEqual(101);
        expect(windows[1].start).toBeGreaterThanOrEqual(99);
        expect(windows[1].end).toBeLessThanOrEqual(121);
    });

    it('splits one chunk between the lines it contains', () => {
        const windows = windowsFromChunks(
            ['春眠不觉晓', '处处闻啼鸟'],
            [chunk(10, 20, '春眠不觉晓处处闻啼鸟')],
            200,
        );
        expect(windows[0].start).toBeGreaterThan(9);
        expect(windows[0].end).toBeLessThan(windows[1].start + 0.5);
        expect(windows[1].end).toBeLessThan(21);
        expect(windows[0].start).toBeLessThan(windows[1].start);
    });

    it('fills a misheard line from the gap between its neighbours', () => {
        // 第二句被听成别的字：它必须仍然拿到窗口，而且落在第一、第三句之间。
        const windows = windowsFromChunks(
            ['第一句话', '这一行听错了', '第三句话'],
            [chunk(50, 56, '第一句话'), chunk(58, 64, '第三句话')],
            200,
        );
        expect(windows).toHaveLength(3);
        expect(windows[1].start).toBeGreaterThanOrEqual(windows[0].start);
        expect(windows[1].start).toBeLessThan(windows[2].start);
        expect(windows[1].end).toBeLessThanOrEqual(windows[2].start + 0.1);
        // 第一、三句是量出来的，不能被猜的那句吞掉。
        expect(windows[0].end - windows[0].start).toBeLessThan(8);
    });

    it('returns nothing when there is no transcript', () => {
        expect(windowsFromChunks(['第一句'], [], 200)).toEqual([]);
        expect(windowsFromChunks(['第一句'], [chunk(10, 20, '……')], 200)).toEqual([]);
        expect(windowsFromChunks([], [chunk(10, 20, '第一句')], 200)).toEqual([]);
    });

    it('keeps the order of a repeated chorus', () => {
        const windows = windowsFromChunks(
            ['副歌', '主歌', '副歌'],
            [chunk(20, 24, '副歌'), chunk(40, 50, '主歌'), chunk(120, 126, '副歌')],
            200,
        );
        expect(windows).toHaveLength(3);
        // 第二次副歌必须落在它自己那一段，而不是复用第一次的时间。
        expect(windows[2].start).toBeGreaterThan(100);
        expect(windows[0].start).toBeLessThan(30);
        expect(windows[1].start).toBeGreaterThan(35);
    });

    it('never lets two windows overlap', () => {
        const windows = windowsFromChunks(
            ['很短', '很长的一句话在这里', '第三句'],
            [chunk(10, 12, '很短很长的一句话在这里'), chunk(12, 14, '第三句')],
            60,
        );
        for (let index = 1; index < windows.length; index += 1) {
            expect(windows[index].start).toBeGreaterThanOrEqual(windows[index - 1].end);
        }
        expect(windows[windows.length - 1].end).toBeLessThanOrEqual(14.5);
    });

    it('places an unmatched opening line backwards from the first line it did hear', () => {
        // 前奏里没有词，听写只认出了第二行。首行必须被放回第一行之前的一小段，而不是被拉满整个前奏
        // ——拉满会把首行的时间摊到前奏上，误差可以达到十几秒。
        const windows = windowsFromChunks(
            ['开场白的一句话', '第一句', '第二句'],
            [chunk(100, 104, '第二句')],
            200,
        );
        expect(windows).toHaveLength(3);
        expect(windows[0].start).toBeGreaterThan(80);
        expect(windows[0].start).toBeLessThan(windows[1].start);
        expect(windows[1].end).toBeLessThanOrEqual(windows[2].start + 0.1);
    });

    it('still anchors a line whose opening characters were misheard', () => {
        // 真实听写把“陈年的伤疤 渴望温柔触碰”听成了“执念的伤痕，渴望温柔碰触”：
        // 开头几个字不同，但这一行仍必须直接锚在它真正唱出的位置（约 35.5 秒），
        // 而不是被当成未匹配的开场白、从后面的行倒推回去。
        const windows = windowsFromChunks(
            ['陈年的伤疤 渴望温柔触碰', '依依缠绵 罔顾星象命数', '撕裂的心扉 你用爱弥补'],
            [
                chunk(24, 49, '执念的伤痕，渴望温柔碰触。一缠绵，万古心相明处。'),
                chunk(48, 73, '映出撕裂的心扉，你用爱封堵。'),
            ],
            120,
            (from, to) => [{ from: Math.max(from, 35.5), to }],
        );
        expect(windows[0].start).toBeGreaterThan(34.5);
        expect(windows[0].start).toBeLessThan(37);
        expect(windows[2].start).toBeGreaterThan(48);
        expect(windows[0].start).toBeLessThan(windows[1].start);
        expect(windows[1].start).toBeLessThan(windows[2].start);
    });

    it('does not let an overlapping chunk pull a line end into the earlier window', () => {
        // 第二个 ASR 窗口以第一个窗口的尾巴开头（真实听写的 1 秒重叠）。不删掉重复前缀时，
        // 第一行会在第一个窗口内“提前唱完”，行尾早了接近 1 秒。
        const windows = windowsFromChunks(
            ['abcdefgh', 'ijklmn'],
            [
                chunk(0, 5, 'abcdefg'),
                chunk(4, 9, 'defgh ijklmn'),
            ],
            30,
        );
        expect(windows[0].end).toBeGreaterThan(5.8);
        expect(windows[0].end).toBeLessThan(7);
        expect(windows[1].start).toBeGreaterThanOrEqual(windows[0].end);
    });
});

describe('asrWindowsFor', () => {
    it('reads voice activity from the 16 kHz model samples, not the 44.1 kHz stem', async () => {
        // textTimingRun 交给它的 samples 是重采样到 16 kHz 的；把 16 kHz 当 44.1 kHz 读，
        // 35 秒才出现的人声会被算到错误的时间位置。这里的人声只在 36–49 秒出现。
        transcribeMock.mockResolvedValue({
            chunks: [chunk(24, 49, '第一句第二句')],
        });
        const samples = new Float32Array(60 * 16000);
        for (let index = 36 * 16000; index < 49 * 16000; index += 1) samples[index] = 0.5;
        const windows = await asrWindowsFor(['第一句', '第二句'], samples, 60);
        expect(windows).not.toBeNull();
        expect(windows![0].start).toBeGreaterThan(35);
        expect(windows![0].start).toBeLessThan(37);
        expect(windows![1].end).toBeLessThan(50);
        expect(windows![1].end).toBeGreaterThan(48);
    });

    it('keeps a quiet opening line when the chorus is much louder', async () => {
        transcribeMock.mockResolvedValue({
            chunks: [chunk(10, 35, '第一句第二句')],
        });
        const samples = new Float32Array(60 * 16000);
        // 开头第一句比副歌轻很多（约 8% 的峰值），但仍在唱；旧的整曲峰值 18% 门限会把它当静音。
        for (let index = 19 * 16000; index < 22 * 16000; index += 1) samples[index] = 0.04;
        for (let index = 30 * 16000; index < 55 * 16000; index += 1) {
            samples[index] = index % 1600 < 80 ? 0.5 : 0.075;
        }
        const windows = await asrWindowsFor(['第一句', '第二句'], samples, 60);
        expect(windows).not.toBeNull();
        expect(windows![0].start).toBeGreaterThan(18);
        expect(windows![0].start).toBeLessThan(20);
    });
});
