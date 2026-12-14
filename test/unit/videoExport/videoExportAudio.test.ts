import { afterEach, describe, expect, it, vi } from 'vitest';
import {
    needsVideoExportAudioResampling,
    prepareVideoExportAudio,
    type VideoExportFormat,
} from '../../../src/services/electronVideoExport';

// test/unit/videoExport/videoExportAudio.test.ts
// node 环境没有 Web Audio，AudioContext 由每个用例自己装。

const WINDOWS = 'win32';
const MAC = 'darwin';
const MP4_AAC: VideoExportFormat = {
    mimeType: 'video/mp4;codecs=avc1.42E01E,mp4a.40.2',
    extension: 'mp4',
    audioCodec: 'aac',
    displayName: 'MP4 Video',
};
const MP4_PLAIN: VideoExportFormat = {
    mimeType: 'video/mp4',
    extension: 'mp4',
    displayName: 'MP4 Video',
};
const WEBM: VideoExportFormat = {
    mimeType: 'video/webm;codecs=vp8,opus',
    extension: 'webm',
    displayName: 'WebM Video',
};

type FakeTrack = { kind: string; getSettings: () => MediaTrackSettings; stop: () => void };

const createTrack = (sampleRate?: number): FakeTrack => ({
    kind: 'audio',
    getSettings: () => (sampleRate === undefined ? {} : { sampleRate }),
    stop: vi.fn(),
});

const createCaptureStream = (track: FakeTrack) => ({
    getAudioTracks: () => [track],
    getTracks: () => [track],
}) as unknown as MediaStream;

const captureStreamAt = (sampleRate?: number) => createCaptureStream(createTrack(sampleRate));

type FakeAudioGraph = {
    destination: { stream: MediaStream; channelCount: number };
    source: { channelCount: number; connect: ReturnType<typeof vi.fn> };
    close: ReturnType<typeof vi.fn>;
    resume: ReturnType<typeof vi.fn>;
    options: AudioContextOptions | undefined;
};

const installAudioContext = (
    options: { state?: AudioContextState; resume?: () => Promise<void>; failCreate?: Error } = {},
): FakeAudioGraph => {
    let constructionOptions: AudioContextOptions | undefined;
    const destinationTrack = createTrack();
    const destination = {
        channelCount: 2,
        stream: {
            getTracks: () => [destinationTrack],
        } as unknown as MediaStream,
    };
    const graph = {
        destination,
        source: { channelCount: 2, connect: vi.fn() },
        close: vi.fn(async () => {}),
        resume: vi.fn(options.resume ?? (async () => {})),
        get options() {
            return constructionOptions;
        },
    };
    const AudioContextStub = function (this: unknown, requested: AudioContextOptions) {
        if (options.failCreate) {
            throw options.failCreate;
        }
        constructionOptions = requested;

        return {
            state: options.state ?? 'running',
            createMediaStreamDestination: () => destination,
            createMediaStreamSource: () => graph.source,
            close: graph.close,
            resume: graph.resume,
        };
    };
    vi.stubGlobal('AudioContext', AudioContextStub);

    return graph;
};

afterEach(() => {
    vi.unstubAllGlobals();
});

describe('needsVideoExportAudioResampling', () => {
    it.each([
        [96_000],
        [88_200],
        [32_000],
        [22_050],
    ])('resamples %i Hz capture on Windows MP4', (sampleRate) => {
        expect(needsVideoExportAudioResampling(captureStreamAt(sampleRate), MP4_AAC, WINDOWS)).toBe(true);
    });

    it('accepts the two rates the AAC encoder takes', () => {
        expect(needsVideoExportAudioResampling(captureStreamAt(44_100), MP4_AAC, WINDOWS)).toBe(false);
        expect(needsVideoExportAudioResampling(captureStreamAt(48_000), MP4_AAC, WINDOWS)).toBe(false);
    });

    it('leaves other platforms alone', () => {
        expect(needsVideoExportAudioResampling(captureStreamAt(96_000), MP4_AAC, MAC)).toBe(false);
    });

    it('leaves WebM and the bare video/mp4 candidate alone', () => {
        expect(needsVideoExportAudioResampling(captureStreamAt(96_000), WEBM, WINDOWS)).toBe(false);
        expect(needsVideoExportAudioResampling(captureStreamAt(96_000), MP4_PLAIN, WINDOWS)).toBe(false);
    });

    it('treats an unpublished sample rate as unknown', () => {
        expect(needsVideoExportAudioResampling(captureStreamAt(), MP4_AAC, WINDOWS)).toBe(false);
        expect(needsVideoExportAudioResampling(captureStreamAt(0), MP4_AAC, WINDOWS)).toBe(false);
    });
});

describe('prepareVideoExportAudio', () => {
    it('passes a compatible capture straight through without touching Web Audio', async () => {
        let constructed = false;
        const AudioContextStub = function () {
            constructed = true;
        };
        vi.stubGlobal('AudioContext', AudioContextStub);
        const captureStream = captureStreamAt(48_000);

        const prepared = await prepareVideoExportAudio(captureStream, MP4_AAC, WINDOWS);

        expect(prepared.stream).toBe(captureStream);
        expect(prepared.cleanup).toBeNull();
        expect(constructed).toBe(false);
    });

    it('resamples through a silent 48 kHz context', async () => {
        const graph = installAudioContext();
        const captureStream = captureStreamAt(96_000);

        const prepared = await prepareVideoExportAudio(captureStream, MP4_AAC, WINDOWS);

        expect(prepared.stream).toBe(graph.destination.stream);
        expect(graph.options).toMatchObject({ sampleRate: 48_000, sinkId: { type: 'none' } });
        expect(graph.source.connect).toHaveBeenCalledExactlyOnceWith(graph.destination);
        expect(graph.resume).not.toHaveBeenCalled();
        expect(prepared.cleanup).toBeTypeOf('function');
    });

    it('keeps a mono capture mono', async () => {
        const graph = installAudioContext();
        graph.source.channelCount = 1;

        await prepareVideoExportAudio(captureStreamAt(96_000), MP4_AAC, WINDOWS);

        expect(graph.destination.channelCount).toBe(1);
    });

    it('stops the derived track and closes the context on cleanup', async () => {
        const graph = installAudioContext();

        const prepared = await prepareVideoExportAudio(captureStreamAt(96_000), MP4_AAC, WINDOWS);
        await prepared.cleanup?.();

        expect(graph.destination.stream.getTracks()[0].stop).toHaveBeenCalledOnce();
        expect(graph.close).toHaveBeenCalledOnce();
    });

    it('waits for a suspended context to resume', async () => {
        const gate: { release: (() => void) | null } = { release: null };
        const graph = installAudioContext({
            state: 'suspended',
            resume: () => new Promise<void>((resolve) => {
                gate.release = resolve;
            }),
        });

        let settled = false;
        const pending = prepareVideoExportAudio(captureStreamAt(96_000), MP4_AAC, WINDOWS)
            .then((prepared) => {
                settled = true;

                return prepared;
            });
        await Promise.resolve();
        expect(graph.resume).toHaveBeenCalledOnce();
        expect(settled).toBe(false);

        gate.release?.();
        await pending;
        expect(settled).toBe(true);
    });

    it('aborts while waiting for resume and releases the graph', async () => {
        const graph = installAudioContext({
            state: 'suspended',
            resume: () => new Promise<void>(() => {}),
        });
        const controller = new AbortController();

        const pending = prepareVideoExportAudio(captureStreamAt(96_000), MP4_AAC, WINDOWS, controller.signal);
        controller.abort(new Error('cancelled'));

        await expect(pending).rejects.toThrow('cancelled');
        expect(graph.close).toHaveBeenCalledOnce();
    });

    it('releases the graph when resume fails', async () => {
        const graph = installAudioContext({
            state: 'suspended',
            resume: () => Promise.reject(new Error('no gesture')),
        });

        await expect(prepareVideoExportAudio(captureStreamAt(96_000), MP4_AAC, WINDOWS))
            .rejects.toThrow('no gesture');
        expect(graph.close).toHaveBeenCalledOnce();
    });

    it('propagates a failed graph construction without leaking a context', async () => {
        installAudioContext({ failCreate: new Error('no audio device') });

        await expect(prepareVideoExportAudio(captureStreamAt(96_000), MP4_AAC, WINDOWS))
            .rejects.toThrow('no audio device');
    });
});
