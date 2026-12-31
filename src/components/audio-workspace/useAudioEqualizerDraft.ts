import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
    AUDIO_EQUALIZER_CUSTOM_SLOT_IDS,
    areAudioEqualizerSettingsEqual,
    getAudioEqualizerCustomSlotIndex,
    isAudioEqualizerCustomSlotId,
    resolveAudioEqualizerSettings,
    type AudioEqualizerCustomSlotId,
    type AudioEqualizerModeId,
    type AudioEqualizerSettings,
} from '../../utils/audioEqualizer';
import { AUDIO_SOUND_PRESETS, AUDIO_UI_SOUND_PRESET_IDS } from '../../utils/audioPresets';
import {
    createNeutralAudioEffects,
    isHifiSupportedAudioEffect,
    type AudioEffectId,
    type AudioEffectSettings,
} from '../../utils/audioEffects';
import { resolveHeardAudioEqualizerSettings } from '../../utils/audioEqualizerModCurve';
import { autoAudioPreampDb, normalizeAudioPreampDb } from '../../utils/audioPreamp';
import { useIsExternalPlayerRoute } from '../panelTab/ExternalPlayerNotice';
import { useHifiSignalPath, useIsHifiRoute } from '../hifi/useHifiSignalPath';
import { useAudioSettingsStore } from '../../stores/useAudioSettingsStore';
import { useHifiTrackStore } from '../../services/hifi/hifiTrackStore';

// src/components/audio-workspace/useAudioEqualizerDraft.ts
// 音效草稿：窗口（AudioEqualizerDialog）与工作台的「听感」分区共用同一份实现，不复制第二份。
//
// 为什么要有草稿：推子拖动的每一帧只改这份本地副本（画得动），松手才写进 store（落盘 + 生效）；
// 预设与开关是「一点就该生效」的，所以它们同时更新草稿与 store。
//
// 只读的情形：模组曲线正在响（这时听到的不是用户的设置）、外部播放器接管（这些 Web 处理链不参与）。
// HiFi 下均衡器由 mpv 应用当前听到的曲线，所以总开关/推子/预设/槽都可编辑，只有效果链（Web 独有）只读。
// 总开关只在外部播放器接管时拦下，模组曲线期间仍可停用处理。
// 界面自己负责变淡并说明原因。
//
// `active` 决定「什么时候把 store 的值抄进草稿」：窗口在打开时抄，工作台在分区可见时抄。
// 抄的时机只在打开/切换分区/外部值变化时发生，所以正在拖的那份草稿不会被自己抄回去。

export const AUDIO_EQUALIZER_PRESET_IDS: AudioEqualizerModeId[] = [
    ...AUDIO_UI_SOUND_PRESET_IDS,
    ...AUDIO_EQUALIZER_CUSTOM_SLOT_IDS,
];

export type AudioEqualizerDraft = {
    /** 正在编辑的那份值（拖动中的推子只在这里）。 */
    draft: AudioEqualizerSettings;
    /** 听到的值：用户的设置，模组曲线在响时是曲线。 */
    heard: AudioEqualizerSettings;
    /** 模组曲线正在响：推子只读，先存成自定义槽才能改。 */
    curveHeard: boolean;
    isHifiRoute: boolean;
    isExternalRoute: boolean;
    /** 引擎不走 Web 处理链（HiFi / 外部播放器）：连总开关也不给动。模组曲线期间开关仍可停用处理。 */
    routeReadOnly: boolean;
    /** 三种「调了也听不到」的情形之一。 */
    readOnly: boolean;
    /** 效果链（混响、声道等）只读：HiFi 与外部播放器路线下 Web 效果链不参与。 */
    effectsReadOnly: boolean;
    /** 当前曲目源声道数；未知为 null。宽度只在双声道时可用。 */
    sourceChannels: number | null;
    /** HiFi 原生效果链里至少有一项支持的效果正在生效。 */
    effectsActive: boolean;
    /** HiFi 音频增益（ReplayGain 固定增益）实际生效。 */
    audioGainActive: boolean;
    /** HiFi 下某个效果是否只读（仅 Web 的效果、或当前声道不适用的宽度）。 */
    effectReadOnly: (id: AudioEffectId) => boolean;
    /** 该效果在 HiFi 下只读的原因；可编辑或非 HiFi 路线返回 null。 */
    effectHint: (id: AudioEffectId) => 'webOnly' | 'stereoOnly' | null;
    /** 当前听到的均衡器实质生效（开着且至少一段偏高/偏低超过 0.05 dB）。 */
    equalizerActive: boolean;
    /** 当前草稿曲线按自动规则算出的预增益（dB）。 */
    autoPreampDb: number;
    presetIds: readonly AudioEqualizerModeId[];
    /** 亮起的预设；曲线在响时没有亮起的。 */
    chosenPreset: AudioEqualizerModeId | null;
    canResetPreset: boolean;
    /** 正在编辑的自定义槽；内置预设或模组曲线响起时为 null。 */
    activeCustomSlotId: AudioEqualizerCustomSlotId | null;
    /** 草稿与已保存设置不同：拖动中为真，松手保存后回到假。 */
    isDraftDirty: boolean;
    setEnabled: (enabled: boolean) => void;
    choosePreset: (presetId: AudioEqualizerModeId) => void;
    resetActiveCustomSlot: () => void;
    updateBandDraft: (index: number, value: number) => void;
    updateEffectDraft: (id: AudioEffectId, value: number) => void;
    /** 手动改预增益：离开自动并写入当前自定义槽。松手时调用方再 commitDraft。 */
    updatePreampDraft: (value: number) => void;
    /** 回到自动：按当前增益重算并写入当前自定义槽。调用方随后 commitDraft。 */
    resetPreampAuto: () => void;
    /** 松手：把草稿写进 store（相等或只读时不写）。 */
    commitDraft: () => void;
};

const cloneSettings = (settings: AudioEqualizerSettings): AudioEqualizerSettings => ({
    enabled: settings.enabled,
    gains: [...settings.gains],
    preset: settings.preset,
    effects: { ...settings.effects },
    preampDb: settings.preampDb,
    preampAuto: settings.preampAuto,
    customSlots: settings.customSlots.map(slot => ({
        gains: [...slot.gains],
        effects: { ...slot.effects },
        preampDb: slot.preampDb,
        preampAuto: slot.preampAuto,
    })),
});

export const useAudioEqualizerDraft = (active: boolean): AudioEqualizerDraft => {
    const ownSettings = useAudioSettingsStore(state => state.audioEqualizerSettings);
    const modCurve = useAudioSettingsStore(state => state.audioEqualizerModCurve);
    const modCurveSuspended = useAudioSettingsStore(state => state.audioEqualizerModCurveSuspended);
    const commitSettings = useAudioSettingsStore(state => state.handleSetAudioEqualizerSettings);
    const commitEnabled = useAudioSettingsStore(state => state.handleSetAudioEqualizerEnabled);
    const heard = useMemo(
        () => resolveHeardAudioEqualizerSettings(ownSettings, modCurve, modCurveSuspended),
        [ownSettings, modCurve, modCurveSuspended],
    );
    const curveHeard = Boolean(modCurve) && !modCurveSuspended;
    const isHifiRoute = useIsHifiRoute();
    const isExternalRoute = useIsExternalPlayerRoute();
    const signalPath = useHifiSignalPath();
    const routeReadOnly = isExternalRoute;
    const readOnly = curveHeard || isExternalRoute;
    const effectsReadOnly = curveHeard || isExternalRoute;
    const sourceChannels = useHifiTrackStore(state => state.current?.sourceChannels ?? null);
    // HiFi 下只看主进程真实生效的 af 状态（DoP 清空 af、set_property 失败时不会误报已处理）；Web 下按设置计算。
    const nativeProcessing = signalPath?.nativeProcessing;
    const equalizerConfigured = heard.enabled
        && (heard.preampDb < -0.05 || heard.gains.some(gain => Math.abs(gain) > 0.05));
    const effectsConfigured = heard.enabled
        && (
            heard.effects.highpass > 20.0005
            || heard.effects.lowpass < 19999.9995
            || Math.abs(heard.effects.width - 1) > 0.0005 && sourceChannels === 2
            || heard.effects.punch > 0.0005
        );
    const equalizerActive = isHifiRoute ? nativeProcessing?.equalizer === true : equalizerConfigured;
    const effectsActive = isHifiRoute ? nativeProcessing?.effects === true : effectsConfigured;
    const audioGainActive = isHifiRoute ? nativeProcessing?.audioGain === true : false;
    const effectReadOnly = useCallback((id: AudioEffectId) => {
        if (effectsReadOnly) return true;
        if (!isHifiRoute) return false;
        if (!isHifiSupportedAudioEffect(id)) return true;
        return id === 'width' && sourceChannels !== 2;
    }, [effectsReadOnly, isHifiRoute, sourceChannels]);
    const effectHint = useCallback((id: AudioEffectId): 'webOnly' | 'stereoOnly' | null => {
        if (!isHifiRoute || effectsReadOnly) return null;
        if (!isHifiSupportedAudioEffect(id)) return 'webOnly';
        if (id === 'width' && sourceChannels !== 2) return 'stereoOnly';
        return null;
    }, [effectsReadOnly, isHifiRoute, sourceChannels]);
    const [draft, setDraft] = useState<AudioEqualizerSettings>(heard);
    const draftRef = useRef(draft);
    const resolvedDraft = useMemo(() => resolveAudioEqualizerSettings(draft), [draft]);
    const autoPreampDb = useMemo(() => autoAudioPreampDb(draft.gains), [draft.gains]);
    const isDraftDirty = !areAudioEqualizerSettingsEqual(resolvedDraft, ownSettings);

    const updateDraft = useCallback((next: AudioEqualizerSettings) => {
        draftRef.current = next;
        setDraft(next);
    }, []);

    useEffect(() => {
        if (active) {
            updateDraft(cloneSettings(heard));
        }
    }, [active, heard, updateDraft]);

    // 编辑一律写进自定义槽：正在用的那个，或内建预设正在响时的第一个槽。
    const writeCustomDraft = useCallback((
        gains: number[],
        effects: AudioEffectSettings,
        preampDb: number,
        preampAuto: boolean,
    ) => {
        const slotId: AudioEqualizerCustomSlotId = isAudioEqualizerCustomSlotId(draftRef.current.preset)
            ? draftRef.current.preset
            : AUDIO_EQUALIZER_CUSTOM_SLOT_IDS[0];
        const slotIndex = getAudioEqualizerCustomSlotIndex(slotId);
        updateDraft({
            ...draftRef.current,
            enabled: true,
            gains,
            effects,
            preampDb,
            preampAuto,
            preset: slotId,
            customSlots: draftRef.current.customSlots.map((slot, index) => (
                index === slotIndex
                    ? { gains: [...gains], effects: { ...effects }, preampDb, preampAuto }
                    : slot
            )),
        });
    }, [updateDraft]);

    const updateBandDraft = useCallback((index: number, value: number) => {
        if (readOnly) return;
        const gains = [...draftRef.current.gains];
        gains[index] = value;
        const preampAuto = draftRef.current.preampAuto;
        const preampDb = preampAuto ? autoAudioPreampDb(gains) : draftRef.current.preampDb;
        writeCustomDraft(gains, { ...draftRef.current.effects }, preampDb, preampAuto);
    }, [readOnly, writeCustomDraft]);

    const updateEffectDraft = useCallback((id: AudioEffectId, value: number) => {
        if (readOnly || effectsReadOnly) return;
        if (isHifiRoute && !isHifiSupportedAudioEffect(id)) return;
        if (isHifiRoute && id === 'width' && sourceChannels !== 2) return;
        writeCustomDraft(
            draftRef.current.gains,
            { ...draftRef.current.effects, [id]: value },
            draftRef.current.preampDb,
            draftRef.current.preampAuto,
        );
    }, [effectsReadOnly, isHifiRoute, readOnly, sourceChannels, writeCustomDraft]);

    const updatePreampDraft = useCallback((value: number) => {
        if (readOnly) return;
        writeCustomDraft(
            draftRef.current.gains,
            { ...draftRef.current.effects },
            normalizeAudioPreampDb(value, draftRef.current.preampDb),
            false,
        );
    }, [readOnly, writeCustomDraft]);

    const resetPreampAuto = useCallback(() => {
        if (readOnly) return;
        const gains = draftRef.current.gains;
        writeCustomDraft(gains, { ...draftRef.current.effects }, autoAudioPreampDb(gains), true);
    }, [readOnly, writeCustomDraft]);

    const choosePreset = useCallback((presetId: AudioEqualizerModeId) => {
        if (readOnly) return;
        let next: AudioEqualizerSettings;
        if (isAudioEqualizerCustomSlotId(presetId)) {
            const source = draftRef.current.customSlots[getAudioEqualizerCustomSlotIndex(presetId)];
            next = {
                ...draftRef.current,
                enabled: true,
                preset: presetId,
                gains: [...source.gains],
                effects: { ...source.effects },
                preampDb: source.preampDb,
                preampAuto: source.preampAuto,
            };
        } else {
            const source = AUDIO_SOUND_PRESETS[presetId];
            next = {
                ...draftRef.current,
                enabled: true,
                preset: presetId,
                gains: [...source.gains],
                effects: { ...source.effects },
                preampDb: source.preampDb,
                preampAuto: true,
            };
        }
        updateDraft(next);
        commitSettings(next);
    }, [commitSettings, readOnly, updateDraft]);

    // 复位只清自定义槽；内建预设不可编辑，没什么可撤销的。
    const resetActiveCustomSlot = useCallback(() => {
        if (readOnly) return;
        const slotId = isAudioEqualizerCustomSlotId(draftRef.current.preset) ? draftRef.current.preset : null;
        if (!slotId) return;

        const slotIndex = getAudioEqualizerCustomSlotIndex(slotId);
        const gains = [...AUDIO_SOUND_PRESETS.flat.gains];
        const effects = createNeutralAudioEffects();
        const next: AudioEqualizerSettings = {
            ...draftRef.current,
            gains,
            effects,
            preampDb: 0,
            preampAuto: true,
            customSlots: draftRef.current.customSlots.map((slot, index) => (
                index === slotIndex ? { gains: [...gains], effects: { ...effects }, preampDb: 0, preampAuto: true } : slot
            )),
        };
        updateDraft(next);
        commitSettings(next);
    }, [commitSettings, readOnly, updateDraft]);

    // 开关停掉处理、保留所有值。
    const setEnabled = useCallback((enabled: boolean) => {
        if (routeReadOnly) return;
        updateDraft({ ...draftRef.current, enabled });
        commitEnabled(enabled);
    }, [commitEnabled, routeReadOnly, updateDraft]);

    // 只读时不写；没改过的松手（按键、焦点经过、按到推子上）也不写——任何写入都会结束一条被按住的曲线。
    const commitDraft = useCallback(() => {
        if (readOnly) return;
        if (areAudioEqualizerSettingsEqual(resolveAudioEqualizerSettings(draftRef.current), ownSettings)) return;
        commitSettings(draftRef.current);
    }, [commitSettings, ownSettings, readOnly]);

    return {
        draft,
        heard,
        curveHeard,
        isHifiRoute,
        isExternalRoute,
        routeReadOnly,
        readOnly,
        effectsReadOnly,
        sourceChannels,
        effectsActive,
        audioGainActive,
        effectReadOnly,
        effectHint,
        equalizerActive,
        autoPreampDb,
        presetIds: AUDIO_EQUALIZER_PRESET_IDS,
        chosenPreset: curveHeard ? null : draft.preset,
        canResetPreset: !curveHeard && isAudioEqualizerCustomSlotId(draft.preset),
        activeCustomSlotId: !curveHeard && isAudioEqualizerCustomSlotId(draft.preset) ? draft.preset : null,
        isDraftDirty,
        setEnabled,
        choosePreset,
        resetActiveCustomSlot,
        updateBandDraft,
        updateEffectDraft,
        updatePreampDraft,
        resetPreampAuto,
        commitDraft,
    };
};
