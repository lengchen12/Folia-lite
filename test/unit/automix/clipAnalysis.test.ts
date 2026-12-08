import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { SongResult } from '@/types';

// test/unit/automix/clipAnalysis.test.ts
// What automix measures from a song's audio is kept per song, and read before anything is measured
// again: the profile (tempo, beat grid, loudness, how the song starts and ends) is stored, the
// separated windows are held for the session. Measured from a preview clip, either stood in for the
// song after the account could play the whole of it. So nothing is measured or kept from a URL marked
// as a preview, or from a file proven shorter than the song (wholeSongCheck.ts), and a stored profile
// of such a file is not used. A file whose length cannot be told is taken for the song, as always.
//
// Only the outermost things are stand-ins: the database, the media cache, fetch, the element that
// reads a file's header and the decoder. "Measured" below is the decoder being asked.

const { stored, saveToCache, saveAudioBlob, saveSongAudioLevel, previews, cache, audioListeners, getCachedSongAudioBlob, keepProviderSongAudio, ownCache } = vi.hoisted(() => ({
    stored: new Map<string, unknown>(),
    saveToCache: vi.fn(),
    saveAudioBlob: vi.fn(),
    saveSongAudioLevel: vi.fn(),
    previews: new Set<string>(),
    cache: { copy: null as Blob | null },
    audioListeners: new Set<(cacheKey: string, keptUrl?: string) => void>(),
    getCachedSongAudioBlob: vi.fn(),
    keepProviderSongAudio: vi.fn(async (..._args: unknown[]) => true),
    // Songs whose provider keeps its audio in a cache of its own, by id.
    ownCache: new Set<string>(),
}));

vi.mock('@/services/db', () => ({
    getFromCache: vi.fn(async (key: string) => stored.get(key) ?? null),
    saveToCache: (...args: unknown[]) => saveToCache(...args),
}));
vi.mock('@/services/audioCache', () => ({
    saveAudioBlob: (...args: unknown[]) => saveAudioBlob(...args),
    notifyAudioCached: vi.fn(),
    onAudioCached: (listener: (cacheKey: string, keptUrl?: string) => void) => {
        audioListeners.add(listener);
        return () => audioListeners.delete(listener);
    },
}));
vi.mock('@/services/onlineMusic/resourceCache', () => ({
    getCachedSongAudioBlob: (...args: unknown[]) => getCachedSongAudioBlob(...args),
    hasCachedSongAudio: vi.fn(async () => cache.copy !== null),
    saveSongAudioLevel: (...args: unknown[]) => saveSongAudioLevel(...args),
}));
vi.mock('@/services/onlineMusic/omni', () => ({
    omni: { levelOfAudioSource: () => 'high', isPreviewAudioSource: (url: string) => previews.has(url) },
}));
vi.mock('@/services/onlineMusic/providerRegistry', () => ({
    keepsOwnSongAudio: (song: SongResult) => ownCache.has(String(song.id)),
    hasProviderKeptSongAudio: vi.fn(async () => false),
    keepProviderSongAudio: (...args: unknown[]) => keepProviderSongAudio(...args),
}));
vi.mock('@/services/analysis/beatThis', () => ({ canRunBeatThis: () => false, analyseBeatGrid: vi.fn() }));
vi.mock('@/services/automix/analysisOffThread', () => ({ analyseTrackOffThread: vi.fn(), melSpectrogramOffThread: vi.fn() }));

const { clearTrackProfileRuntime, ensureTrackProfile, setAnalysisScope } = await import('@/services/automix/profileService');
await import('@/services/automix/stems');
const { refreshModelAvailability } = await import('@/services/analysis/modelAvailability');
await import('@/services/automix/trackProfile');
const { peekTrackBytes, resetTrackBytesForTests } = await import('@/services/analysis/trackBytes');
const { getPlaybackAnalysisKey } = await import('@/services/playbackRecovery/representationRegistry');

const songOf = (id: string) => ({
    id, name: `Song ${id}`, artists: [], album: { id: '', name: '' }, durationMs: 200_000,
    sourceRef: { kind: 'local', mediaId: id },
}) as unknown as SongResult;

// The file's header says it plays for `playLength` seconds.
let playLength = 200;
class HeaderReader {
    preload = '';
    duration = NaN;
    onloadedmetadata: (() => void) | null = null;
    onerror: (() => void) | null = null;
    set src(_url: string) {
        queueMicrotask(() => { this.duration = playLength; this.onloadedmetadata?.(); });
    }
    removeAttribute() { }
    load() { }
}
// The decoder: asked means measured. It has nothing to decode with here, which ends the analysis
// after the step under test.
const decode = vi.fn(async (_bytes: ArrayBuffer): Promise<AudioBuffer> => { throw new Error('no decoder here'); });
class OfflineContext {
    decodeAudioData(bytes: ArrayBuffer) { return decode(bytes); }
}

beforeEach(async () => {
    vi.clearAllMocks();
    clearTrackProfileRuntime();
    stored.clear();
    previews.clear();
    cache.copy = null;
    ownCache.clear();
    getCachedSongAudioBlob.mockImplementation(async () => cache.copy);
    keepProviderSongAudio.mockResolvedValue(true);
    playLength = 200;
    vi.stubGlobal('window', {
        OfflineAudioContext: OfflineContext,
        electron: { separateStems: vi.fn(), getAutomixModelsPresent: vi.fn(async () => ({ beat_this: false, htdemucs: true })) },
    });
    await refreshModelAvailability();
    vi.stubGlobal('Audio', HeaderReader);
    // Big enough for the media cache to write it.
    vi.stubGlobal('fetch', vi.fn(async () => ({ ok: true, blob: async () => new Blob([new Uint8Array(32 * 1024)]) })));
    vi.spyOn(URL, 'createObjectURL').mockReturnValue('blob:read');
    vi.spyOn(URL, 'revokeObjectURL').mockImplementation(() => { });
    vi.spyOn(console, 'log').mockImplementation(() => { });
    vi.spyOn(console, 'warn').mockImplementation(() => { });
});

describe('the automix profile', () => {
    const analyse = async (song: SongResult, audioUrl: string | null) => {
        setAnalysisScope([song]);
        await ensureTrackProfile({ song, wantGrid: false, audioUrl, enableMediaCache: true });
    };

    it('neither downloads nor measures a URL marked as a preview clip', async () => {
        previews.add('https://cdn.test/trial.mp3');

        await analyse(songOf('2'), 'https://cdn.test/trial.mp3');

        expect(fetch).not.toHaveBeenCalled();
        expect(decode).not.toHaveBeenCalled();
        expect(saveAudioBlob).not.toHaveBeenCalled();
    });

    it('neither stores nor measures a file from a URL that plays for 30 seconds of the song', async () => {
        playLength = 30;

        await analyse(songOf('3'), 'https://cdn.test/short.mp3');

        expect(saveAudioBlob).not.toHaveBeenCalled();
        expect(saveSongAudioLevel).not.toHaveBeenCalled();
        expect(decode).not.toHaveBeenCalled();
    });

    // Kept by a version that measured clips. A whole-file profile names the length of the file.
    // A skip is not remembered as a profile, so the song is asked again on every prefetch pass (one
    // per song start). The file found not to be the song is not read again for it.
    // A song measured earlier is not read again, but its provider is still asked to keep its file.
    // A head-only profile is completed from what the deck heard when the track played out. A deck
    // that played a clip heard how the clip ends.
});

// From the PR #750 review (I6): what the profile hands the shared bytes (analysis/trackBytes.ts), and
// that a head-only read is decoded on its own.
describe('the automix profile and the shared bytes', () => {
    beforeEach(() => resetTrackBytesForTests());

    it('still checks a file its provider keeps before handing it over: a clip is not', async () => {
        const song = songOf('b4');
        ownCache.add('b4');
        playLength = 30;
        setAnalysisScope([song]);
        await ensureTrackProfile({ song, wantGrid: false, audioUrl: 'https://cdn.test/kept.mp3', enableMediaCache: true });
        await new Promise(resolve => setTimeout(resolve, 0));
        expect(peekTrackBytes(getPlaybackAnalysisKey(song))).toBeNull();
    });

    it('hands over nothing for a song dropped while it was read', async () => {
        const song = songOf('b2');
        setAnalysisScope([song]);
        vi.mocked(fetch).mockImplementationOnce(async () => {
            setAnalysisScope([]);
            return { ok: true, blob: async () => new Blob([new Uint8Array(32 * 1024)]) } as unknown as Response;
        });
        await ensureTrackProfile({ song, wantGrid: false, audioUrl: 'https://cdn.test/whole.mp3', enableMediaCache: true });
        await new Promise(resolve => setTimeout(resolve, 0));
        expect(peekTrackBytes(getPlaybackAnalysisKey(song))).toBeNull();
        expect(decode).not.toHaveBeenCalled();
    });

});
