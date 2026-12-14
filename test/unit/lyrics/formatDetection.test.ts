import { describe, expect, it } from 'vitest';
import { detectExplicitTimedLyricFormatFromContent } from '@/utils/lyrics/formatDetection';

// test/unit/lyrics/formatDetection.test.ts
// 平台逐字格式（YRC/QRC/KRC）经常被下载工具改名成 `.lrc`，扩展名不可信，按内容再认一次。

describe('detectExplicitTimedLyricFormatFromContent', () => {
    it('recognises NetEase YRC lines', () => {
        expect(detectExplicitTimedLyricFormatFromContent('[17250,4310](17250,90,0)我(17340,540,0)想')).toBe('yrc');
    });

    it('recognises Kugou KRC lines', () => {
        expect(detectExplicitTimedLyricFormatFromContent('[1000,500]Hello<0,200,0>there<200,300,0>')).toBe('krc');
    });

    it('recognises QQ Music QRC lines', () => {
        expect(detectExplicitTimedLyricFormatFromContent('[1000,500]Hello(0,200)there(200,300)')).toBe('qrc');
    });

    it('leaves plain and enhanced LRC to the timeline detector', () => {
        expect(detectExplicitTimedLyricFormatFromContent('[00:01.00]君のことが好き')).toBeUndefined();
        expect(detectExplicitTimedLyricFormatFromContent('[00:01.00]<00:01.00>君<00:01.30>の')).toBeUndefined();
        expect(detectExplicitTimedLyricFormatFromContent('')).toBeUndefined();
    });

    it('does not mistake bracketed lyric text for a word-timed line', () => {
        expect(detectExplicitTimedLyricFormatFromContent('[00:01.00]她说 (live 版)')).toBeUndefined();
    });
});
