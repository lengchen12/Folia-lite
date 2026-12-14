import type { VideoExportPreset } from '../types/videoExport';
import type { VideoExportFormat } from './electronVideoExport';
import { getVideoExportRecorderOptions } from './electronVideoExport';

// src/services/videoExportRecording.ts
// 录一遍：把 MediaRecorder 的分片按序落盘，结束时如实报告这一遍的结局。
// 从导出 hook 里拆出来，是因为「录一遍」和「要不要再来一遍」是两件事：
// 重试只在 hook 里判定，这里只负责把这一遍录完。

export type VideoExportRecordingOutcome = {
    // MediaRecorder 的错误名；'CaptureSourceChanged' 是我们自己判的「换歌了」。
    errorName: string | null;
    hasWritableData: boolean;
};

export type VideoExportRecordingOptions = {
    stream: MediaStream;
    preset: VideoExportPreset;
    format: VideoExportFormat;
    writeSessionId: string;
    appendChunk: (writeSessionId: string, chunk: ArrayBuffer) => Promise<number>;
    deck: HTMLAudioElement;
    exportStartTime: number;
    exportDuration: number;
    // 换歌时采集轨先断，比 deck 的 ended 更早说话；重采样后这条流不会自己断，只能靠它。
    captureTrack: MediaStreamTrack;
    watchCaptureTrack: boolean;
    resumePlayback: () => Promise<void>;
    // 录制期间源没了（换歌、采集轨断）时报给用户的那句话，由调用方按界面语言给。
    noRecordableContentMessage: string;
    guards: {
        isCancelled: () => boolean;
        isStopRequested: () => boolean;
        isCurrentSource: () => boolean;
    };
    events: {
        onRecorder: (recorder: MediaRecorder | null) => void;
        onRecordingStart: () => void;
        // 播放确实恢复起来了：之前记下的倒回位置可以作废。
        onResumed?: () => void;
        onProgress: (elapsed: number, progress: number) => void;
        // 停止赶在「恢复播放」之前到达：记下该倒回的位置，由调用方恢复。
        onResumeLost: (time: number) => void;
    };
};

export const recordVideoExportStream = async (
    options: VideoExportRecordingOptions,
): Promise<VideoExportRecordingOutcome> => {
    const { deck, events, guards } = options;
    const recorder = new MediaRecorder(options.stream, getVideoExportRecorderOptions(options.preset, options.format));
    events.onRecorder(recorder);
    const requestStop = () => {
        if (recorder.state !== 'inactive') {
            recorder.stop();
        }
    };
    let progressIntervalId: number | undefined;
    let errorName: string | null = null;
    let hasWritableData = false;
    // 分片一到就写盘：整首歌 4K 的体量留在内存里不现实。链上串行保证顺序，写失败就停下录制。
    let writeChain: Promise<void> = Promise.resolve();
    let writeError: unknown = null;

    const captureEnded = () => {
        // 录制已经在收尾（歌放完或有人按了停止）时，队列可能已经换到下一首；
        // 那不是采集坏了，别把这份录音判成作废。
        if (recorder.state !== 'inactive' && !deck.ended && !guards.isStopRequested()) {
            errorName ??= 'CaptureSourceChanged';
        }
        requestStop();
    };

    const stopped = new Promise<VideoExportRecordingOutcome>((resolve) => {
        recorder.ondataavailable = (event) => {
            const chunk = event.data;
            // 编码器出错后的收尾分片不是可用产物。
            if (chunk.size === 0 || errorName !== null) {
                return;
            }
            hasWritableData = true;
            writeChain = writeChain
                .then(async () => {
                    if (writeError !== null || guards.isCancelled()) {
                        return;
                    }
                    await options.appendChunk(options.writeSessionId, await chunk.arrayBuffer());
                })
                .catch((error: unknown) => {
                    writeError ??= error;
                    requestStop();
                });
        };
        recorder.onerror = (event) => {
            const recorderError = (event as Event & { error?: DOMException }).error;
            console.warn('[VideoExport] MediaRecorder error', recorderError);
            errorName = recorderError?.name ?? 'UnknownError';
        };
        recorder.onstop = () => resolve({ errorName, hasWritableData });
    });
    deck.addEventListener('ended', requestStop, { once: true });
    if (options.watchCaptureTrack) {
        options.captureTrack.addEventListener('ended', captureEnded, { once: true });
    }

    try {
        recorder.start(1000);
        events.onRecordingStart();
        // 停止要能在播放器还等着媒体源的时候把导出放掉：谁先到算谁的。
        const resumed = await Promise.race([
            options.resumePlayback().then(() => true),
            stopped.then(() => false),
        ]);
        if (resumed) {
            if (
                options.watchCaptureTrack
                && !deck.ended
                && !guards.isCurrentSource()
            ) {
                throw new Error(options.noRecordableContentMessage);
            }
            // 真的放起来了，就不必再倒回用户原来听的位置。
            if (!deck.paused) {
                events.onResumed?.();
            }
            progressIntervalId = window.setInterval(() => {
                const elapsed = Math.max(0, deck.currentTime - options.exportStartTime);
                const progress = options.exportDuration > 0 ? Math.min(1, elapsed / options.exportDuration) : 0;
                events.onProgress(elapsed, progress);
                if (options.exportDuration > 0 && elapsed >= options.exportDuration - 0.12) {
                    requestStop();
                }
            }, 250);
        } else if (guards.isCurrentSource() && !deck.ended) {
            events.onResumeLost(deck.currentTime);
        }

        const outcome = await stopped;
        // 最后一个 dataavailable 在 stop 之前触发，这里把排队的分片都写完。
        await writeChain;
        if (writeError !== null) {
            throw writeError instanceof Error ? writeError : new Error(String(writeError));
        }

        return outcome;
    } finally {
        if (progressIntervalId !== undefined) {
            window.clearInterval(progressIntervalId);
        }
        deck.removeEventListener('ended', requestStop);
        if (options.watchCaptureTrack) {
            options.captureTrack.removeEventListener('ended', captureEnded);
        }
        events.onRecorder(null);
        recorder.ondataavailable = null;
        recorder.onerror = null;
        recorder.onstop = null;
        requestStop();
        await writeChain;
    }
};
