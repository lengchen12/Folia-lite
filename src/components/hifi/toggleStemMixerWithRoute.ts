import { usePlaybackStore } from '../../stores/usePlaybackStore';
import { STEM_MIXER_PRESETS, useStemMixerStore, type StemMixerPreset } from '../../stores/useStemMixerStore';
import { useAutomixSettingsStore } from '../../stores/useAutomixSettingsStore';
import { useAudioSettingsStore } from '../../stores/useAudioSettingsStore';
import { useHifiSettingsStore } from '../../stores/useHifiSettingsStore';
import type { StemMixerVocalMode } from '../../stores/useStemMixerStore';
import { stemMixerDeviceBlock } from '../../services/stemMixer/stemMixerAvailability';
import { stemMixerForcedOn } from '../../services/stemMixer/stemMixerEngine';
import { currentHifiRouteSwap } from './hifiRouteTransport';

// src/components/hifi/toggleStemMixerWithRoute.ts
// 分轨开关的唯一入口：音效窗口、控制条的「伴奏」格、命令面板都走这里。
// 分轨只在 Web 引擎上存在：在 HiFi 上打开要先把这首挪到 Web；在 Web 上关掉且全局仍要 HiFi 时再把歌送回去。
// 只在各自入口改 store 会让开关与播放路线脱节——设置里是 mpv、徽标还是 Web，要切歌才恢复。

export type StemMixerRouteToggleResult = 'ok' | 'swap-failed';

export const toggleStemMixerWithRoute = (enable: boolean): StemMixerRouteToggleResult => {
    const mixer = useStemMixerStore.getState();
    if (enable) {
        if (usePlaybackStore.getState().playbackRoute === 'hifi') {
            let moved = false;
            try {
                moved = currentHifiRouteSwap()?.toWeb('the stem mixer was turned on') ?? false;
            } catch (error) {
                console.warn('[stems] moving the song to the Web engine failed', error);
            }
            if (!moved) return 'swap-failed';
        }
        mixer.handleToggleStemMixer(true);
        return 'ok';
    }
    mixer.handleToggleStemMixer(false);
    if (usePlaybackStore.getState().playbackRoute === 'web' && useHifiSettingsStore.getState().enabled) {
        try {
            currentHifiRouteSwap()?.toHifi('the stem mixer was turned off');
        } catch (error) {
            console.warn('[stems] moving the song back to HiFi failed', error);
        }
    }
    return 'ok';
};

export type StemMixerVocalModeResult = 'ok' | 'blocked' | 'swap-failed';

/**
 * 音频工作台与手机命令共用的总开关动作：带着播放路线互换，返回失败原因给调用方提示。
 * 开启分轨时自动关掉 automix（它使用同一套分轨/多播放链，开着时分轨无法运行）；换路线失败
 * 会恢复 automix。关闭分轨不动 automix。
 */
export const setStemMixerEnabledWithRoute = (enable: boolean): StemMixerVocalModeResult => {
    if (!enable) return toggleStemMixerWithRoute(false);
    const automix = useAutomixSettingsStore.getState();
    const suspendedAutomix = automix.automixEnabled;
    if (suspendedAutomix) automix.handleToggleAutomix(false);
    const result = toggleStemMixerWithRoute(true);
    if (result === 'swap-failed' && suspendedAutomix) {
        useAutomixSettingsStore.getState().handleToggleAutomix(true);
    }
    return result;
};

/** 音频工作台强度芯片与手机「伴奏/原唱」共用的设预设动作。 */
export const applyStemMixerPreset = (preset: StemMixerPreset): StemMixerVocalModeResult => {
    useStemMixerStore.getState().handleApplyStemMixerPreset(preset);
    return 'ok';
};

/**
 * 手机遥控三态「原始 / 伴奏 / 清唱」与桌面音量胶囊共用的语义：
 * - 伴奏 / 清唱：先看设备/设备能力与外部播放器阻塞，再走同一条开分轨路线切换（自动切 Web 并关掉 automix），成功后套对应预设；
 * - 原始：保留用户的分轨增益、只关分轨（Web 上且全局仍要 HiFi 时由 toggleStemMixerWithRoute 送回 HiFi）。
 * 失败不在这里弹提示，交给调用方按返回值处理（'swap-failed' 提示，'blocked' 保持原状）。
 */
export const setStemMixerVocalMode = (
    mode: StemMixerVocalMode,
    options?: { external?: boolean },
): StemMixerVocalModeResult => {
    const ensureEqualizerForWeb = () => {
        if (usePlaybackStore.getState().playbackRoute === 'web') {
            useAudioSettingsStore.getState().handleSetAudioEqualizerEnabled(true);
        }
    };
    if (mode === 'original') {
        const state = useStemMixerStore.getState();
        state.handleSetStemMixerVocalMode('original');
        if (!state.stemMixerEnabled) {
            ensureEqualizerForWeb();
            return 'ok';
        }
        const result = setStemMixerEnabledWithRoute(false);
        if (result === 'ok') ensureEqualizerForWeb();
        return result;
    }
    const external = options?.external ?? usePlaybackStore.getState().playbackRoute === 'external';
    if (stemMixerDeviceBlock() !== null || external) {
        return 'blocked';
    }
    const state = useStemMixerStore.getState();
    const preset = mode === 'vocals' ? 'vocals' : 'karaoke';
    const alreadyPreset = STEM_MIXER_PRESETS[preset].every((gain, index) => gain === state.stemMixerGains[index]);
    if (
        usePlaybackStore.getState().playbackRoute === 'web'
        && state.stemMixerEnabled
        && state.stemMixerVocalMode === mode
        && alreadyPreset
    ) {
        ensureEqualizerForWeb();
        return 'ok';
    }
    const toggled = setStemMixerEnabledWithRoute(true);
    if (toggled === 'swap-failed') {
        return 'swap-failed';
    }
    applyStemMixerPreset(preset);
    useStemMixerStore.getState().handleSetStemMixerVocalMode(mode);
    ensureEqualizerForWeb();
    return 'ok';
};
