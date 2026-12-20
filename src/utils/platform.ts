// src/utils/platform.ts
// One place to answer "is this Windows", and how the primary modifier (Ctrl) is read for shortcut
// handling and hints. The renderer runs both in a browser and in the Windows Electron app.

/**
 * Whether this is Windows. Pausing for voice input is for the Windows desktop app only: the
 * settings window asks this before it offers the row, the settings search before it lists it, and
 * the command palette before it offers the command.
 */
export const runsOnWindows = (): boolean => (
    typeof navigator !== 'undefined' && navigator.userAgent.toLowerCase().includes('win')
);

/** A keyboard or mouse event: both carry the modifier flags, so Ctrl+click asks the same question. */
type ModifierEvent = Pick<KeyboardEvent, 'ctrlKey' | 'metaKey'>;

/** The primary modifier (Ctrl) a shortcut declared as `ctrl` uses. */
export const isPrimaryModifierPressed = (event: ModifierEvent): boolean => event.ctrlKey;

/** The modifier that must stay *up* for a primary-modifier shortcut to be unambiguous. */
export const isSecondaryModifierPressed = (event: ModifierEvent): boolean => event.metaKey;

/** Label for the primary modifier, for shortcut hints shown in the UI. */
export const PRIMARY_MODIFIER_LABEL = 'Ctrl';
