import React, { useEffect, useRef } from 'react';
import { useTranslation } from 'react-i18next';
import { AudioLines } from 'lucide-react';
import Sheet from '../shared/Sheet';
import { Button, Toggle } from '../modal/settings/kit';
import AudioEffectGrid from '../panelTab/equalizer/AudioEffectGrid';
import EqualizerBandGrid from '../panelTab/equalizer/EqualizerBandGrid';
import EqualizerPreampControl from '../panelTab/equalizer/EqualizerPreampControl';
import PresetChips from '../panelTab/equalizer/PresetChips';
import ModCurveNotice from '../panelTab/equalizer/ModCurveNotice';
import StemMixerSection from '../panelTab/equalizer/StemMixerSection';
import HifiBypassNotice from '../hifi/HifiBypassNotice';
import ExternalPlayerNotice from '../panelTab/ExternalPlayerNotice';
import { useAudioSettingsStore } from '../../stores/useAudioSettingsStore';
import { useHifiSettingsStore } from '../../stores/useHifiSettingsStore';
import { useAudioEqualizerDraft } from '../audio-workspace/useAudioEqualizerDraft';
import { openAudioWorkspace } from '../../stores/useAudioWorkspaceStore';

// src/components/panelTab/AudioEqualizerDialog.tsx
// 旧音效窗口：保留一版过渡，标题旁挂「将移除」，控件与工作台的「听感」分区共用同一份草稿
// （useAudioEqualizerDraft），所以两边的值永远一致。顶部给一条去工作台的路，下一版这个窗口删除。

type AudioEqualizerDialogProps = {
    isDaylight: boolean;
};

const AudioEqualizerDialog: React.FC<AudioEqualizerDialogProps> = ({ isDaylight }) => {
    const { t } = useTranslation();
    const isOpen = useAudioSettingsStore(state => state.isAudioEqualizerOpen);
    const close = useAudioSettingsStore(state => state.closeAudioEqualizer);
    const eq = useAudioEqualizerDraft(isOpen);
    const setHifiEnabled = useHifiSettingsStore(state => state.setEnabled);
    const mountedRef = useRef(false);

    /*
     * The window is drawn only while the controls tab is up, and the tab can be switched away under it (a
     * Personal FM start, the now-playing card, a mod opening another tab), which leaves the open flag up and
     * every mod write refused `panel-open`. So going away closes it. A microtask later, and only if it did
     * not come back: development's StrictMode unmounts and remounts at once, and the "Audio effects" command
     * raises the flag before the window mounts.
     */
    useEffect(() => {
        mountedRef.current = true;
        return () => {
            mountedRef.current = false;
            queueMicrotask(() => {
                if (!mountedRef.current) close();
            });
        };
    }, [close]);

    const goToWorkspace = () => {
        close();
        openAudioWorkspace('listening');
    };

    const presetChips = (
        <PresetChips
            presetIds={eq.presetIds}
            chosen={eq.chosenPreset}
            onChoose={eq.choosePreset}
            canReset={eq.canResetPreset}
            onReset={eq.resetActiveCustomSlot}
            disabled={eq.readOnly}
        />
    );

    return (
        <Sheet
            isOpen={isOpen}
            onClose={close}
            isDaylight={isDaylight}
            size="l"
            title={t('ui.equalizerTitle')}
            subtitle={t('ui.equalizerDescription')}
            headerActions={(
                <div className="flex items-center gap-3">
                    <span
                        className="whitespace-nowrap rounded-md bg-[var(--st-fill2)] px-2 py-1 text-[11px] leading-4 text-[color:var(--st-t2)]"
                        title={t('options.audioEqualizerLegacyBadgeHint')}
                    >
                        {t('options.audioEqualizerLegacyBadge')}
                    </span>
                    {/* The switch takes its name from the label it sits in. A narrow window has no room for the words: they stay for a screen reader. */}
                    <label className="flex cursor-pointer items-center gap-3">
                        <span className="whitespace-nowrap text-xs text-[color:var(--st-t2)] max-sm:sr-only">
                            {t(eq.draft.enabled ? 'ui.equalizerEnabled' : 'ui.equalizerDisabled')}
                        </span>
                        <Toggle checked={eq.draft.enabled} onChange={eq.setEnabled} disabled={eq.routeReadOnly} />
                    </label>
                </div>
            )}
        >
            {/* 这一层排窗口里的内容（至少和窗口一样高，多出的高度给推子），也让这扇对话框自己能被思索命中。 */}
            <div data-ponder="audio-equalizer" className="flex min-h-full flex-col">
                <div className="mb-4 flex items-center justify-between gap-3 rounded-xl bg-[var(--st-fill)] px-3 py-2">
                    <span className="text-xs leading-[18px] text-[color:var(--st-t2)]">
                        {t('options.audioEqualizerLegacyMoveHint')}
                    </span>
                    <Button variant="quiet" icon={AudioLines} onClick={goToWorkspace}>
                        {t('options.audioWorkspaceOpen')}
                    </Button>
                </div>
                <HifiBypassNotice
                    onSwitchToWeb={() => setHifiEnabled(false)}
                    equalizerActive={eq.equalizerActive}
                    effectsActive={eq.effectsActive}
                    audioGainActive={eq.audioGainActive}
                />
                <ExternalPlayerNotice />
                <ModCurveNotice />
                {/* Out of reach on HiFi as well: a preset would write a sound that is not heard. */}
                <div inert={eq.readOnly || undefined} className={eq.readOnly ? 'opacity-40' : ''}>{presetChips}</div>
                {/* Dimmed while processing is off, and still in reach: an edit turns processing on. */}
                {/* While a mod's curve plays they are read-only: keep it as a custom slot first. */}
                <div
                    className={`st-t-move flex flex-1 flex-col transition-opacity${eq.draft.enabled && !eq.readOnly ? '' : ' opacity-40'}`}
                >
                    <EqualizerPreampControl
                        preampDb={eq.draft.preampDb}
                        preampAuto={eq.draft.preampAuto}
                        autoPreampDb={eq.autoPreampDb}
                        onChange={eq.updatePreampDraft}
                        onCommit={eq.commitDraft}
                        onResetAuto={eq.resetPreampAuto}
                        readOnly={eq.readOnly}
                    />
                    <EqualizerBandGrid gains={eq.draft.gains} onBandChange={eq.updateBandDraft} onCommit={eq.commitDraft} readOnly={eq.readOnly} />
                    <AudioEffectGrid
                        effects={eq.draft.effects}
                        onEffectChange={eq.updateEffectDraft}
                        onCommit={eq.commitDraft}
                        readOnly={eq.readOnly}
                        effectReadOnly={eq.effectReadOnly}
                        effectHint={eq.effectHint}
                    />
                </div>
                {/* 不随上面的音频处理开关变淡：它有自己的开关。 */}
                <StemMixerSection isHifiRoute={eq.isHifiRoute} isExternalRoute={eq.isExternalRoute} />
            </div>
        </Sheet>
    );
};

export default AudioEqualizerDialog;
