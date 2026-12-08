import { ListEnd, Repeat, Repeat1, Shuffle, SquarePlay } from 'lucide-react';
import type { LucideIcon } from 'lucide-react';
import type { PlayMode } from '../../player/sequencing';
// src/components/shared/loopModeDisplay.ts
// How the transport's mode button shows each of the five playback modes: its icon and the name of
// its label. Used by the capsule slot, the side panel's song actions and the remote window.
//
// The five modes are the ones every player has: the list comes round again, the list stops, the
// list is walked in a random order, the song repeats, or the song plays once and stops.

export const playModeIcon = (mode: PlayMode): LucideIcon => {
    if (mode === 'list-play') return ListEnd;
    if (mode === 'shuffle') return Shuffle;
    if (mode === 'one-loop') return Repeat1;
    if (mode === 'one-play') return SquarePlay;
    return Repeat;
};

/** The last part of the label's i18n key: the main window's labels are `player.<name>`, the remote window's `remote.<name>`. */
export const playModeLabelName = (mode: PlayMode): 'loopAll' | 'loopListPlay' | 'loopShuffle' | 'loopOne' | 'loopOnePlay' => {
    if (mode === 'list-play') return 'loopListPlay';
    if (mode === 'shuffle') return 'loopShuffle';
    if (mode === 'one-loop') return 'loopOne';
    if (mode === 'one-play') return 'loopOnePlay';
    return 'loopAll';
};

/** Lit while the list keeps going by itself: only the two modes that stop are dark. */
export const playModeIsActive = (mode: PlayMode): boolean => mode !== 'list-play' && mode !== 'one-play';
