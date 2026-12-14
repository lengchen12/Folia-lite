import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { VideoExportPreset } from '../../../src/types/videoExport';
import type { VideoExportFormat } from '../../../src/services/electronVideoExport';
import {
    recordVideoExportStream,
    type VideoExportRecordingOptions,
    type VideoExportRecordingOutcome,
} from '../../../src/services/videoExportRecording';

// src/services/videoExportRecording.ts 的单元测试：这里只验「录一遍怎么收尾」，
// 也就是换歌/播完/编码器报错三种结局各自的判定，不碰真正的编码器。

const format: VideoExportFormat = {
    mimeType: 'video/mp4;codecs=avc1.42E01E,mp4a.40.2',
    extension: 'mp4',
    displayName: 'MP4',
    audioCodec: 'aac',
};

const preset = {
    id: 'test',
    bitrate: 8_000_000,
} as unknown as VideoExportPreset;

class FakeTrack {
    readyState = 'live' as MediaStreamTrackState;
    private readonly listeners = new Set<() => void>();

    addEventListener(_type: string, listener: () => void) {
        this.listeners.add(listener);
    }

    removeEventListener(_type: string, listener: () => void) {
        this.listeners.delete(listener);
    }

    emitEnded() {
        this.readyState = 'ended';
        this.listeners.forEach(listener => listener());
    }
}

class FakeDeck {
    ended = false;
    paused = true;
    currentTime = 0;
    private readonly endedListeners = new Set<() => void>();

    addEventListener(type: string, listener: () => void) {
        if (type === 'ended') {
            this.endedListeners.add(listener);
        }
    }

    removeEventListener(type: string, listener: () => void) {
        if (type === 'ended') {
            this.endedListeners.delete(listener);
        }
    }

    emitEnded() {
        this.ended = true;
        this.endedListeners.forEach(listener => listener());
    }
}

type Handler = ((event: unknown) => void) | null;

class FakeRecorder {
    static last: FakeRecorder | null = null;

    state: MediaRecorder['state'] = 'inactive';
    ondataavailable: Handler = null;
    onerror: Handler = null;
    onstop: Handler = null;
    startedWith: number | undefined;

    constructor() {
        FakeRecorder.last = this;
    }

    start(timeslice?: number) {
        this.startedWith = timeslice;
        this.state = 'recording';
    }

    stop() {
        if (this.state === 'inactive') {
            return;
        }
        this.state = 'inactive';
        // onstop 在真实实现里是异步派发的。
        queueMicrotask(() => this.onstop?.(new Event('stop')));
    }

    emitChunk(size: number) {
        this.ondataavailable?.({ data: { size, arrayBuffer: async () => new ArrayBuffer(size) } });
    }

    failWith(name: string) {
        this.onerror?.({ error: { name } });
    }
}

const flush = async () => {
    for (let i = 0; i < 8; i += 1) {
        await Promise.resolve();
    }
};

const makeOptions = (overrides: Partial<VideoExportRecordingOptions> = {}) => {
    const deck = new FakeDeck();
    const track = new FakeTrack();
    const appended: ArrayBuffer[] = [];
    const options: VideoExportRecordingOptions = {
        stream: {} as MediaStream,
        preset,
        format,
        writeSessionId: 'session-1',
        appendChunk: async (_id, chunk) => {
            appended.push(chunk);
            return appended.length;
        },
        deck: deck as unknown as HTMLAudioElement,
        exportStartTime: 0,
        exportDuration: 100,
        captureTrack: track as unknown as MediaStreamTrack,
        watchCaptureTrack: true,
        resumePlayback: async () => {
            deck.paused = false;
        },
        noRecordableContentMessage: 'no content',
        guards: {
            isCancelled: () => false,
            isStopRequested: () => false,
            isCurrentSource: () => true,
        },
        events: {
            onRecorder: () => {},
            onRecordingStart: () => {},
            onProgress: () => {},
            onResumeLost: () => {},
        },
        ...overrides,
    };
    return { options, deck, track, appended };
};

describe('recordVideoExportStream', () => {
    beforeEach(() => {
        vi.useFakeTimers();
        vi.stubGlobal('window', { setInterval: () => 1, clearInterval: () => {} });
        vi.stubGlobal('MediaRecorder', FakeRecorder);
    });

    afterEach(() => {
        vi.unstubAllGlobals();
        vi.useRealTimers();
        FakeRecorder.last = null;
    });

    const start = async (overrides: Partial<VideoExportRecordingOptions> = {}) => {
        const harness = makeOptions(overrides);
        const promise: Promise<VideoExportRecordingOutcome> = recordVideoExportStream(harness.options);
        const recorder = FakeRecorder.last;
        if (!recorder) {
            throw new Error('recorder not created');
        }
        await flush();
        return { ...harness, promise, recorder };
    };

    it('歌放完时采集轨跟着结束：不把整首录制判成换歌作废', async () => {
        const { promise, recorder, deck, track } = await start();

        recorder.emitChunk(16);
        await flush();

        // 歌放完（deck.ended）之后队列才换歌，采集轨随之断开。
        deck.ended = true;
        track.emitEnded();
        await flush();
        const outcome = await promise;

        expect(outcome.errorName).toBeNull();
        expect(outcome.hasWritableData).toBe(true);
    });

    it('录制中采集轨结束（没停止、也没播完）：记成 CaptureSourceChanged', async () => {
        const { promise, recorder, track } = await start();

        track.emitEnded();
        await flush();
        const outcome = await promise;

        expect(outcome.errorName).toBe('CaptureSourceChanged');
        expect(recorder.state).toBe('inactive');
    });

    it('编码器报错：留下错误名，收尾分片不算产物', async () => {
        const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
        const { promise, recorder } = await start();

        recorder.failWith('EncodingError');
        recorder.emitChunk(16);
        // 真实 MediaRecorder 出错后会自己停下并派发 stop。
        recorder.stop();
        await flush();
        const outcome = await promise;

        expect(outcome).toEqual({ errorName: 'EncodingError', hasWritableData: false });
        expect(warn).toHaveBeenCalledOnce();
    });
});
