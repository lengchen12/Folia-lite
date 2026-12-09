import type { LocalSong } from '../../types';
import { getLocalSong, saveLocalSong } from '../db';
import { LyricParserFactory } from '../../utils/lyrics/LyricParserFactory';
import { deriveLyricsProvenance, granularityOfLyrics, type LyricsGranularity, type LyricsProvenance } from '../../utils/lyrics/lyricsStatus';

// src/services/lyrics/sidecarIngest.ts
// 「用外挂歌词覆盖库里那一份」的唯一实现：单曲（工作台第一步）与批量（元数据工作台）都走这里。
//
// 三条口径：
//   1. 只读外挂，不写用户的文件（AGENTS 第 5 条）；写的是 `local_music` 的播放槽位。
//   2. 库里的逐字稿是用户的工作产物：外挂是行级、而库里是逐字时，这是**降级**，默认不做。
//   3. 写入时把「粒度 + 来源」一起记下来（`localLyricsGranularity` / `localLyricsProvenance`），
//      来源是 external——即使它走的是 upload 槽位（upload 表示「应用写进来的」，不是「谁产出的」）。

export type SidecarIngestVerdict = 'safe' | 'downgrade' | 'same' | 'no-sidecar';

export interface LyricsFacts {
    granularity: LyricsGranularity | null;
    provenance: LyricsProvenance | null;
    lines: number;
}

export const NO_LYRICS_FACTS: LyricsFacts = { granularity: null, provenance: null, lines: 0 };

export interface SidecarSyncRow {
    songId: string;
    title: string;
    artist: string;
    library: LyricsFacts;
    sidecar: LyricsFacts;
    verdict: SidecarIngestVerdict;
}

const hasText = (value: string | undefined): value is string => Boolean(value && value.trim());

const parseLibrary = async (song: LocalSong) => {
    if (!hasText(song.localLyricsContent)) return null;
    return LyricParserFactory.parse({
        type: 'local',
        lrcContent: song.localLyricsContent,
        tLrcContent: song.localTranslationLyricsContent,
        formatHint: song.localLyricsFormat,
    });
};

const parseSidecar = async (song: LocalSong) => {
    if (!hasText(song.localSidecarLyricsContent)) return null;
    return LyricParserFactory.parse({
        type: 'local',
        lrcContent: song.localSidecarLyricsContent,
        formatHint: song.localSidecarLyricsFormat,
    });
};

export const describeLibraryCopy = async (song: LocalSong): Promise<LyricsFacts> => {
    // 写库时已经记过粒度就直接用，别为了画一个角标把 1,000 首歌重解析一遍。
    const stored = song.localLyricsGranularity ?? null;
    const lyrics = await parseLibrary(song);
    return {
        granularity: stored ?? granularityOfLyrics(lyrics),
        provenance: deriveLyricsProvenance(song),
        lines: lyrics?.lines.length ?? 0,
    };
};

export const describeSidecarCopy = async (song: LocalSong): Promise<LyricsFacts> => {
    const lyrics = await parseSidecar(song);
    return {
        granularity: granularityOfLyrics(lyrics),
        provenance: 'external',
        lines: lyrics?.lines.length ?? 0,
    };
};

/**
 * 分类只有四种，批量面板就是照着这个顺序列：
 *   no-sidecar 旁边没有外挂文件，无从更新；
 *   safe       外挂是逐字 / 库里还没有 / 同粒度想换一份文本——直接可用；
 *   downgrade  外挂是行级而库里是逐字——会丢逐字时间，默认不勾；
 *   same       两边都是行级、内容一致（或都读不出来）——没有做的必要。
 */
export const classifySidecarIngest = (library: LyricsFacts, sidecar: LyricsFacts): SidecarIngestVerdict => {
    if (sidecar.granularity === null) return 'no-sidecar';
    if (library.granularity === null) return 'safe';
    if (sidecar.granularity === 'word' && library.granularity === 'line') return 'safe';
    if (sidecar.granularity === 'line' && library.granularity === 'word') return 'downgrade';
    return 'same';
};

export const applySidecarToLibraryRecord = (
    song: LocalSong,
    sidecar: Pick<LocalSong, 'localSidecarLyricsContent' | 'localSidecarLyricsFormat'>,
    facts: LyricsFacts,
): LocalSong => ({
    ...song,
    hasLocalLyrics: true,
    localLyricsContent: sidecar.localSidecarLyricsContent,
    // 外挂是 .lrc 这类行级文本，没有「显式时间格式」可记；`localLyricsFormat` 只留给 vtt/ttml 这些。
    localLyricsFormat: undefined,
    localLyricsOrigin: 'upload',
    localLyricsIngestedAt: Date.now(),
    localLyricsGranularity: facts.granularity ?? undefined,
    localLyricsProvenance: 'external',
    lyricsSource: 'local',
    hasManualLyricSelection: true,
    // The old translation was paired with the old lines; keeping it would hang it on a new text.
    // Losing it is the cheaper mistake: a translation that does not match is worse than none.
    hasLocalTranslationLyrics: false,
    localTranslationLyricsContent: undefined,
    localTranslationLyricsOrigin: undefined,
});

export interface SidecarIngestResult {
    ok: boolean;
    reason?: 'no-song' | 'no-sidecar' | 'failed';
    verdict?: SidecarIngestVerdict;
    library?: LyricsFacts;
    sidecar?: LyricsFacts;
}

/** 单曲：把旁边的外挂文件写进播放槽位。调用方负责先确认（尤其是 downgrade）。 */
export const ingestSidecarLyrics = async (songId: string): Promise<SidecarIngestResult> => {
    const song = await getLocalSong(songId);
    if (!song) return { ok: false, reason: 'no-song' };
    if (!hasText(song.localSidecarLyricsContent)) return { ok: false, reason: 'no-sidecar' };
    try {
        const facts = await describeSidecarCopy(song);
        const library = await describeLibraryCopy(song);
        await saveLocalSong(applySidecarToLibraryRecord(song, song, facts));
        return { ok: true, verdict: classifySidecarIngest(library, facts), library, sidecar: facts };
    } catch (error) {
        console.warn('[Lyrics] could not take the sidecar copy into the library', error);
        return { ok: false, reason: 'failed' };
    }
};

export interface SidecarScanResult {
    rows: SidecarSyncRow[];
    noSidecar: number;
    total: number;
}

/**
 * 批量：只扫「有外挂镜像」的歌（镜像由扫描写入，不需要再读盘）。
 * `onProgress` 每处理一首回调一次，给面板画进度用。
 */
export const scanSidecarSync = async (
    songs: readonly LocalSong[],
    onProgress?: (done: number, total: number) => void,
): Promise<SidecarScanResult> => {
    const withSidecar = songs.filter(song => hasText(song.localSidecarLyricsContent));
    const rows: SidecarSyncRow[] = [];
    for (let index = 0; index < withSidecar.length; index += 1) {
        const song = withSidecar[index];
        try {
            const library = await describeLibraryCopy(song);
            const sidecar = await describeSidecarCopy(song);
            const verdict = classifySidecarIngest(library, sidecar);
            if (verdict !== 'no-sidecar') {
                rows.push({
                    songId: song.id,
                    title: song.title,
                    // 旧库行可能没有 importedMetadata，保留运行期容错。
                    // eslint-disable-next-line @typescript-eslint/no-unnecessary-condition -- 旧库行可能没有 importedMetadata，保留运行期容错
                    artist: song.importedMetadata?.artistNames?.join(' / ') ?? '',
                    library,
                    sidecar,
                    verdict,
                });
            }
        } catch (error) {
            console.warn('[Lyrics] could not compare the sidecar copy for', song.id, error);
        }
        onProgress?.(index + 1, withSidecar.length);
    }
    return { rows, noSidecar: songs.length - withSidecar.length, total: songs.length };
};

/** 批量写入：只接受调用方挑出来的行（面板默认只勾 safe）。 */
export const applySidecarSyncRows = async (
    songIds: readonly string[],
): Promise<{ written: number; failed: number }> => {
    let written = 0;
    let failed = 0;
    for (const songId of songIds) {
        const result = await ingestSidecarLyrics(songId);
        if (result.ok) written += 1;
        else failed += 1;
    }
    return { written, failed };
};
