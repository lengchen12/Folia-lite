import { isLocalPlaybackSong } from '../../utils/appPlaybackGuards';
import { buildFoliaLyricDocument, serializeFoliaLyricDocument } from '../../utils/lyrics/foliaLyricDocument';
import { resolveExplicitFileTimedLyricFormat } from '../../utils/lyrics/formatDetection';
import { joinStampedLyricLines } from '../../utils/lyrics/lyricLineStamps';
import { LyricParserFactory } from '../../utils/lyrics/LyricParserFactory';
import { untimedLyricDataFromText } from '../../utils/lyrics/untimedLyricText';
import type { LyricData, SongResult } from '../../types';
import { saveLyricsDraft } from './lyricsDraft';
import type { LyricsDraft } from './lyricsDraftModel';

// src/services/lyrics/lyricsImport.ts
// 工作台里的「导入歌词文件」：和播放面板那个对话框读的是同一批解析器，但结果落草稿，
// 不直接写曲库——用户要先在工作台里对照、对时间轴、确认，再由「接受」写库。
// 只有纯文本（`.txt` / 无可识别时间轴的内容）走「无时间轴」分支：那也是有效输入，
// 时间轴交给本地的行级对齐去算。

export type LyricImportFailure = 'not-local' | 'empty' | 'unreadable';

export type LyricImportResult =
    | { ok: true; draft: LyricsDraft; lines: number; timed: boolean; text: string }
    | { ok: false; failure: LyricImportFailure };

export type LyricImportInput = {
    content: string;
    fileName?: string;
};

/** Timestamps on any line make the import "timed"; otherwise the timing step will supply them. */
const hasTiming = (lyrics: LyricData): boolean => (
    lyrics.lines.some(line => line.startTime > 0 || line.endTime > 0 || line.words.some(word => word.startTime > 0))
);

/** Last resort for plain text: one line per line, no timing at all. Shared with the library reader. */
const untimedFromText = untimedLyricDataFromText;

/**
 * Parses a chosen lyric file and stores it as an import draft.
 * The parser is the same one the library uses at read time, so `.fia` documents pass straight
 * through and `.lrc` / enhanced LRC / VTT / TTML / QRC / YRC / KRC are read by their real parsers.
 */
export const importLyricsFileIntoDraft = async (
    song: SongResult,
    input: LyricImportInput,
): Promise<LyricImportResult> => {
    if (!isLocalPlaybackSong(song)) return { ok: false, failure: 'not-local' };

    const content = input.content.replace(/^\uFEFF/, '');
    if (!content.trim()) return { ok: false, failure: 'empty' };

    let parsed: LyricData | null;
    try {
        parsed = await LyricParserFactory.parse({
            type: 'local',
            lrcContent: content,
            formatHint: resolveExplicitFileTimedLyricFormat(input.fileName),
        });
    } catch (error) {
        console.warn('[LyricsImport] the parser could not read the file', error);
        parsed = null;
    }

    const timed = Boolean(parsed && parsed.lines.length > 0 && hasTiming(parsed));
    const lyrics = timed ? parsed as LyricData : untimedFromText(parsed?.lines.map(line => line.fullText).join('\n') || content);
    const lines = lyrics.lines.filter(line => line.fullText.trim().length > 0);
    if (lines.length === 0) return { ok: false, failure: 'unreadable' };

    const fia = serializeFoliaLyricDocument(buildFoliaLyricDocument({ ...lyrics, lines }, {
        song: { title: song.name },
        source: 'local',
    }));
    const saved = await saveLyricsDraft({
        songId: song.localRef.songId,
        kind: 'import',
        fia,
        lines: lines.length,
        chars: lines.reduce((total, line) => total + line.fullText.length, 0),
        refined: false,
    });
    if (!saved) return { ok: false, failure: 'unreadable' };
    return {
        ok: true,
        draft: saved,
        lines: lines.length,
        timed,
        // 右栏文本框和左栏「现有来源」用同一套行首时间戳：带时间轴的 LRC 要让用户看见
        // 导入的时间戳，否则「载入外部 .lrc」看起来像把时间轴丢了。无时间轴就退回纯文本。
        text: joinStampedLyricLines(
            lines.map(line => ({ startTime: line.startTime, text: line.fullText })),
            timed,
        ),
    };
};
