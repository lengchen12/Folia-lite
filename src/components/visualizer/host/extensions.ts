import type { FC } from 'react';
import type { FoliumLayoutRect } from '../../../types/playerLayout';

// src/components/visualizer/host/extensions.ts
//
// The extension points the built-in visualizers used to read from the mod system: third-party
// tunings, visualizer styles, backgrounds and stage layers, all registered at runtime by mods.
// Mods are gone from this build (see docs/plans/offline-only.md), so each of these is empty and
// each consumer degrades to what it does when nothing is registered: the target's own identity
// values for tunings, a stage layer slot that renders nothing, and no "missing selection" notices.
//
// Kept as one module rather than deleted at the call sites: the visualizer is treated as a third
// party directory, and these are the seams it grew for hosting. If a built-in ever wants tunings
// again, this is the one place to grow a real registry.

export type { FoliumLayoutRect };

/**
 * A slot a mod could paint into the player's stage. Nothing registers one now, so it renders
 * nothing; the props a caller passes for a registered layer are accepted and ignored.
 */
export const FoliumStageLayerSlot: FC<{
    slot: string;
    className?: string;
    theme?: unknown;
    isDaylight?: boolean;
    paused?: boolean;
}> = () => null;

const EMPTY_TUNINGS: Readonly<Record<string, number>> = Object.freeze({});

/**
 * What a built-in mode reads every render: `{ [tunableKey]: value }` merged from every tuning
 * targeting it. Empty, so each mode falls back to its own identity values.
 */
export const useFoliumTunings = (_target: string): Readonly<Record<string, number>> => EMPTY_TUNINGS;

/** The stored settings of a mod's lyric style; null for a style that is no mod's (every style here). */
export const useFoliumVisualizerSettings = (_mode: string): Record<string, unknown> | null => null;

/** An entry in one of the extension registries. Only the fields the built-in UI reads are named. */
export type FoliumRegistryEntry = {
    readonly id: string;
    readonly modId?: string;
    readonly def: { readonly target?: string; readonly label?: Record<string, string | undefined> };
};

export type FoliumRegistry<T> = {
    list: () => readonly T[];
    subscribe: (listener: () => void) => () => void;
};

const emptyRegistry = <T,>(): FoliumRegistry<T> => ({
    list: () => [],
    subscribe: () => () => undefined,
});

export const tuningsRegistry: FoliumRegistry<FoliumRegistryEntry> = emptyRegistry();
export const visualizersRegistry: FoliumRegistry<FoliumRegistryEntry> = emptyRegistry();
export const backgroundsRegistry: FoliumRegistry<FoliumRegistryEntry> = emptyRegistry();
export const stageLayersRegistry: FoliumRegistry<FoliumRegistryEntry> = emptyRegistry();

const EMPTY_ENTRIES: readonly FoliumRegistryEntry[] = Object.freeze([]);

/** Every entry a registry holds, followed as it changes. Empty for every registry above. */
export const useFoliumRegistryEntries = (_registry: FoliumRegistry<FoliumRegistryEntry>): readonly FoliumRegistryEntry[] => EMPTY_ENTRIES;

export type MissingFoliumSelection = {
    readonly kind: 'visualizer' | 'background';
    readonly modId: string;
};

const EMPTY_MISSING: readonly MissingFoliumSelection[] = Object.freeze([]);

/** Selections a mod used to fill and no longer does. This build has no mods, so nothing is missing. */
export const useMissingFoliumSelections = (): readonly MissingFoliumSelection[] => EMPTY_MISSING;

/** The tuning cards of every mod targeting `mode`, for the mode's settings page. There are none. */
export const FoliumTuningCards: FC<{
    mode: string;
    theme: unknown;
    isDaylight: boolean;
    controlCardBg: string;
    rangeInputClass: string;
    description: string;
}> = () => null;
