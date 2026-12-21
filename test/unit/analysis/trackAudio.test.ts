import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { SongResult } from '@/types';

// test/unit/analysis/trackAudio.test.ts
// The one "where are this track's bytes" ladder every analyser reads through. Never an online
// track's download; a library server's http (Navidrome) is read, and checked to be audio.

const { getCachedSongAudioBlob } = vi.hoisted(() => ({ getCachedSongAudioBlob: vi.fn() }));
vi.mock('@/services/onlineMusic/resourceCache', () => ({ getCachedSongAudioBlob }));

const { readLocalTrackBytes, registerLocalTrackFileReader, decodeAtRate, decodeStereoAtRate } = await import('@/services/analysis/trackAudio');

const online = { id: 'o', sourceRef: { kind: 'local', mediaId: 'o' } } as unknown as SongResult;
const local = { id: 'l', isLocal: true, localRef: { songId: 'l' }, sourceRef: { kind: 'local', songId: 'l' } } as unknown as SongResult;
const bytes = (n: number) => new ArrayBuffer(n);
const navidrome = { id: 'n', sourceRef: { kind: 'navidrome', songId: 'n' } } as unknown as SongResult;
const audioResponse = (size: number, type = 'audio/mpeg', ok = true) => {
    const blob = new Blob([new Uint8Array(size)], { type });
    return {
        ok,
        status: ok ? 200 : 401,
        headers: { get: (name: string) => (name === 'content-type' ? type : null) },
        blob: async () => blob,
        arrayBuffer: async () => blob.arrayBuffer(),
    };
};

describe('readLocalTrackBytes', () => {
    beforeEach(() => {
        getCachedSongAudioBlob.mockReset().mockResolvedValue(null);
        registerLocalTrackFileReader(null);
        vi.unstubAllGlobals();
    });

    it('reads the representation it is handed, and does not fall through when that fails', async () => {
        vi.stubGlobal('fetch', vi.fn(async () => ({ ok: false, status: 404 })));
        getCachedSongAudioBlob.mockResolvedValue(new Blob([new Uint8Array(3)]));
        const found = await readLocalTrackBytes(online, {
            representation: { url: 'blob:rep' } as never,
        });
        expect(found).toEqual({ skipped: 'the playback representation could not be read' });
        expect(getCachedSongAudioBlob).not.toHaveBeenCalled();
    });

    it('reads a local track with no URL through the registered file reader', async () => {
        const reader = vi.fn(async () => bytes(5));
        registerLocalTrackFileReader(reader);
        const found = await readLocalTrackBytes(local, { representation: null });
        expect(found && 'bytes' in found ? found.bytes.byteLength : -1).toBe(5);
        expect(reader).toHaveBeenCalledWith(local);
    });

    it('reads a blob: URL as it is, whatever its size', async () => {
        vi.stubGlobal('fetch', vi.fn(async () => audioResponse(10, '')));
        const found = await readLocalTrackBytes(local, { representation: null, audioUrl: 'blob:deck' });
        expect(found && 'bytes' in found ? found.bytes.byteLength : -1).toBe(10);
    });

    it('asks the registered file reader about local tracks only', async () => {
        const reader = vi.fn(async () => bytes(5));
        registerLocalTrackFileReader(reader);
        expect(await readLocalTrackBytes(navidrome, { representation: null })).toBeNull();
        expect(reader).not.toHaveBeenCalled();
    });

    it('prefers a caller\'s own reader, whatever the source', async () => {
        const own = vi.fn(async () => bytes(3));
        const found = await readLocalTrackBytes(online, { representation: null, readLocalFile: own });
        expect(found && 'bytes' in found ? found.bytes.byteLength : -1).toBe(3);
    });
});

describe('decoding at an analysis rate', () => {
    const makeContextClass = (decoded: unknown) => {
        const calls: Array<[number, number, number]> = [];
        class FakeContext {
            constructor(channels: number, length: number, sampleRate: number) {
                calls.push([channels, length, sampleRate]);
            }
            decodeAudioData = vi.fn(async () => decoded);
        }
        return { FakeContext, calls };
    };

    beforeEach(() => {
        vi.unstubAllGlobals();
    });

    it('decodeAtRate decodes into a one-channel context at the requested rate', async () => {
        const decoded = { numberOfChannels: 1 };
        const { FakeContext, calls } = makeContextClass(decoded);
        vi.stubGlobal('window', { OfflineAudioContext: FakeContext });
        const result = await decodeAtRate(bytes(4), 22050);
        expect(result).toBe(decoded);
        expect(calls).toEqual([[1, 1, 22050]]);
    });

    it('decodeStereoAtRate asks for a two-channel context so stereo survives', async () => {
        const decoded = { numberOfChannels: 2 };
        const { FakeContext, calls } = makeContextClass(decoded);
        vi.stubGlobal('window', { OfflineAudioContext: FakeContext });
        const result = await decodeStereoAtRate(bytes(4), 22050);
        expect(result).toBe(decoded);
        expect(calls).toEqual([[2, 1, 22050]]);
    });

    it('returns null and warns when the decoder rejects', async () => {
        const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
        class RejectingContext {
            decodeAudioData = vi.fn(async () => {
                throw new Error('unsupported codec');
            });
        }
        vi.stubGlobal('window', { OfflineAudioContext: RejectingContext });
        expect(await decodeStereoAtRate(bytes(4), 22050)).toBeNull();
        expect(warn).toHaveBeenCalledWith('[Analysis] could not decode a track', expect.any(Error));
        warn.mockRestore();
    });

    it('returns null without a browser window', async () => {
        vi.stubGlobal('window', undefined);
        expect(await decodeAtRate(bytes(4), 22050)).toBeNull();
        expect(await decodeStereoAtRate(bytes(4), 22050)).toBeNull();
    });
});
