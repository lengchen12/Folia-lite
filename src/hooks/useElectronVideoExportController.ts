import { useCallback, useEffect, useRef, useState } from 'react';
import type React from 'react';
import type { RefObject } from 'react';
import type { RemoteControlCommand } from '../types/remoteControl';
import type { VideoExportPreset, VideoExportState } from '../types/videoExport';
import { idleVideoExportState } from '../types/videoExport';
import {
    buildDefaultVideoExportFileName,
    getAudioElementCaptureStream,
    getMainWindowVideoCaptureStream,
    getSupportedVideoExportFormat,
    installVideoExportCursorGuard,
    isWindowsAacVideoExport,
    needsVideoExportAudioResampling,
    prepareVideoExportAudio,
    stopMediaStream,
    wait,
    waitForExportViewport,
} from '../services/electronVideoExport';
import { recordVideoExportStream } from '../services/videoExportRecording';
import {
    createPresetSizedVideoStream,
    isVideoExportFramePipelineSupported,
} from '../services/videoExportFramePipeline';
import { useTranslation } from 'react-i18next';
import { usePlaybackStore } from '../stores/usePlaybackStore';
import { useAppChromeStore } from '../stores/useAppChromeStore';
import { setIsPanelOpen } from '../stores/useAppViewStore';
import { currentTime } from '../stores/motionSignals';
import { isHifiRoute } from '../services/hifi/hifiPlayback';
import { isSamePlaybackSong } from '../utils/appPlaybackGuards';

// src/hooks/useElectronVideoExportController.ts
// Records the real player window so audio.currentTime remains the single animation clock.
type UseElectronVideoExportControllerOptions = {
    isElectronWindow: boolean;
    audioRef: RefObject<HTMLAudioElement | null>;
    navigateToPlayer: () => void;
    pausePlayback: () => void;
    resumePlayback: () => Promise<void>;
};

const COUNTDOWN_SECONDS = 3;

export const useElectronVideoExportController = ({
    isElectronWindow,
    audioRef,
    navigateToPlayer,
    pausePlayback,
    resumePlayback,
}: UseElectronVideoExportControllerOptions) => {
    // Read here rather than passed in: store fields, a module-level motion signal, or i18n.
    const { t } = useTranslation();
    const currentSong = usePlaybackStore(state => state.currentSong);
    const duration = usePlaybackStore(state => state.duration);
    const setIsPlayerChromeHidden = useAppChromeStore(state => state.setIsPlayerChromeHidden);

    const [exportState, setExportState] = useState<VideoExportState>(idleVideoExportState);
    const recorderRef = useRef<MediaRecorder | null>(null);
    const cancelRequestedRef = useRef(false);
    // 「按了停止」和「取消」是两件事：停止要把已录的部分留下来，取消才丢文件。
    const stopRequestedRef = useRef(false);
    // 重采样图可能在等 AudioContext 恢复；取消时得能把它打断。
    const audioSetupAbortRef = useRef<AbortController | null>(null);
    const runningRef = useRef(false);

    const stopActiveExport = useCallback((discard: boolean) => {
        stopRequestedRef.current = true;
        if (discard) {
            cancelRequestedRef.current = true;
        }
        audioSetupAbortRef.current?.abort();
        const recorder = recorderRef.current;
        if (recorder && recorder.state !== 'inactive') {
            recorder.stop();
        }
    }, []);

    const startExport = useCallback(async (preset: VideoExportPreset, startMode: 'from-start' | 'current') => {
        if (!isElectronWindow || runningRef.current) {
            return;
        }

        // The recording takes its sound from the deck's captureStream(); on the HiFi route mpv
        // sounds the song outside the page, so there is nothing to record.
        if (isHifiRoute()) {
            setExportState({
                ...idleVideoExportState(),
                status: 'error',
                presetId: preset.id,
                error: t('hifi.videoExportUnavailable'),
            });
            return;
        }
        const audioElement = audioRef.current;
        if (!audioElement || !currentSong) {
            setExportState({
                ...idleVideoExportState(),
                status: 'error',
                presetId: preset.id,
                error: t('export.noRecordableContent'),
            });
            return;
        }

        const electron = window.electron;
        if (!electron?.chooseVideoExportPath || !isVideoExportFramePipelineSupported()) {
            setExportState({
                ...idleVideoExportState(),
                status: 'error',
                presetId: preset.id,
                error: t('export.windowRecordingUnsupported'),
            });
            return;
        }

        runningRef.current = true;
        cancelRequestedRef.current = false;
        stopRequestedRef.current = false;
        const audioSetup = new AbortController();
        audioSetupAbortRef.current = audioSetup;
        // 经由函数读取：TS 会把上面重置后的 `.current` 一路收窄成 false，但取消可能发生在任意
        // await 期间（stopActiveExport 在别处改它），直接读会被当成恒假。
        const isExportCancelled = () => cancelRequestedRef.current;
        const isExportStopped = () => stopRequestedRef.current;
        let videoStream: MediaStream | null = null;
        // 采集轨本身：暂停中采到的流可能还没报采样率，靠它判断要不要补等、要不要重采样。
        let audioStream: MediaStream | null = null;
        // 真正喂给 MediaRecorder 的流（音频可能已经过重采样图）。
        let recordingStream: MediaStream | null = null;
        let audioStreamCleanup: (() => Promise<void>) | null = null;
        let removeCursorGuard: (() => void) | null = null;
        let presetStreamCleanup: (() => void) | null = null;
        // Set while a partial export file is open on disk; cleared once it is finished.
        let fileSessionId: string | null = null;
        const wasPaused = audioElement.paused;
        const previousLoop = audioElement.loop;
        const previousTime = audioElement.currentTime;
        const captureSource = audioElement.currentSrc;
        const playbackSource = usePlaybackStore.getState().audioSrc;
        // 录制期间 deck 可能换歌：换成另一首之后，把这次录制继续下去只会录到别人。
        const isCurrentSource = () => {
            const playback = usePlaybackStore.getState();
            return audioRef.current === audioElement
                && audioElement.currentSrc === captureSource
                && playback.audioSrc === playbackSource
                && isSamePlaybackSong(currentSong, playback.currentSong);
        };
        // 停止赶在恢复播放之前到达时，记下该倒回的位置，由收尾逻辑恢复。
        let retryRestoreTime: number | null = null;

        try {
            const exportFormat = getSupportedVideoExportFormat();
            if (!exportFormat) {
                throw new Error(t('export.noExportCodec'));
            }

            const saveResult = await electron.chooseVideoExportPath(
                buildDefaultVideoExportFileName(currentSong, preset, exportFormat.extension),
                exportFormat.extension,
                exportFormat.displayName,
            );
            if (saveResult.canceled || !saveResult.filePath) {
                setExportState(idleVideoExportState());
                return;
            }

            // Open the output before touching the window so an unwritable path fails fast.
            fileSessionId = await electron.openVideoExportFile(saveResult.filePath);
            const writeSessionId = fileSessionId;
            const windowsAac = isWindowsAacVideoExport(exportFormat, electron.platform);
            if (windowsAac && !isCurrentSource()) {
                throw new Error(t('export.noRecordableContent'));
            }

            // 播着的时候先采集：Chromium 要等第一次音频回调才报得出真实采样率，暂停后才采
            // 可能一直是未知，只能等录制失败再重来一遍。所以能先拿就先拿。
            if (windowsAac && !audioElement.paused) {
                audioStream = getAudioElementCaptureStream(audioElement);
                const earlyTrack = audioStream.getAudioTracks()[0];
                if (!earlyTrack) {
                    throw new Error(t('export.noRecordableContent'));
                }
                const deadline = performance.now() + 100;
                while (
                    earlyTrack.readyState === 'live' && !earlyTrack.getSettings().sampleRate
                    && performance.now() < deadline && !isExportCancelled()
                ) {
                    await wait(10);
                }
                if (isExportCancelled()) {
                    throw new Error(t('export.recordingCancelled'));
                }
                // 等参数的这 100ms 里这首歌可能已经放完、队列换了下一首。
                if (earlyTrack.readyState !== 'live' || !isCurrentSource()) {
                    throw new Error(t('export.noRecordableContent'));
                }
            }

            const exportStartTime = startMode === 'from-start' ? 0 : Math.max(0, audioElement.currentTime);
            const safeDuration = Number.isFinite(duration) && duration > 0
                ? duration
                : audioElement.duration;
            const exportDuration = Number.isFinite(safeDuration) && safeDuration > exportStartTime
                ? safeDuration - exportStartTime
                : 0;

            setExportState({
                status: 'preparing',
                presetId: preset.id,
                progress: 0,
                elapsed: 0,
                duration: exportDuration,
                countdown: null,
                filePath: saveResult.filePath,
                error: null,
            });

            navigateToPlayer();
            setIsPanelOpen(false);
            setIsPlayerChromeHidden(true);
            removeCursorGuard = installVideoExportCursorGuard();
            pausePlayback();
            audioElement.pause();
            audioElement.loop = false;

            if (startMode === 'from-start') {
                audioElement.currentTime = 0;
                currentTime.set(0);
            }

            const prepareWindow = async () => {
                const prepared = await electron.prepareVideoExportWindow({
                    width: preset.width,
                    height: preset.height,
                    dpr: window.devicePixelRatio,
                });
                if (prepared === false || !prepared.success) {
                    throw new Error(t('export.windowResizeFailed'));
                }
            };
            await prepareWindow();
            if (!await waitForExportViewport(preset)) {
                // One retry covers a resize that lost a race with the window manager.
                await prepareWindow();
                await waitForExportViewport(preset);
            }
            videoStream = await getMainWindowVideoCaptureStream(preset);

            // Pins the output to the exact preset resolution; frames normally arrive a pixel
            // or two larger and are center-cropped without resampling.
            const presetSized = createPresetSizedVideoStream(videoStream, preset);
            videoStream = presetSized.stream;
            presetStreamCleanup = presetSized.cleanup;

            audioStream ??= getAudioElementCaptureStream(audioElement);
            const originalAudio = audioStream;
            const captureTrack = originalAudio.getAudioTracks()[0];
            if (!captureTrack) {
                throw new Error(t('export.noRecordableContent'));
            }
            let recordingAudio = await prepareVideoExportAudio(
                originalAudio,
                exportFormat,
                electron.platform,
                audioSetup.signal,
            );
            audioStreamCleanup = recordingAudio.cleanup;
            const videoTracks = videoStream.getVideoTracks();

            for (let remaining = COUNTDOWN_SECONDS; remaining > 0; remaining -= 1) {
                setExportState(prev => ({
                    ...prev,
                    status: 'countdown',
                    countdown: remaining,
                }));
                await wait(1000);
                if (isExportCancelled()) {
                    throw new Error(t('export.recordingCancelled'));
                }
            }

            const record = async (audio: MediaStream, resampled: boolean) => {
                if (isExportStopped()) {
                    return { errorName: null, hasWritableData: false };
                }
                if (windowsAac && (!isCurrentSource() || captureTrack.readyState !== 'live')) {
                    throw new Error(t('export.noRecordableContent'));
                }
                recordingStream = new MediaStream([...videoTracks, ...audio.getAudioTracks()]);

                return recordVideoExportStream({
                    stream: recordingStream,
                    preset,
                    format: exportFormat,
                    writeSessionId,
                    appendChunk: (sessionId, chunk) => electron.appendVideoExportChunk(sessionId, chunk),
                    deck: audioElement,
                    exportStartTime,
                    exportDuration,
                    captureTrack,
                    watchCaptureTrack: resampled,
                    resumePlayback,
                    noRecordableContentMessage: t('export.noRecordableContent'),
                    guards: {
                        isCancelled: isExportCancelled,
                        isStopRequested: isExportStopped,
                        isCurrentSource,
                    },
                    events: {
                        onRecorder: (recorder) => {
                            recorderRef.current = recorder;
                        },
                        onRecordingStart: () => {
                            setExportState(prev => ({
                                ...prev,
                                status: 'recording',
                                countdown: null,
                                elapsed: 0,
                                progress: 0,
                            }));
                        },
                        onResumed: () => {
                            retryRestoreTime = null;
                        },
                        onProgress: (elapsed, progress) => {
                            setExportState(prev => ({
                                ...prev,
                                elapsed,
                                progress,
                            }));
                        },
                        onResumeLost: (time) => {
                            retryRestoreTime ??= time;
                            audioElement.pause();
                            pausePlayback();
                        },
                    },
                });
            };

            let outcome = await record(recordingAudio.stream, Boolean(audioStreamCleanup));
            // 暂停中采到的流可能开录之后才报出真实采样率，那一刻 AAC 才拒绝。只有输出还是空的时候
            // 才值得重来一遍：倒回去、重采样、再录一次。
            if (
                !isExportStopped() && !audioStreamCleanup && !outcome.hasWritableData
                && outcome.errorName === 'EncodingError'
                && needsVideoExportAudioResampling(originalAudio, exportFormat, electron.platform)
            ) {
                if (!isCurrentSource() || captureTrack.readyState !== 'live') {
                    throw new Error(t('export.noRecordableContent'));
                }
                retryRestoreTime = audioElement.currentTime;
                audioElement.pause();
                audioElement.currentTime = exportStartTime;
                currentTime.set(exportStartTime);
                recordingAudio = await prepareVideoExportAudio(
                    originalAudio,
                    exportFormat,
                    electron.platform,
                    audioSetup.signal,
                );
                audioStreamCleanup = recordingAudio.cleanup;
                if (!isCurrentSource()) {
                    throw new Error(t('export.noRecordableContent'));
                }
                if (!audioStreamCleanup) {
                    throw new Error(t('export.recorderUnknownError'));
                }
                outcome = await record(recordingAudio.stream, true);
            }

            if (isExportCancelled() || (isExportStopped() && !outcome.hasWritableData)) {
                setExportState(idleVideoExportState());
                return;
            }
            if (outcome.errorName === 'CaptureSourceChanged') {
                throw new Error(t('export.noRecordableContent'));
            }
            if (outcome.errorName !== null || !outcome.hasWritableData) {
                throw new Error(t('export.recorderUnknownError'));
            }

            setExportState(prev => ({
                ...prev,
                status: 'finalizing',
                progress: 1,
                elapsed: exportDuration,
            }));
            fileSessionId = null;
            await electron.finishVideoExportFile(writeSessionId);
            setExportState(prev => ({
                ...prev,
                status: 'done',
                progress: 1,
                elapsed: exportDuration,
                filePath: saveResult.filePath,
            }));
        } catch (error) {
            // 取消会把重采样图正在等的 AudioContext 一并打断，那不是导出失败，不该弹错误。
            const interrupted = audioSetup.signal.aborted && error === audioSetup.signal.reason;
            const discard = isExportCancelled() || interrupted;
            if (!discard) {
                console.warn('[VideoExport] 导出失败', error);
            }
            const message = error instanceof Error ? error.message : String(error);
            setExportState({
                ...idleVideoExportState(),
                status: discard ? 'idle' : 'error',
                presetId: preset.id,
                error: discard ? null : message,
            });
        } finally {
            recorderRef.current = null;
            if (fileSessionId !== null) {
                // 取消或失败：把半成品删掉，别留一个打不开的视频。
                await electron.abortVideoExportFile(fileSessionId).catch(() => {});
            }
            stopMediaStream(videoStream);
            stopMediaStream(audioStream);
            stopMediaStream(recordingStream);
            void audioStreamCleanup?.();
            audioElement.loop = previousLoop;
            if (wasPaused) {
                audioElement.pause();
                audioElement.currentTime = previousTime;
                currentTime.set(previousTime);
            } else if (retryRestoreTime !== null && audioElement.paused) {
                // 录制中途掉回过暂停：把播放位置挪回用户原先听的地方再继续。
                audioElement.currentTime = retryRestoreTime;
                currentTime.set(retryRestoreTime);
                void resumePlayback().catch((resumeError: unknown) => {
                    console.warn('[VideoExport] 导出结束后恢复播放失败', resumeError);
                });
            }
            setIsPlayerChromeHidden(false);
            removeCursorGuard?.();
            presetStreamCleanup?.();
            void electron.restoreVideoExportWindow();
            runningRef.current = false;
            cancelRequestedRef.current = false;
            stopRequestedRef.current = false;
            audioSetupAbortRef.current = null;
        }
    }, [audioRef, currentSong, currentTime, duration, isElectronWindow, navigateToPlayer, pausePlayback, resumePlayback, setIsPanelOpen, setIsPlayerChromeHidden]);

    const handleExportCommand = useCallback((command: RemoteControlCommand) => {
        if (command.type === 'start-export') {
            void startExport(command.preset, command.startMode);
            return true;
        }

        if (command.type === 'stop-export') {
            stopActiveExport(false);
            return true;
        }

        if (command.type === 'cancel-export') {
            stopActiveExport(true);
            return true;
        }

        return false;
    }, [startExport, stopActiveExport]);

    // Automatically reset export status back to 'idle' after completion (3s) or error (4s)
    useEffect(() => {
        if (exportState.status === 'done') {
            const timer = window.setTimeout(() => {
                setExportState(prev => prev.status === 'done' ? idleVideoExportState() : prev);
            }, 3000);
            return () => window.clearTimeout(timer);
        }
        if (exportState.status === 'error') {
            const timer = window.setTimeout(() => {
                setExportState(prev => prev.status === 'error' ? idleVideoExportState() : prev);
            }, 4000);
            return () => window.clearTimeout(timer);
        }
    }, [exportState.status]);

    useEffect(() => () => {
        stopActiveExport(true);
    }, [stopActiveExport]);

    return {
        exportState,
        handleExportCommand,
    };
};
