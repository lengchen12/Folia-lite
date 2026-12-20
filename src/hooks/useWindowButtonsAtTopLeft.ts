import { usePlayerChromeSettingsStore } from '../stores/usePlayerChromeSettingsStore';

// Whether the window's own buttons sit in the top-left corner: the settings moved them to the left.
// Pages lower their back button out of the way while this is true.
export const useWindowButtonsAtTopLeft = (): boolean => {
    const side = usePlayerChromeSettingsStore(state => state.titlebarSide);
    return typeof window !== 'undefined' && Boolean(window.electron) && side === 'left';
};
