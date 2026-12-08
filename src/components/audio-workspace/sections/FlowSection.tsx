import React from 'react';
import { useTranslation } from 'react-i18next';
import { Play } from 'lucide-react';
import { Chips, Segmented, Slider, Toggle } from '../../modal/settings/kit';
import { CROSSFADE_MAX_SEC, CROSSFADE_MIN_SEC } from '../../../services/automix/crossfadePlanner';
import { modelsPresent, subscribeModelAvailability } from '../../../services/analysis/modelAvailability';
import { transitionCapabilities } from '../../../services/automix/stems';
import { announceTransition, type TransitionRenderer } from '../../../services/automix/transitionCue';
import { canAnalyseTracks } from '../../../services/automix/transitionStrategy';
import { useAudioSettingsStore } from '../../../stores/useAudioSettingsStore';
import { useAutomixSettingsStore } from '../../../stores/useAutomixSettingsStore';

// src/components/audio-workspace/sections/FlowSection.tsx
// 衔接：歌与歌之间怎么换（智能过渡 / 交叉淡化）、过渡动画（环形 / 卡片，点开时各放一次预览）、
// 暂停与播放的淡入淡出。判断与文案都照搬设置页同一套（transitionCapabilities / canAnalyseTracks），
// 不另造一份「能不能用」的标准。

const previewCue = (renderer: TransitionRenderer) => (
    { seconds: 10, crossover: 0.55, periodSec: 0.5, preview: renderer } as const
);

const FlowSection: React.FC<{ active: boolean }> = () => {
    const { t } = useTranslation();
    const automix = useAutomixSettingsStore();
    const fade = useAudioSettingsStore(state => state.playbackFadeEnabled);
    const setFade = useAudioSettingsStore(state => state.handleTogglePlaybackFade);
    React.useSyncExternalStore(subscribeModelAvailability, modelsPresent);
    const analysable = canAnalyseTracks();
    const capabilities = transitionCapabilities();
    const usesAutomix = automix.transitionMode === 'automix';

    const animationChip = (labelKey: string, renderer: TransitionRenderer, checked: boolean, set: (enabled: boolean) => void) => ({
        id: labelKey,
        label: t(labelKey),
        checked,
        onChange: (next: boolean) => {
            set(next);
            if (next) announceTransition(previewCue(renderer));
        },
    });

    return (
        <div className="flex flex-col gap-3">
            <div className="rounded-xl bg-[var(--st-fill)] px-3 py-3">
                <div className="flex items-start justify-between gap-3">
                    <div className="flex flex-col">
                        <span className="text-[13px] leading-[18px] text-[color:var(--st-t1)]">{t('options.transitionEnable')}</span>
                        <span className="text-[11px] leading-4 text-[color:var(--st-t3)]">
                            {usesAutomix
                                ? (analysable && capabilities.full ? t('options.transitionAutomixDesc') : t('options.transitionEngineLiteDesc'))
                                : t('options.transitionCrossfadeDesc')}
                        </span>
                    </div>
                    <Toggle checked={automix.automixEnabled} onChange={automix.handleToggleAutomix} />
                </div>
                {automix.automixEnabled && (
                    <div className="mt-3 flex flex-col gap-2">
                        <Segmented<'crossfade' | 'automix'>
                            value={automix.transitionMode}
                            options={[
                                { value: 'crossfade', label: t('options.transitionCrossfade') },
                                { value: 'automix', label: t('options.transitionAutomix'), disabled: !analysable },
                            ]}
                            onChange={automix.handleSetTransitionMode}
                        />
                        {!usesAutomix && (
                            <div className="flex items-center gap-3">
                                <span className="w-24 shrink-0 text-[11px] text-[color:var(--st-t3)]">{t('options.crossfadeMaxSeconds')}</span>
                                <div className="flex-1">
                                    <Slider
                                        value={automix.crossfadeMaxSec}
                                        min={CROSSFADE_MIN_SEC}
                                        max={CROSSFADE_MAX_SEC}
                                        onChange={automix.handleSetCrossfadeMaxSec}
                                        format={seconds => t('options.crossfadeSecondsValue', { seconds })}
                                    />
                                </div>
                            </div>
                        )}
                        <div className="flex items-center justify-between gap-3">
                            <div className="flex flex-col">
                                <span className="text-[12px] leading-4 text-[color:var(--st-t2)]">{t('options.transitionPerformance')}</span>
                                <span className="text-[11px] leading-4 text-[color:var(--st-t3)]">
                                    {t(capabilities.stems
                                        ? 'options.transitionPerformanceDesc'
                                        : capabilities.desktop ? 'options.transitionPerformanceNeedsModel' : 'options.transitionPerformanceNeedsStems')}
                                </span>
                            </div>
                            <Toggle
                                checked={automix.transitionPerformance && capabilities.stems}
                                onChange={automix.handleToggleTransitionPerformance}
                                disabled={!capabilities.stems}
                            />
                        </div>
                        <div className="flex items-center justify-between gap-3">
                            <span className="text-[12px] leading-4 text-[color:var(--st-t2)]">{t('options.transitionAnimation')}</span>
                            <Chips
                                items={[
                                    animationChip('options.transitionAnimationRing', 'ring', automix.transitionAnimation, automix.handleToggleTransitionAnimation),
                                    animationChip('options.transitionAnimationCard', 'card', automix.transitionAnimationCard, automix.handleToggleTransitionAnimationCard),
                                ]}
                            />
                        </div>
                        <span className="text-[11px] leading-4 text-[color:var(--st-t3)]">{t('audioWorkspace.flowPreviewHint')}</span>
                    </div>
                )}
            </div>

            <div className="flex items-start justify-between gap-3 rounded-xl bg-[var(--st-fill)] px-3 py-3">
                <div className="flex flex-col">
                    <span className="text-[13px] leading-[18px] text-[color:var(--st-t1)]">{t('options.playbackFade')}</span>
                    <span className="text-[11px] leading-4 text-[color:var(--st-t3)]">{t('audioWorkspace.flowFadeHint')}</span>
                </div>
                <Toggle checked={fade} onChange={setFade} />
            </div>

            <div className="flex items-center justify-between gap-3 rounded-xl bg-[var(--st-fill)] px-3 py-3">
                <div className="flex flex-col">
                    <span className="text-[13px] leading-[18px] text-[color:var(--st-t1)]">{t('audioWorkspace.flowPreview')}</span>
                    <span className="text-[11px] leading-4 text-[color:var(--st-t3)]">{t('audioWorkspace.flowPreviewRing')} / {t('audioWorkspace.flowPreviewCard')}</span>
                </div>
                <div className="flex items-center gap-2">
                    <button
                        type="button"
                        onClick={() => {
                            // 预览是「打开这个动画」的快捷方式：开关不打开，画的东西压根不存在。
                            if (!automix.transitionAnimation) automix.handleToggleTransitionAnimation(true);
                            announceTransition(previewCue('ring'));
                        }}
                        className="flex h-[26px] items-center gap-1.5 rounded-md bg-[var(--st-fill2)] px-2.5 text-[12px] text-[color:var(--st-t2)] transition-colors hover:bg-[var(--st-fill)]"
                    >
                        <Play size={12} strokeWidth={2.2} /> {t('audioWorkspace.flowPreviewRing')}
                    </button>
                    <button
                        type="button"
                        onClick={() => {
                            if (!automix.transitionAnimationCard) automix.handleToggleTransitionAnimationCard(true);
                            announceTransition(previewCue('card'));
                        }}
                        className="flex h-[26px] items-center gap-1.5 rounded-md bg-[var(--st-fill2)] px-2.5 text-[12px] text-[color:var(--st-t2)] transition-colors hover:bg-[var(--st-fill)]"
                    >
                        <Play size={12} strokeWidth={2.2} /> {t('audioWorkspace.flowPreviewCard')}
                    </button>
                </div>
            </div>
        </div>
    );
};

export default FlowSection;
