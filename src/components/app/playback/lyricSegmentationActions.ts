import type { createLyricSegmentationActions } from './createLyricSegmentationActions';

// src/components/app/playback/lyricSegmentationActions.ts
// Save and reset for the current song's word segmentation, reachable from the player panel.
//
// The actions need three things only the app shell has: the current song, a fresh lyric preview,
// and the setter that lays the lyrics out again. Rather than hand those down through the panel,
// the shell registers the object it already builds and the panel calls it through here. Nothing is
// registered before the shell mounts, so a call from a panel rendered in isolation is a no-op.

type LyricSegmentationActions = ReturnType<typeof createLyricSegmentationActions>;

let actions: LyricSegmentationActions | null = null;

export const setLyricSegmentationActions = (next: LyricSegmentationActions | null): void => {
    actions = next;
};

export const saveLyricSegmentation: LyricSegmentationActions['save'] = async (...args) => {
    if (!actions) return;
    await actions.save(...args);
};

export const resetLyricSegmentation: LyricSegmentationActions['reset'] = async () => {
    if (!actions) return;
    await actions.reset();
};

export const hasLyricSegmentationActions = (): boolean => actions !== null;
