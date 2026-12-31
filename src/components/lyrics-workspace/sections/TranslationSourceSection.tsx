import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { ArrowLeftRight, Languages, Loader2, Sparkles, Undo2 } from 'lucide-react';
import { useLyricsWorkspaceStore } from '../../../stores/useLyricsWorkspaceStore';
import { getLocalSong } from '../../../services/db';
import {
    loadLyricsFiaForSource,
    loadCurrentTranslationLines,
    openTranslationDraft,
    recognizeTranslationInDraft,
    reimportTranslationDraft,
    restoreAllTranslationRows,
    restoreTranslationRow,
    splitTranslationWithAi,
    swapTranslationDraft,
    writeTranslationToLibrary,
} from '../../../services/lyrics/lyricsDraftActions';
import type { LyricsTranslateSource } from '../../../services/lyrics/lyricsDraftActions';
import { userLanguageOfLocale } from '../../../services/lyrics/lyricsLanguage';
import { buildBilingualPairs } from '../../../services/lyrics/bilingualRepair';
import type { BilingualRepairLine } from '../../../services/lyrics/bilingualRepair';
import { readDraftLines } from '../../../utils/lyrics/lyricsDraftEdit';
import { parseFoliaLyricDocument } from '../../../utils/lyrics/foliaLyricDocument';
import { Btn, Hint } from '../ui';

// src/components/lyrics-workspace/sections/TranslationSourceSection.tsx
// 翻译工作台第二步：先选来源（内嵌 / 外挂 / 数据库），左边原文、右边已有译文。
// 这里刻意不放「自动 / 中文 / 英文」、听写、联网搜索：翻译只消费一份已有的歌词。
//
// 版面是「一行一对」而不是两块独立文本：老字幕常把译文和原文存成两行或挤在一行里，
// 独立滚动的两块文本一长就串行，看不出哪句译文对应哪句原文。所以左右共用一条滚动轴，
// 每一行左边原文、右边译文，样式区分（原文亮、译文暗、译文侧加竖线）。
//
// 「识别现有翻译」在本页做：很多歌的译文已经躺在歌词文件里（一行外文 + 一行中文，或同一行里
// 外文在前中文在后），那不需要模型重翻，只需把它们拆出来放进草稿的 translation 槽位，
// 第 3 步就能直接改、第 4 步直接写进曲库。
type LoadStatus = 'loading' | 'ready' | 'missing';

const SOURCES: LyricsTranslateSource[] = ['system', 'sidecar', 'embedded'];

interface SongCardInfo {
    title: string;
    artist: string;
    album: string;
}

/** 一行一对：左原文、右译文（空串表示这一行还没有译文）。 */
interface PairRow {
    index: number;
    text: string;
    translation: string;
}

const TranslationSourceSection: React.FC = () => {
    const { t, i18n } = useTranslation();
    const song = useLyricsWorkspaceStore(state => state.translationSong);
    const songId = song?.id ?? null;
    const target = userLanguageOfLocale(i18n.language);
    const [source, setSource] = useState<LyricsTranslateSource>('system');
    const [status, setStatus] = useState<LoadStatus>('loading');
    const [rows, setRows] = useState<PairRow[]>([]);
    const [card, setCard] = useState<SongCardInfo | null>(null);
    const [busy, setBusy] = useState(false);
    const [aiBusy, setAiBusy] = useState(false);
    const [note, setNote] = useState<string | null>(null);
    const [failure, setFailure] = useState<string | null>(null);
    const [restoring, setRestoring] = useState<number | null>(null);
    const [writing, setWriting] = useState(false);
    const [fromDraft, setFromDraft] = useState(false);
    const lastSongRef = React.useRef<string | null>(null);
    /** 当前歌：换源请求回来时若已经换歌，结果要丢掉。 */
    const songIdRef = React.useRef<string | null>(songId);
    songIdRef.current = songId;
    /** 换源进行中：只压住同一首歌的 effect，换歌后要让新歌正常载入（P2-1 的竞态）。 */
    const switchingRef = React.useRef<string | null>(null);
    /** 换源的请求序号：连点两次时，只有最后一次的结果能落地。 */
    const switchToken = React.useRef(0);

    // 还原过的行必须带着 `draft.restored` 一起重排：只按正文重跑一遍识别，会把刚合回去的那句
    // 又拆成「原文 + 译文」，屏幕上看起来「点了还原没反应」，第 3 步里中文也仍然挂在译文栏。
    const rowsOfDraft = useCallback(
        (fia: string, restored: readonly string[] = []) => buildBilingualPairs(readDraftLines(fia), target, restored).map(row => ({
            index: row.index,
            text: row.text,
            translation: row.translation,
        })),
        [target],
    );

    const load = useCallback(async (isCancelled: () => boolean = () => false) => {
        // 换源的那一刻由 switchSource 自己负责：它要先把新来源的草稿重导出来。
        // 这个 effect 同时还在跑（source 变了会再触发一次），若在这里按旧草稿 setRows，
        // 结果就是「页签是新的、列表还是旧来源」——2026-12-11 审计 P2-1 的竞态。
        if (switchingRef.current === songId) return;
        // 换来源会让这个 effect 再跑一次（旧提示不该在这一下被抹掉），所以只在换歌时清提示。
        if (lastSongRef.current !== songId) {
            lastSongRef.current = songId;
            setNote(null);
            setFailure(null);
        }
        if (!songId) {
            setStatus('missing');
            setRows([]);
            setCard(null);
            return;
        }
        setStatus('loading');
        // 进这一步就把草稿建好、顺手把已有译文识别进去：第 3 步只改草稿，第 4 步只读草稿。
        // 以前识别只在按钮里跑，人直接跳到第 4 步时草稿里一行译文都没有，写进曲库的自然也只有原文。
        const [localSong, opened] = await Promise.all([
            getLocalSong(songId).catch(() => null),
            openTranslationDraft(songId, source, target).catch(() => null),
        ]);
        if (isCancelled()) return;
        if (localSong) {
            const meta = localSong.importedMetadata;
            setCard({
                title: localSong.title || meta.title || '',
                artist: meta.artistNames.join(' / '),
                album: meta.albumName ?? '',
            });
        } else {
            setCard(null);
        }
        if (opened) {
            // 草稿记得自己是哪个来源：页签跟着草稿走，不再出现「页签换了、内容还是旧来源」。
            if (opened.source && opened.source !== source) {
                setSource(opened.source);
            }
            setRows(rowsOfDraft(opened.fia, opened.restored));
            setFromDraft(true);
            setStatus('ready');
            return;
        }
        // 没有草稿（这个来源也没有歌词）：只把这份来源摊开给人看，不落盘。
        const [fia, translation] = await Promise.all([
            loadLyricsFiaForSource(songId, source).catch(() => null),
            loadCurrentTranslationLines(songId).catch(() => null),
        ]);
        if (isCancelled()) return;
        if (!fia) {
            setRows([]);
            setFromDraft(false);
            setStatus('missing');
            return;
        }
        const document = parseFoliaLyricDocument(fia);
        const repairLines: (BilingualRepairLine & { startMs: number })[] = [];
        if (document && document.lines.length > 0) {
            document.lines.forEach((line, index) => {
                repairLines.push({
                    index,
                    text: line.fullText,
                    translation: (line.translation ?? '').trim(),
                    startMs: line.startTime,
                });
            });
        } else {
            fia.split(/\r?\n/).forEach((text, index) => {
                repairLines.push({ index, text, translation: '', startMs: 0 });
            });
        }
        // 数据库来源的译文在独立的翻译槽位；外挂/内嵌的译文如果随行带着就就地取。
        if (!repairLines.some(line => line.translation)) {
            const translated = translation ?? [];
            // 两边的行数对得上才按下标铺（译文里可能有空行占位）；对不上就按「有字的行」顺序铺，
            // 至少不让一个空行把整份译文顶歪一行。
            const byIndex = translated.length === repairLines.length;
            let cursor = 0;
            repairLines.forEach((line, index) => {
                if (!line.text.trim()) return;
                const next = byIndex
                    ? translated[index]
                    : translated.filter(item => item.trim())[cursor++];
                line.translation = typeof next === 'string' ? next.trim() : '';
            });
        }
        setRows(
            buildBilingualPairs(repairLines, target).map(row => ({
                index: row.index,
                text: row.text,
                translation: row.translation,
            })),
        );
        setFromDraft(false);
        setStatus('ready');
    }, [rowsOfDraft, songId, source, target]);

    useEffect(() => {
        let cancelled = false;
        void load(() => cancelled);
        return () => {
            cancelled = true;
        };
    }, [load]);

    // 换来源：草稿已经建好时按新来源重导一份（旧草稿里改过的译文会被覆盖，提示里会说明）。
    // 页签立刻切过去，但列表等重导结果回来再换：先换列表会把旧来源的内容显示在新页签下。
    const switchSource = useCallback(async (candidate: LyricsTranslateSource) => {
        if (!songId || candidate === source || busy || aiBusy) return;
        if (status !== 'ready') {
            setSource(candidate);
            return;
        }
        const previous = source;
        const switchedSong = songId;
        const token = ++switchToken.current;
        switchingRef.current = songId;
        setSource(candidate);
        setBusy(true);
        setNote(null);
        setFailure(null);
        const result = await reimportTranslationDraft(songId, candidate, target).catch(() => null);
        // 期间又点了一次别的来源、或者换了歌：这次的结果已经过时，丢掉。
        if (token !== switchToken.current || songIdRef.current !== switchedSong) {
            if (token === switchToken.current) {
                switchingRef.current = null;
                setBusy(false);
            }
            return;
        }
        switchingRef.current = null;
        setBusy(false);
        if (!result) {
            setSource(previous);
            setFailure(t('lyricsTranslation.recognizeFailed'));
            return;
        }
        setRows(rowsOfDraft(result.draft.fia, result.draft.restored));
        setFromDraft(true);
        setNote(t('lyricsTranslation.sourceSwitched'));
    }, [aiBusy, busy, rowsOfDraft, songId, source, status, t, target]);

    // 识别之后只认草稿：拆开的中文行已经不在这份正文里，再按来源重读会把它们捞回来。
    const recognize = useCallback(async () => {
        if (!songId || busy || aiBusy) return;
        const startedSong = songId;
        setBusy(true);
        setNote(null);
        setFailure(null);
        const result = await recognizeTranslationInDraft(songId, source, target).catch(() => null);
        setBusy(false);
        if (songIdRef.current !== startedSong) return;
        if (!result) {
            setFailure(t('lyricsTranslation.recognizeFailed'));
            return;
        }
        if (result.pairs + result.inline === 0) {
            setRows(rowsOfDraft(result.draft.fia, result.draft.restored));
            setFromDraft(true);
            setNote(
                result.translated > 0
                    ? t('lyricsTranslation.recognizeAlready', { lines: result.translated })
                    : t('lyricsTranslation.recognizeNone'),
            );
            return;
        }
        setRows(rowsOfDraft(result.draft.fia, result.draft.restored));
        const count = result.pairs + result.inline;
        setNote(
            result.ambiguous > 0
                ? `${t('lyricsTranslation.recognizeDone', { count, lines: result.translated })} ${t('lyricsTranslation.recognizeAmbiguous', { count: result.ambiguous })}`
                : t('lyricsTranslation.recognizeDone', { count, lines: result.translated }),
        );
    }, [aiBusy, busy, rowsOfDraft, songId, source, t, target]);

    // AI 兜底：把本地按文字体系拆不开的混合行交给模型，只拆已有原文/译文。
    const aiSplit = useCallback(async () => {
        if (!songId || busy || aiBusy) return;
        const startedSong = songId;
        setAiBusy(true);
        setNote(null);
        setFailure(null);
        const result = await splitTranslationWithAi(songId, source, target).catch(() => null);
        setAiBusy(false);
        if (songIdRef.current !== startedSong) return;
        if (!result) {
            setFailure(t('lyricsTranslation.aiSplitFailed'));
            return;
        }
        if (!result.ok) {
            if (result.failure === 'api-key-missing') setFailure(t('lyricsTranslation.aiSplitApiKeyMissing'));
            else if (result.failure === 'unavailable') setFailure(t('lyricsTranslation.aiSplitUnavailable'));
            else setFailure(t('lyricsTranslation.aiSplitFailed'));
            return;
        }
        setRows(rowsOfDraft(result.draft.fia, result.draft.restored));
        setFromDraft(true);
        setNote(
            result.splits > 0
                ? t('lyricsTranslation.aiSplitDone', { count: result.splits })
                : t('lyricsTranslation.aiSplitNone'),
        );
    }, [aiBusy, busy, rowsOfDraft, songId, source, t, target]);

    // 还原成一行：把这一对的原文和译文合回一句，并把整句记进草稿的 `restored`，以后不再拆。
    // 任何有译文的行都给这个入口——译文可能来自行内双语、跨行配对，也可能只在翻译表里，
    // 而「识别错了」在三种情况下都同样会发生（77f200e1a 起就是这么用的）。
    const restore = useCallback(async (row: PairRow) => {
        if (!songId || busy || aiBusy || restoring !== null) return;
        const startedSong = songId;
        setRestoring(row.index);
        setNote(null);
        setFailure(null);
        const next = await restoreTranslationRow(songId, row.index, target, source, row.text, row.translation).catch(() => null);
        setRestoring(null);
        if (songIdRef.current !== startedSong) return;
        if (!next) {
            setFailure(t('lyricsTranslation.restoreFailed'));
            return;
        }
        setRows(rowsOfDraft(next.fia, next.restored));
        setNote(t('lyricsTranslation.restoreDone'));
    }, [aiBusy, busy, restoring, rowsOfDraft, songId, source, t, target]);

    // 整份对调：中文歌被放进双语文件时，原文那一栏其实是译文，对调之后第 3 步改的就是中文。
    const swapAll = useCallback(async () => {
        if (!songId || busy || aiBusy) return;
        const startedSong = songId;
        setBusy(true);
        setNote(null);
        setFailure(null);
        const next = await swapTranslationDraft(songId, target, source).catch(() => null);
        setBusy(false);
        if (songIdRef.current !== startedSong) return;
        if (!next) {
            setFailure(t('lyricsTranslation.swapFailed'));
            return;
        }
        setRows(rowsOfDraft(next.fia, next.restored));
        setFromDraft(true);
        setNote(t('lyricsTranslation.swapDone'));
    }, [aiBusy, busy, rowsOfDraft, songId, source, t, target]);

    // 一键还原：一整页都被认错时逐行点太慢，这里一次把有译文的行全合回正文。
    const restoreAll = useCallback(async () => {
        if (!songId || busy || aiBusy) return;
        const startedSong = songId;
        setBusy(true);
        setNote(null);
        setFailure(null);
        const next = await restoreAllTranslationRows(songId, target, source).catch(() => null);
        setBusy(false);
        if (songIdRef.current !== startedSong) return;
        if (!next) {
            setFailure(t('lyricsTranslation.restoreFailed'));
            return;
        }
        setRows(rowsOfDraft(next.fia, next.restored));
        setFromDraft(true);
        setNote(t('lyricsTranslation.restoreAllDone'));
    }, [aiBusy, busy, rowsOfDraft, songId, source, t, target]);

    // 写入曲库：与第 4 步同一个动作、同一句文案。写完草稿被删，重新按来源读一次（曲库里已是刚写进去的 .fia）。
    const writeLibrary = useCallback(async () => {
        if (!songId || busy || aiBusy || writing) return;
        const startedSong = songId;
        setWriting(true);
        setNote(null);
        setFailure(null);
        const result = await writeTranslationToLibrary(songId, target, source).catch(() => null);
        setWriting(false);
        if (songIdRef.current !== startedSong) return;
        if (!result) {
            setFailure(t('lyricsTranslation.previewWriteFailed'));
            return;
        }
        if (result.translated === 0) {
            setNote(t('lyricsTranslation.previewWriteNothing'));
            return;
        }
        await load(() => songIdRef.current !== startedSong);
        if (songIdRef.current !== startedSong) return;
        setNote(t('lyricsTranslation.previewWriteDone', { lines: result.lines, translated: result.translated }));
    }, [aiBusy, busy, load, songId, source, t, target, writing]);

    const translatedCount = useMemo(() => rows.filter(row => row.translation.trim()).length, [rows]);

    if (!songId) {
        return <Hint>{t('lyricsTranslation.pickSongFirst')}</Hint>;
    }

    return (
        <div className="flex h-full min-h-0 flex-col gap-2" data-translation-source="">
            <div className="flex shrink-0 flex-wrap items-center gap-x-3 gap-y-1 rounded-xl border border-[color:var(--st-line)] bg-[var(--st-fill)] px-3 py-2" data-translation-song-card="">
                <span className="text-[14px] font-medium text-[var(--st-t1)]" data-translation-song-title="">
                    {card?.title || song?.title || ''}
                </span>
                {card?.artist ? (
                    <span className="text-[12px] text-[var(--st-t2)]" data-translation-song-artist="">
                        {card.artist}
                    </span>
                ) : null}
                {card?.album ? (
                    <span className="text-[12px] text-[var(--st-t3)]" data-translation-song-album="">
                        {card.album}
                    </span>
                ) : null}
                <span className="ml-auto text-[11.5px] tabular-nums text-[var(--st-t3)]" data-translation-pair-count="">
                    {t('lyricsTranslation.pairCount', { pairs: translatedCount, lines: rows.length })}
                </span>
                {fromDraft ? (
                    <span className="rounded-full bg-[var(--st-fill2)] px-2 py-0.5 text-[11px] text-[var(--st-t2)]" data-translation-from-draft="">
                        {t('lyricsTranslation.fromDraft')}
                    </span>
                ) : null}
            </div>
            <div className="flex shrink-0 flex-wrap items-center gap-2">
                <span className="text-[12px] text-[var(--st-t3)]">{t('lyricsTranslation.sourcePick')}</span>
                {SOURCES.map(candidate => (
                    <button
                        key={candidate}
                        type="button"
                        data-translation-source-tab={candidate}
                        aria-pressed={source === candidate}
                        onClick={() => void switchSource(candidate)}
                        className={
                            source === candidate
                                ? 'rounded-full border border-[var(--st-accent,#4ade80)] bg-[color:var(--st-accent,#4ade80)]/15 px-3 py-1 text-[12px] text-[var(--st-t1)]'
                                : 'rounded-full border border-[var(--st-border,rgba(255,255,255,0.18))] px-3 py-1 text-[12px] text-[var(--st-t2)] hover:text-[var(--st-t1)]'
                        }
                    >
                        {candidate === 'system'
                            ? t('lyricsTranslation.sourceTabSystem')
                            : candidate === 'sidecar'
                                ? t('lyricsTranslation.sourceTabSidecar')
                                : t('lyricsTranslation.sourceTabEmbedded')}
                    </button>
                ))}
                <Btn
                    tone="primary"
                    onClick={() => void recognize()}
                    disabled={busy || aiBusy || status !== 'ready'}
                    testId="translation-recognize"
                >
                    {busy ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Languages className="h-3.5 w-3.5" />}
                    {t('lyricsTranslation.recognizeTranslation')}
                </Btn>
                <Btn
                    tone="plain"
                    onClick={() => void aiSplit()}
                    disabled={busy || aiBusy || status !== 'ready'}
                    testId="translation-ai-split"
                >
                    {aiBusy ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Sparkles className="h-3.5 w-3.5" />}
                    {aiBusy ? t('lyricsTranslation.aiSplitRunning') : t('lyricsTranslation.aiSplit')}
                </Btn>
                <Btn
                    tone="plain"
                    onClick={() => void swapAll()}
                    disabled={busy || aiBusy || status !== 'ready' || translatedCount === 0}
                    testId="translation-swap"
                >
                    <ArrowLeftRight className="h-3.5 w-3.5" />
                    {t('lyricsTranslation.swapRows')}
                </Btn>
                <Btn
                    tone="plain"
                    onClick={() => void restoreAll()}
                    disabled={busy || aiBusy || restoring !== null || translatedCount === 0}
                    testId="translation-restore-all"
                >
                    {busy ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Undo2 className="h-3.5 w-3.5" />}
                    {t('lyricsTranslation.restoreAll')}
                </Btn>
                <Btn
                    tone="primary"
                    onClick={() => void writeLibrary()}
                    disabled={busy || aiBusy || writing || status !== 'ready'}
                    testId="translation-source-write-library"
                >
                    {writing ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : null}
                    {writing ? t('lyricsTranslation.previewWriting') : t('lyricsTranslation.previewWriteLibrary')}
                </Btn>
                <span className="min-h-[17px] text-[11.5px] leading-[17px] text-[var(--st-t3)]" data-translation-recognize-note="">
                    {failure ?? note ?? ''}
                </span>
            </div>
            <div className="flex min-h-0 flex-1 flex-col overflow-hidden rounded-xl border border-[color:var(--st-line)] bg-[var(--st-fill)]" data-translation-plain="">
                <div className="grid shrink-0 grid-cols-2 gap-0 border-b border-[color:var(--st-line)] text-[11.5px] text-[var(--st-t3)]">
                    <span className="px-3 py-1.5">{t('lyricsTranslation.plainSource')}</span>
                    <span className="border-l border-[color:var(--st-line)] px-3 py-1.5">{t('lyricsTranslation.plainTranslation')}</span>
                </div>
                <div className="min-h-0 flex-1 overflow-y-auto" data-translation-plain-list="">
                    {status === 'loading' ? (
                        <p className="px-3 py-2 text-[12px] text-[var(--st-t3)]">{t('lyricsTranslation.plainLoading')}</p>
                    ) : rows.length === 0 ? (
                        <p className="px-3 py-2 text-[12px] text-[var(--st-t3)]">
                            {t('lyricsTranslation.plainNoLyrics')}
                        </p>
                    ) : (
                        rows.map(row => (
                            <div
                                key={row.index}
                                className="group grid grid-cols-2 border-b border-[color:var(--st-line)] last:border-b-0"
                                data-translation-pair={row.index}
                            >
                                <div
                                    className="min-w-0 whitespace-pre-wrap break-words px-3 py-1 text-[13px] leading-5 text-[var(--st-t1)]"
                                    data-translation-plain-source=""
                                >
                                    {row.text}
                                </div>
                                <div
                                    className={`flex min-w-0 items-start gap-1.5 border-l border-[color:var(--st-line)] px-2 py-1 text-[12.5px] leading-5 ${
                                        row.translation.trim() ? 'text-[var(--st-t2)]' : 'text-[var(--st-t3)]'
                                    }`}
                                    data-translation-plain-target=""
                                >
                                    {/* 译文行最左边常驻一个「还原」图标：识别是启发式的，认错的行就地合回一行正文。
                                        常驻而不是 hover 才出现——一页几十行，hover 找按钮比认错本身还费事。 */}
                                    <span className="flex w-4 shrink-0 justify-center pt-[3px]" data-translation-restore-cell={row.index}>
                                        {row.translation.trim() ? (
                                            <button
                                                type="button"
                                                onClick={() => void restore(row)}
                                                disabled={restoring !== null || busy || aiBusy}
                                                title={t('lyricsTranslation.restoreRow')}
                                                aria-label={t('lyricsTranslation.restoreRow')}
                                                data-translation-restore={row.index}
                                                className="rounded p-0.5 text-[var(--st-t3)] transition-colors hover:text-[var(--st-t1)] disabled:opacity-30"
                                            >
                                                {restoring === row.index
                                                    ? <Loader2 className="h-3.5 w-3.5 animate-spin" />
                                                    : <Undo2 className="h-3.5 w-3.5" />}
                                            </button>
                                        ) : null}
                                    </span>
                                    <span className="min-w-0 flex-1 whitespace-pre-wrap break-words">
                                        {row.translation.trim() ? row.translation : '—'}
                                    </span>
                                </div>
                            </div>
                        ))
                    )}
                </div>
            </div>
        </div>
    );
};

export default TranslationSourceSection;
