import { create } from 'zustand';

// src/components/command-palette/globalShortcuts/globalShortcutStatusStore.ts
// What the main process answered the last time the shortcuts were registered: which accelerators
// the system refused. The settings rows read it; the registering hook writes it. Not persisted:
// it is a fact about this run.

type GlobalShortcutStatusState = {
    /** Accelerators the system would not give us, usually because another program holds them. */
    refused: ReadonlyArray<string>;
    publish: (answer: { results: ReadonlyArray<{ accelerator: string; registered: boolean }> }) => void;
};

export const useGlobalShortcutStatusStore = create<GlobalShortcutStatusState>((set) => ({
    refused: [],
    publish: (answer) => set({
        refused: answer.results.filter(result => !result.registered).map(result => result.accelerator),
    }),
}));
