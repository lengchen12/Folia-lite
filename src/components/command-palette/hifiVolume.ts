import type { CommandPaletteContext } from './types';
import { useHifiSettingsStore } from '../../stores/useHifiSettingsStore';

// src/components/command-palette/hifiVolume.ts
// What the volume commands do while HiFi plays without software volume: mpv puts out 100% and the
// DAC or amplifier sets the loudness, so a stored volume nobody hears must not move. Mute still
// works -- it reaches mpv on its own.
//
// These three lived on `surfaces/volumeSurface.ts`, next to the slider that surface drew. The
// slider is gone (the panel's ControlsTab owns the only draggable volume now); the rule stays.

/** Whether the volume is not Folia's to change. Read at each call: the route changes with each song. */
export const isHifiVolumeFixed = (context: CommandPaletteContext) => (
    context.playback.isHifiRoute() && !useHifiSettingsStore.getState().softwareVolume
);

export const hifiVolumeFixedText = (context: CommandPaletteContext) => (
    context.shared.t('hifi.player.volumeFixed', 'Volume is controlled by your DAC or amplifier')
);

/** Says, in place of a volume change, that the volume is not Folia's to change while HiFi plays. */
export const tellHifiVolumeFixed = (context: CommandPaletteContext) => {
    context.shared.setStatusMsg({ type: 'info', text: hifiVolumeFixedText(context) });
};
