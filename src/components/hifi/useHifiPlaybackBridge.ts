import { useEffect, useMemo, useRef } from 'react';
import type { MutableRefObject } from 'react';
import { useTranslation } from 'react-i18next';
import type { TFunction } from 'i18next';
import { PlayerState } from '../../types';
import type { LocalSong } from '../../types';
import type { StageLoopMode } from '../../types';
import type { NextTrackOptions } from '../../types/appPlayback';
import type { HifiErrorCode, HifiPlaybackStatus } from '../../types/hifi';
import { useAudioSettingsStore } from '../../stores/useAudioSettingsStore';
import { resolveHeardAudioEqualizerSettings } from '../../utils/audioEqualizerModCurve';
import { toHifiEffectsConfig } from '../../utils/audioEffects';
import { selectHifiEngineConfig, useHifiSettingsStore } from '../../stores/useHifiSettingsStore';
import { setDuration, setPlayerState, usePlaybackStore } from '../../stores/usePlaybackStore';
import { setStatusMessage } from '../../stores/useStatusMessageStore';
import { hifiEngine, useHifiEngineStore } from '../../services/hifi/hifiEngine';
import { stemMixerExplicitlyOn } from '../../services/stemMixer/stemMixerEngine';
import { createOutputRecoveryCoordinator, type OutputRecoveryCoordinator } from '../../services/hifi/outputRecovery';
import { localSongForHifiSong, resolveHifiAudioGain } from '../../services/hifi/hifiReplayGain';
import {
    hifiPlaybackClock,
    hifiTransport,
    installHifiPlayback,
    isHifiRoute,
    isHifiTrackWaitingForDevice,
    loadDeferredHifiTrack,
    retryBusyHifiTrack,
    useHifiTrackStore,
    type HifiTrack,
} from '../../services/hifi/hifiPlayback';
import {
    armQueueEndReplay,
    bindHifiPlayIntent,
    clearQueueEndReplay,
    holdHifiTrackForDevice,
    isHifiTrackStarted,
    markHifiTrackStarted,
    installHifiRouteSwap,
    moveCurrentSongBackToHifi,
    moveHifiTrackToWeb,
    spendHifiPlayIntent,
    type HifiPlaySong,
} from './hifiRouteTransport';
import { useHifiGaplessPreload } from './useHifiGaplessPreload';

// src/components/hifi/useHifiPlaybackBridge.ts
// HiFi 路线在 React 这一侧的接线：装上推送驱动、把设置和循环推给主进程、载入就绪后自动播放、引擎状态写回播放 store、
// 放完换下一首（队尾放开设备）、失败或关掉 HiFi 时让这首在 Web 引擎上接着放。
// 传输控制和跳转用的两个函数（resumeHifiPlayback、seekHifiRoute），连同播放意图和队尾重放，在 hifiRouteTransport，调用方直接从那里导入。
// 无缝接播（预载下一首、mpv 接上后换过去）在 useHifiGaplessPreload，由这里挂上。

type UseHifiPlaybackBridgeParams = {
    handleNextTrack: (options?: NextTrackOptions) => Promise<void> | void;
    playSong: HifiPlaySong;
    /** 起播时记下的“载入好就播”；自动播放用掉它，和 Web 引擎的自动播放是同一个 ref。 */
    shouldAutoPlayRef: MutableRefObject<boolean>;
    isLyricsLoading: boolean;
    effectiveLoopMode: StageLoopMode;
    isFmMode: boolean;
    localSongs?: readonly LocalSong[];
};

// 熔断的提示整个会话只弹一次：之后的歌都走 Web 引擎，不会再有 HiFi 的失败。
let circuitToastShown = false;

const showCircuitOpenToast = (t: TFunction) => {
    if (circuitToastShown) return;
    circuitToastShown = true;
    setStatusMessage({ type: 'error', text: t('hifi.errors.CIRCUIT_OPEN') });
};

const isValidDuration = (durationSec: number | null): durationSec is number => (
    typeof durationSec === 'number' && Number.isFinite(durationSec) && durationSec > 0
);

// 设备忙时先自己等一等：别的程序放开设备的多数情况是几秒内的事，不值得让听的人去按播放。
const BUSY_RETRY_DELAYS_MS = [1000, 2000, 4000] as const;

// 独占被设备拖垮、这次会话退到共享：真的让用户「无感」的那一半——声音没停；另一半是知情，
// 这里补一条状态提示，整个会话只弹一次（撑不住的机器每会话都会退一次，不必每首歌都提醒）。
let exclusiveFallbackNoticeShown = false;

const showExclusiveFallbackNotice = (t: TFunction) => {
    if (exclusiveFallbackNoticeShown) return;
    exclusiveFallbackNoticeShown = true;
    setStatusMessage({ type: 'info', text: t('hifi.notice.exclusiveFallback') });
};

/** 设备忙时停住等重试的系统：别的程序在那里能独占设备，Web 引擎在同一台设备上也出不了声。不知道平台时照旧回落。 */
const holdsForBusyDevice = () => {
    const platform = typeof window !== 'undefined' ? window.electron?.platform ?? null : null;
    return platform === 'win32' || platform === 'darwin';
};

// 挂在 App 里一次。每帧的值不经这里：时钟由 hifiPlayback 驱动，可视化桥逐帧读它。
export function useHifiPlaybackBridge({
    handleNextTrack,
    playSong,
    shouldAutoPlayRef,
    isLyricsLoading,
    effectiveLoopMode,
    isFmMode,
    localSongs,
}: UseHifiPlaybackBridgeParams) {
    // Read here rather than passed in: store fields or i18n.
    const { t } = useTranslation();
    const playbackRoute = usePlaybackStore(state => state.playbackRoute);
    const trackKey = useHifiTrackStore(state => state.current?.trackKey ?? null);
    const loadState = useHifiTrackStore(state => state.loadState);
    const promotedByGapless = useHifiTrackStore(state => state.current?.promotedByGapless === true);
    const currentHifiSong = useHifiTrackStore(state => state.current?.song ?? null);
    const replayGainMode = usePlaybackStore(state => state.replayGainMode);
    const volume = useAudioSettingsStore(state => state.volume);
    const isMuted = useAudioSettingsStore(state => state.isMuted);
    const audioEqualizerSettings = useAudioSettingsStore(state => state.audioEqualizerSettings);
    const audioEqualizerModCurve = useAudioSettingsStore(state => state.audioEqualizerModCurve);
    const audioEqualizerModCurveSuspended = useAudioSettingsStore(state => state.audioEqualizerModCurveSuspended);
    const heardEqualizer = useMemo(
        () => resolveHeardAudioEqualizerSettings(audioEqualizerSettings, audioEqualizerModCurve, audioEqualizerModCurveSuspended),
        [audioEqualizerSettings, audioEqualizerModCurve, audioEqualizerModCurveSuspended],
    );
    const currentLocalSong = useMemo(
        () => localSongForHifiSong(currentHifiSong, localSongs),
        [currentHifiSong, localSongs],
    );
    const audioGain = useMemo(
        () => resolveHifiAudioGain(currentHifiSong, currentLocalSong, replayGainMode),
        [currentHifiSong, currentLocalSong, replayGainMode],
    );
    const mpvPath = useHifiSettingsStore(state => state.mpvPath);
    const audioDevice = useHifiSettingsStore(state => state.audioDevice);
    const exclusive = useHifiSettingsStore(state => state.exclusive);
    const dsdMode = useHifiSettingsStore(state => state.dsdMode);
    const softwareVolume = useHifiSettingsStore(state => state.softwareVolume);
    const seekRebuild = useHifiSettingsStore(state => state.seekRebuild);
    const streamSilence = useHifiSettingsStore(state => state.streamSilence);
    const loopFile = effectiveLoopMode === 'one' && !isFmMode;

    // 输出恢复的记账器（M3-14 S3）：只回答「此刻允不允许一次受控重建」并写一行诊断日志，
    // 不自己发起重建——重建时机仍由主进程既有的路径决定（禁改区：什么时候 arm audio-exclusive / ao-reload）。
    const outputRecoveryRef = useRef<OutputRecoveryCoordinator>(
        createOutputRecoveryCoordinator({ logInfo: message => console.info(message) }),
    );

    // 推送回调里用的最新版本；渲染期不写 ref，放进 effect。
    const latestRef = useRef({ handleNextTrack, playSong, t, loopFile });
    useEffect(() => {
        latestRef.current = { handleNextTrack, playSong, t, loopFile };
    });

    // 排在自动播放之前：同一次提交里它先拿到意图的 ref。
    useEffect(() => bindHifiPlayIntent(shouldAutoPlayRef), [shouldAutoPlayRef]);

    // 分轨调音台（M2-37）：桥把「当前曲目」的判断留在自己手里，只把两个动作交给外面。
    useEffect(() => installHifiRouteSwap({
        toWeb: label => {
            const track = useHifiTrackStore.getState().current;
            if (!track) return false;
            // 这一首本次会话钉在 Web 上：不记这一笔，playSong 会照常按设置重新判路线，立刻又回 HiFi——
            // 分轨开关就会出现「徽标闪一下紫色 Web 又变回皇冠，然后什么也不发生」。
            hifiEngine.markSongForcedWeb(track.songKey);
            moveHifiTrackToWeb(latestRef.current.playSong, track, label);
            return true;
        },
        toHifi: label => moveCurrentSongBackToHifi(latestRef.current.playSong, label),
    }), []);

    useEffect(() => {
        installHifiPlayback();
    }, []);

    // Windows 的默认输出设备会随插拔变（3.5 mm、USB DAC、蓝牙）。mpv 的 audio-device=auto 只在开输出时
    // 解析一次，所以要主动让它重开：否则声音留在「已经不该出声」的那个端点上——3.5 mm 插上后耳机没声、
    // 扬声器还在响，音量键改的是新默认设备，听起来就像音量失效。
    useEffect(() => {
        const devices = navigator.mediaDevices;
        if (!devices) return;
        let timer: number | null = null;
        const onDevicesChanged = () => {
            if (timer !== null) window.clearTimeout(timer);
            timer = window.setTimeout(() => {
                timer = null;
                const settings = useHifiSettingsStore.getState();
                // 用户自己钉了设备就不跟默认设备走；播放引擎没开 HiFi 时也轮不到 mpv。
                if (!settings.enabled || settings.audioDevice !== 'auto') return;
                console.info('[HiFi] the audio devices changed: reopening the output');
                // 这是既有链路里真实的一次设备级动作：记下来，恢复策略的设备冷却从这里起算（不改变是否重开）。
                outputRecoveryRef.current.noteDeviceAction();
                void hifiEngine.reopenOutput?.();
            }, 500);
        };

        // Chromium 的 devicechange 在 Windows 上不一定为「默认输出设备变更」发（2026-11-19 实测插耳机没触发），
        // 所以再自己轮询一遍设备列表：只要 audiooutput 的集合或标签变了，就当作默认设备可能变了。
        const signature = async () => {
            try {
                const list = await navigator.mediaDevices.enumerateDevices();
                return list
                    .filter(device => device.kind === 'audiooutput')
                    .map(device => `${device.deviceId}|${device.label}`)
                    .sort()
                    .join(',');
            } catch {
                return null;
            }
        };
        let known: string | null = null;
        let busy = false;
        void signature().then(value => {
            known = value;
        });
        const poll = async () => {
            if (busy) return;
            busy = true;
            try {
                const next = await signature();
                if (next !== null && known !== null && next !== known) {
                    known = next;
                    onDevicesChanged();
                } else if (next !== null) {
                    known = next;
                }
            } finally {
                busy = false;
            }
        };
        const interval = window.setInterval(() => void poll(), 2000);

        if (typeof devices.addEventListener === 'function') devices.addEventListener('devicechange', onDevicesChanged);
        return () => {
            if (typeof devices.removeEventListener === 'function') devices.removeEventListener('devicechange', onDevicesChanged);
            window.clearInterval(interval);
            if (timer !== null) window.clearTimeout(timer);
        };
    }, []);

    useHifiGaplessPreload({ handleNextTrack, playSong, loopMode: effectiveLoopMode, isFmMode });

    // 应用音量原样交给选择器（它换成 mpv 的音量曲线），静音单独下发。和上一次一样的配置 hifiEngine.configure 自己会跳过，
    // 音量拖动时不会每一下都走 IPC。
    useEffect(() => {
        const settings = { mpvPath, audioDevice, exclusive, dsdMode, softwareVolume, seekRebuild, streamSilence };
        const config = selectHifiEngineConfig(settings, volume, isMuted, {
            enabled: heardEqualizer.enabled,
            gains: [...heardEqualizer.gains],
            preampDb: heardEqualizer.preampDb,
        }, toHifiEffectsConfig(heardEqualizer.enabled, heardEqualizer.effects), audioGain);
        // 开发期把真正下发的开关打出来：这个字段在链路里被漏过三次（normalizeConfig、spawn 常量、本文件的
        // 手写子集），没有这行日志就只能靠猜主进程有没有收到。
        if (import.meta.env.DEV) {
            console.info('[HiFi] configure sent, seek rebuild:', config.keepExclusiveOnSeek === true, {
                exclusive: config.exclusive,
                dsdMode: config.dsdMode,
                streamSilence: config.streamSilence === true,
            });
        }
        void hifiEngine.configure(config);
    }, [audioDevice, audioGain, dsdMode, exclusive, heardEqualizer, isMuted, mpvPath, seekRebuild, softwareVolume, streamSilence, volume]);

    // 换到 HiFi 的那一首随载入带上了 loop-file；这里只管在 HiFi 上改了循环（含进出私人 FM），以及接管时对齐一次。
    useEffect(() => {
        if (playbackRoute !== 'hifi') return;
        void hifiEngine.setLoopFile(loopFile);
    }, [loopFile, playbackRoute]);

    // 载入落定时再对一次：mpv 还在拉起时发的 setLoopFile 主进程只记下，随后被载入请求里的 loop-file 盖掉。
    useEffect(() => {
        if (playbackRoute !== 'hifi' || loadState !== 'ready' || !trackKey) return;
        const engine = useHifiEngineStore.getState().engine;
        const wanted = latestRef.current.loopFile;
        if (engine?.trackKey === trackKey && engine.loopFile !== wanted) void hifiEngine.setLoopFile(wanted);
    }, [loadState, playbackRoute, trackKey]);

    // 自动播放：和 usePlaybackAudioBridge 对 <audio> 的规则一样，歌词还在载入时先不用掉意图。没有意图就是恢复成暂停的样子。
    // 恢复时延后载入的那一首：有意图就现在载入（载入好了再走这里开播），没有就摆成停着的样子，等第一次播放或跳转。
    useEffect(() => {
        if (playbackRoute !== 'hifi' || !trackKey) return;
        // mpv 无缝接上的那一首已经在放：意图归之后认领它的那次 playSong（见 useHifiGaplessPreload），这里只记成开播过。
        if (promotedByGapless) {
            markHifiTrackStarted(trackKey);
            return;
        }
        if (loadState === 'deferred') {
            if (shouldAutoPlayRef.current) {
                void loadDeferredHifiTrack();
                return;
            }
            if (isHifiTrackStarted(trackKey)) return;
            markHifiTrackStarted(trackKey);
            const durationSec = hifiPlaybackClock.state().durationSec;
            if (isValidDuration(durationSec) && usePlaybackStore.getState().duration !== durationSec) setDuration(durationSec);
            setPlayerState(PlayerState.PAUSED);
            return;
        }
        if (loadState !== 'ready' || isHifiTrackStarted(trackKey)) return;
        if (shouldAutoPlayRef.current) {
            if (isLyricsLoading) return;
            spendHifiPlayIntent(trackKey);
            void hifiTransport.resume();
            setPlayerState(PlayerState.PLAYING);
            return;
        }
        markHifiTrackStarted(trackKey);
        // 接管窗口重建前还在放的那首时，它可能本来就在放。
        setPlayerState(hifiTransport.isPaused() ? PlayerState.PAUSED : PlayerState.PLAYING);
    }, [isLyricsLoading, loadState, playbackRoute, promotedByGapless, shouldAutoPlayRef, trackKey]);

    // 引擎状态 → 播放 store、放完、失败。只在当前曲目的状态翻转时动作，同一状态的重复推送（音频参数变了之类）不动。
    useEffect(() => {
        let lastSeen: { trackKey: string; status: HifiPlaybackStatus } | null = null;
        // 已经交给 Web 引擎的那一首（失败回落，或关掉了 HiFi）：只交一次，只提示一次。
        let handedOverTrackKey: string | null = null;
        // 设备被占用的自动重试：按曲目记次数，重试用尽才停住等用户。
        const busyRetries = new Map<string, number>();
        const retryTimers = new Set<ReturnType<typeof setTimeout>>();
        // 已经换过下一首的那一首：同一次放完只换一次。它又放起来或停在中途（下一首没起播，听的人按了播放、跳了一下）就放开，
        // 再放完时照样换。
        let endedTrackKey: string | null = null;

        // 挪到 Web 引擎时用的是那一刻最新的 playSong。
        const moveToWeb = (track: HifiTrack, label: string) => moveHifiTrackToWeb(latestRef.current.playSong, track, label);

        /**
         * 回落：提示一次、记下这首本次会话走 Web，再让它在 Web 引擎上接着放。那之后又开始了一次播放（点了别的歌、换了下一首）
         * 就不重放：重放会把那次更新的播放顶掉。
         */
        const fail = (track: HifiTrack, code: HifiErrorCode) => {
            if (handedOverTrackKey === track.trackKey) return;
            // 别的程序独占着设备（Windows、macOS）：停在这里等它放开，不交给 Web 引擎，见 holdHifiTrackForDevice。
            // 每次重试再忙都会到这里，所以不记 handedOverTrackKey。Linux 上忙多半是 PipeWire 占着声卡，Web 引擎经 PipeWire 照样出声，照旧回落。
            if (code === 'DEVICE_BUSY' && holdsForBusyDevice() && isHifiTrackWaitingForDevice(track.trackKey)) {
                // 先安静地重试几次：占用者多数在几秒内放开。重试用尽才停在这里等用户按播放（见 holdHifiTrackForDevice）。
                const tries = busyRetries.get(track.trackKey) ?? 0;
                if (tries < BUSY_RETRY_DELAYS_MS.length) {
                    busyRetries.set(track.trackKey, tries + 1);
                    // 第一次重试就把这件事说出来：之前只在用尽三次后提示，用户遇到的是
                    // 「按下播放后 7 秒没有声音、也没有任何解释」。
                    if (tries === 0) {
                        setStatusMessage({ type: 'info', text: latestRef.current.t('hifi.notice.deviceBusyRetrying') });
                    }
                    console.info('[HiFi] the output device is busy, trying again shortly', {
                        trackKey: track.trackKey,
                        attempt: tries + 1,
                        delayMs: BUSY_RETRY_DELAYS_MS[tries],
                    });
                    const timer = setTimeout(() => {
                        retryTimers.delete(timer);
                        void retryBusyHifiTrack();
                    }, BUSY_RETRY_DELAYS_MS[tries]);
                    retryTimers.add(timer);
                    return;
                }
                setStatusMessage({ type: 'error', text: latestRef.current.t('hifi.notice.deviceBusyHeld') });
                console.warn('[HiFi] the output device is held by another app, the song waits for a retry', { trackKey: track.trackKey });
                holdHifiTrackForDevice(track.trackKey);
                return;
            }
            // 系统的音频端点在初始化时就建不出来（Windows 音频服务进了坏状态）：这台机器的输出路径已经坏了，
            // 本会话之内不再试 mpv，直接把这首交给 Web 引擎。
            // 修复必须是用户主动的动作（设置 → 播放引擎 → 重启系统音频服务，会弹一次 UAC）。
            // 绝不在播放中途自动提权：2026-11-18 实测，自动重启音频服务会在每首歌起播前弹 UAC，
            // 用户来不及反应就失败，播放被打断——比没声更糟。
            if (code === 'DEVICE_ENDPOINT_FAILED') hifiEngine.markAudioEndpointBroken();
            handedOverTrackKey = track.trackKey;
            const { t: translate } = latestRef.current;
            if (code === 'CIRCUIT_OPEN' || useHifiEngineStore.getState().circuitOpen) showCircuitOpenToast(translate);
            else setStatusMessage({ type: 'error', text: translate(`hifi.errors.${code}`) });
            hifiEngine.markSongForcedWeb(track.songKey);
            if (track.stillWanted?.() === false) {
                console.warn('[HiFi] playback failed after a newer play started, the song is not replayed', { trackKey: track.trackKey, code });
                return;
            }
            console.warn('[HiFi] playback failed, the song plays on the Web engine', { trackKey: track.trackKey, code });
            moveToWeb(track, 'replay on the Web engine');
        };

        /** 放完：和 <audio> 的 onEnded 一样换下一首；队尾没有下一首时停掉 mpv，独占的设备当场放开。 */
        const end = async (track: HifiTrack) => {
            if (endedTrackKey === track.trackKey) return;
            endedTrackKey = track.trackKey;
            await latestRef.current.handleNextTrack({ allowStopOnMissing: true, playedToEnd: true, shouldNavigateToPlayer: false });
            // 有下一首时 handleNextTrack 不等它载入就返回，那时曲目还是这一首；队尾的 stopAtQueueEnd 才把状态写成 IDLE。
            if (!isHifiRoute() || useHifiTrackStore.getState().current?.trackKey !== track.trackKey) return;
            if (usePlaybackStore.getState().playerState !== PlayerState.IDLE) return;
            armQueueEndReplay(track, () => latestRef.current.playSong);
            console.info('[HiFi] queue ended, mpv stopped to release the output device', { trackKey: track.trackKey });
            void hifiEngine.stop();
        };

        const sync = () => {
            const track = useHifiTrackStore.getState().current;
            const engine = useHifiEngineStore.getState().engine;
            if (!isHifiRoute() || !track || !engine || engine.trackKey !== track.trackKey) return;
            const playback = usePlaybackStore.getState();
            if (isValidDuration(engine.durationSec) && playback.duration !== engine.durationSec) {
                setDuration(engine.durationSec);
            }
            if (lastSeen?.trackKey === track.trackKey && lastSeen.status === engine.status) return;
            lastSeen = { trackKey: track.trackKey, status: engine.status };
            // 这次起播成功了（不再忙）：这首的重试计数归零，下次再忙又能先自己等几次。
            busyRetries.delete(track.trackKey);
            if (endedTrackKey === track.trackKey && (engine.status === 'playing' || engine.status === 'paused')) endedTrackKey = null;
            if (engine.status === 'error') {
                // 还在载入时的 'error' 归载入的结果管（刚离开 Web 引擎时的 DEVICE_BUSY 还在重试）；落定是失败时走 loadState。
                if (useHifiTrackStore.getState().loadState !== 'loading') fail(track, engine.errorCode ?? 'UNKNOWN');
            } else if (engine.status === 'ended') {
                end(track).catch(error => console.warn('[HiFi] moving on after the end failed', error));
            } else if (engine.status === 'playing') {
                // 无缝接上的那一首：播放意图（如果有）是正在落地的那次播放的，留给认领它的时候。
                if (track.promotedByGapless) markHifiTrackStarted(track.trackKey);
                else spendHifiPlayIntent(track.trackKey);
                if (playback.playerState !== PlayerState.PLAYING || playback.isLoadingToPlay) setPlayerState(PlayerState.PLAYING);
            } else if (engine.status === 'paused' && isHifiTrackStarted(track.trackKey)) {
                if (playback.playerState === PlayerState.PLAYING) setPlayerState(PlayerState.PAUSED);
            }
        };

        const unsubscribeEngine = useHifiEngineStore.subscribe((state, previous) => {
            if (state.circuitOpen && !previous.circuitOpen) showCircuitOpenToast(latestRef.current.t);
            // 独占被设备拖垮、这次会话退到共享：音乐没断，但听的人得知道金标为什么没了。
            if (state.engine?.exclusiveFallback && !previous.engine?.exclusiveFallback) {
                showExclusiveFallbackNotice(latestRef.current.t);
            }
            if (state.engine !== previous.engine) {
                // 把现在的输出状态交给恢复策略：只做判定 + 写一行诊断日志，不动输出链路的时机。
                const engine = state.engine;
                const recovery = outputRecoveryRef.current;
                if (engine) {
                    recovery.observe({
                        trackGeneration: engine.trackGeneration,
                        exclusiveRequested: engine.exclusiveRequested,
                        outputMode: engine.outputMode,
                        fallbackReason: engine.fallbackReason,
                        fallbackScope: engine.fallbackScope,
                    });
                    // 独占从「不是」变成「是」：既有路径真的重建过一次，这一代不再允许第二次。
                    if (previous.engine?.outputMode !== 'exclusive' && engine.outputMode === 'exclusive' && engine.trackGeneration !== undefined) {
                        recovery.noteRebuild(engine.trackGeneration);
                    }
                }
                sync();
            }
        });
        const unsubscribeTrack = useHifiTrackStore.subscribe((state, previous) => {
            if (state.current !== previous.current) sync();
            if (state.loadState === 'failed' && previous.loadState !== 'failed' && state.current && isHifiRoute()) {
                fail(state.current, state.loadError ?? 'LOAD_FAILED');
            }
        });
        // 载入失败只走上面的 loadState；这里是开播之后的致命错误（mpv 崩了、设备没了），没带 trackKey 的算当前这首。
        const unsubscribeError = hifiEngine.onError((event) => {
            const track = useHifiTrackStore.getState().current;
            if (!event.fatal || !track || !isHifiRoute()) return;
            if (event.trackKey !== null && event.trackKey !== track.trackKey) return;
            fail(track, event.code);
        });
        // 关掉 HiFi（或 Navidrome 不再走 HiFi）当场生效：这一首挪到 Web 引擎上接着放，路由守卫随之停掉 mpv、放开设备。
        // 不记 forcedWeb：再打开 HiFi，这首歌照样能回 mpv。重新打开时若还在 Web 路线上，把当前这首按 Web 的进度送回去
        // （分轨调音台显式开着时例外，分轨只在 Web 上存在）。
        const unsubscribeSettings = useHifiSettingsStore.subscribe((state, previous) => {
            if (!previous.enabled && state.enabled) {
                if (usePlaybackStore.getState().playbackRoute !== 'web'
                    || !usePlaybackStore.getState().currentSong
                    || stemMixerExplicitlyOn()) return;
                console.info('[HiFi] HiFi was switched back on, the song moves back to the HiFi engine');
                moveCurrentSongBackToHifi(latestRef.current.playSong, 'move back to the HiFi engine');
                return;
            }
            const track = useHifiTrackStore.getState().current;
            if (!track || !isHifiRoute() || handedOverTrackKey === track.trackKey) return;
            const switchedOff = (previous.enabled && !state.enabled)
                || (track.origin === 'navidrome' && previous.navidrome && !state.navidrome);
            if (!switchedOff || track.stillWanted?.() === false) return;
            handedOverTrackKey = track.trackKey;
            console.info('[HiFi] HiFi was switched off, the song moves to the Web engine', { trackKey: track.trackKey });
            moveToWeb(track, 'move to the Web engine');
        });
        return () => {
            unsubscribeEngine();
            unsubscribeTrack();
            unsubscribeError();
            unsubscribeSettings();
            for (const timer of retryTimers) clearTimeout(timer);
            retryTimers.clear();
            clearQueueEndReplay();
        };
    }, []);
}
