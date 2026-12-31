import { getLocalSong, saveLocalSong } from '../db';
import { LOCAL_MUSIC_UPDATED_EVENT } from '../localMusicService';
import { applyUploadedLocalLyrics } from '../../utils/lyrics/localLyricsUpload';
import { deleteLyricsDraft, getLyricsDraft, saveLyricsDraft } from './lyricsDraft';
import { resolveLocalSongLyrics, resolveLocalSongLyricVariants } from '../../utils/lyrics/localSongLyrics';
import {
    applyDraftEditsPreservingWords,
    readDraftLines,
    swapTranslationLines,
    type EditableDraftLine,
} from '../../utils/lyrics/lyricsDraftEdit';
import {
    buildBilingualPairs,
    detectBilingualRepair,
    hasBilingualRepair,
    originalLineFor,
    planDraftEdits,
    type BilingualPairRow,
    type BilingualTarget,
} from './bilingualRepair';
import {
    buildFoliaLyricDocument,
    serializeFoliaLyricDocument,
} from '../../utils/lyrics/foliaLyricDocument';
import type { LyricsDraft, LyricsDraftSource } from './lyricsDraftModel';
import type { SongResult } from '../../types';
import { splitBilingualDraftWithAi, type BilingualAiSplitResult } from './lyricsBilingualSplit';

// src/services/lyrics/lyricsDraftActions.ts
// 草稿的「接受」与列表查询。D1 的两处面板行在拿到 SongResult 时直接回填；工作台只有 songId，
// 所以这里自己走「读本地记录 → 套上歌词 → 存回 → 删草稿」，与按钮那条路落点相同。

/** One workspace view's lyrics, plus where they came from: a pending draft or the library. */export type WorkspaceLyrics = {
    fia: string;
    fromDraft: boolean;
    draft: LyricsDraft | null;
};

const titleOf = (song: SongResult | undefined): { title: string; artist: string } => {
    const fallback = { title: '', artist: '' };
    if (!song) return fallback;
    const record = song as unknown as {
        title?: unknown;
        artist?: unknown;
        importedMetadata?: { title?: unknown; artistNames?: unknown };
    };
    const title = typeof record.title === 'string' && record.title.trim() ? record.title : '';
    const imported = record.importedMetadata;
    const artist = typeof record.artist === 'string' && record.artist.trim()
        ? record.artist
        : Array.isArray(imported?.artistNames) && typeof imported.artistNames[0] === 'string'
            ? imported.artistNames[0]
            : '';
    return { title, artist };
};

/** The song's current lyric lines (local first, then embedded), or null when it has none. */
export const loadCurrentLyricLines = async (songId: string): Promise<string[] | null> => {
    const local = await getLocalSong(songId);
    if (!local) return null;
    const localLyrics = await resolveLocalSongLyrics(local, 'local');
    if (localLyrics.lyrics) return localLyrics.lyrics.lines.map(line => line.fullText);
    const embedded = await resolveLocalSongLyrics(local, 'embedded');
    return embedded.lyrics ? embedded.lyrics.lines.map(line => line.fullText) : null;
};

/**
 * The song's current translation lines (translation of local lyrics first, then embedded), or null.
 * Reads the same source priority as loadCurrentLyricLines so both panes describe the same sheet.
 */
export const loadCurrentTranslationLines = async (songId: string): Promise<string[] | null> => {
    const local = await getLocalSong(songId);
    if (!local) return null;
    const text = local.localTranslationLyricsContent
        || local.embeddedTranslationLyricsContent
        || '';
    if (!text.trim()) return null;
    // 空行必须留着占位：译文是按下标对到原文行上的，这边把空行滤掉、对面没滤，整份译文就会
    // 提前一行（2026-12-11 审计 P2-4）。判空用「有没有一行有字」，不是「数组长度」。
    const lines: string[] = text
        .split(/\r?\n/)
        .map((line: string) => line.replace(/<[^>]*>|\[[^\]]*\]/g, '').trim());
    return lines.some(line => line.length > 0) ? lines : null;
};

/**
 * The song's current lyrics as a `.fia` document, so the timeline editor can move line
 * times and hand the result back as a draft. Local lyrics win over embedded lyrics.
 */
export const loadCurrentLyricsFia = async (songId: string): Promise<string | null> => {
    const local = await getLocalSong(songId);
    if (!local) return null;
    const localLyrics = await resolveLocalSongLyrics(local, 'local');
    const embedded = localLyrics.lyrics ? null : await resolveLocalSongLyrics(local, 'embedded');
    const lyrics = localLyrics.lyrics ?? embedded?.lyrics ?? null;
    if (!lyrics) return null;
    const record = local as unknown as {
        title?: unknown;
        importedMetadata?: { title?: unknown; artistNames?: unknown };
    };
    const title = typeof record.title === 'string' ? record.title : undefined;
    const imported = record.importedMetadata;
    const artist = Array.isArray(imported?.artistNames) && typeof imported.artistNames[0] === 'string'
        ? imported.artistNames[0]
        : undefined;
    return serializeFoliaLyricDocument(buildFoliaLyricDocument(lyrics, {
        song: { title: title ?? imported?.title as string | undefined, artist },
        source: localLyrics.lyrics ? 'local' : 'embedded',
    }));
};

/**
 * One explicit source a translation can read from. 'auto' keeps the historical priority.
 * 与 `LyricsDraft.source` 是同一个联合类型：草稿记住来源，页签才跟得上内容。
 */
export type LyricsTranslateSource = LyricsDraftSource;

/**
 * The `.fia` document for one explicit lyric source.
 *
 * Explicit sources go through the variants resolver, which reads the sidecar and the embedded
 * tags from disk: the library copy alone cannot tell "app" from "sidecar" after an upload, and
 * the batch must be able to translate the sidecar copy while the library keeps the uploaded one.
 */
export const loadLyricsFiaForSource = async (
    songId: string,
    source: LyricsTranslateSource,
): Promise<string | null> => {
    if (source === 'auto') return loadCurrentLyricsFia(songId);
    const local = await getLocalSong(songId);
    if (!local) return null;
    const variants = await resolveLocalSongLyricVariants(local);
    const lyrics = variants[source];
    if (!lyrics) return null;
    const named = titleOf(local as unknown as SongResult | undefined);
    return serializeFoliaLyricDocument(buildFoliaLyricDocument(lyrics, {
        song: { title: named.title || undefined, artist: named.artist || undefined },
        source: source === 'embedded' ? 'embedded' : 'local',
    }));
};

/**
 * What a workspace page should show: a pending draft wins over the library copy.
 *
 * The timeline and test pages both read through here, so "generate word timings, then look at
 * them" is one step. Reading the library copy instead made a freshly generated draft invisible:
 * the pages promised to preview the draft and quietly showed the old line-level lyrics.
 */
export const loadWorkspaceLyrics = async (songId: string): Promise<WorkspaceLyrics | null> => {
    const draft = await getLyricsDraft(songId);
    if (draft) return { fia: draft.fia, fromDraft: true, draft };
    const fia = await loadCurrentLyricsFia(songId);
    return fia ? { fia, fromDraft: false, draft: null } : null;
};

/**
 * Writes a draft into the library as the song's local lyrics and drops the draft.
 * Returns false when the song is no longer in the library (the draft is left alone).
 */
export const acceptLyricsDraft = async (draft: LyricsDraft): Promise<boolean> => {
    const local = await getLocalSong(draft.songId);
    if (!local) return false;
    // 文件名只用来让 applyUploadedLocalLyrics 认出这是 `.fia`（它按扩展名定格式）。
    const base = (local.title || draft.songId).trim().replace(/[\\/:*?"<>|]/g, '_') || 'lyrics';
    const fileName = `${base}.fia`;
    const updated = applyUploadedLocalLyrics(local, {
        content: draft.fia,
        isTranslation: false,
        fileName,
    });
    await saveLocalSong(updated);
    await deleteLyricsDraft(draft.songId);
    window.dispatchEvent(new CustomEvent(LOCAL_MUSIC_UPDATED_EVENT));
    return true;
};

/** 第 4 步写进曲库的结果：多少行、其中多少行有译文。 */
export type TranslationDraftResult = {
    lines: number;
    translated: number;
};

const lrcStamp = (ms: number): string => {
    const safe = Math.max(0, Math.round(ms));
    const minutes = Math.floor(safe / 60000);
    const seconds = Math.floor((safe % 60000) / 1000);
    const centis = Math.floor((safe % 1000) / 10);
    return `[${String(minutes).padStart(2, '0')}:${String(seconds).padStart(2, '0')}.${String(centis).padStart(2, '0')}]`;
};

/**
 * 把「一行原文 + 一行译文」摊成一份带时间戳的纯文本：只收有译文的行，时间戳对齐原文行首。
 * 形状与同名 `.tlrc` 文件被扫描时读到的内容一致（`localMusicService` 就是这么读 `.tlrc` 的），
 * 但这不是第二种歌词格式——App 内部的译文本来就只有一个去处：`.fia` 每行的 `translation`。
 */
export const buildTranslationLrc = (rows: readonly BilingualPairRow[]): string => rows
    .filter(row => row.translation.trim())
    .map(row => `${lrcStamp(row.startMs)}${row.translation.trim()}`)
    .join('\n');

/**
 * 第 4 步「写入曲库」：把草稿里的译文落到这首歌上，然后丢掉草稿。
 *
 * 走的是这个项目本来就有的两个槽位，不引入任何新的译文格式：
 * ① 原词槽位收一份 `.fia`（`applyUploadedLocalLyrics` 用 `.fia` 后缀认出格式）。译文逐行写在每一行的
 *    `translation` 字段里，播放器与第 5 步都以此为准，重新进工作台也读得回来。
 * ② 译文槽位只收内容、不收文件名：`localTranslationLyricsContent` 就是一段与 `.tlrc` 同形的纯文本，
 *    曲库拿它回答「这首歌有译文没有」，导出的 `.tlrc` 也是这段文本，没有第二种格式。
 * 两份内容来自同一份 `buildBilingualPairs`，所以第 4 步屏幕上看到的一行原文一行译文，和写进曲库的逐行一致。
 *
 * 顺带把「外语行 + 紧随其后的中文行」与「一行里外文在前中文在后」按双语修复的口径拆开：
 * 否则写进去的是一行混排、译文为空，第 4 步看着是配好的对，播放器里却是原文译文错位。
 *
 * 返回 null 表示这首歌已经不在曲库里（草稿保留，不写）。
 */
export const acceptTranslationDraft = async (
    draft: LyricsDraft,
    target: BilingualTarget,
): Promise<TranslationDraftResult | null> => {
    const local = await getLocalSong(draft.songId);
    if (!local) return null;
    const plan = detectBilingualRepair(readDraftLines(draft.fia), target, draft.restored);
    const edits = planDraftEdits(plan);
    const repaired = applyDraftEditsPreservingWords(draft.fia, edits) ?? draft.fia;
    const rows = buildBilingualPairs(readDraftLines(repaired), target, draft.restored);
    const translated = rows.filter(row => row.translation.trim()).length;
    if (translated === 0) return { lines: rows.length, translated: 0 };
    const base = (local.title || draft.songId).trim().replace(/[\\/:*?"<>|]/g, '_') || 'lyrics';
    let updated = applyUploadedLocalLyrics(local, {
        content: repaired,
        isTranslation: false,
        fileName: `${base}.fia`,
    });
    updated = applyUploadedLocalLyrics(updated, {
        content: buildTranslationLrc(rows),
        isTranslation: true,
    });
    await saveLocalSong(updated);
    await deleteLyricsDraft(draft.songId);
    window.dispatchEvent(new CustomEvent(LOCAL_MUSIC_UPDATED_EVENT));
    return { lines: rows.length, translated };
};

/**
 * 第 2 步换来源：按新来源重新建一份草稿并识别一次。
 *
 * 「换来源」只在这一步还只是「看」的时候有意义；草稿一建好，第 2 步之后所有页面都只认草稿，
 * 旧草稿里若已经改过译文，这里会把它覆盖掉（界面上会把这件事写在提示里）。
 */
export const reimportTranslationDraft = async (
    songId: string,
    source: LyricsTranslateSource,
    target: BilingualTarget,
): Promise<RecognizeTranslationResult | null> => {
    await deleteLyricsDraft(songId);
    return recognizeTranslationInDraft(songId, source, target);
};

/** 第 2 步「识别现有翻译」的结果：认出了几处、其中多少行原文因此有了译文。 */
export type RecognizeTranslationResult = {
    draft: LyricsDraft;
    pairs: number;
    inline: number;
    ambiguous: number;
    translated: number;
};

/**
 * 第 3 步建草稿：没有草稿时按选中来源建一份，并**立刻**把这份文本里已经存在的译文认出来。
 *
 * 以前识别只在第 2 步那个按钮里跑一次，人从第 3 步直接进来（或者之前按过「暂存草稿」再回来）时，
 * 草稿里一行译文都没有，译文栏就是空的——而第 4 步只读草稿，于是写进曲库的也只有原文。
 * 建草稿时顺手识别一次，第 3 步打开即可看到「原文 + 译文」。
 */
export const openTranslationDraft = async (
    songId: string,
    source: LyricsTranslateSource,
    target: BilingualTarget,
): Promise<LyricsDraft | null> => {
    const existing = await getLyricsDraft(songId);
    if (existing) {
        // 判据是「草稿里**存着**的译文」，不是「按这对文本能推出来的译文」。
        // 后者对一份没跑过识别的原始草稿也会给出几十对（行内双语是现算的），于是这里提前返回，
        // 第 3 步读到的 still 是没拆开的原文、译文栏全空——用户 2026-12-11 报的就是这个
        // （「第 2 步识别效果很好，但第 3 步译文是空的」）。
        const plan = detectBilingualRepair(readDraftLines(existing.fia), target, existing.restored);
        if (!hasBilingualRepair(plan)) return existing;
        const result = await recognizeTranslationInDraft(songId, source, target);
        return result?.draft ?? existing;
    }
    const result = await recognizeTranslationInDraft(songId, source, target);
    return result?.draft ?? null;
};

/**
 * 第 2/3/4 步共用的「写入曲库」：没有草稿就按当前来源建一份（顺带识别一次已有译文），
 * 再交给 `acceptTranslationDraft` 落进曲库并删掉草稿。按钮文案与第 4 步完全相同。
 *
 * 返回 null 表示这首歌已经不在曲库里，或当前来源拿不出歌词、建不出草稿。
 * 返回 `{ translated: 0 }` 表示没有可写的译文，曲库不会被动。
 */
export const writeTranslationToLibrary = async (
    songId: string,
    target: BilingualTarget,
    source: LyricsTranslateSource = 'system',
): Promise<TranslationDraftResult | null> => {
    const existing = await getLyricsDraft(songId);
    const draft = existing ?? await openTranslationDraft(songId, source, target);
    if (!draft) return null;
    return acceptTranslationDraft(draft, target);
};

/**
 * 第 2 步：把这份文本里**已经存在**的译文认出来，写进草稿。
 *
 * 老字幕常见的存法有两种：一行外文 + 紧跟着一行中文（同一首歌两份文字），或者一行里外文在前、
 * 中文在后（没有空格也常见）。这两种都不是「需要翻译」，而是「译文已经在这里、只是混在原文里」。
 * 认出之后会：拆开同一行、把中文挪进那一行的 `translation`、删掉被配对的中文行；
 * 从此第 3 步的译文栏与第 4 步的「写入曲库」看的是同一份草稿，不用再让模型重翻一遍。
 *
 * 没有草稿时先按选中的来源建一份（与第 3 步建草稿的落点一致）。返回 null 表示这首歌既没有草稿、
 * 选中的来源也没有歌词，或者写盘失败。
 */
export const recognizeTranslationInDraft = async (
    songId: string,
    source: LyricsTranslateSource,
    target: BilingualTarget,
): Promise<RecognizeTranslationResult | null> => {
    let draft = await getLyricsDraft(songId);
    if (!draft) {
        const fia = await loadLyricsFiaForSource(songId, source);
        if (!fia) return null;
        draft = await saveLyricsDraft({
            songId,
            kind: 'import',
            fia,
            lines: readDraftLines(fia).length,
            chars: 0,
            refined: false,
            source,
        });
        if (!draft) return null;
    }
    const plan = detectBilingualRepair(readDraftLines(draft.fia), target, draft.restored);
    const edits = planDraftEdits(plan);
    const fia = applyDraftEditsPreservingWords(draft.fia, edits);
    if (!fia) return null;
    const saved = await saveLyricsDraft({ ...draft, fia, lines: readDraftLines(fia).length });
    if (!saved) return null;
    const rows = buildBilingualPairs(readDraftLines(fia), target, draft.restored);
    return {
        draft: saved,
        pairs: plan.pairs.length,
        inline: plan.inline.length,
        ambiguous: plan.ambiguous,
        translated: rows.filter(row => row.translation.trim()).length,
    };
};

/**
 * 第 2 步的 AI 兜底：本地按文字体系拆不出来的混合行（例如日文汉字歌词后紧跟中文译文），
 * 让模型在已有文本里把原文和译文分开。只拆已有文字，不改写、不翻译、不写曲库。
 */
export const splitTranslationWithAi = async (
    songId: string,
    source: LyricsTranslateSource,
    target: BilingualTarget,
): Promise<BilingualAiSplitResult> => {
    const draft = await openTranslationDraft(songId, source, target);
    if (!draft) {
        return { ok: false, failure: 'write-failed' };
    }
    return splitBilingualDraftWithAi(draft, target);
};

/**
 * 还原后的整句：优先回来源正文里找原样。
 *
 * 同一行里外文与中文混排的写法不止「外文在前」一种（`作词：Andy Love` 就是中文在前、还带分隔符），
 * 首尾相接会把顺序和标点都写错。来源正文里那一行还在（草稿只是本地副本），所以先按两半去来源里
 * 认回来；只有来源也对不上时才退回拼接。
 */
const mergedLineFor = async (
    songId: string,
    source: LyricsTranslateSource,
    text: string,
    translation: string,
): Promise<string> => {
    const trimmed = text.trim();
    const translated = translation.trim();
    if (!translated) return trimmed;
    if (trimmed.endsWith(translated)) return trimmed;
    const fia = await loadLyricsFiaForSource(songId, source);
    const original = fia
        ? originalLineFor(readDraftLines(fia).map(line => line.text), trimmed, translated)
        : null;
    return (original ?? `${trimmed}${translated}`).trim();
};

/**
 * 第 2 步每一行的「还原」：把被拆开的那一行合回一行整句。
 *
 * 识别是启发式的，总有拆错的时候（中文歌里夹一句英文、或者本来就是一句中英混排的歌词）。
 * 还原不是「撤销上一次识别」，而是给这一行立规矩：正文合回去、译文清空，并且把这句话记进
 * `draft.restored`——之后再点「识别现有翻译」、再进第 2 步，它都不会被重新拆开。
 *
 * 行号来自第 2 步那一行（`BilingualPairRow.index`）；跨行配对的那种，中文行当时被删掉了，
 * 这里把两半合成一行正文（中文行的独立时间戳随之消失，两行本来就是同一句)。
 */
export const restoreTranslationRow = async (
    songId: string,
    lineIndex: number,
    target: BilingualTarget,
    source: LyricsTranslateSource = 'system',
    /** 屏幕上那一行的原文。索引在两种数据来源之间可能错位，文本是最后一道保险。 */
    rowText = '',
    /**
     * 屏幕上那一行的译文。草稿里不一定有这个槽位——「数据库」来源的译文常常存在独立的翻译表里，
     * 只在界面上被摊到行上。带上它，还原就是一个确定性的字符串拼接，不依赖识别再猜一遍
     * （2026-12-11 用户第 1 条：「有时候仍然提示还原失败」就是草稿里没有这条槽位）。
     */
    rowTranslation = '',
): Promise<LyricsDraft | null> => {
    // 还没有草稿时先按来源建一份（识别一次），否则第 2 步看到的那一「拆开」在草稿里并不存在，
    // 还原就成了空操作。识别是幂等的：它拆出来的行与屏幕上看到的一致。
    let draft = await getLyricsDraft(songId);
    if (!draft) {
        const created = await recognizeTranslationInDraft(songId, source, target);
        draft = created?.draft ?? null;
    }
    if (!draft) return null;
    const lines = readDraftLines(draft.fia);
    const save = (owner: number, merged: string, deleted: Set<number>) => {
        if (!merged) return null;
        const fia = applyDraftEditsPreservingWords(draft.fia, {
            texts: new Map([[owner, merged]]),
            translations: new Map([[owner, '']]),
            deleted,
        });
        if (!fia) return null;
        return saveLyricsDraft({
            ...draft,
            fia,
            lines: readDraftLines(fia).length,
            restored: [...(draft.restored ?? []), merged],
        });
    };
    // 主路径：识别已经把译文写进了这一行的 `translation` 槽位（跨行配对的中文行也已经被删掉），
    // 所以「还原」就是把正文和译文合回一行、清空槽位。以前这里只会重新跑一次识别 —— 而识别是幂等的，
    // 草稿里已经没有任何东西可拆，于是每一行都返回 null，用户点哪个还原都失败。
    const text = rowText.trim();
    // 界面上的译文优先：草稿里可能有槽位（识别写的），也可能没有（译文只在来源的翻译表里）。
    const translated = rowTranslation.trim();
    // 已经还原过的那一行：再点一次不算失败。识别是幂等的，还原也是——同一句话点两遍，
    // 第二次找不到可拆的东西，以前这里直接返回 null，界面就报「这一行还原失败」。
    if (text) {
        const already = (draft.restored ?? []).find(entry => {
            const line = entry.trim();
            if (!line || !lines.some(item => item.text.trim() === line)) return false;
            if (line.startsWith(text)) return true;
            // 还原后的整句是来源里的原样时（`作词：Andy Love`），它不以屏幕上那半句开头。
            return Boolean(translated) && line.includes(text) && line.includes(translated);
        });
        if (already) return draft;
    }
    // 先试索引（屏幕上那一行就是从草稿里排出来的），再用原文兜一次：来源预览与草稿的行号
    // 可能因为识别删掉了中文行而错位，文本对得上才是同一句。
    const atIndex = lineIndex >= 0 && lineIndex < lines.length ? lines[lineIndex] : null;
    const ordered: EditableDraftLine[] = [];
    if (atIndex && (!text || atIndex.text.trim() === text || atIndex.text.trim().startsWith(text))) {
        ordered.push(atIndex);
    }
    if (text) {
        ordered.push(...lines.filter(line => line !== atIndex && line.text.trim() === text));
    }
    const withTranslation = ordered.find(line => (line.translation ?? '').trim());
    // 只要屏幕上有这句译文，就按「来源里那一行的原样」合回一行，不再靠识别去猜这一行该怎么拆。
    if (translated && ordered.length > 0) {
        const owner = ordered[0];
        return save(owner.index, await mergedLineFor(songId, source, owner.text, translated), new Set<number>());
    }
    if (withTranslation) {
        return save(
            withTranslation.index,
            await mergedLineFor(songId, source, withTranslation.text, withTranslation.translation ?? ''),
            new Set<number>(),
        );
    }
    // 次路径：草稿里还是「外文行 + 中文行」或「同一行外文在前中文在后」的原始形态（没跑过识别）。
    const plan = detectBilingualRepair(lines, target, draft.restored);
    const inline = plan.inline.find(item => item.index === lineIndex)
        ?? plan.inline.find(item => text && item.foreignText.trim() === text);
    const pair = inline ? undefined : (plan.pairs.find(item => item.foreignIndex === lineIndex)
        ?? plan.pairs.find(item => text && item.foreignText.trim() === text));
    if (!inline && !pair) return null;
    if (inline) {
        return save(
            inline.index,
            await mergedLineFor(songId, source, inline.foreignText, inline.localText),
            new Set<number>(),
        );
    }
    if (!pair) return null;
    return save(
        pair.foreignIndex,
        await mergedLineFor(songId, source, pair.foreignText, pair.localText),
        new Set([pair.localIndex]),
    );
};

/**
 * 原文 ↔ 译文整份对调（第 2 步的「交换原文和译文」）。
 *
 * 没有草稿时先建一份并识别一次：屏幕上看到的那份「双语」只有在草稿里才拆得开，
 * 对调必须落在草稿上，第 3 步才改得动、第 4 步才写得进曲库。
 */
export const swapTranslationDraft = async (
    songId: string,
    target: BilingualTarget,
    source: LyricsTranslateSource = 'system',
): Promise<LyricsDraft | null> => {
    let draft = await getLyricsDraft(songId);
    if (!draft) {
        draft = (await recognizeTranslationInDraft(songId, source, target))?.draft ?? null;
    }
    if (!draft) return null;
    const fia = swapTranslationLines(draft.fia);
    if (!fia) return null;
    return saveLyricsDraft({ ...draft, fia, lines: readDraftLines(fia).length });
};

/**
 * 一次还原所有被拆开的行（第 2 步的「一键还原」）。
 *
 * 逐行点还原在认错一整页的时候太慢：每一行都是「正文 + 译文」合成一句、清空译文槽位、
 * 把整句记进 `restored`，以后识别不再拆它。没有译文的行不动。
 */
export const restoreAllTranslationRows = async (
    songId: string,
    target: BilingualTarget,
    source: LyricsTranslateSource = 'system',
): Promise<LyricsDraft | null> => {
    let draft = await getLyricsDraft(songId);
    if (!draft) {
        draft = (await recognizeTranslationInDraft(songId, source, target))?.draft ?? null;
    }
    if (!draft) return null;
    const rows = buildBilingualPairs(readDraftLines(draft.fia), target, draft.restored);
    // 来源正文里的原样行：`作词：Andy Love` 这种中文在前的写法，拼接会写错顺序（见 originalLineFor）。
    const sourceFia = await loadLyricsFiaForSource(songId, source);
    const sourceTexts = sourceFia ? readDraftLines(sourceFia).map(line => line.text) : [];
    const texts = new Map<number, string>();
    const translations = new Map<number, string>();
    const restored = new Set<string>(draft.restored ?? []);
    for (const row of rows) {
        const translation = row.translation.trim();
        if (!translation) continue;
        const merged = (sourceTexts.length ? originalLineFor(sourceTexts, row.text.trim(), translation) : null)
            ?? (row.text.trim().endsWith(translation) ? row.text.trim() : `${row.text}${translation}`.trim());
        if (!merged) continue;
        texts.set(row.index, merged);
        translations.set(row.index, '');
        restored.add(merged);
    }
    if (texts.size === 0) return null;
    const fia = applyDraftEditsPreservingWords(draft.fia, { texts, translations });
    if (!fia) return null;
    return saveLyricsDraft({
        ...draft,
        fia,
        lines: readDraftLines(fia).length,
        restored: [...restored],
    });
};
