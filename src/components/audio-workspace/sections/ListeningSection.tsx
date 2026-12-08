import React from 'react';
import { useTranslation } from 'react-i18next';
import AudioEffectGrid from '../../panelTab/equalizer/AudioEffectGrid';
import EqualizerBandGrid from '../../panelTab/equalizer/EqualizerBandGrid';
import PresetChips from '../../panelTab/equalizer/PresetChips';
import ModCurveNotice from '../../panelTab/equalizer/ModCurveNotice';
import HifiBypassNotice from '../../hifi/HifiBypassNotice';
import ExternalPlayerNotice from '../../panelTab/ExternalPlayerNotice';
import ReplayGainControl from '../../panelTab/ReplayGainControl';
import { Toggle } from '../../modal/settings/kit';
import { useAudioWorkspaceStore } from '../../../stores/useAudioWorkspaceStore';
import { usePlaybackStore } from '../../../stores/usePlaybackStore';
import { useAudioEqualizerDraft } from '../useAudioEqualizerDraft';

// src/components/audio-workspace/sections/ListeningSection.tsx
// 听感：均衡与效果（同一份草稿，与旧音效窗口共享）、音量平衡。
// 只读的三种原因由上面三个 Notice 说，控件自己变淡；这里不重复判断。

const ListeningSection: React.FC<{ active: boolean }> = ({ active }) => {
    const { t } = useTranslation();
    const section = useAudioWorkspaceStore(state => state.section);
    const eq = useAudioEqualizerDraft(active && section === 'listening');
    const replayGainMode = usePlaybackStore(state => state.replayGainMode);
    const setReplayGainMode = usePlaybackStore(state => state.setReplayGainMode);

    return (
        <div className="flex flex-col gap-3">
            <HifiBypassNotice />
            <ExternalPlayerNotice />
            <ModCurveNotice />

            <div className="flex items-center justify-between gap-3">
                <div className="flex flex-col">
                    <span className="text-[13px] leading-[18px] text-[color:var(--st-t1)]">{t('ui.equalizerTitle')}</span>
                    <span className="text-[11px] leading-4 text-[color:var(--st-t3)]">{t('ui.equalizerDescription')}</span>
                </div>
                <div className="flex items-center gap-2">
                    <span className="whitespace-nowrap text-[11px] text-[color:var(--st-t3)]">
                        {t(eq.draft.enabled ? 'ui.equalizerEnabled' : 'ui.equalizerDisabled')}
                    </span>
                    <Toggle checked={eq.draft.enabled} onChange={eq.setEnabled} disabled={eq.isHifiRoute} />
                </div>
            </div>

            {eq.isHifiRoute ? (
                <div inert className="opacity-40">
                    <PresetChips
                        presetIds={eq.presetIds}
                        chosen={eq.chosenPreset}
                        onChoose={eq.choosePreset}
                        canReset={eq.canResetPreset}
                        onReset={eq.resetActiveCustomSlot}
                    />
                </div>
            ) : (
                <PresetChips
                    presetIds={eq.presetIds}
                    chosen={eq.chosenPreset}
                    onChoose={eq.choosePreset}
                    canReset={eq.canResetPreset}
                    onReset={eq.resetActiveCustomSlot}
                />
            )}

            <div className={`flex flex-col transition-opacity${eq.draft.enabled && !eq.readOnly ? '' : ' opacity-40'}`}>
                <EqualizerBandGrid
                    gains={eq.draft.gains}
                    onBandChange={eq.updateBandDraft}
                    onCommit={eq.commitDraft}
                    readOnly={eq.readOnly}
                />
                <AudioEffectGrid
                    effects={eq.draft.effects}
                    onEffectChange={eq.updateEffectDraft}
                    onCommit={eq.commitDraft}
                    readOnly={eq.readOnly}
                />
            </div>

            <div className="rounded-xl bg-[var(--st-fill)] px-3 py-2.5">
                <ReplayGainControl mode={replayGainMode} onChangeMode={setReplayGainMode} />
            </div>
        </div>
    );
};

export default ListeningSection;
