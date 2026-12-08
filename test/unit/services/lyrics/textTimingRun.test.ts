import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { SongResult } from '@/types';
import {
    alignTextToAudio,
    type TextTimingProgress,
} from '@/services/lyrics/textTimingRun';
import { resampleToModelRate, separateVocalSamples } from '@/services/lyrics/vocalSamples';
import { alignLyricLines, lyricsAlignModels } from '@/services/analysis/lyricsAlign';
import { canRunDrumStem } from '@/services/analysis/drumHits';
import { releaseTrackStems } from '@/services/analysis/trackStemRun';
import { getPlaybackAnalysisTarget } from '@/services/playbackRecovery/representationRegistry';

// The pipeline is mocked at its two expensive edges (stem separation and the model IPC); everything
// between them — request windows, failure mapping, coverage and gap filling — runs for real.

vi.mock('@/services/lyrics/vocalSamples', () => ({
    resampleToModelRate: vi.fn(),
    separateVocalSamples: vi.fn(),
}));

vi.mock('@/services/analysis/lyricsAlign', () => ({
    alignLyricLines: vi.fn(),
    lyricsAlignModels: vi.fn(),
}));

vi.mock('@/services/analysis/drumHits', () => ({
    canRunDrumStem: vi.fn(),
}));

vi.mock('@/services/analysis/trackStemRun', () => ({
    claimStemTrack: vi.fn(),
    releaseTrackStems: vi.fn(),
}));

vi.mock('@/services/analysis/vocalTrackStem', () => ({
    VOCAL_TRACK_STEM_TASK: 'vocal track',
}));

vi.mock('@/services/playbackRecovery/representationRegistry', () => ({
    getPlaybackAnalysisTarget: vi.fn(),
}));

const { asrWindowsFor } = vi.hoisted(() => ({ asrWindowsFor: vi.fn() }));
vi.mock('@/services/lyrics/asrLineWindows', () => ({
    asrWindowsFor,
    asrLineRequests: (windows: ReadonlyArray<{ text: string; start: number; end: number }>) => windows,
    ASR_WINDOW_PAD: 0.45,
}));

const baseSong = {
    id: 'song-1',
    name: 'Test Song',
    artists: [{ name: 'Artist' }],
    album: { name: 'Album' },
    durationMs: 120_000,
};

const localSong = (): SongResult => ({
    ...baseSong,
    isLocal: true,
    localRef: { songId: 'local-1' },
} as unknown as SongResult);

const remoteSong = (): SongResult => ({ ...baseSong } as unknown as SongResult);

const segments = (count: number, from: number, length = 0.5) => Array.from({ length: count }, (_, index) => ({
    text: `w${index}`,
    start: from + index * length,
    end: from + (index + 1) * length,
}));

describe('alignTextToAudio', () => {
    beforeEach(() => {
        vi.clearAllMocks();
        asrWindowsFor.mockResolvedValue(null);
        vi.mocked(canRunDrumStem).mockReturnValue(true);
        vi.mocked(lyricsAlignModels).mockResolvedValue({ align_en: true, align_zh: true });
        vi.mocked(getPlaybackAnalysisTarget).mockReturnValue({ key: 'analysis-key', representation: null });
        vi.mocked(resampleToModelRate).mockResolvedValue(new Float32Array(1600));
        vi.mocked(separateVocalSamples).mockResolvedValue(new Float32Array(44100));
    });

    it('returns line timings, coverage and both progress phases', async () => {
        vi.mocked(alignLyricLines).mockResolvedValue({
            aligned: [
                { words: segments(2, 10), coverage: 0.9 },
                { words: segments(2, 20), coverage: 0.8 },
            ],
        });

        const progress: TextTimingProgress[] = [];
        const result = await alignTextToAudio(localSong(), ['Hello world', 'Second line'], {
            onProgress: update => progress.push(update),
        });

        expect(result).toEqual({
            ok: true,
            coverage: 1,
            firstLine: 0,
            lines: [
                { text: 'Hello world', startMs: 10_000, endMs: 11_000 },
                { text: 'Second line', startMs: 20_000, endMs: 21_000 },
            ],
        });
        expect(progress.some(update => update.phase === 'vocals')).toBe(true);
        expect(progress.some(update => update.phase === 'align')).toBe(true);
        expect(progress.filter(update => update.phase === 'align').at(-1)?.value).toBe(1);

        // The aligner must be asked about windows that cover the song and stay in line order.
        const requests = vi.mocked(alignLyricLines).mock.calls[0][2];
        expect(requests.map(request => request.text)).toEqual(['Hello world', 'Second line']);
        expect(requests[0].start).toBe(0);
        expect(requests[1].end).toBeCloseTo(120, 5);
        expect(requests.every(request => request.end > request.start)).toBe(true);
        expect(vi.mocked(releaseTrackStems)).toHaveBeenCalled();
    });

    it('returns no-lines for an empty or blank text array without touching the models', async () => {
        const result = await alignTextToAudio(localSong(), ['   ', '', '\t']);

        expect(result).toEqual({ ok: false, failure: 'no-lines' });
        expect(vi.mocked(separateVocalSamples)).not.toHaveBeenCalled();
        expect(vi.mocked(alignLyricLines)).not.toHaveBeenCalled();
    });

    it('returns not-local for a song that is not in the library', async () => {
        const result = await alignTextToAudio(remoteSong(), ['Hello world']);

        expect(result).toEqual({ ok: false, failure: 'not-local' });
        expect(vi.mocked(separateVocalSamples)).not.toHaveBeenCalled();
    });

    it('returns align-declined when the aligner refuses the request', async () => {
        vi.mocked(alignLyricLines).mockResolvedValue({ declined: 'model not loaded' });

        const result = await alignTextToAudio(localSong(), ['Hello world']);

        expect(result).toEqual({ ok: false, failure: 'align-declined' });
    });

    it('returns coverage-low when fewer than MIN_SONG_COVERAGE lines are placed', async () => {
        vi.mocked(alignLyricLines).mockResolvedValue({
            aligned: [
                { words: segments(2, 10), coverage: 0.9 },
                { words: [], coverage: 0, reason: 'no model word for this line' },
                { words: [], coverage: 0, reason: 'no model word for this line' },
            ],
        });

        const result = await alignTextToAudio(localSong(), ['one', 'two', 'three']);

        expect(result).toEqual({ ok: false, failure: 'coverage-low' });
    });

    it('returns cancelled when the signal aborts during the vocals run', async () => {
        const controller = new AbortController();
        vi.mocked(separateVocalSamples).mockImplementation(async () => {
            controller.abort();
            return null;
        });

        const result = await alignTextToAudio(localSong(), ['Hello world'], { signal: controller.signal });

        expect(result).toEqual({ ok: false, failure: 'cancelled' });
        expect(vi.mocked(alignLyricLines)).not.toHaveBeenCalled();
    });

    it('returns cancelled when the signal is already aborted', async () => {
        const controller = new AbortController();
        controller.abort();

        const result = await alignTextToAudio(localSong(), ['Hello world'], { signal: controller.signal });

        expect(result).toEqual({ ok: false, failure: 'cancelled' });
        expect(vi.mocked(separateVocalSamples)).not.toHaveBeenCalled();
    });

    it('fills unaligned lines from the gaps between placed neighbours', async () => {
        vi.mocked(alignLyricLines).mockResolvedValue({
            aligned: [
                { words: segments(1, 10), coverage: 0.9 },
                { words: [], coverage: 0, reason: 'no model word for this line' },
                { words: segments(1, 40), coverage: 0.9 },
            ],
        });

        const result = await alignTextToAudio(localSong(), ['one', 'two', 'three']);

        expect(result).toEqual({
            ok: true,
            coverage: 2 / 3,
            firstLine: 0,
            lines: [
                { text: 'one', startMs: 10_000, endMs: 10_500 },
                { text: 'two', startMs: 10_500, endMs: 40_000 },
                { text: 'three', startMs: 40_000, endMs: 40_500 },
            ],
        });
    });

    it('aligns only from the marked start line and reports where the suffix begins', async () => {
        // The listener said line three is where the singing starts; the two lines above it must not be
        // asked about at all, because a placement in the intro is a failure that drags the coverage down.
        vi.mocked(alignLyricLines).mockResolvedValue({
            aligned: [
                { words: segments(1, 40), coverage: 1 },
                { words: segments(1, 44), coverage: 1 },
            ],
        });

        const result = await alignTextToAudio(localSong(), ['intro a', 'intro b', 'first sung', 'second sung'], {
            anchorLineIndex: 2,
        });

        const requests = vi.mocked(alignLyricLines).mock.calls[0][2] as ReadonlyArray<{ text: string }>;
        expect(requests.map(request => request.text)).toEqual(['first sung', 'second sung']);
        expect(result.ok).toBe(true);
        if (!result.ok) return;
        expect(result.firstLine).toBe(2);
        expect(result.lines.map(line => line.text)).toEqual(['first sung', 'second sung']);
        expect(result.coverage).toBe(1);
    });

    it('keeps a fractional anchor inside the text and aligns the last line when it points past the end', async () => {
        vi.mocked(alignLyricLines).mockResolvedValue({
            aligned: [{ words: segments(1, 40), coverage: 1 }],
        });

        const result = await alignTextToAudio(localSong(), ['one', 'two'], { anchorLineIndex: 9 });

        expect(result.ok).toBe(true);
        if (!result.ok) return;
        expect(result.firstLine).toBe(1);
        expect(result.lines.map(line => line.text)).toEqual(['two']);
    });

    it('takes the line windows from the transcript instead of dividing the track', async () => {
        // The song is two minutes long but the singing only starts at 80 s: a length-based split
        // would look for line one around 0 s and never find it.
        asrWindowsFor.mockResolvedValue([
            { text: 'one', start: 80.45, end: 84.45 },
            { text: 'two', start: 84.45, end: 88.45 },
        ]);
        vi.mocked(alignLyricLines).mockResolvedValue({
            aligned: [
                { words: [{ text: 'one', start: 80.5, end: 81.2 }], coverage: 1 },
                { words: [{ text: 'two', start: 84.6, end: 85.2 }], coverage: 1 },
            ],
        });

        const result = await alignTextToAudio(localSong(), ['one', 'two']);

        const requests = vi.mocked(alignLyricLines).mock.calls[0][2] as ReadonlyArray<{ start: number }>;
        expect(requests[0].start).toBeGreaterThan(79);
        expect(result.ok).toBe(true);
        if (!result.ok) return;
        expect(result.lines[0].startMs).toBeGreaterThan(79_000);
        expect(result.coverage).toBe(1);
    });

    it('keeps the measured times when the aligner refuses most of the transcript windows', async () => {
        // The windows came from the vocals, so their times are measured. Discarding them because the
        // aligner disliked the audio would report "coverage too low" for a song that is fine.
        asrWindowsFor.mockResolvedValue([
            { text: 'one', start: 20.45, end: 23.45 },
            { text: 'two', start: 23.45, end: 26.45 },
            { text: 'three', start: 26.45, end: 29.45 },
        ]);
        vi.mocked(alignLyricLines).mockResolvedValue({
            aligned: [
                { words: [], coverage: 0, reason: 'no model word for this line' },
                { words: [], coverage: 0, reason: 'no model word for this line' },
                { words: [], coverage: 0, reason: 'no model word for this line' },
            ],
        });

        const result = await alignTextToAudio(localSong(), ['one', 'two', 'three']);

        expect(result.ok).toBe(true);
        if (!result.ok) return;
        expect(result.coverage).toBe(0);
        expect(result.lines).toEqual([
            { text: 'one', startMs: 20_000, endMs: 23_000 },
            { text: 'two', startMs: 23_000, endMs: 26_000 },
            { text: 'three', startMs: 26_000, endMs: 29_000 },
        ]);
    });
});
