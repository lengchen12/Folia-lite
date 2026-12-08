import { beforeEach, describe, expect, it, vi } from 'vitest';

// Stores read localStorage at import time; see audioSettingsSetters.test.ts.
vi.hoisted(() => {
    const items = new Map<string, string>();
    Object.defineProperty(globalThis, 'localStorage', {
        configurable: true,
        value: {
            getItem: (key: string) => items.get(key) ?? null,
            setItem: (key: string, value: string) => { items.set(key, String(value)); },
            removeItem: (key: string) => { items.delete(key); },
            clear: () => items.clear(),
            key: (index: number) => Array.from(items.keys())[index] ?? null,
            get length() { return items.size; },
        },
    });
});
vi.mock('react-i18next', () => ({
    initReactI18next: { type: '3rdParty', init: vi.fn() },
    useTranslation: () => ({ t: (key: string) => key }),
}));

// Through the registry: commands/playbackCommands.ts imported first runs into the registry's own import of it.
import { COMMAND_PALETTE_COMMANDS } from '@/components/command-palette/commandRegistry';
import type { CommandPaletteContext } from '@/components/command-palette/types';
import { useHifiSettingsStore } from '@/stores/useHifiSettingsStore';

// test/unit/command-palette/hifiFixedVolume.test.ts
// On HiFi without software volume mpv plays at 100% and the DAC or amplifier sets the loudness. The
// palette's volume up, volume down and set-volume commands then leave the stored volume alone and say
// so in a status message, instead of changing a number nobody hears. With software volume on, or on
// the Web engine, they change it as before. Mute keeps working.
//
// The palette's volume slider is gone: the panel's ControlsTab owns the only draggable volume, so
// this file covers the rule and the commands, not a control.

const FIXED = { type: 'info', text: 'hifi.player.volumeFixed' };

const contextFor = ({ route = true }: { route?: boolean } = {}) => {
    const playback = {
        volume: 0.5,
        isMuted: false,
        isHifiRoute: () => route,
        setVolume: vi.fn(),
        stepVolume: vi.fn(),
        previewVolume: vi.fn(),
        toggleMute: vi.fn(),
    };
    const shared = { t: (key: string) => key, setStatusMsg: vi.fn() };
    return { playback, shared, context: { playback, shared } as unknown as CommandPaletteContext };
};
const commandById = (id: string) => {
    const command = COMMAND_PALETTE_COMMANDS.find(entry => entry.id === id);
    if (!command) throw new Error(`no command ${id}`);
    return command;
};
const volumeCommand = commandById('playback-volume');

beforeEach(() => {
    useHifiSettingsStore.setState({ softwareVolume: false });
});

describe('volume up and down', () => {
    it.each([['playback-volume-up'], ['playback-volume-down']])('%s on fixed-volume HiFi says the DAC sets the level and changes nothing', async (id) => {
        const { playback, shared, context } = contextFor();
        await commandById(id).execute('', context);
        expect(playback.stepVolume).not.toHaveBeenCalled();
        expect(shared.setStatusMsg).toHaveBeenCalledWith(FIXED);
    });

    it('step as before with software volume on, and on the Web engine', async () => {
        useHifiSettingsStore.setState({ softwareVolume: true });
        const withSoftwareVolume = contextFor();
        await commandById('playback-volume-up').execute('', withSoftwareVolume.context);
        expect(withSoftwareVolume.playback.stepVolume).toHaveBeenCalledWith(0.05);

        useHifiSettingsStore.setState({ softwareVolume: false });
        const onWeb = contextFor({ route: false });
        await commandById('playback-volume-down').execute('', onWeb.context);
        expect(onWeb.playback.stepVolume).toHaveBeenCalledWith(-0.05);
        expect(onWeb.shared.setStatusMsg).not.toHaveBeenCalled();
    });

    it('mute still works on fixed-volume HiFi', async () => {
        const { playback, shared, context } = contextFor();
        await commandById('playback-mute').execute('', context);
        expect(playback.toggleMute).toHaveBeenCalledOnce();
        expect(shared.setStatusMsg).not.toHaveBeenCalled();
    });
});

describe('set volume', () => {
    it('on fixed-volume HiFi: the preview says why, and running it says so and keeps the volume', async () => {
        const { playback, shared, context } = contextFor();
        expect(volumeCommand.getPreview?.('40', context)).toBe('hifi.player.volumeFixed');
        expect(await volumeCommand.execute('40', context)).toBe(true);
        expect(playback.setVolume).not.toHaveBeenCalled();
        expect(shared.setStatusMsg).toHaveBeenCalledWith(FIXED);
    });

    it('sets it as before on the Web engine', async () => {
        const { playback, context } = contextFor({ route: false });
        expect(volumeCommand.getPreview?.('40', context)).toBe('commandPalette.volumeSetPreview');
        expect(await volumeCommand.execute('40', context)).toBe(true);
        expect(playback.setVolume).toHaveBeenCalledWith(0.4);
    });

    it('still takes its number by keyboard, with no surface of its own', () => {
        expect(volumeCommand.surface).toBeUndefined();
        expect(volumeCommand.requiresInput).toBe(true);
    });
});
