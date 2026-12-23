// test/unit/services/stemMixer/stemBatch.test.ts
// 批量生成伴奏：按歌单顺序逐首处理、取消后不继续、缺失歌曲/无分离能力都能落在一个清晰的结果里。
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
    getLocalPlaylists: vi.fn(),
    getLocalSong: vi.fn(),
    getLocalSongs: vi.fn(),
    readTrackBytes: vi.fn(),
    decodeTrackAtRate: vi.fn(),
    runStemPass: vi.fn(),
    modelsPresent: vi.fn(),
    gpuStemsUsable: vi.fn(),
    saveStemArtifact: vi.fn(),
    listStemArtifacts: vi.fn(),
}));

vi.mock('@/services/localPlaylistService', () => ({ getLocalPlaylists: mocks.getLocalPlaylists }));
vi.mock('@/services/db', () => ({ getLocalSong: mocks.getLocalSong, getLocalSongs: mocks.getLocalSongs }));
vi.mock('@/services/playbackAdapters', () => ({
    buildUnifiedLocalSong: ({ localSong }: { localSong: { id: string; title?: string } }) => ({
        id: localSong.id,
        title: localSong.title ?? '',
        durationMs: 2 * 60 * 1000,
    }),
}));
vi.mock('@/services/beatFx/beatFxSource', () => ({ readTrackBytes: mocks.readTrackBytes }));
vi.mock('@/services/playbackRecovery/representationRegistry', () => ({
    getPlaybackAnalysisTarget: (song: { id: string }) => ({ key: `key-${song.id}`, representation: 'source' }),
}));
vi.mock('@/services/analysis/trackBytes', () => ({ decodeTrackAtRate: mocks.decodeTrackAtRate }));
vi.mock('@/services/analysis/trackAudio', () => ({ decodeAtRate: vi.fn() }));
vi.mock('@/services/analysis/stemPass', () => ({ runStemPass: mocks.runStemPass }));
vi.mock('@/services/analysis/beatThisGpu', () => ({ gpuStemsUsable: mocks.gpuStemsUsable }));
vi.mock('@/services/analysis/modelAvailability', () => ({ modelsPresent: mocks.modelsPresent }));

import {
    cancelStemBatch,
    getStemBatchState,
    previewStemBatch,
    regenerateStemBatchSong,
    resetStemBatch,
    startStemBatch,
    stereoInstrumental,
    subscribeStemBatch,
} from '@/services/stemMixer/stemBatch';

const audioBuffer = (left: number[], right: number[]) => ({
    length: left.length,
    numberOfChannels: 2,
    getChannelData: (channel: number) => Float32Array.from(channel === 0 ? left : right),
});

const fillVocals = async (options: { readers: () => Array<{ channel?: string; window: { samples: Float32Array }; read: (final: number, end: boolean) => void }> }) => {
    for (const reader of options.readers()) {
        reader.window.samples.fill(reader.channel === 'right' ? 0.05 : 0.1);
        reader.read(reader.window.samples.length, true);
    }
    return true;
};

const originalWindow = globalThis.window;

describe('batch instrumental generation', () => {
    beforeEach(() => {
        vi.clearAllMocks();
        resetStemBatch();
        Object.defineProperty(globalThis, 'window', {
            configurable: true,
            value: { electron: { saveStemArtifact: mocks.saveStemArtifact, listStemArtifacts: mocks.listStemArtifacts } },
        });
        mocks.listStemArtifacts.mockResolvedValue({});
        mocks.getLocalPlaylists.mockResolvedValue([
            { id: 'p1', name: 'Night drive', songIds: ['s1', 'missing', 's2'] },
        ]);
        mocks.getLocalSong.mockImplementation(async (id: string) => (
            id === 'missing' ? null : { id, title: `Song ${id}`, fileName: `${id}.mp3` }
        ));
        mocks.getLocalSongs.mockResolvedValue([
            { id: 's1', title: 'Song s1', fileName: 's1.mp3' },
            { id: 's2', title: 'Song s2', fileName: 's2.mp3' },
        ]);
        mocks.readTrackBytes.mockResolvedValue({ bytes: new Uint8Array([1, 2]), source: 'original' });
        mocks.decodeTrackAtRate.mockResolvedValue(audioBuffer([0.5, 0.25], [0.4, 0.2]));
        mocks.runStemPass.mockImplementation(fillVocals);
        mocks.modelsPresent.mockReturnValue({ htdemucs_gpu: true });
        mocks.gpuStemsUsable.mockReturnValue(true);
        mocks.saveStemArtifact.mockResolvedValue({ path: 'D:/artifacts/instrumental.wav' });
    });

    afterEach(() => {
        Object.defineProperty(globalThis, 'window', { configurable: true, value: originalWindow });
        resetStemBatch();
    });

    it('subtracts the separated vocals per channel and clips to Int16', () => {
        const out = stereoInstrumental(
            Float32Array.from([0.5, -1.2, 0.25]),
            Float32Array.from([0.4, 0.1, 0.2]),
            Float32Array.from([0.1, -0.2, 0.25]),
            Float32Array.from([0.05, 0.3, 0.2]),
        );
        expect(Array.from(out)).toEqual([
            Math.round(0.4 * 32767), Math.round(0.35 * 32767),
            -32767, Math.round(-0.2 * 32767),
            0, 0,
        ]);
    });

    it('keeps the requested share of the vocals and clamps 100% to the highest offered share', () => {
        const half = stereoInstrumental(
            Float32Array.from([0.5]),
            Float32Array.from([0.4]),
            Float32Array.from([0.2]),
            Float32Array.from([0.1]),
            50,
        );
        expect(Array.from(half)).toEqual([Math.round(0.4 * 32767), Math.round(0.35 * 32767)]);
        const full = stereoInstrumental(
            Float32Array.from([0.5]),
            Float32Array.from([0.4]),
            Float32Array.from([0.2]),
            Float32Array.from([0.1]),
            100,
        );
        expect(Array.from(full)).toEqual([Math.round(0.45 * 32767), Math.round(0.375 * 32767)]);
    });

    it('skips songs that already have any accompaniment file, and allows regenerating one row', async () => {
        mocks.listStemArtifacts.mockResolvedValue({
            s1: [
                { path: 'D:/old-25.wav', name: 'Song s1 - instrumental (vocals 25%).wav', bytes: 10 },
                { path: 'D:/old-50.wav', name: 'Song s1 - instrumental (vocals 50%).wav', bytes: 10 },
            ],
        });

        await startStemBatch('p1', 50);

        let state = getStemBatchState();
        expect(mocks.listStemArtifacts).toHaveBeenCalledWith(['s1', 's2']);
        expect(state.vocalPercent).toBe(50);
        expect(state.total).toBe(2);
        expect(state.completed).toBe(2);
        expect(state.rows.map(row => row.outcome)).toEqual(['existing', 'skipped', 'done']);
        expect(state.rows[0].outputPath).toBe('D:/old-25.wav');
        expect(mocks.runStemPass).toHaveBeenCalledTimes(1);
        expect(mocks.saveStemArtifact).toHaveBeenCalledTimes(1);
        expect(String(mocks.saveStemArtifact.mock.calls[0][1])).toBe('Song s2 - instrumental.wav');
        expect(mocks.saveStemArtifact.mock.calls[0][2]).toBe('s2');

        await regenerateStemBatchSong('s1');
        state = getStemBatchState();
        expect(mocks.runStemPass).toHaveBeenCalledTimes(2);
        expect(mocks.saveStemArtifact).toHaveBeenCalledTimes(2);
        expect(String(mocks.saveStemArtifact.mock.calls[1][1])).toBe('Song s1 - instrumental.wav');
        expect(state.rows[0].outcome).toBe('done');
        expect(state.rows[0].outputPath).toBe('D:/artifacts/instrumental.wav');
    });

    it('previews an existing canonical file without starting separation', async () => {
        mocks.listStemArtifacts.mockResolvedValue({
            s1: [{ path: 'D:/done.wav', name: 'Song s1 - instrumental.wav', bytes: 10 }],
        });
        await previewStemBatch('p1', 75);
        const state = getStemBatchState();
        expect(state.running).toBe(false);
        expect(state.loading).toBe(false);
        expect(state.total).toBe(2);
        expect(state.completed).toBe(1);
        expect(state.rows.map(row => row.outcome)).toEqual(['existing', 'skipped', 'pending']);
        expect(mocks.runStemPass).not.toHaveBeenCalled();
    });

    it('processes a playlist in order, skips missing songs, and records the saved output', async () => {
        const listener = vi.fn();
        const unsubscribe = subscribeStemBatch(listener);
        await startStemBatch('p1');

        const state = getStemBatchState();
        expect(mocks.getLocalPlaylists).toHaveBeenCalledTimes(1);
        expect(mocks.runStemPass).toHaveBeenCalledTimes(2);
        expect(mocks.saveStemArtifact).toHaveBeenCalledTimes(2);
        expect(state.running).toBe(false);
        expect(state.total).toBe(2);
        expect(state.completed).toBe(2);
        expect(state.rows.map(row => row.outcome)).toEqual(['done', 'skipped', 'done']);
        expect(state.rows[1].reason).toBe('missingSong');
        expect(state.rows[1].title).toBe('');
        expect(mocks.getLocalSongs).toHaveBeenCalledWith({ includeMissing: true });
        expect(state.rows[0].outputPath).toBe('D:/artifacts/instrumental.wav');
        expect(listener).toHaveBeenCalled();
        unsubscribe();
    });

    it('shows readable metadata for a missing playlist song instead of its database id', async () => {
        mocks.getLocalSongs.mockResolvedValue([
            { id: 's1', title: 'Song s1', fileName: 's1.mp3' },
            {
                id: 'missing',
                title: '红尘客栈',
                fileName: '红尘客栈.flac',
                availability: 'missing',
                importedMetadata: { title: '红尘客栈', titleSource: 'embedded', artistNames: ['周杰伦'] },
            },
            { id: 's2', title: 'Song s2', fileName: 's2.mp3' },
        ]);

        await startStemBatch('p1');

        const state = getStemBatchState();
        expect(state.rows[1]).toMatchObject({
            songId: 'missing',
            title: '红尘客栈',
            outcome: 'skipped',
            reason: 'missingSong',
        });
        expect(state.rows[0].title).toBe('Song s1');
    });

    it('cancels the rest of the playlist and leaves a running flag off', async () => {
        let release: (() => void) | undefined;
        mocks.decodeTrackAtRate.mockImplementationOnce(() => new Promise((resolve) => {
            release = () => resolve(audioBuffer([0.5, 0.25], [0.4, 0.2]));
        }));
        const run = startStemBatch('p1');
        await vi.waitFor(() => expect(mocks.decodeTrackAtRate).toHaveBeenCalled());
        cancelStemBatch();
        release?.();
        await run;

        const state = getStemBatchState();
        expect(state.running).toBe(false);
        expect(state.cancelling).toBe(false);
        expect(mocks.runStemPass).not.toHaveBeenCalled();
        expect(state.rows.map(row => row.outcome)).toEqual(['cancelled', 'skipped', 'cancelled']);
    });

    it('records a skip when the stem model cannot run and marks remaining songs when separation fails', async () => {
        mocks.modelsPresent.mockReturnValue({ htdemucs_gpu: false });
        await startStemBatch('p1');
        expect(getStemBatchState().error).toBe('unavailable');
        expect(getStemBatchState().rows.filter(row => row.reason === 'noSeparation')).toHaveLength(2);

        resetStemBatch();
        mocks.modelsPresent.mockReturnValue({ htdemucs_gpu: true });
        mocks.runStemPass.mockResolvedValue(false);
        await startStemBatch('p1');
        const state = getStemBatchState();
        expect(state.running).toBe(false);
        expect(state.rows.every(row => row.outcome === 'skipped' || row.outcome === 'done')).toBe(true);
        expect(state.rows.filter(row => row.reason === 'noSeparation')).toHaveLength(2);
    });

    it('ignores a second start while the first is still loading playlists', async () => {
        let release: (() => void) | undefined;
        mocks.getLocalPlaylists.mockImplementationOnce(() => new Promise((resolve) => {
            release = () => resolve([{ id: 'p1', name: 'Night drive', songIds: ['s1'] }]);
        }));
        const first = startStemBatch('p1');
        const second = startStemBatch('p1');
        expect(mocks.getLocalPlaylists).toHaveBeenCalledTimes(1);
        release?.();
        await Promise.all([first, second]);

        expect(mocks.runStemPass).toHaveBeenCalledTimes(1);
        expect(getStemBatchState().rows.map(row => row.outcome)).toEqual(['done']);
    });

    it('keeps the previous batch records when the next batch cannot read playlists', async () => {
        await startStemBatch('p1');
        const before = getStemBatchState().rows;
        const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
        mocks.getLocalPlaylists.mockRejectedValueOnce(new Error('db busy'));
        await startStemBatch('p1');
        warn.mockRestore();

        const state = getStemBatchState();
        expect(state.running).toBe(false);
        expect(state.error).toBe('loadPlaylists');
        expect(state.rows).toEqual(before);
    });
});
