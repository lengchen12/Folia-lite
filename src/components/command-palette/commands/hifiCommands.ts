import { AudioWaveform, Lock, RefreshCw, SlidersHorizontal, Waypoints } from 'lucide-react';
import type { CommandPaletteCommand, CommandPaletteSharedContext } from '../types';
import { createSettingsAnchorCommand, createToggleCommand, defineCommand } from '../commandFactories';
import { runtimeLine, type RuntimeTranslate } from '../../modal/settings/pages/hifi/runtimeState';

// src/components/command-palette/commands/hifiCommands.ts
// The HiFi (mpv) commands of the desktop app: the engine switch (Web Audio or mpv), its settings on
// the 播放控制 page, the switches there, detecting mpv again, and the signal-path panel of the song
// that is playing through it.
// DoP has no command on purpose: a DAC without DoP plays it as a hiss instead of the music, so that
// choice is made on the settings page, beside its warning.

/** The palette's t takes no values: fill the `{{name}}` places of the text it gives. */
const translateWith = (t: CommandPaletteSharedContext['t']): RuntimeTranslate => (key, values = {}) => (
    Object.entries(values).reduce((text, [name, value]) => text.split(`{{${name}}}`).join(value), t(key))
);

/** The engine switches are offered where the settings enable them: in a build with the engine. */
const whereHifiIsSupported: CommandPaletteCommand['isAvailable'] = context => (context ? context.settings.isHifiSupported() : true);

export const hifiCommands: CommandPaletteCommand[] = [
    createToggleCommand(
        'hifi-toggle',
        'settings',
        'mpv playback engine',
        'Switch local and Navidrome songs between Web Audio and mpv, which sends them straight to the output device',
        ['hifi', 'bit perfect', 'bitperfect', 'mpv', 'playback engine', 'web audio', 'exclusive output', 'wasapi', 'dac', '播放引擎', '原生直通', '无损直通', '比特完美', '独占输出'],
        (context) => {
            const { settings } = context;
            if (settings.isHifiEnabled()) {
                settings.setHifiEnabled(false);
                return;
            }
            // The full-volume warning is asked in the settings, never skipped from here.
            if (!settings.isHifiVolumeConfirmed()) {
                settings.openSettings('options', 'engine', null, 'hifiEngine');
                return;
            }
            settings.setHifiEnabled(true);
        },
        {
            platform: ['electron'],
            icon: AudioWaveform,
            // Same answer the settings page gates its switch on.
            isAvailable: whereHifiIsSupported,
        },
    ),
    createSettingsAnchorCommand(
        'hifi-settings',
        'Playback engine settings',
        'Open the playback engine settings: Web Audio or mpv, and mpv\'s output device, exclusive mode and DSD',
        ['hifi', 'mpv', 'playback engine', 'web audio', 'bit perfect', 'dsd', 'dop', 'exclusive mode', 'audio device', '播放引擎', '原生直通', '独占模式', '输出设备', '直通设置'],
        'hifiEngine',
        { platform: ['electron'] },
    ),
    createToggleCommand(
        'hifi-exclusive-toggle',
        'settings',
        'HiFi exclusive mode',
        'Turn on or off whether HiFi takes the output device for itself, so the system mixer stays out of the way',
        ['exclusive', 'wasapi exclusive', 'hog mode', 'device busy', 'system mixer', '独占', '系统混音器', '设备被占用', '独占设备'],
        context => context.settings.toggleHifiExclusive(),
        // Linux 上 mpv 一律不请求独占（PipeWire 下独占反而让 mpv 连不上），设置页也不画这个开关。
        { platform: ['win', 'mac'], icon: Lock, isAvailable: whereHifiIsSupported },
    ),
    createToggleCommand(
        'hifi-software-volume-toggle',
        'settings',
        'HiFi software volume',
        "Turn on or off letting Folia's volume slider set mpv's volume; not bit-perfect while on",
        ['software volume', 'digital volume', 'mpv volume', 'volume slider', 'dac volume', '软件音量', '数字音量', '音量滑杆', '数字衰减'],
        context => context.settings.toggleHifiSoftwareVolume(),
        { platform: ['electron'], icon: SlidersHorizontal, isAvailable: whereHifiIsSupported },
    ),
    defineCommand({
        id: 'hifi-redetect-mpv',
        group: 'settings',
        title: 'Detect mpv again',
        description: 'Look for mpv again for HiFi, for example after installing or updating it',
        keywords: ['find mpv', 'rescan mpv', 'mpv not found', 'locate mpv', '找不到 mpv', '检测 mpv', '重新查找播放器'],
        icon: RefreshCw,
        platform: ['electron'],
        isAvailable: context => (context ? context.settings.canRedetectHifiRuntime() : true),
        execute: async (_input, context) => {
            const { t, setStatusMsg } = context.shared;
            const runtime = await context.settings.redetectHifiRuntime();
            if (!runtime) {
                setStatusMsg({ type: 'error', text: t('hifi.errors.UNKNOWN') });
                return true;
            }
            // The same line the engine settings show: which mpv is in use, or why there is none.
            setStatusMsg({ type: runtime.available ? 'success' : 'error', text: runtimeLine(runtime, translateWith(t)).text });
            return true;
        },
    }),
    defineCommand({
        id: 'hifi-signal-path',
        group: 'playback',
        title: 'HiFi signal path',
        description: 'Show how the current song reaches your DAC and whether it stays bit-perfect',
        keywords: ['signal chain', 'audio path', 'bit perfect check', 'sample rate', 'bit depth', 'output format', 'hifi', '信号链路', '信号路径', '采样率', '位深'],
        icon: Waypoints,
        platform: ['electron'],
        // Only a song on the HiFi route has a path to show.
        isAvailable: context => context?.playback.isHifiRoute() ?? false,
        execute: (_input, context) => {
            context.playback.openHifiSignalPath();
            return true;
        },
    }),
];
