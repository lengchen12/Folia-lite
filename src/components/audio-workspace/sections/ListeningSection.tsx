import React from 'react';
import { useTranslation } from 'react-i18next';
import AudioEffectGrid from '../../panelTab/equalizer/AudioEffectGrid';
import EqualizerBandGrid from '../../panelTab/equalizer/EqualizerBandGrid';
import EqualizerPreampControl from '../../panelTab/equalizer/EqualizerPreampControl';
import PresetChips from '../../panelTab/equalizer/PresetChips';
import ModCurveNotice from '../../panelTab/equalizer/ModCurveNotice';
import HifiBypassNotice from '../../hifi/HifiBypassNotice';
import ExternalPlayerNotice from '../../panelTab/ExternalPlayerNotice';
import { Toggle } from '../../modal/settings/kit';
import { useAudioWorkspaceStore } from '../../../stores/useAudioWorkspaceStore';
import { useHifiSettingsStore } from '../../../stores/useHifiSettingsStore';
import { AUDIO_EQUALIZER_CUSTOM_SLOT_IDS } from '../../../utils/audioEqualizer';
import { useAudioEqualizerDraft } from '../useAudioEqualizerDraft';

// src/components/audio-workspace/sections/ListeningSection.tsx
// 均衡与效果：路由说明之下是一张主卡片，依次放音效总开关、当前曲线状态与保存/重置、
// 音效预设和频段推子；效果链单独成一张卡片。路由不参与音效处理（HiFi / 外部播放器）时
// 控件仍显示但只读，并在顶上说明原因；HiFi 可一键切回 Web 引擎。模组曲线正在响时推子只读
// 但仍可停用音效总开关，保存或退出由 ModCurveNotice 承担。

const ListeningSection: React.FC<{ active: boolean }> = ({ active }) => {
    const { t } = useTranslation();
    const section = useAudioWorkspaceStore(state => state.section);
    const eq = useAudioEqualizerDraft(active && section === 'listening');
    const setHifiEnabled = useHifiSettingsStore(state => state.setEnabled);

    const activeSlotId = eq.activeCustomSlotId;
    const isCustomSlot = activeSlotId !== null;
    const targetSlotId = activeSlotId ?? AUDIO_EQUALIZER_CUSTOM_SLOT_IDS[0];
    const chosenName = eq.chosenPreset ? t(`ui.equalizerPreset.${eq.chosenPreset}`) : null;
    const slotName = t(`ui.equalizerPreset.${targetSlotId}`);

    const statusTitle = eq.curveHeard
        ? t('audioWorkspace.toneCurveTitle')
        : isCustomSlot
            ? t(eq.isDraftDirty ? 'audioWorkspace.toneSlotPending' : 'audioWorkspace.toneSlotSaved', { slot: slotName })
            : t('audioWorkspace.toneBuiltinCurrent', { preset: chosenName ?? '' });
    const statusHint = eq.curveHeard
        ? t('audioWorkspace.toneCurveHint')
        : isCustomSlot
            ? t('audioWorkspace.toneCustomHint')
            : t('audioWorkspace.toneBuiltinHint', { slot: slotName });
    const canSaveNow = eq.isDraftDirty && isCustomSlot && !eq.readOnly;
    const controlsDimmed = !(eq.draft.enabled && !eq.readOnly);

    return (
        <div className="flex flex-col gap-3" data-audio-workspace-listening="">
            <ModCurveNotice className="mb-0" />
            {eq.isHifiRoute && (
                <HifiBypassNotice
                    className="mb-0"
                    onSwitchToWeb={() => setHifiEnabled(false)}
                    equalizerActive={eq.equalizerActive}
                    effectsActive={eq.effectsActive}
                    audioGainActive={eq.audioGainActive}
                />
            )}
            {eq.isExternalRoute && <ExternalPlayerNotice className="mb-0" />}

            <section className="rounded-xl bg-[var(--st-fill)] px-3 py-3">
                <div className="flex items-start justify-between gap-3">
                    <div className="flex min-w-0 flex-1 items-baseline gap-1.5">
                        <span className="shrink-0 text-[13px] leading-[18px] text-[color:var(--st-t1)]">{t('audioWorkspace.toneTitle')}</span>
                        <span className="truncate text-[11px] leading-4 text-[color:var(--st-t3)]">{t('audioWorkspace.toneDescription')}</span>
                    </div>
                    <div className="flex shrink-0 items-center gap-2">
                        <span className="whitespace-nowrap text-[11px] text-[color:var(--st-t3)]">
                            {t(eq.draft.enabled ? 'ui.equalizerEnabled' : 'ui.equalizerDisabled')}
                        </span>
                        <Toggle checked={eq.draft.enabled} onChange={eq.setEnabled} disabled={eq.routeReadOnly} />
                    </div>
                </div>

                <div data-audio-workspace-tone-status="" className="mt-2 flex flex-wrap items-center justify-between gap-2">
                    <div className="flex min-w-0 flex-1 items-baseline gap-1.5">
                        <span className="shrink-0 text-[12px] leading-4 text-[color:var(--st-t1)]" data-tone-slot-state={isCustomSlot && !eq.curveHeard ? (eq.isDraftDirty ? 'pending' : 'saved') : eq.curveHeard ? 'curve' : 'builtin'}>
                            {statusTitle}
                        </span>
                        <span className="truncate text-[11px] leading-4 text-[color:var(--st-t3)]">{statusHint}</span>
                    </div>
                    {isCustomSlot && !eq.curveHeard && (
                        <div className="flex shrink-0 items-center gap-1.5">
                            <button
                                type="button"
                                data-tone-save=""
                                disabled={!canSaveNow}
                                onClick={eq.commitDraft}
                                className="st-t-fast h-7 rounded-lg bg-[var(--st-fill2)] px-2.5 text-[12px] text-[color:var(--st-t1)] transition-colors hover:bg-[var(--st-track)] disabled:cursor-not-allowed disabled:opacity-40"
                            >
                                {t('audioWorkspace.toneSaveNow')}
                            </button>
                            <button
                                type="button"
                                data-tone-reset=""
                                disabled={!eq.canResetPreset || eq.readOnly}
                                onClick={eq.resetActiveCustomSlot}
                                className="st-t-fast h-7 rounded-lg bg-[var(--st-fill2)] px-2.5 text-[12px] text-[color:var(--st-t1)] transition-colors hover:bg-[var(--st-track)] disabled:cursor-not-allowed disabled:opacity-40"
                            >
                                {t('audioWorkspace.toneReset')}
                            </button>
                        </div>
                    )}
                </div>

                <div className="mt-3">
                    <div className="mb-1.5 flex items-baseline justify-between gap-3">
                        <span className="text-[12px] leading-4 text-[color:var(--st-t1)]">{t('audioWorkspace.tonePresets')}</span>
                        <span className="text-[11px] leading-4 text-[color:var(--st-t3)]">{t('audioWorkspace.tonePresetsHint')}</span>
                    </div>
                    <PresetChips
                        presetIds={eq.presetIds}
                        chosen={eq.chosenPreset}
                        onChoose={eq.choosePreset}
                        canReset={eq.canResetPreset}
                        onReset={eq.resetActiveCustomSlot}
                        disabled={eq.readOnly}
                        showReset={false}
                    />
                </div>

                <div className="mt-3 border-t border-[var(--st-line)] pt-3">
                    <div className="mb-1.5 flex items-baseline justify-between gap-3">
                        <span className="text-[12px] leading-4 text-[color:var(--st-t1)]">{t('ui.equalizerGain')}</span>
                    </div>
                    <div className={`transition-opacity${controlsDimmed ? ' opacity-50' : ''}`}>
                        <EqualizerPreampControl
                            preampDb={eq.draft.preampDb}
                            preampAuto={eq.draft.preampAuto}
                            autoPreampDb={eq.autoPreampDb}
                            onChange={eq.updatePreampDraft}
                            onCommit={eq.commitDraft}
                            onResetAuto={eq.resetPreampAuto}
                            readOnly={eq.readOnly}
                        />
                        <EqualizerBandGrid
                            gains={eq.draft.gains}
                            onBandChange={eq.updateBandDraft}
                            onCommit={eq.commitDraft}
                            readOnly={eq.readOnly}
                            embedded
                        />
                    </div>
                </div>
            </section>

            <div className={`transition-opacity${controlsDimmed ? ' opacity-50' : ''}`}>
                <AudioEffectGrid
                    effects={eq.draft.effects}
                    onEffectChange={eq.updateEffectDraft}
                    onCommit={eq.commitDraft}
                    readOnly={eq.readOnly}
                    effectReadOnly={eq.effectReadOnly}
                    effectHint={eq.effectHint}
                    flush
                />
            </div>
        </div>
    );
};

export default ListeningSection;
