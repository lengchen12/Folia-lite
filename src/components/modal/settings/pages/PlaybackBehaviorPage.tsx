import type React from 'react';
import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useShallow } from 'zustand/react/shallow';
import { SHUFFLE_QUEUE_SIZES, SHUFFLE_QUEUE_TARGETS } from '../../../../services/shuffleQueue';
import { useAffinitySettingsStore } from '../../../../stores/useAffinitySettingsStore';
import { useAudioSettingsStore } from '../../../../stores/useAudioSettingsStore';
import { useDesktopSettingsStore } from '../../../../stores/useDesktopSettingsStore';
import { usePlayerChromeSettingsStore } from '../../../../stores/usePlayerChromeSettingsStore';
import { useSleepTimerStore } from '../../../../stores/useSleepTimerStore';
import { Group, Reveal, Row, Segmented, Slider, Toggle, option, type SettingsGroupDef, type SettingsOptionDef } from '../kit';
import { useSettingsPage } from './settingsPageContext';
import { TransitionSettingsGroup, TRANSITION_OPTIONS } from './playback/TransitionSettingsGroup';

// src/components/modal/settings/pages/PlaybackBehaviorPage.tsx
// 播放行为: what pressing play, next or prev does, which queue the app builds for you, and when it
// stops on its own. Three cards, in the order a session meets them.

const BEHAVIOR: SettingsGroupDef = {
    id: 'queueSettings',
    titleKey: 'options.settingsHeadingPlaybackBehavior',
};
const AUTO_QUEUE: SettingsGroupDef = {
    id: 'autoQueueSettings',
    titleKey: 'options.settingsHeadingAutoQueue',
};
const SLEEP_TIMER: SettingsGroupDef = {
    id: 'sleepTimer',
    titleKey: 'commandPalette.sleepTimerTitle',
};

const O = {
    prevRestartsTrack: option(BEHAVIOR, 'prevRestartsTrack', 'options.prevRestartsTrack'),
    queueBehavior: option(BEHAVIOR, 'queueDefaultBehavior', 'options.queueDefaultBehavior'),
    shuffleQueueSize: option(BEHAVIOR, 'shuffleQueueSize', 'options.shuffleQueueSize'),
    autoSkipUnplayable: option(BEHAVIOR, 'autoSkipUnplayable', 'options.autoSkipUnplayable'),
    trackClickFilteredQueue: option(BEHAVIOR, 'trackClickFilteredQueue', 'options.trackClickFilteredQueue'),
    autoPlayOnLaunch: option(BEHAVIOR, 'autoPlayOnLaunch', 'options.autoPlayOnLaunch'),
    openPlayerOnLaunch: option(BEHAVIOR, 'openPlayerOnLaunch', 'options.openPlayerOnLaunch', { electronOnly: true }),
    startupQueueMode: option(AUTO_QUEUE, 'startupQueueMode', 'options.startupQueueMode'),
    autoPlayGeneratedQueue: option(AUTO_QUEUE, 'autoPlayGeneratedQueue', 'options.autoPlayGeneratedQueue'),
    affinityQueue: option(AUTO_QUEUE, 'affinityQueue', 'options.affinityQueue'),
    sleepTimer: option(SLEEP_TIMER, 'sleepTimer', 'commandPalette.sleepTimerTitle'),
    sleepTimerHours: option(SLEEP_TIMER, 'sleepTimerHours', 'commandPalette.sleepTimerHoursLabel'),
    sleepTimerMinutes: option(SLEEP_TIMER, 'sleepTimerMinutes', 'commandPalette.sleepTimerMinutesLabel'),
    preventSleep: option(SLEEP_TIMER, 'preventDisplaySleepDuringPlayback', 'options.preventDisplaySleepDuringPlayback', { electronOnly: true }),
};

export const OPTIONS: SettingsOptionDef[] = [...Object.values(O), ...TRANSITION_OPTIONS];

/** Countdown text for the armed timer: hours, minutes, seconds, zero-padded. */
const formatRemainingTime = (remainingMs: number) => {
    const totalSeconds = Math.max(0, Math.ceil(remainingMs / 1000));
    const hours = Math.floor(totalSeconds / 3600);
    const minutes = Math.floor((totalSeconds % 3600) / 60);
    const seconds = totalSeconds % 60;
    return `${hours}:${String(minutes).padStart(2, '0')}:${String(seconds).padStart(2, '0')}`;
};

const PlaybackBehaviorPage: React.FC = () => {
    const { t } = useTranslation();
    const { isElectron, viewProps } = useSettingsPage();
    const launchPrefs = viewProps.desktop.preferences;
    const prevRestartsTrack = usePlayerChromeSettingsStore(state => state.prevRestartsTrack);
    const togglePrevRestartsTrack = usePlayerChromeSettingsStore(state => state.handleTogglePrevRestartsTrack);
    const audio = useAudioSettingsStore(useShallow(state => ({
        queueBehavior: state.queueAddBehavior,
        shuffleQueueSize: state.shuffleQueueSize,
        startupQueueMode: state.startupQueueMode,
        autoPlayGeneratedQueue: state.autoPlayGeneratedQueue,
        autoSkipUnplayable: state.autoSkipUnplayable,
        trackClickFilteredQueue: state.trackClickPlaysFilteredOnly,
        setQueueBehavior: state.handleSetQueueAddBehavior,
        setShuffleQueueSize: state.handleSetShuffleQueueSize,
        setStartupQueueMode: state.handleSetStartupQueueMode,
        setAutoPlayGeneratedQueue: state.handleToggleAutoPlayGeneratedQueue,
        setAutoSkipUnplayable: state.handleToggleAutoSkipUnplayable,
        setTrackClickFilteredQueue: state.handleToggleTrackClickPlaysFilteredOnly,
    })));
    const affinity = useAffinitySettingsStore(useShallow(state => ({
        queueEnabled: state.queueEnabled,
        setQueueEnabled: state.handleToggleQueueEnabled,
    })));
    const sleep = useSleepTimerStore(useShallow(state => ({
        enabled: state.sleepTimerEnabled,
        hours: state.sleepTimerHours,
        minutes: state.sleepTimerMinutes,
        deadlineMs: state.sleepTimerDeadlineMs,
        setEnabled: state.handleToggleSleepTimer,
        setHours: state.handleSetSleepTimerHours,
        setMinutes: state.handleSetSleepTimerMinutes,
    })));
    // The countdown ticks once a second, and only while a timer is armed: a permanent
    // interval on a settings page would keep the window awake for nothing.
    const [nowMs, setNowMs] = useState(() => Date.now());
    useEffect(() => {
        if (!sleep.enabled || sleep.deadlineMs === null) {
            return;
        }
        setNowMs(Date.now());
        const ticker = window.setInterval(() => setNowMs(Date.now()), 1000);
        return () => window.clearInterval(ticker);
    }, [sleep.deadlineMs, sleep.enabled]);
    const timerFoot = !sleep.enabled
        ? t('commandPalette.sleepTimerDisabledHint')
        : sleep.hours === 0 && sleep.minutes === 0
            ? t('commandPalette.sleepTimerZeroHint')
            : t(
                window.electron?.quitApp
                    ? 'commandPalette.sleepTimerCountdownHint'
                    : 'commandPalette.sleepTimerPauseCountdownHint',
                { time: formatRemainingTime(sleep.deadlineMs === null ? 0 : Math.max(0, sleep.deadlineMs - nowMs)) },
            );
    const autoPlay = useAudioSettingsStore(state => state.autoPlayOnLaunch);
    const setAutoPlay = useAudioSettingsStore(state => state.handleToggleAutoPlayOnLaunch);
    const preventSleep = useDesktopSettingsStore(state => state.preventDisplaySleepDuringPlayback);
    const setPreventSleep = useDesktopSettingsStore(state => state.handleTogglePreventDisplaySleepDuringPlayback);

    return (
        <>
            <Group def={BEHAVIOR}>
                <Row option={O.prevRestartsTrack} hint={t('options.prevRestartsTrackDesc')}>
                    <Toggle checked={prevRestartsTrack} onChange={togglePrevRestartsTrack} />
                </Row>
                <Row option={O.queueBehavior} hint={t('options.queueDefaultBehaviorDesc')}>
                    <Segmented
                        value={audio.queueBehavior}
                        options={[
                            { value: 'append', label: t('options.queueAppendLabel') },
                            { value: 'next', label: t('options.queueNextLabel') },
                        ]}
                        onChange={audio.setQueueBehavior}
                    />
                </Row>
                <Row option={O.shuffleQueueSize} hint={t('options.shuffleQueueSizeDesc')}>
                    <Segmented
                        value={audio.shuffleQueueSize}
                        options={SHUFFLE_QUEUE_SIZES.map(size => ({
                            value: size,
                            label: t('options.shuffleQueueSizeOption', {
                                songs: SHUFFLE_QUEUE_TARGETS[size].songs,
                                minutes: SHUFFLE_QUEUE_TARGETS[size].minutes,
                            }),
                        }))}
                        onChange={audio.setShuffleQueueSize}
                    />
                </Row>
                <Row option={O.autoSkipUnplayable} note={t('options.autoSkipUnplayableDesc')}>
                    <Toggle checked={audio.autoSkipUnplayable} onChange={audio.setAutoSkipUnplayable} />
                </Row>
                <Row option={O.trackClickFilteredQueue} note={t('options.trackClickFilteredQueueDesc')}>
                    <Toggle checked={audio.trackClickFilteredQueue} onChange={audio.setTrackClickFilteredQueue} />
                </Row>
                <Row option={O.autoPlayOnLaunch} hint={t('options.autoPlayOnLaunchDesc')} note={t('options.autoPlayOnLaunchDescSub')}>
                    <Toggle checked={autoPlay} onChange={setAutoPlay} />
                </Row>
                {isElectron && (
                    <Row option={O.openPlayerOnLaunch} note={t('options.openPlayerOnLaunchDesc')}>
                        <Toggle checked={launchPrefs.openPlayerOnLaunch} onChange={launchPrefs.onToggleOpenPlayerOnLaunch} />
                    </Row>
                )}
            </Group>

            <Group def={AUTO_QUEUE}>
                <Row option={O.startupQueueMode} hint={t('options.startupQueueModeDesc')}>
                    <Segmented
                        value={audio.startupQueueMode}
                        options={[
                            { value: 'off', label: t('options.startupQueueModeOff') },
                            { value: 'shuffle', label: t('options.startupQueueModeShuffle') },
                            { value: 'familiar', label: t('options.startupQueueModeFamiliar') },
                            { value: 'stranger', label: t('options.startupQueueModeStranger') },
                        ]}
                        onChange={audio.setStartupQueueMode}
                    />
                </Row>
                <Row option={O.autoPlayGeneratedQueue} hint={t('options.autoPlayGeneratedQueueDesc')}>
                    <Toggle checked={audio.autoPlayGeneratedQueue} onChange={audio.setAutoPlayGeneratedQueue} />
                </Row>
                <Row option={O.affinityQueue} note={t('options.affinityQueueDesc')}>
                    <Toggle checked={affinity.queueEnabled} onChange={affinity.setQueueEnabled} />
                </Row>
            </Group>

            <Group def={SLEEP_TIMER} foot={timerFoot}>
                <Row option={O.sleepTimer} note={t('commandPalette.sleepTimerZeroHint')}>
                    <Toggle checked={sleep.enabled} onChange={sleep.setEnabled} />
                </Row>
                <Reveal when={sleep.enabled}>
                    <Row sub option={O.sleepTimerHours}>
                        <Slider value={sleep.hours} min={0} max={12} onChange={sleep.setHours} format={hours => `${hours} h`} />
                    </Row>
                    <Row sub option={O.sleepTimerMinutes}>
                        <Slider value={sleep.minutes} min={0} max={55} step={5} onChange={sleep.setMinutes} format={minutes => `${minutes} min`} />
                    </Row>
                </Reveal>
                {isElectron && (
                    <Row option={O.preventSleep} hint={t('options.preventDisplaySleepDuringPlaybackDesc')}>
                        <Toggle checked={preventSleep} onChange={setPreventSleep} />
                    </Row>
                )}
            </Group>
            <TransitionSettingsGroup />
        </>
    );
};

export default PlaybackBehaviorPage;
