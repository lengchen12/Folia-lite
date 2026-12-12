// src/utils/lyrics/subtitleSpectrum.ts
// Reads, validates and describes the spectrum strip that can sit with the bottom subtitle.
//
// Two stored values describe it: where it sits ('off' turns it off) and how it is coloured. Both are
// plain settings strings, so every reader (the store, the import/export path, the appearance codec)
// goes through the parsers here instead of trusting what it is handed.
//
// The four positions: 'top' / 'left' / 'right' pin the strip to that window edge (bars grow inwards,
// no peak dots); 'center' is the strip above the first subtitle line, the only one with peak dots.

export type SubtitleSpectrumPosition = 'off' | 'center' | 'top' | 'left' | 'right';
export type SubtitleSpectrumStyle = 'spectrum' | 'mono' | 'accent';

export const SUBTITLE_SPECTRUM_POSITION_STORAGE_KEY = 'subtitle_spectrum_position';
export const SUBTITLE_SPECTRUM_STYLE_STORAGE_KEY = 'subtitle_spectrum_style';

/** 'off' first: a fresh install draws nothing until the user asks for it. */
export const SUBTITLE_SPECTRUM_POSITIONS: readonly SubtitleSpectrumPosition[] = ['off', 'center', 'top', 'left', 'right'];
export const SUBTITLE_SPECTRUM_STYLES: readonly SubtitleSpectrumStyle[] = ['spectrum', 'mono', 'accent'];

export const DEFAULT_SUBTITLE_SPECTRUM_POSITION: SubtitleSpectrumPosition = 'off';
export const DEFAULT_SUBTITLE_SPECTRUM_STYLE: SubtitleSpectrumStyle = 'spectrum';

const isPosition = (value: string): value is SubtitleSpectrumPosition =>
    (SUBTITLE_SPECTRUM_POSITIONS as readonly string[]).includes(value);

const isStyle = (value: string): value is SubtitleSpectrumStyle =>
    (SUBTITLE_SPECTRUM_STYLES as readonly string[]).includes(value);

/** A stored, synced or imported value as a position; null for anything that is not one. */
export const parseSubtitleSpectrumPosition = (value: unknown): SubtitleSpectrumPosition | null => {
    if (typeof value !== 'string') return null;
    return isPosition(value) ? value : null;
};

/** A stored, synced or imported value as a style; null for anything that is not one. */
export const parseSubtitleSpectrumStyle = (value: unknown): SubtitleSpectrumStyle | null => {
    if (typeof value !== 'string') return null;
    return isStyle(value) ? value : null;
};

/** Whether the strip is drawn at all. */
export const subtitleSpectrumIsOn = (position: SubtitleSpectrumPosition): boolean => position !== 'off';
