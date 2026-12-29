import type { LocalLyricsPriority, LocalSong } from '../../types';
import { getPlaybackSongKey } from '../../utils/appPlaybackGuards';
import { resolveLocalSongLyrics } from '../../utils/lyrics/localSongLyrics';
import { isPureMusicLyricText } from '../../utils/lyrics/pureMusic';
import { judgeLyricsForExport } from '../../utils/lyrics/exportableLyrics';
import { migrateLyricDataRenderHints } from '../../utils/lyrics/renderHints';
import { getLocalSongs } from '../db';
import { buildUnifiedLocalSong, getLocalSongId } from '../playbackAdapters';
import {
    throwIfAborted,
    type ExportableLyric,
    type LyricCollectionResult,
    type LyricExportRunContext,
} from './types';

// src/services/lyricExport/collectLocalLyrics.ts
// Gathers the lyrics that only live inside the audio file's own tags, named after the audio files.
//
// 2026-11-21：不再有「在线」这一路歌词，数据库里的正文只来自同名外挂与内嵌标签。外挂文件本来就
// 躺在磁盘上，导出一份只会和它打架；内嵌标签里的歌词别处看不见，写成 .lrc 才是有用的产物。所以
// 只有解析结果为「内嵌标签」的歌进入导出，其余一律不出现在结果里，也不算跳过。来源的挑选交给
// resolveLocalSongLyrics，与播放时看到的是同一份。

/** The audio file's library-relative path without its extension: where its sidecar would live. */
export const getLocalLyricExportPath = (localSong: LocalSong): string => (
    localSong.filePath.replace(/\.[^./]+$/, '')
);

/** Instrumental, decided the way a local song's own match decided it: a recorded verdict is trusted as-is, otherwise the lyric text is read. */
export const isMatchedPureMusic = (localSong: LocalSong, text: string) => (
    typeof localSong.matchedIsPureMusic === 'boolean' ? localSong.matchedIsPureMusic : isPureMusicLyricText(text)
);

type LocalCollected =
    | { kind: 'entry'; entry: ExportableLyric }
    | { kind: 'skip'; skip: LyricCollectionResult['skipped'][number] };

const collectOne = async (localSong: LocalSong, priority: LocalLyricsPriority): Promise<LocalCollected | null> => {
    // 这一路只导「内嵌标签」：侧车文件本来就在磁盘上，导出只会和它打架。既然目标是标签那一份，
    // 就显式钉到 embedded 再解析，不让「来源顺序 / 旧优先档」把它换成库里的外挂正文。
    if (!localSong.hasEmbeddedLyrics && !localSong.embeddedLyricsContent) return null;
    const resolved = await resolveLocalSongLyrics({ ...localSong, lyricsSource: 'embedded' }, priority);
    // 侧车文件已经在磁盘上；没有正文的也导不出来。只有内嵌标签这一路值得写文件。
    if (resolved.source !== 'embedded') return null;

    const unified = buildUnifiedLocalSong({ localSong, matchedSong: null, coverUrl: null, preferOnlineMetadata: false });
    const songKey = getPlaybackSongKey(unified);
    const label = localSong.title || localSong.fileName;
    const lyrics = resolved.lyrics ? migrateLyricDataRenderHints(resolved.lyrics).value : null;

    if (!lyrics) {
        return { kind: 'skip', skip: { songKey, label, reason: 'noLyrics' } };
    }
    const verdict = judgeLyricsForExport(lyrics, text => isMatchedPureMusic(localSong, text));
    if (verdict !== 'export') {
        return { kind: 'skip', skip: { songKey, label, reason: verdict } };
    }

    const artist = unified.artists?.map(entry => entry.name).filter(Boolean).join(', ');
    return {
        kind: 'entry',
        entry: {
            songKey,
            lyrics,
            source: 'embedded',
            song: {
                key: songKey,
                title: unified.name || undefined,
                artist: artist || undefined,
                album: unified.album?.name || undefined,
                durationMs: localSong.duration,
            },
            offsetKey: getLocalSongId(localSong),
            localSongId: localSong.id,
            localPath: getLocalLyricExportPath(localSong),
        },
    };
};

export const collectLocalLyrics = async (
    priority: LocalLyricsPriority,
    { signal, onProgress }: LyricExportRunContext = {},
): Promise<LyricCollectionResult> => {
    const songs = await getLocalSongs();
    throwIfAborted(signal);

    const result: LyricCollectionResult = { entries: [], skipped: [] };
    let index = 0;
    for (const song of songs) {
        throwIfAborted(signal);
        const item = await collectOne(song, priority);
        if (item?.kind === 'entry') result.entries.push(item.entry);
        else if (item?.kind === 'skip') result.skipped.push(item.skip);
        index += 1;
        onProgress?.({ phase: 'collect', done: index, total: songs.length });
    }
    return result;
};
