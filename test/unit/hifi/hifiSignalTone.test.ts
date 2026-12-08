import { describe, expect, it } from 'vitest';
import type { HifiSignalConversion, HifiSignalPath, HifiSignalVerdict } from '@/types/hifi';
import {
    SIGNAL_TONE_COLORS,
    externalMarkSpec,
    pendingMarkSpec,
    signalMarkForPath,
    signalToneColor,
    webMarkSpec,
    type SignalTone,
} from '@/components/hifi/hifiSignalTone';

// test/unit/hifi/hifiSignalTone.test.ts
// 牌子的色表与「判决 → 印记」的映射（2026-11-19 那刀把徽标拆成金色 / 铜色两级）。
// 这里锁三件事：每档色在日间与夜间是两支不同的值、金色只发给真正的直连（逐位与 DoP）、
// 其余判决一律空心圆并按 CSS 那侧认识的 attachment 区分。CSS 侧只读 data-hifi-tone / data-hifi-mode /
// data-hifi-attachment，所以这里的字面量改了，徽标就会整片变样——这正是要盯住的地方。

const TONES: SignalTone[] = ['gold', 'bronze', 'green', 'steel', 'slate', 'pale', 'web', 'purple'];

/** 只带判决与转换的路径：色表不读格式，所以其余字段填最小可用值。 */
const path = (
    verdict: HifiSignalVerdict,
    { mpv = [] as HifiSignalConversion[], system = [] as HifiSignalConversion[] } = {},
): HifiSignalPath => ({
    verdict,
    stages: [
        { id: 'decode', status: 'converted', conversions: mpv, format: null, detail: null },
        { id: 'system', status: 'converted', conversions: system, format: null, detail: null },
    ],
    conversions: [...mpv, ...system],
    output: { ao: 'coreaudio', device: 'Speakers', exclusive: true },
    system: null,
});

describe('the signal tone table', () => {
    it('gives every tone a night and a day value that differ', () => {
        for (const tone of TONES) {
            const pair = SIGNAL_TONE_COLORS[tone];
            expect(pair.night, tone).toMatch(/^#[0-9a-f]{6}$/);
            expect(pair.day, tone).toMatch(/^#[0-9a-f]{6}$/);
            // 日间是同一支色压深一档，不是同一支色：两条同一支色会让牌子在日光下失去对比。
            expect(pair.day, tone).not.toBe(pair.night);
        }
    });

    it('reads the day value only when the daylight flag is on', () => {
        for (const tone of TONES) {
            expect(signalToneColor(tone, false), tone).toBe(SIGNAL_TONE_COLORS[tone].night);
            expect(signalToneColor(tone, true), tone).toBe(SIGNAL_TONE_COLORS[tone].day);
        }
    });

    it('keeps the tones apart from each other', () => {
        const used = new Set(TONES.map(tone => SIGNAL_TONE_COLORS[tone].night));
        expect(used.size).toBe(TONES.length);
    });
});

describe('signalMarkForPath', () => {
    it('paints a bit-perfect path gold and solid, with no attachment', () => {
        expect(signalMarkForPath(path('bit-perfect'), false)).toEqual({ tone: 'gold', mode: 'solid', attachment: undefined });
    });

    it('paints DoP gold and solid, marked with the dots of a native DSD frame', () => {
        expect(signalMarkForPath(path('dop'), true)).toEqual({ tone: 'gold', mode: 'solid', attachment: 'dots' });
    });

    it('paints a passed-through rate green with a dash', () => {
        expect(signalMarkForPath(path('rate-passthrough'), false)).toEqual({ tone: 'green', mode: 'ring', attachment: 'dash' });
    });

    it('paints a converted path bronze, equals when the numbers survive, merge when they do not', () => {
        expect(signalMarkForPath(path('converted', { mpv: ['float-to-int'] }), false)).toEqual({
            tone: 'bronze',
            mode: 'ring',
            attachment: 'equals',
        });
        expect(signalMarkForPath(path('converted', { mpv: ['resample'] }), false)).toEqual({
            tone: 'bronze',
            mode: 'ring',
            attachment: 'merge',
        });
    });

    it('treats a value-preserving conversion that PipeWire also touched as lossy', () => {
        // 同一份 float-to-int：只要 PipeWire 那一级有改动，数值就不再原样到达 DAC。
        expect(signalMarkForPath(path('converted', { mpv: ['float-to-int'], system: ['volume'] }), false).attachment).toBe('merge');
    });

    it('paints the shared system mixer slate with a merge', () => {
        expect(signalMarkForPath(path('shared-mixer'), false)).toEqual({ tone: 'slate', mode: 'ring', attachment: 'merge' });
    });

    it('paints an unknown verdict pale and dashed, with the question mark', () => {
        expect(signalMarkForPath(path('unknown'), true)).toEqual({ tone: 'pale', mode: 'dashed', attachment: 'question' });
    });

    it('gives solid only to the two direct verdicts', () => {
        const verdicts: HifiSignalVerdict[] = ['bit-perfect', 'dop', 'rate-passthrough', 'converted', 'shared-mixer', 'unknown'];
        const solid = verdicts.filter(verdict => signalMarkForPath(path(verdict), false).mode === 'solid');
        expect(solid).toEqual(['bit-perfect', 'dop']);
        for (const verdict of verdicts.filter(item => !solid.includes(item))) {
            expect(signalMarkForPath(path(verdict), false).tone, verdict).not.toBe('gold');
        }
    });

    it('does not vary with the theme: the tone is the verdict, the colour is the theme', () => {
        expect(signalMarkForPath(path('bit-perfect'), true)).toEqual(signalMarkForPath(path('bit-perfect'), false));
    });
});

describe('the marks that are not a verdict', () => {
    it('draws a restored-but-not-loaded path pale and dashed, without a question', () => {
        expect(pendingMarkSpec()).toEqual({ tone: 'pale', mode: 'dashed' });
    });

    it('marks the web engine faintly when it transcodes', () => {
        expect(webMarkSpec(false)).toEqual({ tone: 'web', mode: 'web' });
        expect(webMarkSpec(true)).toEqual({ tone: 'web', mode: 'web-faint' });
    });

    it('marks an external route purple', () => {
        expect(externalMarkSpec()).toEqual({ tone: 'purple', mode: 'external' });
    });
});
