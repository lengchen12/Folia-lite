import React from 'react';
import { useTranslation } from 'react-i18next';
import { SlidersHorizontal, Volume2 } from 'lucide-react';
import { Select, Slider, Toggle } from '../modal/settings/kit';
import { useAudioSettingsStore } from '../../stores/useAudioSettingsStore';
import { useAutomixSettingsStore } from '../../stores/useAutomixSettingsStore';
import { useStemMixerStore } from '../../stores/useStemMixerStore';
import { stemMixerBlock } from '../../services/stemMixer/stemMixerAvailability';
import { useIsHifiRoute } from '../hifi/useHifiSignalPath';
import { useIsExternalPlayerRoute } from '../panelTab/ExternalPlayerNotice';
import { useAudioWorkspaceStore } from '../../stores/useAudioWorkspaceStore';
import { AUDIO_EQUALIZER_PRESET_IDS } from './useAudioEqualizerDraft';

// src/components/audio-workspace/AudioQuickStrip.tsx
// 工作台顶部的快速条：音量、均衡开关、预设、伴奏、人声、输出胶囊。它只放最常改的几项，
// 具体数值与原因在下面的分区里；分轨不可用时按钮置灰并说明原因，不假装能用。

const QuickField: React.FC<{ label: string; children: React.ReactNode; width?: string }> = ({ label, children, width }) => (
    <div className={`flex flex-col gap-1 ${width ?? ''}`}>
        <span className="text-[11px] leading-4 text-[color:var(--st-t3)]">{label}</span>
        {children}
    </div>
);

const AudioQuickStrip: React.FC = () => {
    const { t } = useTranslation();
    const volume = useAudioSettingsStore(state => state.volume);
    const isMuted = useAudioSettingsStore(state => state.isMuted);
    const setVolume = useAudioSettingsStore(state => state.handleSetVolume);
    const equalizer = useAudioSettingsStore(state => state.audioEqualizerSettings);
    const setEqualizerEnabled = useAudioSettingsStore(state => state.handleSetAudioEqualizerEnabled);
    const applyPreset = useAudioSettingsStore(state => state.handleApplyAudioSoundPreset);
    const automixEnabled = useAutomixSettingsStore(state => state.automixEnabled);
    const stemEnabled = useStemMixerStore(state => state.stemMixerEnabled);
    const stemGains = useStemMixerStore(state => state.stemMixerGains);
    const setStemEnabled = useStemMixerStore(state => state.handleToggleStemMixer);
    const applyStemPreset = useStemMixerStore(state => state.handleApplyStemMixerPreset);
    const hifi = useIsHifiRoute();
    const external = useIsExternalPlayerRoute();
    const setSection = useAudioWorkspaceStore(state => state.setSection);
    const block = stemMixerBlock({ automix: automixEnabled, hifi, external });
    const blockText = block ? t(`ui.stemMixer.block.${block}`) : null;

    const vocals = stemGains[3];
    const karaokeOn = stemEnabled && vocals === 0;
    const vocalsOn = stemEnabled && vocals === 1 && stemGains[0] === 0 && stemGains[1] === 0 && stemGains[2] === 0;

    const toggleStemPreset = (preset: 'karaoke' | 'vocals') => {
        if (block) return;
        if (preset === 'karaoke' && karaokeOn) {
            applyStemPreset('reset');
            setStemEnabled(false);
            return;
        }
        applyStemPreset(preset);
        setStemEnabled(true);
    };

    return (
        <div className="flex flex-wrap items-end gap-4 border-b border-[var(--st-fill2)] px-1 pb-3">
            <QuickField label={isMuted ? t('audioWorkspace.quickMute') : t('audioWorkspace.quickVolume')} width="w-40">
                <Slider
                    value={isMuted ? 0 : volume}
                    min={0}
                    max={1}
                    step={0.01}
                    onChange={setVolume}
                    format={value => `${Math.round(value * 100)}%`}
                />
            </QuickField>
            <QuickField label={t('audioWorkspace.quickEqualizer')} width="w-16">
                <Toggle checked={equalizer.enabled} onChange={setEqualizerEnabled} />
            </QuickField>
            <QuickField label={t('audioWorkspace.quickPreset')} width="w-36">
                <Select
                    value={equalizer.preset}
                    options={AUDIO_EQUALIZER_PRESET_IDS.map(id => ({ value: id, label: t(`ui.equalizerPreset.${id}`) }))}
                    onChange={applyPreset}
                    disabled={!equalizer.enabled || hifi || external}
                />
            </QuickField>
            <div className="flex items-center gap-2">
                <button
                    type="button"
                    onClick={() => toggleStemPreset('karaoke')}
                    disabled={block !== null}
                    title={blockText ?? t('audioWorkspace.sectionsRemix')}
                    className={`h-[26px] rounded-md px-2.5 text-[12px] leading-[26px] transition-colors ${
                        karaokeOn
                            ? 'bg-[var(--st-accent)] text-[color:var(--st-on-accent)]'
                            : 'bg-[var(--st-fill)] text-[color:var(--st-t2)] hover:bg-[var(--st-fill2)]'
                    } disabled:cursor-not-allowed disabled:opacity-40`}
                >
                    {t('audioWorkspace.quickKaraoke')}
                </button>
                <button
                    type="button"
                    onClick={() => toggleStemPreset('vocals')}
                    disabled={block !== null}
                    title={blockText ?? t('audioWorkspace.sectionsRemix')}
                    className={`h-[26px] rounded-md px-2.5 text-[12px] leading-[26px] transition-colors ${
                        vocalsOn
                            ? 'bg-[var(--st-accent)] text-[color:var(--st-on-accent)]'
                            : 'bg-[var(--st-fill)] text-[color:var(--st-t2)] hover:bg-[var(--st-fill2)]'
                    } disabled:cursor-not-allowed disabled:opacity-40`}
                >
                    {t('audioWorkspace.quickVocals')}
                </button>
            </div>
            <button
                type="button"
                onClick={() => setSection('output')}
                title={t('audioWorkspace.sectionsOutput')}
                className="ml-auto flex h-[26px] items-center gap-1.5 rounded-full bg-[var(--st-fill)] px-3 text-[12px] leading-[26px] text-[color:var(--st-t2)] transition-colors hover:bg-[var(--st-fill2)]"
            >
                {hifi ? <Volume2 size={13} strokeWidth={2} /> : <SlidersHorizontal size={13} strokeWidth={2} />}
                <span>{hifi ? t('audioWorkspace.routeHifi') : external ? t('audioWorkspace.routeExternal') : t('audioWorkspace.routeWeb')}</span>
            </button>
        </div>
    );
};

export default AudioQuickStrip;
