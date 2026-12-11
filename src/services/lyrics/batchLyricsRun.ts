import type { LyricData, LocalSong, SongResult } from '../../types';
import { getLocalSong, getLocalSongs } from '../db';
import { getLocalPlaylists } from '../localPlaylistService';
import { buildUnifiedLocalSong } from '../playbackAdapters';
import { cancelWordTimingGeneration, generateWordTimingLyrics } from './wordTimingRun';
import { saveGeneratedLyrics } from './generatedLyrics';
import { deleteLyricsDraft, getLyricsDraft } from './lyricsDraft';
import { translateLyricsDraft } from './lyricsTranslate';
import { resolveLocalSongLyrics } from '../../utils/lyrics/localSongLyrics';
import {
    buildFoliaLyricDocument,
    parseFoliaLyricDocument,
    serializeFoliaLyricDocument,
} from '../../utils/lyrics/foliaLyricDocument';
import { isMostlyChinese } from '../../utils/lyrics/lyricsLanguage';
import { isSingableLine, looksInstrumentalLyrics } from '../../utils/lyrics/wordTiming';
import { matchedInstrumentalGenre } from '../instrumentalGenres';
import { useLyricSettingsStore } from '../../stores/useLyricSettingsStore';

// src/services/lyrics/batchLyricsRun.ts
// 「批量跑歌词」：一个歌单从第一首跑到最后一首，每首都是 找现有歌词 → 生成逐字稿 →（可选）翻译 → 写库。
//
// 三条原则，写在这里免得以后被改回去：
// 1. 不联网。文本只从这首歌自己的库里找（内嵌、外挂、已入库的那一份），找不到就跳过——
//    批量是无人值守的，一个网络失败会让整晚的排队卡在第一首。
// 2. 幂等。已经写过的歌（库里的歌词带「机器批量生成」标记，或已经是逐字稿）直接跳过，
//    而不是重跑一遍再覆盖：重跑会消耗几十分钟的人声分离与对齐算力，也会盖掉用户手改的结果。
// 3. 不碰用户的草稿。翻译需要一份草稿才能复用 `translateLyricsDraft`，这里用一次性的内存草稿，
//    写库后删掉；如果这首歌本来就有草稿（用户改到一半），就跳过翻译、只写逐字稿。
//
// 「机器批量生成」标记是开头一行普通歌词行，同时充当幂等判据。它是给人看的，不是给播放器看的：
// 播放时它会像一句歌词一样出现，用户一眼就知道这份时间轴是机器批量产出的。

/** First line of every batch-produced lyric; also the idempotency marker. */
export const BATCH_MARKER_TEXT = '机器批量生成';

const MARKER_END_SECONDS = 0.5;

export type BatchLyricsPhase = 'scanning' | 'separating' | 'aligning' | 'translating' | 'writing';

export type BatchLyricsProgress = {
    songName: string;
    index: number;
    total: number;
    phase: BatchLyricsPhase;
    written: number;
    skipped: number;
    failed: number;
    /** 当前这首自己的进度，0..1；总进度由调用方按 index/total 算。 */
    songProgress: number;
};

export type BatchLyricsFailure = 'playlist-missing' | 'playlist-empty' | 'cancelled';

/** 一首歌的结局。跳过与失败要分开：跳过是「这首本来就没什么可做」，失败是「本来能做但没做成」。 */
export type BatchLyricsOutcome = 'written' | 'skipped' | 'failed';

/** 为什么跳过 / 为什么失败；直接复用逐字生成那边的失败枚举，外加批量自己的。 */
export type BatchLyricsReason =
    | 'already-produced'
    | 'instrumental-genre'
    | 'instrumental-lyrics'
    | 'unsupported-language'
    | 'no-lyrics'
    | 'no-lines'
    | 'not-local'
    | 'model-missing'
    | 'vocals-unavailable'
    | 'vocals-failed'
    | 'align-declined'
    | 'coverage-low'
    | 'write-failed'
    | 'unreadable'
    | 'cancelled';

export type BatchLyricsEntry = {
    songId: string;
    title: string;
    outcome: BatchLyricsOutcome;
    reason: BatchLyricsReason | null;
};

export type BatchLyricsOptions = {
    playlistId: string;
    /** 只有打开时才翻译；中文歌永远不翻（会把中文改坏）。 */
    /** 旧版批量翻译的开关。批量翻译整条链已移除，字段留着只为不让老调用点炸（现在恒 false）。 */
    translateNonChinese?: boolean;
    /**
     * 听写窗口，逐首透传给 `generateWordTimingLyrics`。批量默认 `standard`：`fine` 是听写 ×5，
     * 一张 20 首的歌单从约一小时变成五小时，而 P0 复核显示收益只在部分歌上。
     */
    transcript?: 'standard' | 'fine';
    onProgress?: (progress: BatchLyricsProgress) => void;
};

export type BatchLyricsResult =
    | { ok: true; written: number; skipped: number; failed: number }
    | { ok: false; failure: BatchLyricsFailure };

let stopRequested = false;
// 经函数读一次：TS 会按赋值把 stopRequested 收窄成恒假字面量，函数返回值不参与收窄。
const isStopRequested = () => stopRequested;
/** 面板关掉时如果这一轮还在跑，就等它收尾再清日志（见 resetBatchLyricsState）。 */
let clearWhenIdle = false;

/**
 * 运行状态放在模块里，不放在组件里：批量是挂着去做别的事的任务，用户会切到别的分区看歌词、
 * 甚至随手关掉工作台。进度必须活到那一首跑完，切回来还能接着看。
 */
export type BatchLyricsState = {
    running: boolean;
    progress: BatchLyricsProgress | null;
    failure: BatchLyricsFailure | null;
    summary: { written: number; skipped: number; failed: number } | null;
    /** 每一首的结局与理由，跑完 UI 才能回答「跳过和失败的都是哪些」。 */
    entries: BatchLyricsEntry[];
    /** 这一轮一共要跑几首；没选歌单前是 0。 */
    total: number;
};

const IDLE_STATE: BatchLyricsState = {
    running: false,
    progress: null,
    failure: null,
    summary: null,
    entries: [],
    total: 0,
};

let state: BatchLyricsState = IDLE_STATE;
const listeners = new Set<() => void>();

const publish = (patch: Partial<BatchLyricsState>): void => {
    state = { ...state, ...patch };
    for (const listener of listeners) listener();
};

/** 当前快照；`useSyncExternalStore` 需要它每次变化都换一个新对象。 */
export const getBatchLyricsState = (): BatchLyricsState => state;

/** 订阅状态变化；返回取消订阅。 */
export const subscribeBatchLyrics = (listener: () => void): (() => void) => {
    listeners.add(listener);
    return () => { listeners.delete(listener); };
};

/** 停止：当前这首会被取消，已经写完的不回滚（每首写完即落库）。 */
export const cancelBatchLyricsRun = (): void => {
    stopRequested = true;
    cancelWordTimingGeneration();
};

/** 面板关掉/切走分区时调用：清掉这一轮日志，下次进来从空白开始。 */
export const resetBatchLyricsState = (): void => {
    // 正在跑的时候不硬清：界面清了、任务还在写库，会变成「看不见的活」。
    // 记一个标记，等这一轮收尾后再清。
    if (state.running) {
        clearWhenIdle = true;
        return;
    }
    publish({ ...IDLE_STATE });
};

/** 又切回批量分区：刚才离开时挂的「收尾后再清」作废，用户正在看这轮日志。 */
export const keepBatchLyricsState = (): void => {
    clearWhenIdle = false;
};

/** 幂等判据：库里已经是批量产物，或者已经是逐字稿。 */
const alreadyProduced = async (songId: string): Promise<boolean> => {
    const localSong = await getLocalSong(songId);
    if (!localSong || localSong.localLyricsOrigin !== 'upload' || !localSong.localLyricsContent) return false;
    const resolved = await resolveLocalSongLyrics(localSong, 'local');
    if (!resolved.lyrics) return false;
    if (resolved.lyrics.lines.some(line => line.fullText.trim() === BATCH_MARKER_TEXT)) return true;
    return Boolean(resolved.lyrics.isWordByWord);
};

/**
 * 预扫描：真正花算力之前，先回答「这首到底要不要跑」。
 * 判据与逐字生成保持一致（同样的歌词来源顺序、同样的可唱行判定），
 * 这样扫描说「没有可唱行」之后，生成阶段就不会再花一次分离人声的钱。
 */
const preScanSkipReason = async (localSong: LocalSong): Promise<BatchLyricsReason | null> => {
    // A track whose genre reads 「Soundtrack / OST」 is instrumental by the user's own list: the
    // 「找歌词」 button already refuses it, so the batch must not spend a vocal separation on it either.
    if (matchedInstrumentalGenre(localSong.genres, useLyricSettingsStore.getState().instrumentalGenres)) {
        return 'instrumental-genre';
    }
    if (await alreadyProduced(localSong.id)) return 'already-produced';
    const local = await resolveLocalSongLyrics(localSong, 'local');
    const embedded = local.lyrics ? null : await resolveLocalSongLyrics(localSong, 'embedded');
    const lyrics = local.lyrics ?? embedded?.lyrics ?? null;
    if (!lyrics || lyrics.lines.length === 0) return 'no-lyrics';
    if (looksInstrumentalLyrics(lyrics.lines.map(line => line.fullText))) return 'instrumental-lyrics';
    return lyrics.lines.some(line => isSingableLine(line.fullText)) ? null : 'no-lines';
};

/** 在歌词开头插一行「机器批量生成」。它只占开头半秒，不参与演唱。 */
const withMarker = (lyrics: LyricData): LyricData => {
    const lines = lyrics.lines.filter(line => line.fullText.trim() !== BATCH_MARKER_TEXT);
    const firstStart = lines[0]?.startTime ?? 0;
    const markerEnd = Math.min(MARKER_END_SECONDS, Math.max(0.2, firstStart));
    return {
        ...lyrics,
        lines: [
            {
                fullText: BATCH_MARKER_TEXT,
                startTime: 0,
                endTime: markerEnd,
                words: [{ text: BATCH_MARKER_TEXT, startTime: 0, endTime: markerEnd }],
            },
            ...lines,
        ],
    };
};

/**
 * 按需翻译。失败一律当成「不翻」：逐字稿本身是这批任务的主产品，缺一行译文不该让它整首丢掉。
 */
const translateForBatch = async (
    songId: string,
    fia: string,
    alignedLines: number,
    chars: number,
): Promise<string> => {
    const lyrics = parseFoliaLyricDocument(fia);
    if (!lyrics) return fia;
    const texts = lyrics.lines.map(line => line.fullText).filter(text => text.trim().length > 0);
    if (texts.length < 2 || isMostlyChinese(texts)) return fia;
    // 用户手上有草稿：翻译会覆盖它，宁可这首先不翻。
    if (await getLyricsDraft(songId)) return fia;
    try {
        const draft = {
            songId,
            kind: 'wordTiming' as const,
            fia,
            lines: alignedLines,
            chars,
            refined: true,
            createdAt: Date.now(),
        };
        const result = await translateLyricsDraft(draft, '中文');
        return result.ok ? result.draft.fia : fia;
    } finally {
        await deleteLyricsDraft(songId);
    }
};

/**
 * Runs one playlist end to end. Resumable by construction: everything already produced is skipped,
 * so an interrupted run is restarted by pressing the button again.
 */
export const runBatchLyrics = async (options: BatchLyricsOptions): Promise<BatchLyricsResult> => {
    stopRequested = false;
    clearWhenIdle = false;
    publish({ ...IDLE_STATE, running: true });
    const playlists = await getLocalPlaylists();
    const playlist = playlists.find(item => item.id === options.playlistId);
    if (!playlist) {
        publish({ running: false, failure: 'playlist-missing' });
        return { ok: false, failure: 'playlist-missing' };
    }

    const songs = await getLocalSongs();
    const byId = new Map(songs.map(song => [song.id, song] as const));
    const ordered = playlist.songIds
        .map(songId => byId.get(songId))
        .filter((song): song is LocalSong => Boolean(song));
    if (ordered.length === 0) {
        publish({ running: false, failure: 'playlist-empty' });
        return { ok: false, failure: 'playlist-empty' };
    }

    let written = 0;
    let skipped = 0;
    let failed = 0;
    const total = ordered.length;
    const entries: BatchLyricsEntry[] = [];
    publish({ total });
    const emit = (songName: string, index: number, phase: BatchLyricsPhase, songProgress: number) => {
        const progress: BatchLyricsProgress = { songName, index, total, phase, written, skipped, failed, songProgress };
        publish({ progress });
        options.onProgress?.(progress);
    };
    const note = (entry: BatchLyricsEntry) => {
        entries.push(entry);
        publish({ entries: [...entries] });
    };

    // 收尾：面板如果在跑的过程中被关掉，日志留到这一轮结束再清（见 resetBatchLyricsState）。
    const settle = (): void => {
        if (!clearWhenIdle) return;
        clearWhenIdle = false;
        publish({ ...IDLE_STATE });
    };
    const cancelRun = (): BatchLyricsResult => {
        publish({ running: false, failure: 'cancelled' });
        settle();
        return { ok: false, failure: 'cancelled' };
    };

    // 阶段一：先扫描。把「本来就不用跑」的歌一次挑出来，先报「跳过 x 首」。
    // 用户不必等半首的人声分离跑完，才知道这首歌根本没有歌词。
    const pending: LocalSong[] = [];
    for (let index = 0; index < ordered.length; index += 1) {
        if (isStopRequested()) return cancelRun();
        const localSong = ordered[index];
        emit(localSong.title, index, 'scanning', 0);
        const reason = await preScanSkipReason(localSong);
        if (!reason) {
            pending.push(localSong);
            continue;
        }
        skipped += 1;
        note({ songId: localSong.id, title: localSong.title, outcome: 'skipped', reason });
    }
    if (isStopRequested()) return cancelRun();

    // 阶段二：只处理扫描后仍然需要的歌；上面排掉的不会再进这里。
    for (let index = 0; index < pending.length; index += 1) {
        if (isStopRequested()) return cancelRun();
        const localSong = pending[index];
        const songName = localSong.title;
        const song: SongResult = buildUnifiedLocalSong({
            localSong,
            matchedSong: null,
            coverUrl: null,
            preferOnlineMetadata: false,
        });

        // 扫描之后到现在可能有人手工写过这首：幂等判据再确认一次。
        if (await alreadyProduced(localSong.id)) {
            skipped += 1;
            note({ songId: localSong.id, title: songName, outcome: 'skipped', reason: 'already-produced' });
            emit(songName, index, 'writing', 1);
            continue;
        }

        emit(songName, index, 'separating', 0.02);
        const generated = await generateWordTimingLyrics(song, {
            transcript: options.transcript,
            onProgress: progress => {
                if (progress.phase === 'separating') {
                    const share = progress.count && progress.count > 0 ? (progress.done ?? 0) / progress.count : 0;
                    emit(songName, index, 'separating', 0.02 + 0.7 * Math.min(1, Math.max(0, share)));
                    return;
                }
                emit(songName, index, progress.phase === 'aligning' ? 'aligning' : 'writing', progress.phase === 'aligning' ? 0.74 : 0.97);
            },
        });
        if (isStopRequested() || (!generated.ok && generated.failure === 'cancelled')) return cancelRun();
        if (!generated.ok) {
            // 「这首歌本来就没有合适的歌词」是跳过，不是失败：批量队列不该因此变红。语言不支持、
            // 只有一句「纯音乐，请欣赏」的占位歌词同样属于「这首不该跑」，不是代码出错。
            const outcome: BatchLyricsOutcome = generated.failure === 'no-lyrics'
                || generated.failure === 'no-lines'
                || generated.failure === 'unsupported-language'
                || generated.failure === 'instrumental-lyrics'
                ? 'skipped'
                : 'failed';
            if (outcome === 'skipped') skipped += 1;
            else failed += 1;
            note({ songId: localSong.id, title: songName, outcome, reason: generated.failure });
            emit(songName, index, 'writing', 1);
            continue;
        }

        let fia = generated.fia;
        if (options.translateNonChinese) {
            emit(songName, index, 'translating', 0.95);
            fia = await translateForBatch(localSong.id, fia, generated.alignedLines, generated.fia.length);
        }

        emit(songName, index, 'writing', 0.98);
        const lyrics = parseFoliaLyricDocument(fia);
        if (!lyrics) {
            failed += 1;
            note({ songId: localSong.id, title: songName, outcome: 'failed', reason: 'unreadable' });
            emit(songName, index, 'writing', 1);
            continue;
        }
        const marked = serializeFoliaLyricDocument(buildFoliaLyricDocument(withMarker(lyrics), {
            song: {
                title: song.name,
                artist: song.artists.map(artist => artist.name).join(' / '),
                album: song.album.name,
                durationMs: song.durationMs,
            },
            source: 'local',
        }));
        if (await saveGeneratedLyrics(song, marked)) {
            written += 1;
            note({ songId: localSong.id, title: songName, outcome: 'written', reason: null });
        } else {
            failed += 1;
            note({ songId: localSong.id, title: songName, outcome: 'failed', reason: 'write-failed' });
        }
        emit(songName, index, 'writing', 1);
    }

    // 跑完不清 entries（跳过与失败的清单要留到面板关掉），但要清掉「当前进度」：
    // 否则顶部会永远停在最后一首的《歌名》，看起来像还在跑。
    publish({ running: false, progress: null, summary: { written, skipped, failed } });
    settle();
    return { ok: true, written, skipped, failed };
};
