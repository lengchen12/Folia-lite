import { useCallback } from 'react';
import { useInteractionSettingsStore } from '../stores/useInteractionSettingsStore';
import { useVisualizerSettingsStore } from '../stores/useVisualizerSettingsStore';
import { rerollVisualizerMode } from '../utils/randomVisualizerModes';

/**
 * Double-click on the player page's visual surface rerolls the lyric animation from the random
 * pool. The gesture stays off outside the player page, before the visualizer is armed, and when
 * the listener turns its interaction switch off.
 */
export const useVisualizerDoubleClickSwitch = (enabled: boolean) => {
    const doubleClickEnabled = useInteractionSettingsStore(state => state.visualizerDoubleClickSwitch);
    return useCallback(() => {
        if (!enabled || !doubleClickEnabled) return;
        const { randomVisualizerModes, visualizerMode, handleSetVisualizerMode } = useVisualizerSettingsStore.getState();
        const next = rerollVisualizerMode(randomVisualizerModes, visualizerMode);
        if (next) handleSetVisualizerMode(next, { notify: false, preserveRandom: true });
    }, [doubleClickEnabled, enabled]);
};
