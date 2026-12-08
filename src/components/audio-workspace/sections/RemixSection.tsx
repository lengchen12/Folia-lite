import React from 'react';
import { useTranslation } from 'react-i18next';
import { Segmented, Toggle } from '../../modal/settings/kit';
import StemMixerSection from '../../panelTab/equalizer/StemMixerSection';
import { useSoundTracingStore } from '../../scenes/settings/useSoundTracingStore';
import { useVisualizerSettingsStore } from '../../../stores/useVisualizerSettingsStore';
import { useIsHifiRoute } from '../../hifi/useHifiSignalPath';
import { useIsExternalPlayerRoute } from '../../panelTab/ExternalPlayerNotice';
import type { SmartBeatMode } from '../../../types';

// src/components/audio-workspace/sections/RemixSection.tsx
// 改造这首：分轨调音台（整节复用音效窗口那一份，开关/推子/一键强度/不可用原因都在里面）、
// 场景里的声线追踪、智能动感的档位。动效只在 Web 引擎下有分析器，这里如实写。

const RemixSection: React.FC<{ active: boolean }> = ({ active }) => {
    const { t } = useTranslation();
    const tracingEnabled = useSoundTracingStore(state => state.enabled);
    const tracingOutput = useSoundTracingStore(state => state.output);
    const setTracingEnabled = useSoundTracingStore(state => state.setEnabled);
    const setTracingOutput = useSoundTracingStore(state => state.setOutput);
    const smartBeat = useVisualizerSettingsStore(state => state.smartBeat);
    const setSmartBeat = useVisualizerSettingsStore(state => state.handleSetSmartBeat);
    const hifi = useIsHifiRoute();
    const external = useIsExternalPlayerRoute();

    return (
        <div className="flex flex-col gap-3">
            <StemMixerSection isHifiRoute={hifi} isExternalRoute={external} />

            <div className="flex items-start justify-between gap-3 rounded-xl bg-[var(--st-fill)] px-3 py-3">
                <div className="flex min-w-0 flex-col">
                    <span className="text-[13px] leading-[18px] text-[color:var(--st-t1)]">{t('audioWorkspace.remixScene')}</span>
                    <span className="text-[11px] leading-4 text-[color:var(--st-t3)]">{t('audioWorkspace.remixSceneHint')}</span>
                </div>
                <div className="flex shrink-0 items-center gap-3">
                    <Segmented<'headphones' | 'speakers'>
                        value={tracingOutput}
                        options={[
                            { value: 'headphones', label: t('ui.soundTracingOutput_headphones') },
                            { value: 'speakers', label: t('ui.soundTracingOutput_speakers') },
                        ]}
                        onChange={setTracingOutput}
                    />
                    <Toggle checked={tracingEnabled} onChange={setTracingEnabled} />
                </div>
            </div>

            <div className="flex items-start justify-between gap-3 rounded-xl bg-[var(--st-fill)] px-3 py-3">
                <div className="flex min-w-0 flex-col">
                    <span className="text-[13px] leading-[18px] text-[color:var(--st-t1)]">{t('audioWorkspace.remixBeat')}</span>
                    <span className="text-[11px] leading-4 text-[color:var(--st-t3)]">
                        {active && !hifi ? t(`options.smartBeatDesc_${smartBeat.mode}`) : t('audioWorkspace.remixBeatHint')}
                    </span>
                </div>
                <Segmented<SmartBeatMode>
                    value={smartBeat.mode}
                    options={[
                        { value: 'off', label: t('options.smartBeatOff') },
                        { value: 'cached', label: t('options.smartBeatCached') },
                        { value: 'on', label: t('options.smartBeatOn') },
                    ]}
                    onChange={mode => setSmartBeat({ mode })}
                />
            </div>
        </div>
    );
};

export default RemixSection;
