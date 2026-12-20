import type React from 'react';
import { useSyncExternalStore } from 'react';
import { useTranslation } from 'react-i18next';
import { useShallow } from 'zustand/react/shallow';
import { CROSSFADE_MAX_SEC, CROSSFADE_MIN_SEC } from '../../../../../services/automix/crossfadePlanner';
import { modelsPresent, subscribeModelAvailability } from '../../../../../services/analysis/modelAvailability';
import { transitionCapabilities } from '../../../../../services/automix/stems';
import { announceTransition, type TransitionRenderer } from '../../../../../services/automix/transitionCue';
import { canAnalyseTracks } from '../../../../../services/automix/transitionStrategy';
import { useAutomixSettingsStore } from '../../../../../stores/useAutomixSettingsStore';
import { Chips, Group, Reveal, Row, Segmented, Slider, Status, Toggle, option, type SettingsGroupDef, type SettingsOptionDef } from '../../kit';

// src/components/modal/settings/pages/playback/TransitionSettingsGroup.tsx
// 过渡与动效: how one song hands over to the next. One question, so one card — the engine that can
// actually run it (full, light, or a plain crossfade) is stated in place, under the mode that asks.

const TRANSITION: SettingsGroupDef = {
    id: 'transitionSettings',
    titleKey: 'options.transitionSettings',
};

const O = {
    transition: option(TRANSITION, 'transitionEnable', 'options.transitionEnable'),
    mode: option(TRANSITION, 'transitionMode', 'options.transitionMode'),
    crossfadeMax: option(TRANSITION, 'crossfadeMaxSeconds', 'options.crossfadeMaxSeconds'),
    performance: option(TRANSITION, 'transitionPerformance', 'options.transitionPerformance'),
    animation: option(TRANSITION, 'transitionAnimation', 'options.transitionAnimation'),
    animationRing: option(TRANSITION, 'transitionAnimationRing', 'options.transitionAnimationRing'),
    animationCard: option(TRANSITION, 'transitionAnimationCard', 'options.transitionAnimationCard'),
};

export const TRANSITION_OPTIONS: SettingsOptionDef[] = Object.values(O);

/**
 * The pass an animation chip plays when it is switched on: a ten-second blend at 120 BPM, addressed
 * to the drawing that was switched on, so the other one does not play again with it.
 */
const previewCue = (renderer: TransitionRenderer) => (
    { seconds: 10, crossover: 0.55, periodSec: 0.5, preview: renderer } as const
);

export const TransitionSettingsGroup: React.FC = () => {
    const { t } = useTranslation();
    const automix = useAutomixSettingsStore(useShallow(state => ({
        enabled: state.automixEnabled,
        mode: state.transitionMode,
        crossfadeMaxSec: state.crossfadeMaxSec,
        performance: state.transitionPerformance,
        animationRing: state.transitionAnimation,
        animationCard: state.transitionAnimationCard,
        setEnabled: state.handleToggleAutomix,
        setMode: state.handleSetTransitionMode,
        setCrossfadeMaxSec: state.handleSetCrossfadeMaxSec,
        setPerformance: state.handleToggleTransitionPerformance,
        setAnimationRing: state.handleToggleTransitionAnimation,
        setAnimationCard: state.handleToggleTransitionAnimationCard,
    })));
    // Asked on every render, not kept: whether the models are on disk can change while the page is
    // open, and the subscription below only makes the page render again when it does.
    useSyncExternalStore(subscribeModelAvailability, modelsPresent);
    const analysable = canAnalyseTracks();
    const capabilities = transitionCapabilities();
    const usesAutomix = automix.mode === 'automix';
    // Automix without a full engine says why in place of what Automix does.
    const modeHint = !usesAutomix
        ? t('options.transitionCrossfadeDesc')
        : !analysable || capabilities.full
            ? t('options.transitionAutomixDesc')
            : t(capabilities.desktop ? 'options.transitionEngineNeedsModels' : 'options.transitionEngineLiteDesc');

    // Switching a drawing on plays it once at once; otherwise it would wait for the next long blend.
    const animationChip = (def: SettingsOptionDef, renderer: TransitionRenderer, checked: boolean, set: (enabled: boolean) => void) => ({
        id: def.id,
        label: t(def.labelKey),
        checked,
        onChange: (next: boolean) => {
            set(next);
            if (next) announceTransition(previewCue(renderer));
        },
    });

    return (
        <Group def={TRANSITION}>
            <Row option={O.transition} hint={t('options.transitionEnableDesc')}>
                <Toggle checked={automix.enabled} onChange={automix.setEnabled} />
            </Row>
            <Reveal when={automix.enabled}>
                <Row sub option={O.mode} hint={modeHint}>
                    {/* The mode that runs is not always the chosen one: Automix that cannot
                        measure a track runs as a crossfade, and without the models as the
                        lighter engine. */}
                    {usesAutomix && (analysable ? (
                        <Status tone={capabilities.full ? 'ok' : undefined}>
                            {t(capabilities.full ? 'options.transitionEngineFull' : 'options.transitionEngineLite')}
                        </Status>
                    ) : (
                        <Status tone="warn">{t('options.transitionFellBack')}</Status>
                    ))}
                    <Segmented
                        value={automix.mode}
                        options={[
                            { value: 'crossfade', label: t('options.transitionCrossfade') },
                            { value: 'automix', label: t('options.transitionAutomix'), disabled: !analysable },
                        ]}
                        onChange={automix.setMode}
                    />
                </Row>
                <Reveal when={!usesAutomix}>
                    <Row sub option={O.crossfadeMax}>
                        <Slider
                            value={automix.crossfadeMaxSec}
                            min={CROSSFADE_MIN_SEC}
                            max={CROSSFADE_MAX_SEC}
                            onChange={automix.setCrossfadeMaxSec}
                            format={seconds => t('options.crossfadeSecondsValue', { seconds })}
                        />
                    </Row>
                </Reveal>
                <Reveal when={usesAutomix}>
                    {!analysable && <Row sub notice={t('options.transitionAutomixUnavailable')} />}
                    {/* Kept in view when the app cannot separate a track: the reason is under the label. */}
                    <Row
                        sub
                        option={O.performance}
                        hint={t(capabilities.stems
                            ? 'options.transitionPerformanceDesc'
                            : capabilities.desktop ? 'options.transitionPerformanceNeedsModel' : 'options.transitionPerformanceNeedsStems')}
                        disabled={!capabilities.stems}
                    >
                        <Toggle checked={automix.performance && capabilities.stems} onChange={automix.setPerformance} />
                    </Row>
                    <Row
                        sub
                        option={O.animation}
                        hint={t('options.transitionAnimationDesc')}
                        note={(
                            <>
                                <span className="text-[color:var(--st-t1)]">{t('options.transitionAnimationRing')}</span> {t('options.transitionAnimationRingDesc')}
                                <br />
                                <span className="text-[color:var(--st-t1)]">{t('options.transitionAnimationCard')}</span> {t('options.transitionAnimationCardDesc')}
                            </>
                        )}
                    >
                        <Chips
                            items={[
                                animationChip(O.animationRing, 'ring', automix.animationRing, automix.setAnimationRing),
                                animationChip(O.animationCard, 'card', automix.animationCard, automix.setAnimationCard),
                            ]}
                        />
                    </Row>
                </Reveal>
            </Reveal>
        </Group>
    );
};

