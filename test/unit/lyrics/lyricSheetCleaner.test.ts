import { describe, expect, it } from 'vitest';
import {
    cleanLyricSheet,
    dominantSheetLanguage,
    scriptOfLanguage,
    splitScriptSegments,
} from '@/utils/lyrics/lyricSheetCleaner';

// test/unit/lyrics/lyricSheetCleaner.test.ts
// 第一步「清洗」的规则（2026-12-03）：不删行、不丢文本，只把每行规范成一种语言。
// 最容易出错的三处都用真实歌词的形状钉住：句尾标点、词内撇号、俄语夹中文译文。

describe('cleanLyricSheet', () => {
    it('turns punctuation into spaces and folds the whitespace', () => {
        const { lines } = cleanLyricSheet([
            { fullText: '  你好，世界！  ' },
            { fullText: '我  想 和 你 一 起 走 。' },
        ]);
        expect(lines[0].text).toBe('你好 世界');
        expect(lines[1].text).toBe('我 想 和 你 一 起 走');
        expect(lines[0].alignable).toBe(true);
    });

    it('normalizes full-width letters and curly quotes', () => {
        const { lines } = cleanLyricSheet([{ fullText: 'Ｈｅｌｌｏ ‘ｗｏｒｌｄ’' }], { language: 'en' });
        // NFKC 把全角字母变成半角，弯引号先变直引号；句首/句尾的引号是标点，被换成空格。
        expect(lines[0].text).toBe('Hello world');
    });

    it('keeps apostrophes and hyphens inside a word', () => {
        const { lines } = cleanLyricSheet([{ fullText: "don't stop twenty-one" }], { language: 'en' });
        expect(lines[0].text).toBe("don't stop twenty-one");
    });

    it('moves the other language of a mixed line into the translation', () => {
        // 俄语歌的实况：俄语原词和中文译文挤在同一行，中间一大串空格。
        const { lines } = cleanLyricSheet(
            [{ fullText: 'Далеко в поле ветер шумит          远方田野里风在呼啸', startTime: 12, endTime: 16 }],
            { language: 'cyrillic' },
        );
        expect(lines[0].text).toBe('Далеко в поле ветер шумит');
        expect(lines[0].translation).toBe('远方田野里风在呼啸');
        expect(lines[0].startTime).toBe(12);
        expect(lines[0].endTime).toBe(16);
    });

    it('keeps a line that has no sung text at all, and only marks it unalignable', () => {
        const { lines } = cleanLyricSheet([
            { fullText: '远方田野里风在呼啸', startTime: 12, endTime: 16 },
            { fullText: '纯音乐，请欣赏' },
        ], { language: 'cyrillic' });
        // 不丢行：两行进两行出。
        expect(lines).toHaveLength(2);
        expect(lines[0].text).toBe('远方田野里风在呼啸');
        expect(lines[0].alignable).toBe(false);
        expect(lines[1].alignable).toBe(false);
    });

    it('never drops a line, even a credit line', () => {
        const { lines } = cleanLyricSheet([
            { fullText: '作词 : Will Jennings' },
            { fullText: 'Every night in my dreams' },
        ], { language: 'en' });
        expect(lines).toHaveLength(2);
        expect(lines[0].alignable).toBe(false);
        expect(lines[1].alignable).toBe(true);
        // 制作名单的文本原样留着，只是不送对齐器。
        expect(lines[0].text).toContain('作词');
    });

    it('keeps the word timings while the text does not change', () => {
        const words = [{ text: '你好', startTime: 10, endTime: 10.5 }];
        const { lines } = cleanLyricSheet([{ fullText: '你好', startTime: 10, endTime: 11, words }]);
        expect(lines[0].words).toEqual(words);
        expect(lines[0].changed).toBe(false);
    });

    it('drops the word timings once the text has been rewritten', () => {
        const words = [{ text: '你好', startTime: 10, endTime: 10.5 }];
        const { lines } = cleanLyricSheet([{ fullText: '你好，', startTime: 10, endTime: 11, words }]);
        expect(lines[0].text).toBe('你好');
        expect(lines[0].words).toBeUndefined();
        expect(lines[0].changed).toBe(true);
    });

    it('counts how many lines it actually rewrote', () => {
        const { changedLines } = cleanLyricSheet([
            { fullText: 'hello' },
            { fullText: 'hello，world' },
        ]);
        expect(changedLines).toBe(1);
    });
});

describe('script helpers', () => {
    it('maps the models and the other scripts to their script', () => {
        expect(scriptOfLanguage('zh')).toBe('han');
        expect(scriptOfLanguage('en')).toBe('latin');
        expect(scriptOfLanguage('cyrillic')).toBe('cyrillic');
    });

    it('splits a line into runs of one script', () => {
        expect(splitScriptSegments('Далеко в поле 远方田野')).toEqual([
            { script: 'cyrillic', text: 'Далеко' },
            { script: 'cyrillic', text: 'в' },
            { script: 'cyrillic', text: 'поле' },
            { script: 'han', text: '远方田野' },
        ]);
    });

    it('reads the sheet language as the script with the most characters', () => {
        expect(dominantSheetLanguage([
            { fullText: 'Далеко в поле' },
            { fullText: '远方田野里风在呼啸，我在这里等你回来' },
        ])).toBe('han');
        expect(dominantSheetLanguage([
            { fullText: 'Далеко в поле ветер шумит' },
            { fullText: '远方' },
        ])).toBe('cyrillic');
    });
});
