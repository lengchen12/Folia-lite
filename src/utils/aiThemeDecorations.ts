import type { Theme } from '../types';

// src/utils/aiThemeDecorations.ts
// Applies the two lyric-decoration switches to a theme without editing the stored theme itself.
// Returning a fresh theme keeps turning a switch back on able to restore its original colours/icons.
export const applyAiThemeDecorationPreference = (
    theme: Theme,
    wordColors: boolean,
    lyricsIcons: boolean,
): Theme => {
    const keepWordColors = wordColors || !theme.wordColors?.length;
    const keepLyricsIcons = lyricsIcons || !theme.lyricsIcons?.length;
    if (keepWordColors && keepLyricsIcons) {
        return theme;
    }

    return {
        ...theme,
        ...(keepWordColors ? {} : { wordColors: [] }),
        ...(keepLyricsIcons ? {} : { lyricsIcons: [] }),
    };
};
