// test/unit/theme/aiThemeDecorations.test.ts
// Hiding AI lyric decorations must keep the stored theme intact and hide each kind independently.

import { describe, expect, it } from 'vitest';
import type { Theme } from '@/types';
import { applyAiThemeDecorationPreference } from '@/utils/aiThemeDecorations';

const theme: Theme = {
    name: 'AI',
    backgroundColor: '#000000',
    primaryColor: '#ffffff',
    accentColor: '#ff0000',
    secondaryColor: '#888888',
    fontStyle: 'sans',
    animationIntensity: 'normal',
    wordColors: [{ word: 'star', color: '#ffffff' }],
    lyricsIcons: ['star'],
};

describe('applyAiThemeDecorationPreference', () => {
    it('returns the same theme when both decorations stay on', () => {
        expect(applyAiThemeDecorationPreference(theme, true, true)).toBe(theme);
    });

    it('hides only word colors or only lyric icons', () => {
        const noColors = applyAiThemeDecorationPreference(theme, false, true);
        expect(noColors.wordColors).toEqual([]);
        expect(noColors.lyricsIcons).toEqual(['star']);
        const noIcons = applyAiThemeDecorationPreference(theme, true, false);
        expect(noIcons.wordColors).toEqual([{ word: 'star', color: '#ffffff' }]);
        expect(noIcons.lyricsIcons).toEqual([]);
        expect(theme.wordColors).toHaveLength(1);
        expect(theme.lyricsIcons).toEqual(['star']);
    });

    it('clears both decorations without changing the theme identity', () => {
        const bare = applyAiThemeDecorationPreference(theme, false, false);
        expect(bare.wordColors).toEqual([]);
        expect(bare.lyricsIcons).toEqual([]);
        expect(bare.name).toBe(theme.name);
        expect(bare.backgroundColor).toBe(theme.backgroundColor);
    });
});
