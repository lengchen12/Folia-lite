import { describe, expect, it } from 'vitest';
import { isMostlyChinese, looksChinese } from '@/utils/lyrics/lyricsLanguage';

// test/unit/lyrics/lyricsLanguage.test.ts
// 「已经是中文了吗」决定翻译要不要花一次模型调用：判错了要么白翻一遍把中文改坏，
// 要么整首英文歌没有译文。判据故意粗，所以这里测的是边界而不是精确率。

describe('looksChinese', () => {
    it('counts a Chinese line as Chinese', () => {
        expect(looksChinese('你说的都对')).toBe(true);
        expect(looksChinese('我们一起去听演唱会 tonight')).toBe(true);
    });

    it('lets a line that is mostly English stay English', () => {
        expect(looksChinese('我 love 你')).toBe(false);
    });

    it('leaves an English line alone', () => {
        expect(looksChinese('you were always right')).toBe(false);
    });

    it('does not treat Japanese or Korean lines as Chinese just because kanji dominate', () => {
        expect(looksChinese('水面に散った 琥珀の枯れ叶を')).toBe(false);
        expect(looksChinese('月の雫を 左手に')).toBe(false);
        expect(looksChinese('사랑해')).toBe(false);
    });

    it('treats punctuation and digits as neither', () => {
        expect(looksChinese('12345')).toBe(false);
        expect(looksChinese('，。！？')).toBe(false);
        expect(looksChinese('')).toBe(false);
    });
});

describe('isMostlyChinese', () => {
    it('needs half the non-empty lines', () => {
        expect(isMostlyChinese(['第一句', '第二句', 'english line'])).toBe(true);
        expect(isMostlyChinese(['first line', 'second line', '第三句'])).toBe(false);
    });

    it('ignores blank lines so a stray newline does not flip the answer', () => {
        expect(isMostlyChinese(['第一句', '', '  ', '第二句'])).toBe(true);
    });

    it('is false when there is nothing to judge', () => {
        expect(isMostlyChinese([])).toBe(false);
        expect(isMostlyChinese(['', ' '])).toBe(false);
    });
});
