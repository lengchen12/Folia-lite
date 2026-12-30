import { describe, expect, it, vi, beforeEach } from 'vitest';

const getLocalSongsWithLyrics = vi.fn();

vi.mock('../../../src/services/db', () => ({
    getLocalSongsWithLyrics: (...args: unknown[]) => getLocalSongsWithLyrics(...args),
}));

import {
    DEFAULT_FOREIGN_THRESHOLD,
    censusLines,
    censusText,
    clampForeignThreshold,
    needsTranslation,
    resetLanguageScanCache,
    scanLibraryLanguages,
    songsNeedingTranslation,
    songsWorthTranslating,
    userLanguageOfLocale,
    type LibraryLanguageEntry,
} from '../../../src/services/lyrics/lyricsLanguage';
import type { LocalSong } from '../../../src/types';

// test/unit/services/lyricsLanguage.test.ts
// 判据只有一条：**正文里不属于用户当前语言的字符占比 > 阈值**（默认 20%）就该被翻译。
// 这里测的是边界：中文歌夹多少英文算「值得翻译」、阈值能不能改、用户语言怎么映射。

const song = (id: string, text: string, extra: Partial<LocalSong> = {}): LocalSong => ({
    id,
    filePath: 'D:/music/' + id + '.flac',
    title: 'song-' + id,
    importedMetadata: { title: 'song-' + id, artistNames: ['artist'], albumName: 'album' },
    localLyricsContent: text,
    ...extra,
} as unknown as LocalSong);

const censusOf = (text: string) => censusLines(censusText(text));
const lines = (...items: string[]) => censusOf(items.join('\n'));
const HAN_LINE = '春眠不觉晓处处闻啼鸟';
const HAN20 = '春眠不觉晓处处闻啼鸟夜来风雨声花落知多少';

describe('censusText', () => {
    it('drops timestamps, word tags, credits and translation lines', () => {
        const lines = censusText([
            '[00:01.00]<00:01.00>春天',
            '作词：某人',
            '// a translated line',
            '~ a romanized line',
            '[00:02.00]下雨',
            '',
        ].join('\n'));
        expect(lines.map(line => line.text)).toEqual(['春天', '下雨']);
    });

    it('counts scripts per line', () => {
        const [line] = censusText('你好 world');
        expect(line.census.han).toBe(2);
        expect(line.census.latin).toBe(5);
    });
});

describe('needsTranslation', () => {
    it('flags a fully foreign text for a Chinese UI', () => {
        const need = needsTranslation(censusOf('Never gonna give you up'), 'zh');
        expect(need.needed).toBe(true);
        expect(need.reason).toBe('foreign');
        expect(need.foreignShare).toBeCloseTo(1, 5);
    });

    it('does not flag an English text for an English UI', () => {
        expect(needsTranslation(censusOf('Never gonna give you up'), 'en').needed).toBe(false);
    });

    it('keeps a Chinese song with one English hook line below the 20% default', () => {
        const need = needsTranslation(lines(HAN_LINE, HAN_LINE, HAN_LINE, HAN_LINE, HAN_LINE, HAN_LINE, HAN_LINE, 'never gonna'), 'zh');
        expect(need.needed).toBe(false);
        expect(need.foreignShare).toBeLessThan(DEFAULT_FOREIGN_THRESHOLD);
    });

    it('flags the song once more than 20% of its lines are foreign', () => {
        // 6 行汉字 + 2 行英文 = 25% 行，过默认的 20%。
        const need = needsTranslation(lines(HAN_LINE, HAN_LINE, HAN_LINE, HAN_LINE, HAN_LINE, HAN_LINE, 'never gonna', 'give you up'), 'zh');
        expect(need.needed).toBe(true);
        expect(need.foreignLines).toBe(2);
        expect(need.lineCount).toBe(8);
        expect(need.foreignShare).toBeCloseTo(0.25, 5);
    });

    it('honours an explicit threshold: 13% of lines foreign is enough at 10%', () => {
        const need = needsTranslation(lines(HAN_LINE, HAN_LINE, HAN_LINE, HAN_LINE, HAN_LINE, HAN_LINE, HAN_LINE, 'give you up'), 'zh', 0.1);
        expect(need.needed).toBe(true);
        expect(need.foreignShare).toBeCloseTo(1 / 8, 5);
    });

    it('treats Japanese kana as foreign for a Chinese UI', () => {
        expect(needsTranslation(censusOf('きみのこえ なみだ'), 'zh').needed).toBe(true);
    });

    it('counts Japanese lines whose dominant script is Han as foreign for a Chinese UI', () => {
        const need = needsTranslation(lines(
            '水面に散った 琥珀の枯れ叶を',
            '月の雫を 左手に',
            '風つまびく音符にして',
            '想い伝える',
        ), 'zh');
        expect(need.foreignLines).toBe(4);
        expect(need.foreignShare).toBeCloseTo(1, 5);
        expect(need.needed).toBe(true);
    });

    it('treats Chinese as foreign for an Indonesian UI (Latin scripts only)', () => {
        expect(needsTranslation(censusOf(HAN20), 'id').needed).toBe(true);
    });
});

describe('userLanguageOfLocale', () => {
    it('maps the UI locale to a lyric language', () => {
        expect(userLanguageOfLocale('zh-CN')).toBe('zh');
        expect(userLanguageOfLocale('zh-TW')).toBe('zh');
        expect(userLanguageOfLocale('ja-JP')).toBe('ja');
        expect(userLanguageOfLocale('ko')).toBe('ko');
        expect(userLanguageOfLocale('en')).toBe('en');
        expect(userLanguageOfLocale('in')).toBe('id');
        expect(userLanguageOfLocale('id-ID')).toBe('id');
        expect(userLanguageOfLocale('ru-RU')).toBe('ru');
        expect(userLanguageOfLocale('xx')).toBe('other');
    });
});

describe('clampForeignThreshold', () => {
    it('keeps the threshold inside 5%–95% and falls back on nonsense', () => {
        expect(clampForeignThreshold(0)).toBe(0.05);
        expect(clampForeignThreshold(1)).toBe(0.95);
        expect(clampForeignThreshold(Number.NaN)).toBe(DEFAULT_FOREIGN_THRESHOLD);
    });
});

describe('scanLibraryLanguages', () => {
    beforeEach(() => {
        getLocalSongsWithLyrics.mockReset();
        resetLanguageScanCache();
    });

    it('caches the scan until the library signature changes', async () => {
        getLocalSongsWithLyrics.mockResolvedValue([song('a', HAN20), song('b', 'Never gonna give you up')]);
        const first = await scanLibraryLanguages({ target: 'zh' });
        const second = await scanLibraryLanguages({ target: 'zh' });
        expect(second).toBe(first);
        expect(second[0]).toBe(first[0]);
        const byId = Object.fromEntries(first.map(entry => [entry.songId, entry]));
        expect(byId.a.need.needed).toBe(false);
        expect(byId.b.need.needed).toBe(true);
        expect(songsWorthTranslating(first).map(entry => entry.songId)).toEqual(['b']);
    });

    it('re-scans when the language or the threshold changes', async () => {
        getLocalSongsWithLyrics.mockResolvedValue([song('a', [HAN_LINE, HAN_LINE, HAN_LINE, HAN_LINE, HAN_LINE, HAN_LINE, HAN_LINE, 'give you up'].join('\n'))]);
        const chinese = await scanLibraryLanguages({ target: 'zh' });
        expect(chinese[0].need.needed).toBe(false);
        const loose = await scanLibraryLanguages({ target: 'zh', foreignThreshold: 0.1 });
        expect(loose[0].need.needed).toBe(true);
        const indonesian = await scanLibraryLanguages({ target: 'id', foreignThreshold: 0.1 });
        expect(indonesian[0].need.needed).toBe(true);
    });

    it('prefers a non-empty translation over counting a song as needing one', async () => {
        getLocalSongsWithLyrics.mockResolvedValue([
            song('a', 'Never gonna give you up', { localTranslationLyricsContent: '不会再放弃你' } as Partial<LocalSong>),
        ]);
        const entries = await scanLibraryLanguages({ target: 'zh' });
        expect(entries[0].hasTranslation).toBe(true);
        expect(songsNeedingTranslation(entries)).toEqual([]);
    });

    it('ignores songs without any lyric text', async () => {
        getLocalSongsWithLyrics.mockResolvedValue([song('a', '')]);
        await expect(scanLibraryLanguages({ target: 'zh' })).resolves.toEqual([]);
    });

    it('ignores word-by-word timestamps, including inline square brackets', () => {
        // 逐字稿常见写法：时间戳夹在字与字之间，剥完后应该只剩汉字。
        const lines = censusText('<00:00.31>\u83ca<00:00.62>\u6210[00:00.93]\u719f');
        const census = censusLines(lines);
        expect(census.dominant).toBe('han');
        expect(census.total).toBe(3);
    });

    it('does not let digits inflate the foreign share', () => {
        const census = censusLines(censusText('2024 \u5e74\u590f\u5929 90 \u5206\u949f'));
        expect(census.dominant).toBe('han');
        const need = needsTranslation(census, 'zh');
        expect(need.needed).toBe(false);
        expect(need.foreignShare).toBe(0);
    });

    it('a Chinese word-by-word lyric is not worth translating', async () => {
        getLocalSongsWithLyrics.mockResolvedValue([
            song('a', '[00:00.31]\u83ca[00:00.62]\u6210[00:00.93]\u719f[00:01.25]\u65f6<00:01.87>-<00:02.50>\u9648'),
        ]);
        const entries = await scanLibraryLanguages({ target: 'zh', force: true });
        expect(entries[0].need.needed).toBe(false);
        expect(songsWorthTranslating(entries)).toEqual([]);
    });

    it('tells the list which field the counted text came from', async () => {
        getLocalSongsWithLyrics.mockResolvedValue([
            song('a', '', { localSidecarLyricsContent: '[00:01.00]hello world\n[00:02.00]goodbye now' }),
            song('b', '[00:01.00]\u4f60\u597d\u4e16\u754c', { embeddedLyricsContent: '[00:01.00]never used' }),
        ]);
        const rows = await scanLibraryLanguages({ target: 'zh', force: true });
        const a = rows.find(row => row.songId === 'a');
        const b = rows.find(row => row.songId === 'b');
        expect(a?.sourceField).toBe('localSidecarLyricsContent');
        expect(a?.totalChars).toBeGreaterThan(0);
        expect(a?.sampleText).toContain('hello world');
        expect(a?.sampleText).not.toContain('[00:01.00]');
        expect(b?.sourceField).toBe('localLyricsContent');
    });

    it('returns rows shaped for the list', async () => {
        getLocalSongsWithLyrics.mockResolvedValue([song('a', 'Never gonna give you up')]);
        const [entry] = await scanLibraryLanguages({ target: 'zh' });
        const expected: Partial<LibraryLanguageEntry> = {
            songId: 'a',
            title: 'song-a',
            artist: 'artist',
            dominant: 'latin',
            hasTranslation: false,
        };
        expect(entry).toMatchObject(expected);
        expect(entry.foreignShare).toBeCloseTo(1, 5);
    });
});

describe('censusText on .fia documents', () => {
    it('counts lyric lines, not the JSON keys of the document', () => {
        // A stored library copy can be a serialized .fia document. Counting it line by line used
        // to count the JSON keys as Latin text (a Chinese song showed up as 97.9% foreign).
        const fia = JSON.stringify({
            format: 'folia-lyricdata',
            version: 1,
            lyrics: {
                lines: [
                    { fullText: 'first line', startTime: 0, endTime: 1, words: [] },
                    { fullText: 'second line', startTime: 1, endTime: 2, words: [] },
                ],
            },
        });
        const census = censusText(fia);
        expect(census).toHaveLength(2);
        expect(census[0].text).toBe('first line');
        expect(census[1].text).toBe('second line');
    });
});
