import { describe, expect, it } from 'vitest';
import type { LyricData } from '@/types';
import {
    MIN_LINE_COVERAGE,
    alignLanguageFor,
    alignRequestLines,
    applyAlignedWordTiming,
    divideTimedLinesByLength,
    looksInstrumentalLyrics,
    planLyricAlignment,
    redistributeWordsByLength,
    redistributeWordsBlended,
    wordsFromAlignedLine,
    type AlignLineResult,
} from '@/utils/lyrics/wordTiming';

// test/unit/lyrics/wordTiming.test.ts
// 逐字歌词里「对齐读数 → Line.words」的纯函数：请求哪些行、选哪个模型、词时间怎么落回 fullText，
// 以及哪一行/整首算失败（失败一律保留行级歌词）。

const line = (fullText: string, startTime: number, endTime: number, words = [{ text: fullText, startTime, endTime }]) => ({
    fullText,
    startTime,
    endTime,
    words,
});

const lyrics = (lines: ReturnType<typeof line>[], isWordByWord = false): LyricData => ({ lines, isWordByWord });

const answer = (words: Array<[string, number, number]>, coverage = 1, reason?: string): AlignLineResult => ({
    words: words.map(([text, start, end]) => ({ text, start, end })),
    coverage,
    reason,
});

describe('alignLanguageFor', () => {
    it('picks the model the sheet is mostly written in, not the one with one stray character', () => {
        expect(alignLanguageFor([{ fullText: 'hello world' }])).toBe('en');
        // 一首中文歌：英文译行占少数，仍然用中文模型。
        expect(alignLanguageFor([
            { fullText: '我曾经跨过山和大海' },
            { fullText: '也穿过人山人海' },
            { fullText: 'I once crossed mountains and seas' },
        ])).toBe('zh');
        // 英文歌带中文翻译：中文那一行不该把整首拖进中文模型。
        expect(alignLanguageFor([
            { fullText: 'Every night in my dreams' },
            { fullText: 'I see you, I feel you' },
            { fullText: '每个夜晚在我梦里' },
        ])).toBe('en');
        expect(alignLanguageFor([])).toBe('en');
    });

    it('drops the translation line that starts at the same instant as its original', () => {
        // 双语 LRC：原文和译文同一时间戳，取先出现的那条。
        expect(alignLanguageFor([
            { fullText: 'Every night in my dreams', startTime: 16.82 },
            { fullText: '每个夜晚在我梦里', startTime: 16.82 },
            { fullText: 'I see you, I feel you', startTime: 19.78 },
            { fullText: '我看到你，我感觉到你', startTime: 19.78 },
        ])).toBe('en');
        expect(alignLanguageFor([
            { fullText: '每个夜晚在我梦里', startTime: 16.82 },
            { fullText: 'Every night in my dreams', startTime: 16.82 },
        ])).toBe('zh');
    });

    it('believes a Chinese song title over an English sheet', () => {
        expect(alignLanguageFor([{ fullText: 'hello world' }], '晴天 - 周杰伦')).toBe('zh');
        expect(alignLanguageFor([{ fullText: '你好世界' }], 'Hello - Someone')).toBe('zh');
    });

    it('ignores credits and notes when voting', () => {
        expect(alignLanguageFor([
            { fullText: '作词: Will Jennings / James Horner' },
            { fullText: 'Every night in my dreams' },
            { fullText: '【此版本为正式授权翻唱作品】' },
        ])).toBe('en');
    });
});

describe('planLyricAlignment', () => {
    it('reads a bilingual English sheet as English even when the title is Chinese', () => {
        // 「Wolven Storm 狼之风暴」：24 行英文原词 + 24 行中文译文交替。标题里的汉字曾把整首拖进
        // 中文模型，译文行又被当成对齐目标。
        const plan = planLyricAlignment([
            { fullText: 'The wolf will come at night' },
            { fullText: '狼会在夜里来' },
            { fullText: 'And take the child away' },
            { fullText: '把孩子带走' },
        ], 'Wolven Storm 狼之风暴 - 戴韩安妮');
        expect(plan.language).toBe('en');
        expect([...plan.translations].sort()).toEqual([1, 3]);
        expect(plan.unsupported).toBeNull();
    });

    it('marks translations that share the start of their original, without counting them in the vote', () => {
        const plan = planLyricAlignment([
            { fullText: '每个夜晚在我梦里', startTime: 16.82 },
            { fullText: 'Every night in my dreams', startTime: 16.82 },
            { fullText: '我看到你', startTime: 19.78 },
            { fullText: 'I see you', startTime: 19.78 },
        ]);
        expect(plan.language).toBe('zh');
        expect([...plan.translations].sort()).toEqual([1, 3]);
    });

    it('names a script neither model reads instead of handing it to the Chinese one', () => {
        const plan = planLyricAlignment([
            { fullText: 'За тебя, моя страна' },
            { fullText: '歌唱动荡的青春' },
            { fullText: 'Вперёд, товарищи' },
        ]);
        expect(plan.unsupported).toBe('cyrillic');
    });

    it('names kana for a Japanese sheet with Chinese translations, even when kanji outnumber it', () => {
        const plan = planLyricAlignment([
            { fullText: '君が前に付き合っていた人のこと 当你向我坦白', startTime: 25.53 },
            { fullText: '僕に打ち明けてくれたとき 你与前任的往事时', startTime: 31.44 },
            { fullText: '寂しい思いをさせてしまったね 让你觉得难过了吧', startTime: 43.21 },
        ]);
        expect(plan.unsupported).toBe('kana');
        expect(planLyricAlignment([
            { fullText: '君が前に付き合っていた人のこと 当你向我坦白', startTime: 25.53 },
        ], '', 'zh').unsupported).toBeNull();
    });

    it('treats a Latin line sandwiched by Chinese ones as a translation', () => {
        // 中文歌里夹一行拉丁文字、左右都是中文：它几乎不可能是一行独立演唱的英文词，
        // 更可能是这行中文的译法。判成译文只是不让它进对齐目标，不影响语言判定。
        const plan = planLyricAlignment([
            { fullText: '我们走在大路上' },
            { fullText: 'Oh oh oh' },
            { fullText: '意气风发斗志昂扬' },
        ]);
        expect(plan.language).toBe('zh');
        expect([...plan.translations]).toEqual([1]);
    });

    it('keeps an overridden language instead of voting the sheet back', () => {
        // 《狼之风暴》：表里是英文原词 + 中文译文，但这版实际唱中文。用户点名 zh 后，
        // 投票不许把它翻回去，英文行反而成了译文。
        const lines = [
            { fullText: 'These scars long have yearned for your tender caress' },
            { fullText: '陈年的伤疤 渴望温柔触碰' },
        ];
        const auto = planLyricAlignment(lines);
        expect(auto.language).toBe('en');
        const forced = planLyricAlignment(lines, '', 'zh');
        expect(forced.language).toBe('zh');
        expect([...forced.translations]).toEqual([0]);
    });

    it('lets an override speak up for a script no model reads', () => {
        // 俄语歌没有模型，但用户点了「英文」时不该再说「没有模型」——那条信息只属于自动判定。
        const lines = [{ fullText: 'За тебя, моя страна' }];
        expect(planLyricAlignment(lines).unsupported).toBe('cyrillic');
        expect(planLyricAlignment(lines, '', 'en').unsupported).toBeNull();
    });
});

describe('looksInstrumentalLyrics', () => {
    it('recognises the one-line placeholder an instrumental track carries', () => {
        expect(looksInstrumentalLyrics(['纯音乐，请欣赏'])).toBe(true);
        expect(looksInstrumentalLyrics(['作曲 : John Williams', '纯音乐，请欣赏'])).toBe(true);
        expect(looksInstrumentalLyrics(['This is an instrumental piece'])).toBe(true);
        expect(looksInstrumentalLyrics(['我们走在大路上'])).toBe(false);
        // 两行以上的歌词不像占位符，哪怕其中一行提到了纯音乐。
        expect(looksInstrumentalLyrics(['我们走在大路上', '意气风发', '纯音乐，请欣赏'])).toBe(false);
    });
});

describe('alignRequestLines', () => {
    it('asks only about lines with text and a usable window, in line order', () => {
        const requested = alignRequestLines(lyrics([
            line('first', 1, 2),
            line('   ', 2, 3),
            line('no window', Number.NaN, 4),
            line('backwards', 5, 4),
            line('last', 6, 7),
        ]));
        expect(requested).toEqual([
            { text: 'first', start: 1, end: 2 },
            { text: 'last', start: 6, end: 7 },
        ]);
    });
});

describe('wordsFromAlignedLine', () => {
    it('keeps the text joining back exactly, leaving the gap on the word before it', () => {
        const words = wordsFromAlignedLine('hello world', answer([['hello', 1, 1.5], ['world', 1.6, 2.1]]));
        expect(words).toEqual([
            { text: 'hello ', startTime: 1, endTime: 1.5 },
            { text: 'world', startTime: 1.6, endTime: 2.1 },
        ]);
        expect(words?.map(word => word.text).join('')).toBe('hello world');
    });

    it('places one Chinese character per token', () => {
        const words = wordsFromAlignedLine('你好世界', answer([['你', 0.5, 0.7], ['好', 0.7, 0.9], ['世', 1.0, 1.2], ['界', 1.2, 1.4]]));
        expect(words).toEqual([
            { text: '你', startTime: 0.5, endTime: 0.7 },
            { text: '好', startTime: 0.7, endTime: 0.9 },
            { text: '世', startTime: 1.0, endTime: 1.2 },
            { text: '界', startTime: 1.2, endTime: 1.4 },
        ]);
    });

    it('puts a leading gap on the first word, so the text still round-trips', () => {
        const words = wordsFromAlignedLine('  hello', answer([['hello', 0.2, 0.8]]));
        expect(words).toEqual([{ text: '  hello', startTime: 0.2, endTime: 0.8 }]);
    });

    it('matches a lower-cased English token but keeps the line spelling', () => {
        // The English model answers in lower case; refusing those lines threw away every English song.
        const words = wordsFromAlignedLine('Every night in my dreams', answer([
            ['every', 0.5, 0.7],
            ['night', 0.7, 1.0],
            ['in', 1.0, 1.1],
            ['my', 1.1, 1.2],
            ['dreams', 1.2, 1.6],
        ]));
        expect(words).toEqual([
            { text: 'Every ', startTime: 0.5, endTime: 0.7 },
            { text: 'night ', startTime: 0.7, endTime: 1.0 },
            { text: 'in ', startTime: 1.0, endTime: 1.1 },
            { text: 'my ', startTime: 1.1, endTime: 1.2 },
            { text: 'dreams', startTime: 1.2, endTime: 1.6 },
        ]);
        expect(words?.map(word => word.text).join('')).toBe('Every night in my dreams');
    });

    it('takes the earliest case-insensitive match, not a later exact-case duplicate', () => {
        // 'You ... you': an exact-case search for `you` skipped the opening word and found the later
        // one, then the next token (`have`) could not fit and the whole line was dropped.
        const words = wordsFromAlignedLine('You have come to show you go on', answer([
            ['you', 49.34, 50.03],
            ['have', 50.03, 50.09],
            ['come', 50.42, 50.9],
            ['to', 51.15, 51.42],
            ['show', 51.45, 52.19],
            ['you', 52.19, 53.0],
            ['go', 53.81, 55.04],
            ['on', 55.04, 56.82],
        ]));
        expect(words?.map(word => word.text).join('')).toBe('You have come to show you go on');
        expect(words?.[0]).toEqual({ text: 'You ', startTime: 49.34, endTime: 50.03 });
    });

    it('refuses a line the aligner refused, or one that covered less than half of it', () => {
        expect(wordsFromAlignedLine('hello', answer([['hello', 0, 1]], 1, 'no words'))).toBeNull();
        expect(wordsFromAlignedLine('hello', answer([['hello', 0, 1]], MIN_LINE_COVERAGE - 0.01))).toBeNull();
        expect(wordsFromAlignedLine('hello', answer([['hello', 0, 1]], MIN_LINE_COVERAGE))).not.toBeNull();
    });

    it('keeps a line whose only leftover is punctuation', () => {
        // 标签里的歌词常常每行都以「，」「。」结尾，而对齐器从不返回标点。旧逻辑把这类行的残余
        // 当成「词表跑偏」整行作废——整首歌于是 0 覆盖（《2002年的第一场雪》28 行全废）。
        const words = wordsFromAlignedLine('你好世界，', answer([
            ['你', 0.5, 0.7],
            ['好', 0.7, 0.9],
            ['世', 1.0, 1.2],
            ['界', 1.2, 1.4],
        ]));
        expect(words?.map(word => word.text)).toEqual(['你', '好', '世', '界，']);
        expect(words?.map(word => word.text).join('')).toBe('你好世界，');
    });

    it('refuses a line whose leftover still has letters or digits', () => {
        // 残余里还有字，说明对齐器的词表和歌词不是同一份，这时不能猜。
        expect(wordsFromAlignedLine('hello world', answer([['hello', 0.5, 0.6], ['world', 0.6, 0.9]]))).not.toBeNull();
        expect(wordsFromAlignedLine('hello world 再见', answer([['hello', 0.5, 0.6], ['world', 0.6, 0.9]]))).toBeNull();
    });

    it('refuses non-monotonic times and word lists that diverge from the lyric text', () => {
        expect(wordsFromAlignedLine('hello world', answer([['hello', 0.5, 0.6], ['world', 0.55, 0.9]]))).toBeNull();
        expect(wordsFromAlignedLine('hello world', answer([['hello', 0.5, 0.6], ['word', 0.6, 0.9]]))).toBeNull();
        // A token list that stops short of trailing words is a divergence too, not a short line.
        expect(wordsFromAlignedLine('hello world', answer([['hello', 0.5, 0.6]]))).toBeNull();
    });

    it('refuses tokens whose text is not the line text in order', () => {
        expect(wordsFromAlignedLine('hello world', answer([['world', 0.5, 0.6], ['hello', 0.6, 0.9]]))).toBeNull();
    });
});

describe('applyAlignedWordTiming', () => {
    it('replaces only the lines it could place, and keeps isWordByWord honest', () => {
        const source = lyrics([
            line('one', 0, 1),
            line('two', 1, 2),
            line('three', 2, 3),
        ]);
        const applied = applyAlignedWordTiming(source, [
            answer([['one', 0.1, 0.9]]),
            answer([], 0.2, 'no words'),
            answer([['three', 2.1, 2.9]]),
        ]);
        expect(applied.alignedLines).toBe(2);
        expect(applied.totalLines).toBe(3);
        expect(applied.lyrics.isWordByWord).toBe(false);
        expect(applied.lyrics.lines[1].words).toEqual(source.lines[1].words);
        expect(applied.lyrics.lines[0].words?.[0].startTime).toBe(0.1);
        // The input is not mutated.
        expect(source.lines[0].words?.[0].startTime).toBe(0);
    });

    it('claims word-by-word only when every asked line was placed', () => {
        const source = lyrics([line('hello', 0, 1)], false);
        expect(applyAlignedWordTiming(source, [answer([['hello', 0.1, 0.9]])]).lyrics.isWordByWord).toBe(true);
        // Nothing asked (no usable line): leave the flag as it was.
        expect(applyAlignedWordTiming(lyrics([line('   ', 0, 1)]), []).lyrics.isWordByWord).toBe(false);
    });

    it('throws when the answers do not match the lines that were asked', () => {
        expect(() => applyAlignedWordTiming(lyrics([line('hello', 0, 1)]), [])).toThrow(/answers for/);
    });
});

describe('redistributeWordsByLength', () => {
    const word = (text: string, startTime: number, endTime: number) => ({ text, startTime, endTime });
    const withWords = (fullText: string, startTime: number, endTime: number, words: ReturnType<typeof word>[]) => ({
        fullText,
        startTime,
        endTime,
        words,
    });

    it('splits an equal-length line into equal shares, first word on the line start', () => {
        const result = redistributeWordsByLength(withWords('甲乙丙', 10, 12, [
            word('甲', 10.5, 10.7),
            word('乙', 10.7, 11.4),
            word('丙', 11.4, 11.9),
        ]));
        expect(result.words?.map(item => item.startTime)).toEqual([10, 10.667, 11.333]);
        expect(result.words?.[result.words.length - 1].endTime).toBe(12);
    });

    it('weights the shares by text length, not by word count', () => {
        const result = redistributeWordsByLength(withWords('甲乙丙丙', 10, 12, [
            word('甲', 10, 10.1),
            word('乙', 10.1, 10.2),
            word('丙丙', 10.2, 10.4),
        ]));
        expect(result.words?.map(item => item.startTime)).toEqual([10, 10.5, 11]);
        expect(result.words?.map(item => item.endTime)).toEqual([10.5, 11, 12]);
    });

    it('counts punctuation as time', () => {
        const result = redistributeWordsByLength(withWords('你好，世界', 10, 11, [
            word('你好，', 10.1, 10.5),
            word('世界', 10.5, 10.9),
        ]));
        expect(result.words?.[0].endTime).toBe(10.6);
        expect(result.words?.[1].startTime).toBe(10.6);
        expect(result.words?.[1].endTime).toBe(11);
    });

    it('leaves a single word, an untimed line and a punctuation-only line untouched', () => {
        const single = withWords('甲', 10, 12, [word('甲', 10.2, 11.9)]);
        expect(redistributeWordsByLength(single)).toBe(single);
        const noTimes = withWords('甲乙', Number.NaN, 12, [word('甲', 10, 10.5), word('乙', 10.5, 11)]);
        expect(redistributeWordsByLength(noTimes)).toBe(noTimes);
        const noWords = withWords('甲乙', 10, 12, []);
        expect(redistributeWordsByLength(noWords)).toBe(noWords);
        const punctuation = withWords('，。', 10, 12, [word('，', 10, 10.4), word('。', 10.4, 11)]);
        expect(redistributeWordsByLength(punctuation)).toBe(punctuation);
    });

    it('pulls earlier words back so every word keeps its share when one word is much longer', () => {
        // 第一个词占 8/10 的字数；按累计权重它的下一词只差 16 ms，必须让给后面两个词各 30 ms。
        const result = redistributeWordsByLength(withWords('甲乙丙丁戊己庚辛壬癸', 10, 10.2, [
            word('甲乙丙丁戊己庚辛', 10, 10.05),
            word('壬', 10.05, 10.1),
            word('癸', 10.1, 10.15),
        ]));
        const words = result.words!;
        for (let index = 1; index < words.length; index += 1) {
            expect(words[index].startTime - words[index - 1].startTime).toBeGreaterThanOrEqual(0.03 - 0.001);
        }
        expect(words[words.length - 1].endTime).toBe(10.2);
    });

    it('falls back to equal spacing on a line too short for the 30 ms floor, keeping it monotonic', () => {
        const result = redistributeWordsByLength(withWords('甲乙丙丁', 10, 10.1, [
            word('甲', 10, 10.01),
            word('乙', 10.01, 10.02),
            word('丙', 10.02, 10.03),
            word('丁', 10.03, 10.04),
        ]));
        const words = result.words!;
        for (let index = 1; index < words.length; index += 1) {
            expect(words[index].startTime).toBeGreaterThan(words[index - 1].startTime);
        }
        expect(words[words.length - 1].endTime).toBe(10.1);
    });

    it('does not mutate the line it was given', () => {
        const source = withWords('甲乙', 10, 12, [word('甲', 10.4, 10.6), word('乙', 10.6, 11.9)]);
        redistributeWordsByLength(source);
        expect(source.words?.map(item => item.startTime)).toEqual([10.4, 10.6]);
    });
});

describe('redistributeWordsBlended', () => {
    const word = (text: string, startTime: number, endTime: number) => ({ text, startTime, endTime });
    const withWords = (fullText: string, startTime: number, endTime: number, words: ReturnType<typeof word>[]) => ({
        fullText,
        startTime,
        endTime,
        words,
    });
    // 对齐器给的节奏：第二个词拖到 11.5，第三个词几乎贴着行尾。
    const line = () => withWords('甲乙丙', 10, 12, [
        word('甲', 10.2, 11.4),
        word('乙', 11.5, 11.85),
        word('丙', 11.86, 11.99),
    ]);

    it('with rhythm weight 0 it is exactly the length-only split', () => {
        const blended = redistributeWordsBlended(line(), 0);
        const proportional = redistributeWordsByLength(line());
        expect(blended.words?.map(item => item.startTime)).toEqual(proportional.words?.map(item => item.startTime));
    });

    it('with rhythm weight 1 it takes the aligner positions, clamped to the line window', () => {
        const result = redistributeWordsBlended(line(), 1);
        expect(result.words?.map(item => item.startTime)).toEqual([10, 11.5, 11.86]);
    });

    it('with the default weight it lands between the even split and the aligner', () => {
        const even = [10.667, 11.333];
        const rhythm = [11.5, 11.86];
        const starts = redistributeWordsBlended(line()).words!.map(item => item.startTime);
        for (let index = 0; index < even.length; index += 1) {
            expect(starts[index + 1]).toBeGreaterThan(even[index]);
            expect(starts[index + 1]).toBeLessThan(rhythm[index]);
        }
    });

    it('pulls an aligner position from outside the window back to the end', () => {
        // 对齐器把第二个词放到行尾之后（整首偏移时的典型形态）：夹到 1，混出来仍落在行内。
        const result = redistributeWordsBlended(withWords('甲乙', 10, 12, [
            word('甲', 10, 10.5),
            word('乙', 13, 13.5),
        ]), 1);
        expect(result.words?.[1].startTime).toBe(12 - 0.03);
    });

    it('keeps the split monotonic and the last word on the line end on a short line', () => {
        const result = redistributeWordsBlended(withWords('甲乙丙丁', 10, 10.1, [
            word('甲', 10, 10.01),
            word('乙', 10.01, 10.02),
            word('丙', 10.02, 10.09),
            word('丁', 10.09, 10.1),
        ]));
        const words = result.words!;
        for (let index = 1; index < words.length; index += 1) {
            expect(words[index].startTime).toBeGreaterThan(words[index - 1].startTime);
        }
        expect(words[words.length - 1].endTime).toBe(10.1);
    });

    it('does not mutate the line it was given', () => {
        const source = line();
        redistributeWordsBlended(source);
        expect(source.words?.map(item => item.startTime)).toEqual([10.2, 11.5, 11.86]);
    });
});

describe('divideTimedLinesByLength', () => {
    it('splits a line we have no model for into words, and spreads them over its own window', () => {
        const divided = divideTimedLinesByLength(lyrics([
            line('Далеко в поле', 10, 13, []),
        ]));
        if (!divided) throw new Error('expected the timed line to be divided');
        const words = divided.lyrics.lines[0].words!;
        expect(words.map(word => word.text)).toEqual(['Далеко ', 'в ', 'поле']);
        expect(words[0].startTime).toBe(10);
        expect(words[2].endTime).toBe(13);
        // 拼接回去必须还是原文（`.fia` 的整行文本由词拼出来）。
        expect(words.map(word => word.text).join('')).toBe('Далеко в поле');
    });

    it('splits CJK one character at a time', () => {
        const divided = divideTimedLinesByLength(lyrics([line('歌唱动荡的青春', 2, 6, [])]));
        const words = divided?.lyrics.lines[0].words ?? [];
        expect(words.map(word => word.text)).toEqual(['歌', '唱', '动', '荡', '的', '青', '春']);
        expect(words[0].startTime).toBe(2);
        expect(words[words.length - 1].endTime).toBe(6);
    });

    it('leaves a sheet with no line times alone: dividing into nowhere is not a measurement', () => {
        expect(divideTimedLinesByLength(lyrics([line('Далеко в поле', 0, 0, [])]))).toBeNull();
    });

    it('skips the lines the caller marked as translations', () => {
        const divided = divideTimedLinesByLength(lyrics([
            line('Далеко в поле', 10, 13, []),
            line('远方田野里', 10, 13, []),
        ]), new Set([1]));
        expect(divided?.dividedLines).toBe(1);
        expect(divided?.lyrics.lines[1].words).toEqual([]);
    });
});
