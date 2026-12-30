import { describe, expect, it } from 'vitest';
import {
    buildBilingualPairs,
    detectBilingualRepair,
    hasBilingualRepair,
    originalLineFor,
    planDraftEdits,
} from '../../../src/services/lyrics/bilingualRepair';

const lines = (...texts: string[]) => texts.map((text, index) => ({ index, text }));

describe('detectBilingualRepair', () => {
    it('pairs an English line with the Chinese line under it', () => {
        const plan = detectBilingualRepair(lines('Hello darkness', '你好，黑暗'), 'zh');
        expect(plan.pairs).toEqual([
            { foreignIndex: 0, localIndex: 1, foreignText: 'Hello darkness', localText: '你好，黑暗' },
        ]);
        expect(plan.ambiguous).toBe(0);
    });

    it('splits a same-line double language instead of pairing lines', () => {
        const plan = detectBilingualRepair(lines('Hello darkness / 你好黑暗'), 'zh');
        expect(plan.inline).toEqual([{ index: 0, foreignText: 'Hello darkness', localText: '你好黑暗' }]);
        expect(plan.pairs).toEqual([]);
    });

    it('splits a parentheses translation', () => {
        const plan = detectBilingualRepair(lines('Hello darkness（你好黑暗）'), 'zh');
        expect(plan.inline[0]).toMatchObject({ foreignText: 'Hello darkness', localText: '你好黑暗' });
    });

    it('tries every occurrence of a separator before giving up on it', () => {
        const plan = detectBilingualRepair(lines('English / abc / 你好'), 'en');
        expect(plan.inline).toEqual([{ index: 0, foreignText: '你好', localText: 'English / abc' }]);
    });

    it('ignores parentheses inside the translation and splits at the script boundary', () => {
        const text = 'Do you believe it, can you receive it? 你相信吗？你可以接受（上帝是女孩）吗？';
        const plan = detectBilingualRepair(lines(text), 'zh');
        expect(plan.inline).toEqual([{
            index: 0,
            foreignText: 'Do you believe it, can you receive it',
            localText: '你相信吗？你可以接受（上帝是女孩）吗',
        }]);
    });

    it('keeps only the last of several consecutive foreign lines and reports the rest as ambiguous', () => {
        const plan = detectBilingualRepair(lines('First line', 'Second line', '中文那一行'), 'zh');
        expect(plan.pairs).toHaveLength(1);
        expect(plan.pairs[0]).toMatchObject({ foreignIndex: 1, localIndex: 2 });
        expect(plan.ambiguous).toBe(1);
    });

    it('skips lines that already carry a translation', () => {
        const plan = detectBilingualRepair(
            [{ index: 0, text: 'Hello darkness', translation: '你好黑暗' }, { index: 1, text: '你好，黑暗' }],
            'zh',
        );
        expect(hasBilingualRepair(plan)).toBe(false);
        expect(plan.skipped).toBe(1);
    });

    it('works the other way round for an English target', () => {
        const plan = detectBilingualRepair(lines('你好，黑暗', 'Hello darkness'), 'en');
        expect(plan.pairs[0]).toMatchObject({ foreignIndex: 0, localIndex: 1 });
    });

    it('leaves ordinary monologue lines alone', () => {
        const plan = detectBilingualRepair(lines('春眠不觉晓', '处处闻啼鸟'), 'zh');
        expect(hasBilingualRepair(plan)).toBe(false);
        expect(plan.ambiguous).toBe(0);
    });

    it('turns the plan into draft edits', () => {
        const plan = detectBilingualRepair(lines('Hello darkness', '你好，黑暗', 'Hello / 你好'), 'zh');
        const edits = planDraftEdits(plan);
        expect(edits.translations.get(0)).toBe('你好，黑暗');
        expect(edits.deleted.has(1)).toBe(true);
        expect(edits.texts.get(2)).toBe('Hello');
        expect(edits.translations.get(2)).toBe('你好');
    });

    // 「不然你要我怎样」「喀秋莎」那一类：外文在前、中文在后，中间一个分隔符都没有。
    // 真实字幕里这种行非常多，靠 / 与（）永远命中不了，只能按脚本切。
    it('splits a same-line pair with no separator at all', () => {
        const plan = detectBilingualRepair(lines('Every night in my dreams 每一个夜晚'), 'zh');
        expect(plan.inline).toEqual([
            { index: 0, foreignText: 'Every night in my dreams', localText: '每一个夜晚' },
        ]);
        expect(plan.pairs).toEqual([]);
    });

    it('splits a Cyrillic line glued to Chinese with no space', () => {
        const plan = detectBilingualRepair(lines('Расцветали яблони и груши苹果树梨树花开'), 'zh');
        expect(plan.inline[0]).toMatchObject({
            foreignText: 'Расцветали яблони и груши',
            localText: '苹果树梨树花开',
        });
    });

    it('also splits when the local half comes first', () => {
        const plan = detectBilingualRepair(lines('每一个夜晚 Every night in my dreams'), 'zh');
        expect(plan.inline[0]).toMatchObject({
            foreignText: 'Every night in my dreams',
            localText: '每一个夜晚',
        });
    });

    it('refuses to split model numbers glued to Chinese', () => {
        const plan = detectBilingualRepair(lines('MP3播放器'), 'zh');
        expect(plan.inline).toEqual([]);
        expect(plan.pairs).toEqual([]);
    });

    // 切点在脚本边界上、不在空格上：字幕里「英文紧跟中文、中间一个空格都没有」和带空格的一样多。
    it('splits with no space between the two scripts at all', () => {
        const plan = detectBilingualRepair(lines('Every night in my dreams每一个夜晚'), 'zh');
        expect(plan.inline).toEqual([
            { index: 0, foreignText: 'Every night in my dreams', localText: '每一个夜晚' },
        ]);
        expect(plan.pairs).toEqual([]);
    });

    it('splits with no space when the local half leads', () => {
        const plan = detectBilingualRepair(lines('每一个夜晚Every night in my dreams'), 'zh');
        expect(plan.inline[0]).toMatchObject({
            foreignText: 'Every night in my dreams',
            localText: '每一个夜晚',
        });
    });

    // 混排不等于双语对：两半各夹着对方的字，切开来会得到一串四不像，宁可整行不动。
    it('refuses lines that mix both scripts on both sides', () => {
        for (const text of ['我的Every night in my dreams梦', '第1天 On my way 回家', '我爱you']) {
            const plan = detectBilingualRepair(lines(text), 'zh');
            expect(plan.inline, text).toEqual([]);
            expect(plan.pairs, text).toEqual([]);
        }
    });

    it('refuses a short foreign run that is not a phrase', () => {
        const plan = detectBilingualRepair(lines('OK啦'), 'zh');
        expect(plan.inline).toEqual([]);
    });

    it('uses the raw English line when the UI language is English', () => {
        const plan = detectBilingualRepair(lines('Every night in my dreams 每一个夜晚'), 'en');
        expect(plan.inline[0]).toMatchObject({
            foreignText: '每一个夜晚',
            localText: 'Every night in my dreams',
        });
    });

    // 第 4 步的展示序列与「写入曲库」共用 buildBilingualPairs：屏幕上看到的必须就是写进库里的。
    it('builds one row per pair for the preview and the write', () => {
        const rows = buildBilingualPairs(
            [
                { index: 0, text: 'Расцветали яблони и груши苹果树梨树花开', startMs: 0 },
                { index: 1, text: 'Hello darkness', startMs: 1000 },
                { index: 2, text: '你好，黑暗', startMs: 2000 },
                { index: 3, text: '春眠不觉晓', startMs: 3000 },
            ],
            'zh',
        );
        expect(rows.map(row => [row.text, row.translation])).toEqual([
            ['Расцветали яблони и груши', '苹果树梨树花开'],
            ['Hello darkness', '你好，黑暗'],
            ['春眠不觉晓', ''],
        ]);
        expect(rows.map(row => row.startMs)).toEqual([0, 1000, 3000]);
    });

    // 字幕里的空行没有正文，配对表里不该出现一对空行。
    it('skips blank lines in the preview sequence', () => {
        const rows = buildBilingualPairs(
            [
                { index: 0, text: '', startMs: 0 },
                { index: 1, text: 'Hello darkness', startMs: 1000 },
                { index: 2, text: '   ', startMs: 1500 },
                { index: 3, text: '你好，黑暗', startMs: 2000 },
            ],
            'zh',
        );
        expect(rows.map(row => [row.text, row.translation])).toEqual([['Hello darkness', '你好，黑暗']]);
    });
});

describe('restored：还原成一行之后不再被拆开（第 4 条）', () => {
    it('还原过的行不参与配对，隔壁那行也不会被当成它的译文', () => {
        const merged = 'She got a body like an hourglass她的身体凹凸有致又怎样';
        const plan = detectBilingualRepair(
            lines(merged, 'Hello darkness', '你好，黑暗'),
            'zh',
            [merged],
        );
        expect(plan.inline).toEqual([]);
        expect(plan.pairs).toEqual([
            { foreignIndex: 1, localIndex: 2, foreignText: 'Hello darkness', localText: '你好，黑暗' },
        ]);
    });

    it('还原过的行在摊平时原样留成一行', () => {
        const merged = 'She got a body like an hourglass她的身体凹凸有致又怎样';
        const rows = buildBilingualPairs([{ index: 0, text: merged, startMs: 0 }], 'zh', [merged]);
        expect(rows).toEqual([{ index: 0, text: merged, translation: '', startMs: 0 }]);
    });

    it('行内拆开的一行与自带译文的一行都摊成一对', () => {
        const rows = buildBilingualPairs(
            [
                { index: 0, text: 'Hello darkness / 你好黑暗', startMs: 0 },
                { index: 1, text: 'Morning light', translation: '晨光', startMs: 1000 },
            ],
            'zh',
        );
        expect(rows.map(row => [row.text, row.translation])).toEqual([
            ['Hello darkness', '你好黑暗'],
            ['Morning light', '晨光'],
        ]);
    });
});

describe('日文不拆（2026-12-11：整首日文歌被逐行对折）', () => {
    it('does not cut a Japanese line at its kanji boundary', () => {
        const plan = detectBilingualRepair(lines(
            '負けないこと投げ出さないこと',
            '逃げ出さないこと信じ抜くこと',
            'それが一番大事',
        ), 'zh', []);
        expect(plan.inline).toEqual([]);
        expect(plan.pairs).toEqual([]);
        expect(hasBilingualRepair(plan)).toBe(false);
    });

    it('still pairs a Japanese line with a real Chinese translation line', () => {
        const plan = detectBilingualRepair(lines('負けないこと', '不要认输'), 'zh', []);
        expect(plan.pairs).toEqual([
            { foreignIndex: 0, localIndex: 1, foreignText: '負けないこと', localText: '不要认输' },
        ]);
    });
});

describe('标签行不拆（2026-12-11 第 3 条：人名不该消失）', () => {
    it('keeps a credit label glued to a name in one line', () => {
        const plan = detectBilingualRepair(lines('Lyrics by：苏朵', 'Composed by：苏朵'), 'zh', []);
        expect(plan.inline).toEqual([]);
        expect(plan.pairs).toEqual([]);
        expect(hasBilingualRepair(plan)).toBe(false);
    });

    it('still splits a real lyric line', () => {
        const plan = detectBilingualRepair(lines('Every night in my dreams每个夜晚'), 'zh', []);
        expect(plan.inline).toHaveLength(1);
    });
});

describe('originalLineFor（还原回来源原文，2026-12-11 第 4 轮）', () => {
    it('把「中文在前、带分隔符」的那一行原样还回去，而不是拼成「外文+中文」', () => {
        const source = ['作词：Andy Love', '作曲：Andy Love', 'One more time'];
        expect(originalLineFor(source, 'Andy Love', '作词')).toBe('作词：Andy Love');
    });

    it('外文在前的行内双语也认得出整行', () => {
        expect(originalLineFor(['Every night in my dreams每个夜晚'], 'Every night in my dreams', '每个夜晚'))
            .toBe('Every night in my dreams每个夜晚');
    });

    it('两半都能在来源里找到、但多出来的东西不止标点时不抢这一行', () => {
        const source = ['作词：Andy Love', '作词：Andy Love 作曲：某某某 编曲：某某某'];
        expect(originalLineFor(source, 'Andy Love', '作词')).toBe('作词：Andy Love');
    });

    it('来源里没有这一句时返回 null，调用方退回拼接', () => {
        expect(originalLineFor(['作词：苏朵'], 'Andy Love', '作词')).toBeNull();
    });

    it('已还原过的行不会再被拆开（buildBilingualPairs 看 restored）', () => {
        const rows = buildBilingualPairs(lines('作词：Andy Love'), 'zh', ['作词：Andy Love']);
        expect(rows).toEqual([{ index: 0, text: '作词：Andy Love', translation: '', startMs: 0 }]);
    });
});
