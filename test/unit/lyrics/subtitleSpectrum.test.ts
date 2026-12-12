// @vitest-environment jsdom
import { describe, expect, it } from 'vitest';
import { useTypographySettingsStore } from '@/stores/useTypographySettingsStore';
import {
    SUBTITLE_SPECTRUM_POSITION_STORAGE_KEY,
    SUBTITLE_SPECTRUM_STYLE_STORAGE_KEY,
    parseSubtitleSpectrumPosition,
    parseSubtitleSpectrumStyle,
    subtitleSpectrumIsOn,
} from '@/utils/lyrics/subtitleSpectrum';

// test/unit/lyrics/subtitleSpectrum.test.ts
// The spectrum strip is a drawing, but two things about it are worth pinning without a canvas:
// a stored value nobody can read must fall back instead of leaving the overlay in a half state,
// and the store must write through to the keys the settings tax exports.

describe('subtitle spectrum settings', () => {
    it('reads back every position and style it writes', () => {
        for (const position of ['off', 'center', 'top', 'left', 'right'] as const) {
            expect(parseSubtitleSpectrumPosition(position)).toBe(position);
        }
        for (const style of ['spectrum', 'mono', 'accent'] as const) {
            expect(parseSubtitleSpectrumStyle(style)).toBe(style);
        }
    });

    it('answers null for anything it does not recognise', () => {
        for (const value of [null, undefined, '', 'left ', 'LEFT', 3, {}, []]) {
            expect(parseSubtitleSpectrumPosition(value)).toBeNull();
            expect(parseSubtitleSpectrumStyle(value)).toBeNull();
        }
    });

    it('draws nothing at off, and something at every other position', () => {
        expect(subtitleSpectrumIsOn('off')).toBe(false);
        expect(subtitleSpectrumIsOn('center')).toBe(true);
        expect(subtitleSpectrumIsOn('top')).toBe(true);
        expect(subtitleSpectrumIsOn('left')).toBe(true);
        expect(subtitleSpectrumIsOn('right')).toBe(true);
    });

    it('stores what it is set to, through the keys the export reads', () => {
        const store = useTypographySettingsStore.getState();
        store.handleSetSubtitleSpectrumPosition('right');
        store.handleSetSubtitleSpectrumStyle('mono');

        expect(localStorage.getItem(SUBTITLE_SPECTRUM_POSITION_STORAGE_KEY)).toBe('right');
        expect(localStorage.getItem(SUBTITLE_SPECTRUM_STYLE_STORAGE_KEY)).toBe('mono');
        expect(useTypographySettingsStore.getState().subtitleSpectrumPosition).toBe('right');
        expect(useTypographySettingsStore.getState().subtitleSpectrumStyle).toBe('mono');

        // A hand-edited key nobody can read leaves the store on what it had.
        localStorage.setItem(SUBTITLE_SPECTRUM_POSITION_STORAGE_KEY, 'diagonal');
        expect(parseSubtitleSpectrumPosition(localStorage.getItem(SUBTITLE_SPECTRUM_POSITION_STORAGE_KEY))).toBeNull();
        expect(useTypographySettingsStore.getState().subtitleSpectrumPosition).toBe('right');
    });
});
