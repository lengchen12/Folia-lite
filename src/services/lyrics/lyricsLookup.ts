import { parseLookupResponse } from '../../../shared/lyricsTextPrompt.mjs';
import {
    isLyricLookupAvailable,
    isMissingAiApiKeyError,
    lookupSongLyrics,
    type LyricLookupMeta,
} from '../aiText';
import { getLocalSong } from '../db';
import { buildFoliaLyricDocument, serializeFoliaLyricDocument } from '../../utils/lyrics/foliaLyricDocument';
import { saveLyricsDraft } from './lyricsDraft';
import type { LyricsDraft } from './lyricsDraftModel';
import { isLocalPlaybackSong } from '../../utils/appPlaybackGuards';
import { instrumentalGenreOfSong } from '../instrumentalGenres';
import { useLyricSettingsStore } from '../../stores/useLyricSettingsStore';
import type { Line, LyricData, SongResult } from '../../types';

// src/services/lyrics/lyricsLookup.ts
// 「这首歌的歌词不对 / 没有，让模型把正确文本给我」：只取文本，不带时间轴。
// 时间轴永远由本地对齐器算（D6 硬约束），所以这里拿到的东西一律先落草稿，
// 等用户核对文本、再走「时间轴」这一步。
//
// 模型可能记错歌、记成翻唱版、或者干脆编造，因此信任判断全部交给
// shared/lyricsTextPrompt.parseLookupResponse：行数必须落在「时长 ÷ 2–6 秒」的合理区间，
// 否则当作没找到——错歌词比没歌词更糟。

export type LyricLookupFailure =
  | 'unavailable'
  | 'not-local'
  | 'no-title'
  | 'not-found'
  | 'unusable'
  | 'api-key-missing'
  | 'ai-failed'
  | 'write-failed'
  /** 流派命中设置里的「纯音乐」名单：不去问模型，也不浪费一次请求。 */
  | 'instrumental-genre';

export type LyricLookupResult =
  | { ok: true; lines: string[]; confidence: 'high' | 'low'; notes: string | null }
  | { ok: false; failure: LyricLookupFailure; detail?: string };

type LookupRequest = (meta: LyricLookupMeta) => Promise<unknown>;

export type LookupLyricsOptions = {
    /** Injected in tests; production passes through to the IPC bridge. */
    request?: LookupRequest;
    /** 纯音乐流派名单；不传就取设置里那一份。测试用它把判断钉在固定名单上。 */
    instrumentalGenres?: readonly string[];
};

const messageOf = (error: unknown): string => {
    // 提示文案只收字符串：Error 取 message，别的一律空串，避免把对象拼成 [object Object]。
    if (error instanceof Error) return error.message;
    return typeof error === 'string' ? error : '';
};

type LocalSongRecord = {
    title?: unknown;
    importedMetadata?: { title?: unknown; artistNames?: unknown };
    /** 扫描时从标签里读到的流派；老记录没有这一项。 */
    genres?: unknown;
};

/**
 * Title/artist/duration for the model. The library's imported metadata is preferred over
 * `song.name`, because a file named "track01" is not a title anyone can look up.
 */
const metaForSong = async (
    song: SongResult,
): Promise<LyricLookupMeta & { displayTitle: string | null; genres: string[] | null }> => {
    const localSongId = isLocalPlaybackSong(song) ? song.localRef.songId : null;
    const local = localSongId ? await getLocalSong(localSongId) : null;
    const record = local as unknown as LocalSongRecord | null;
    const importedTitle = typeof record?.title === 'string' ? record.title : undefined;
    const imported = record?.importedMetadata;
    const metadataTitle = typeof imported?.title === 'string' ? imported.title : undefined;
    const metadataArtist = Array.isArray(imported?.artistNames) && typeof imported.artistNames[0] === 'string'
        ? imported.artistNames[0]
        : null;
    const genres = Array.isArray(record?.genres)
        ? record.genres.filter((genre): genre is string => typeof genre === 'string' && genre.trim() !== '')
        : null;
    const title = importedTitle || metadataTitle || song.name || null;
    return {
        title,
        artist: metadataArtist,
        durationMs: typeof song.durationMs === 'number' && song.durationMs > 0 ? song.durationMs : null,
        displayTitle: title,
        genres,
    };
};

/**
 * Asks the model for this song's lyric text and decides whether the answer is trustworthy.
 * Writes nothing; `saveLookupDraft` stores it once the user has looked at it.
 */
export const lookupLyricsForSong = async (
    song: SongResult,
    options: LookupLyricsOptions = {},
): Promise<LyricLookupResult> => {
    const request = options.request ?? lookupSongLyrics;
    if (!options.request && !isLyricLookupAvailable()) {
        return { ok: false, failure: 'unavailable' };
    }
    if (!isLocalPlaybackSong(song)) {
        return { ok: false, failure: 'not-local' };
    }

    const meta = await metaForSong(song);
    if (!meta.title) {
        return { ok: false, failure: 'no-title' };
    }
    // 流派先说：Soundtrack 这类标签下的曲子本来就没有词，问模型只会拿回一段编出来的文本。
    const markers = options.instrumentalGenres ?? useLyricSettingsStore.getState().instrumentalGenres;
    const instrumentalGenre = instrumentalGenreOfSong({ genres: meta.genres ?? undefined }, markers);
    if (instrumentalGenre) {
        return { ok: false, failure: 'instrumental-genre', detail: instrumentalGenre };
    }

    let raw: unknown;
    try {
        raw = await request({ title: meta.title, artist: meta.artist, durationMs: meta.durationMs });
    } catch (error) {
        if (isMissingAiApiKeyError(error)) {
            return { ok: false, failure: 'api-key-missing' };
        }
        return { ok: false, failure: 'ai-failed', detail: messageOf(error) };
    }

    const parsed = parseLookupResponse(raw, { durationMs: meta.durationMs });
    if (!parsed.ok) return { ok: false, failure: parsed.failure };
    return { ok: true, lines: parsed.lines, confidence: parsed.confidence, notes: parsed.notes };
};

/** A lyric document with text but no timing yet: the timing step is what puts times on it. */
const untimedLyricData = (lines: readonly string[]): LyricData => ({
    lines: lines.map((text): Line => ({
        fullText: text,
        startTime: 0,
        endTime: 0,
        words: [{ text, startTime: 0, endTime: 0 }],
    })),
    isWordByWord: false,
});

/**
 * Stores text with no timing as a draft, so the user can edit it next to the old lyrics before
 * anything touches the library. Kind `asr` means "machine-provided text" (the content section
 * labels it 「机器识别」); `import` means the words came from a file. Either way it is only a draft.
 */
export const saveTextDraft = async (
    song: SongResult,
    lines: readonly string[],
    kind: 'asr' | 'import' = 'asr',
): Promise<LyricsDraft | null> => {
    const songId = isLocalPlaybackSong(song) ? song.localRef.songId : null;
    if (!songId) return null;
    const cleaned = lines.map((line) => line.trim()).filter((line) => line.length > 0);
    if (cleaned.length === 0) return null;
    const fia = serializeFoliaLyricDocument(buildFoliaLyricDocument(untimedLyricData(cleaned), {
        song: { title: song.name },
        source: 'local',
    }));
    const chars = cleaned.reduce((total, line) => total + line.length, 0);
    return saveLyricsDraft({
        songId,
        kind,
        fia,
        lines: cleaned.length,
        chars,
        refined: false,
    });
};

/** Same thing, kept for the lookup call sites that predate the generic writer. */
export const saveLookupDraft = (song: SongResult, lines: readonly string[]): Promise<LyricsDraft | null> =>
    saveTextDraft(song, lines, 'asr');
