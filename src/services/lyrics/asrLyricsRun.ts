import type { LyricData, SongResult } from '../../types';
import { getLocalSong } from '../db';
import { canRunDrumStem } from '../analysis/drumHits';
import { alignLyricLines, lyricsAlignModels } from '../analysis/lyricsAlign';
import { lyricsTranscribeModels, transcribeLyricAudio, type TranscribeKind } from '../analysis/lyricsTranscribe';
import { claimStemTrack, releaseTrackStems } from '../analysis/trackStemRun';
import { VOCAL_TRACK_STEM_TASK } from '../analysis/vocalTrackStem';
import { getPlaybackAnalysisTarget } from '../playbackRecovery/representationRegistry';
import { isLocalPlaybackSong } from '../../utils/appPlaybackGuards';
import { resolveLocalSongLyrics } from '../../utils/lyrics/localSongLyrics';
import { asrDraftChars, asrDraftLyrics } from '../../utils/lyrics/asrLyrics';
import { buildFoliaLyricDocument, serializeFoliaLyricDocument } from '../../utils/lyrics/foliaLyricDocument';
import {
    MIN_SONG_COVERAGE,
    alignLanguageFor,
    alignRequestLines,
    applyAlignedWordTiming,
} from '../../utils/lyrics/wordTiming';
import { generatedLyricsFileName, saveGeneratedLyrics } from './generatedLyrics';
import { resampleToModelRate, separateVocalSamples } from './vocalSamples';

// src/services/lyrics/asrLyricsRun.ts
// 听写（M3-23）的整条流水线：这首歌的人声整轨（htdemucs vocals）→ 16 kHz 单声道 → 分析进程里的
// 听写器（electron/analysis/transcribe.cjs，SenseVoice 或 Qwen3-ASR）→ 按窗口切成歌词行并给粗时间
// → 若这首歌的语言有对齐器，再把粗时间细化到字（失败就保留草稿）→ 序列化成 `.fia`（source:'asr'）
// → 存进曲库（localLyricsContent，origin='upload'）。
//
// 与逐字歌词（wordTimingRun.ts）的关系：那条线需要「已经有歌词」，只补时间；这条线是「还没有歌词」，
// 从零生成行文本。两条都复用同一份人声输入（vocalSamples.ts）与同一个存储通道（generatedLyrics.ts）。
//
// 三条硬规则：
//   - 永不覆盖：库里已经有歌词（本地或内嵌）就直接拒（failure 'has-lyrics'），不静默替换；
//   - 时间诚实：草稿的 isWordByWord 是空的，只有全行对齐成功才会被标成逐字；
//   - 失败不写：库里原来没有歌词就仍然没有，播放不受影响；UI 拿 failure 码自己出文案。

export type AsrLyricsPhase = 'separating' | 'transcribing' | 'refining' | 'writing';

export interface AsrLyricsProgress {
    phase: AsrLyricsPhase;
    /** separating: finished stem segments; the rest: absent. */
    done?: number;
    count?: number;
}

export type AsrLyricsFailure =
    | 'not-local'
    | 'has-lyrics'
    | 'model-missing'
    | 'vocals-unavailable'
    | 'vocals-failed'
    | 'cancelled'
    | 'transcribe-declined'
    | 'no-speech'
    | 'write-failed';

export type AsrLyricsResult =
    | {
        ok: true;
        fia: string;
        kind: Exclude<TranscribeKind, 'auto'>;
        lines: number;
        chars: number;
        /** True when the aligner turned the rough times into per-character ones. */
        refined: boolean;
    }
    | { ok: false; failure: AsrLyricsFailure; detail?: string };

export interface AsrLyricsOptions {
    /** 'auto' (default) lets the worker pick SenseVoice when installed, Qwen3-ASR otherwise. */
    kind?: TranscribeKind;
    onProgress?: (progress: AsrLyricsProgress) => void;
    /**
     * Runs even when the library already has lyrics. Only the lyrics workspace asks for this: it
     * keeps the result as a draft next to the old words, and nothing reaches the library until the
     * user accepts. The panel's own dictation row keeps the safe default.
     */
    ignoreExistingLyrics?: boolean;
}

// 一次只跑一单：人声分离独占 GPU stem 通道（claimant 'asrLyrics'），UI 也只有一个按钮。
// 批量生成逐首串行调用；取消就是让 stem 运行发现 claimant 走了，它会自己停下来。
let cancelActive: (() => void) | null = null;

/** Asks the running draft to stop; it resolves with failure 'cancelled' without writing. */
export const cancelAsrLyricsGeneration = (): void => {
    cancelActive?.();
};

const modelInstalled = (models: { sensevoice: boolean; qwen3_asr: boolean }, kind: TranscribeKind): boolean => {
    if (kind === 'sensevoice') return models.sensevoice;
    if (kind === 'qwen3-asr') return models.qwen3_asr;
    return models.sensevoice || models.qwen3_asr;
};

/** Whether any transcriber is installed: the panel disables its button on this. */
export const asrLyricsAvailable = async (): Promise<boolean> => {
    const models = await lyricsTranscribeModels();
    return models.sensevoice || models.qwen3_asr;
};

/** Runs the pipeline against vocals we already have, so the aligner can refine the drafted lines. */
const refineWithAligner = async (
    lyrics: LyricData,
    samples: Float32Array,
    hint: string,
    onProgress: (progress: AsrLyricsProgress) => void,
): Promise<LyricData | null> => {
    const language = alignLanguageFor(lyrics.lines, hint);
    const models = await lyricsAlignModels();
    const present = language === 'zh' ? models.align_zh : models.align_en;
    if (!present) return null;
    onProgress({ phase: 'refining' });
    const answer = await alignLyricLines(language, samples, alignRequestLines(lyrics));
    if ('declined' in answer) return null;
    const applied = applyAlignedWordTiming(lyrics, answer.aligned);
    if (applied.totalLines === 0) return null;
    if (applied.alignedLines / applied.totalLines < MIN_SONG_COVERAGE) return null;
    return applied.lyrics;
};

/**
 * Runs the whole pipeline for one local song. Writes nothing: the `.fia` text comes back in the
 * result, and `saveAsrLyrics` is what puts it into the library. Callers localize `failure`.
 */
export const generateAsrLyrics = async (
    song: SongResult,
    options: AsrLyricsOptions = {},
): Promise<AsrLyricsResult> => {
    const onProgress = options.onProgress ?? (() => {});
    const kind = options.kind ?? 'auto';
    if (!isLocalPlaybackSong(song)) return { ok: false, failure: 'not-local' };

    const localSong = await getLocalSong(song.localRef.songId);
    if (!localSong) return { ok: false, failure: 'not-local' };
    if (options.ignoreExistingLyrics !== true) {
        const existingLocal = await resolveLocalSongLyrics(localSong, 'local');
        const existingEmbedded = existingLocal.lyrics ? null : await resolveLocalSongLyrics(localSong, 'embedded');
        if ((existingLocal.lyrics?.lines.length ?? 0) > 0 || (existingEmbedded?.lyrics?.lines.length ?? 0) > 0) {
            return { ok: false, failure: 'has-lyrics' };
        }
    }

    const models = await lyricsTranscribeModels();
    if (!modelInstalled(models, kind)) return { ok: false, failure: 'model-missing', detail: kind };
    if (!canRunDrumStem()) return { ok: false, failure: 'vocals-unavailable' };

    const { key, representation } = getPlaybackAnalysisTarget(song);
    let cancelled = false;
    // 经函数读一次：TS 会按初值把 cancelled 收窄成恒假，函数返回值不参与收窄。
    const isCancelled = () => cancelled;
    cancelActive = () => {
        cancelled = true;
        claimStemTrack('asrLyrics', null);
    };
    claimStemTrack('asrLyrics', key);
    try {
        const vocals = await separateVocalSamples(song, key, representation, 'asrLyrics', (done, count) => {
            onProgress({ phase: 'separating', done, count });
        });
        if (isCancelled()) return { ok: false, failure: 'cancelled' };
        if (!vocals) return { ok: false, failure: 'vocals-failed' };

        onProgress({ phase: 'transcribing' });
        const samples = await resampleToModelRate(vocals);
        const answer = await transcribeLyricAudio(kind, samples);
        if ('declined' in answer) return { ok: false, failure: 'transcribe-declined', detail: answer.declined };

        const drafted = asrDraftLyrics(answer.chunks);
        if (drafted.lines.length === 0) return { ok: false, failure: 'no-speech' };

        const refined = await refineWithAligner(
            drafted,
            samples,
            `${song.name} ${song.artists.map(artist => artist.name).join(' ')}`,
            onProgress,
        );
        const lyrics = refined ?? drafted;

        onProgress({ phase: 'writing' });
        const document = buildFoliaLyricDocument(lyrics, {
            song: {
                key,
                title: song.name,
                artist: song.artists.map(artist => artist.name).join(' / '),
                album: song.album.name,
                durationMs: song.durationMs,
            },
            source: 'asr',
        });
        return {
            ok: true,
            fia: serializeFoliaLyricDocument(document),
            kind: answer.kind,
            lines: lyrics.lines.length,
            chars: asrDraftChars(lyrics.lines),
            refined: refined !== null,
        };
    } finally {
        cancelActive = null;
        claimStemTrack('asrLyrics', null);
        releaseTrackStems(key, VOCAL_TRACK_STEM_TASK);
    }
};

/** The file name the generated document would have if it were exported: the panel hands it to the player. */
export const asrLyricsFileName = generatedLyricsFileName;

/**
 * Stores the generated `.fia` text on the song's library record (localLyricsContent), which is the
 * only lyric store Folia owns. Returns false when the song is not local (nothing to write into).
 */
export const saveAsrLyrics = (song: SongResult, fia: string): Promise<boolean> => saveGeneratedLyrics(song, fia);
