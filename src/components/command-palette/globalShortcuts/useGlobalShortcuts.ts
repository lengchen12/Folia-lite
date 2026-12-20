import { useEffect, useMemo, useRef } from 'react';
import { useInteractionSettingsStore } from '../../../stores/useInteractionSettingsStore';
import { getFoliumGlobalShortcutCommandIds, useFoliumGlobalShortcutCommandIds } from './modShortcutCommands';
import { commandForGlobalShortcut, resolveActiveGlobalShortcuts } from './globalShortcutRules';
import { useGlobalShortcutStatusStore } from './globalShortcutStatusStore';

// src/components/command-palette/globalShortcuts/useGlobalShortcuts.ts
// Keeps the main process's registered shortcuts in step with the settings, and runs the bound
// command when one is pressed. Desktop only: on web `window.electron` is absent and this does nothing.
//
// A slot may also hold a mod command (Folium 1.7 `globalShortcut`). Its key is registered only while
// the mod has that command registered, so stopping the mod lets the key go and starting it again
// takes it back, without touching the stored binding.

export const useGlobalShortcuts = (runCommand: (commandId: string) => void) => {
    const bindings = useInteractionSettingsStore(state => state.globalShortcutBindings);
    const modCommandIds = useFoliumGlobalShortcutCommandIds();

    const active = useMemo(() => resolveActiveGlobalShortcuts(bindings, modCommandIds), [bindings, modCommandIds]);
    // A press is resolved against the bindings of that moment, so changing only the command of a
    // slot takes effect without registering the key again.
    const activeRef = useRef(active);
    activeRef.current = active;
    const runCommandRef = useRef(runCommand);
    runCommandRef.current = runCommand;

    const accelerators = active.map(shortcut => shortcut.accelerator).join(',');
    useEffect(() => {
        const setGlobalShortcuts = window.electron?.setGlobalShortcuts;
        if (!setGlobalShortcuts) {
            return;
        }
        let superseded = false;
        setGlobalShortcuts(accelerators ? accelerators.split(',') : [])
            .then((answer) => {
                if (!superseded) {
                    useGlobalShortcutStatusStore.getState().publish(answer);
                }
            })
            .catch((error) => {
                console.warn('[GlobalShortcut] registering failed', error);
            });
        return () => {
            superseded = true;
        };
    }, [accelerators]);

    useEffect(() => window.electron?.onGlobalShortcut?.((accelerator) => {
        // The mod commands as of the press, not of the last render: a mod may have just stopped.
        const commandId = commandForGlobalShortcut(activeRef.current, accelerator, getFoliumGlobalShortcutCommandIds());
        if (commandId) {
            runCommandRef.current(commandId);
        }
    }), []);
};
