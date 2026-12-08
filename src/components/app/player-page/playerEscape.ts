// src/components/app/player-page/playerEscape.ts

/**
 * Escape on the player page has three doors, and they open inwards.
 *
 * The command palette is the innermost one: while it is up it owns the key entirely - it has its
 * own layers to unwind (the full command list, a surface's own Escape) and it announces that by
 * carrying `data-folia-keyboard-window`. So this step does not close the palette; it says "someone
 * else has the key", and the caller must leave the event alone rather than also closing the panel
 * underneath or navigating away.
 *
 * The panel is next: Escape puts the panel away and stays on the page.
 *
 * The page itself is last: only when nothing is layered above it does Escape mean "go back", and
 * only when there is somewhere to go back to.
 */
export type PlayerEscapeStep =
    | 'ignore'
    | 'allow-fullscreen-exit'
    | 'close-palette'
    | 'close-panel'
    | 'leave';

export interface PlayerEscapeInput {
    /** The player page is the one on screen. Elsewhere Escape is somebody else's business. */
    onPlayerPage: boolean;
    /** A window that owns the keyboard is up - the command palette is one of them. */
    paletteOpen: boolean;
    panelOpen: boolean;
    /** There is a page behind this one to return to. */
    canLeave: boolean;
    /** Fullscreen is the browser's own Escape; preventing it traps the user in it. */
    isFullscreen: boolean;
    /** Held keys repeat; one Escape is one step. */
    isRepeat: boolean;
}

export const resolvePlayerEscapeStep = ({
    onPlayerPage,
    paletteOpen,
    panelOpen,
    canLeave,
    isFullscreen,
    isRepeat,
}: PlayerEscapeInput): PlayerEscapeStep => {
    if (!onPlayerPage || isRepeat) return 'ignore';
    if (isFullscreen) return 'allow-fullscreen-exit';
    if (paletteOpen) return 'close-palette';
    if (panelOpen) return 'close-panel';
    return canLeave ? 'leave' : 'ignore';
};
