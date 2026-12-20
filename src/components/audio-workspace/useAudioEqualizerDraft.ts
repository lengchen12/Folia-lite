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
import { AUDIO_SOUND_PRESETS, AUDIO_SOUND_PRESET_IDS } from '../../utils/audioPresets';
import { createNeutralAudioEffects, type AudioEffectId, type AudioEffectSettings } from '../../utils/audioEffects';
import { resolveHeardAudioEqualizerSettings } from '../../utils/audioEqualizerModCurve';
import { useIsExternalPlayerRoute } from '../panelTab/ExternalPlayerNotice';
import { useIsHifiRoute } from '../hifi/useHifiSignalPath';
import { useAudioSettingsStore } from '../../stores/useAudioSettingsStore';

// src/components/audio-workspace/useAudioEqualizerDraft.ts
// 音效草稿：窗口（AudioEqualizerDialog）与工作台的「听感」分区共用同一份实现，不复制第二份。
//
// 为什么要有草稿：推子拖动的每一帧只改这份本地副本（画得动），松手才写进 store（落盘 + 生效）；
// 预设与开关是「一点就该生效」的，所以它们同时更新草稿与 store。
//
// 只读的三种情形：模组曲线正在响（这时听到的不是用户的设置）、HiFi 路线（mpv 出声，这些 Web 处理链不参与）、
// 外部播放器接管。只读时编辑与预设写入被拦下；总开关只在路线只读（HiFi/外部）时拦下，模组曲线期间仍可停用处理。
// 界面自己负责变淡并说明原因。
//
// `active` 决定「什么时候把 store 的值抄进草稿」：窗口在打开时抄，工作台在分区可见时抄。
// 抄的时机只在打开/切换分区/外部值变化时发生，所以正在拖的那份草稿不会被自己抄回去。

export const AUDIO_EQUALIZER_PRESET_IDS: AudioEqualizerModeId[] = [
    ...AUDIO_SOUND_PRESET_IDS,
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
    /** 松手：把草稿写进 store（相等或只读时不写）。 */
    commitDraft: () => void;
};

const cloneSettings = (settings: AudioEqualizerSettings): AudioEqualizerSettings => ({
    enabled: settings.enabled,
    gains: [...settings.gains],
    preset: settings.preset,
    effects: { ...settings.effects },
    customSlots: settings.customSlots.map(slot => ({ gains: [...slot.gains], effects: { ...slot.effects } })),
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
    const routeReadOnly = isHifiRoute || isExternalRoute;
    const readOnly = curveHeard || isHifiRoute || isExternalRoute;
    const [draft, setDraft] = useState<AudioEqualizerSettings>(heard);
    const draftRef = useRef(draft);
    const resolvedDraft = useMemo(() => resolveAudioEqualizerSettings(draft), [draft]);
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
    const writeCustomDraft = useCallback((gains: number[], effects: AudioEffectSettings) => {
        const slotId: AudioEqualizerCustomSlotId = isAudioEqualizerCustomSlotId(draftRef.current.preset)
            ? draftRef.current.preset
            : AUDIO_EQUALIZER_CUSTOM_SLOT_IDS[0];
        const slotIndex = getAudioEqualizerCustomSlotIndex(slotId);
        updateDraft({
            ...draftRef.current,
            enabled: true,
            gains,
            effects,
            preset: slotId,
            customSlots: draftRef.current.customSlots.map((slot, index) => (
                index === slotIndex ? { gains: [...gains], effects: { ...effects } } : slot
            )),
        });
    }, [updateDraft]);

    const updateBandDraft = useCallback((index: number, value: number) => {
        if (readOnly) return;
        const gains = [...draftRef.current.gains];
        gains[index] = value;
        writeCustomDraft(gains, { ...draftRef.current.effects });
    }, [readOnly, writeCustomDraft]);

    const updateEffectDraft = useCallback((id: AudioEffectId, value: number) => {
        if (readOnly) return;
        writeCustomDraft([...draftRef.current.gains], { ...draftRef.current.effects, [id]: value });
    }, [readOnly, writeCustomDraft]);

    const choosePreset = useCallback((presetId: AudioEqualizerModeId) => {
        if (readOnly) return;
        const source = isAudioEqualizerCustomSlotId(presetId)
            ? draftRef.current.customSlots[getAudioEqualizerCustomSlotIndex(presetId)]
            : AUDIO_SOUND_PRESETS[presetId];
        const next: AudioEqualizerSettings = {
            ...draftRef.current,
            enabled: true,
            preset: presetId,
            gains: [...source.gains],
            effects: { ...source.effects },
        };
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
            customSlots: draftRef.current.customSlots.map((slot, index) => (
                index === slotIndex ? { gains: [...gains], effects: { ...effects } } : slot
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
        commitDraft,
    };
};
