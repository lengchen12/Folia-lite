import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Check, Languages, Loader2, Lock, LockOpen, Trash2 } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { usePlaybackStore } from '../../../stores/usePlaybackStore';
import { useLyricsWorkspaceStore } from '../../../stores/useLyricsWorkspaceStore';
import { isLocalPlaybackSong } from '../../../utils/appPlaybackGuards';
import { openTranslationDraft, writeTranslationToLibrary } from '../../../services/lyrics/lyricsDraftActions';
import { deleteLyricsDraft, getLyricsDraft, saveLyricsDraft } from '../../../services/lyrics/lyricsDraft';
import {
    translateDraftLines,
    type LyricAnnotateFailure,
} from '../../../services/lyrics/lyricsAnnotate';
import type { LyricsDraft } from '../../../services/lyrics/lyricsDraftModel';
import {
    applyDraftEditsPreservingWords,
    readDraftLines,
    writeLineAnnotations,
    type EditableDraftLine,
} from '../../../utils/lyrics/lyricsDraftEdit';
import { looksChinese } from '../../../utils/lyrics/lyricsLanguage';
import { userLanguageOfLocale } from '../../../services/lyrics/lyricsLanguage';
import { Bar, Btn, Hint } from '../ui';

// src/components/lyrics-workspace/sections/ContentSection.tsx
// 「翻译」：第 1 步拿到的文本在这里按行分块，选中的行交给模型加译文或注音。
//
// 块只是界面上的分隔（每一行一个块，块里最多三行：原文 / 译文 / 注音），存储仍然是草稿里的
// 行级字段（translation / romanization），所以第 3 步对齐、第 5 步导出都直接受益。
//
// 投喂方式是「整段一次」而不是「一行一次」：模型能看见上下文，专有名词和语气才对得上，
// 行数也只有一次对齐的机会。译文和注音都是机器产物，用户改得动，最后在第 5 步才写进曲库。
// 这一页只暂存草稿——「暂存草稿」按钮的意义是把当前内容落盘，不是发布。

// 目标语言来自「翻译工作台」顶部的下拉（默认中文）。译文提示里写的是语言名，不是代码。
const TARGET_LANGUAGE_LABELS: Record<string, string> = {
    zh: '中文',
    ja: '日文',
    ko: '韩文',
    en: '英文',
    id: '印尼文',
    ru: '俄文',
    other: '其它',
};
const translateLanguageLabel = (locale: string): string => TARGET_LANGUAGE_LABELS[userLanguageOfLocale(locale)] ?? '中文';

const FAILURE_KEYS: Record<LyricAnnotateFailure, string> = {
    empty: 'lyricsWorkspace.translateNoSelection',
    unavailable: 'lyricsWorkspace.translateUnavailable',
    'api-key-missing': 'lyricsWorkspace.translateApiKeyMissing',
    'count-changed': 'lyricsWorkspace.translateCountChanged',
    'ai-failed': 'lyricsWorkspace.translateFailed',
    'write-failed': 'lyricsWorkspace.translateWriteFailed',
};

/** 中文行不需要再「翻译为中文」：模型翻一遍只会把好好的中文改坏。判据与批量处理共用。 */
const AnnotationField: React.FC<{
    label: string;
    value: string;
    rows: number;
    testId: string;
    onCommit: (value: string) => void;
}> = ({ label, value, rows, testId, onCommit }) => {
    // The draft is the store; typing stays local until the field is left, so every keystroke does not
    // rewrite the whole `.fia`. Leaving the field is the commit point, and the value comes back
    // through the parent after it saved.
    const [draft, setDraft] = useState(value);
    useEffect(() => {
        setDraft(value);
    }, [value]);
    return (
        <div className="flex flex-col gap-0.5">
            <label className="text-[11px] text-[var(--st-t3)]">{label}</label>
            <textarea
                value={draft}
                onChange={(event) => setDraft(event.target.value)}
                onBlur={() => {
                    if (draft !== value) onCommit(draft);
                }}
                rows={rows}
                data-translate-field={testId}
                className="w-full resize-y rounded border border-[color:var(--st-line)] bg-transparent px-1.5 py-1 text-[12px] text-[var(--st-t1)]"
            />
        </div>
    );
};

const SourceField: React.FC<{
    value: string;
    locked: boolean;
    unlockLabel: string;
    lockLabel: string;
    onToggleLock: () => void;
    onCommit: (value: string) => void;
}> = ({ value, locked, unlockLabel, lockLabel, onToggleLock, onCommit }) => {
    const [draft, setDraft] = useState(value);
    useEffect(() => {
        setDraft(value);
    }, [value]);
    if (locked) {
        return (
            <div className="flex min-w-0 flex-1 items-start gap-1.5">
                <div className="min-w-0 flex-1 text-[13px] leading-5 text-[var(--st-t1)]" data-translate-source-locked="">
                    {value}
                </div>
                <button
                    type="button"
                    onClick={onToggleLock}
                    title={unlockLabel}
                    aria-label={unlockLabel}
                    data-translate-source-unlock=""
                    className="mt-0.5 shrink-0 rounded p-0.5 text-[var(--st-t3)] transition-colors hover:text-[var(--st-t1)]"
                >
                    <Lock className="h-3.5 w-3.5" />
                </button>
            </div>
        );
    }
    return (
        <div className="flex min-w-0 flex-1 items-start gap-1.5">
            <textarea
                autoFocus
                value={draft}
                rows={1}
                onChange={(event) => setDraft(event.target.value)}
                onBlur={() => {
                    if (draft.trim() === value) return;
                    if (!draft.trim()) {
                        setDraft(value);
                        return;
                    }
                    onCommit(draft);
                }}
                data-translate-source-input=""
                className="min-w-0 flex-1 resize-y rounded border border-[color:var(--st-line)] bg-transparent px-1.5 py-1 text-[13px] leading-5 text-[var(--st-t1)]"
            />
            <button
                type="button"
                onClick={onToggleLock}
                title={lockLabel}
                aria-label={lockLabel}
                data-translate-source-lock=""
                className="mt-1 shrink-0 rounded p-0.5 text-[var(--st-t3)] transition-colors hover:text-[var(--st-t1)]"
            >
                <LockOpen className="h-3.5 w-3.5" />
            </button>
        </div>
    );
};

const ContentSection: React.FC = () => {
    const { t, i18n } = useTranslation();
    const mode = useLyricsWorkspaceStore(state => state.mode);
    // 逐字稿模式下这一页只剩原文、注音与只读译文：译文编辑归翻译工作台。
    const translationMode = mode === 'translation';
    const translationSong = useLyricsWorkspaceStore(state => state.translationSong);
    const currentSong = usePlaybackStore(state => state.currentSong);
    const queued = usePlaybackStore(state => state.playQueue);
    const target = currentSong ?? queued.at(0) ?? null;
    // 译文的「目标语言」是给人看的语言（zh/ja/…），别和上面那个「正在播的歌」混成一个名字。
    const bilingualTarget = userLanguageOfLocale(i18n.language);
    // 草稿按本地歌曲 id 存（与第 1、3 步一致）。用 target.id 会指向另一个键，于是「第二步是空的」。
    const songId = translationMode
        ? translationSong?.id ?? null
        : target && isLocalPlaybackSong(target) ? target.localRef.songId : null;

    const [draft, setDraft] = useState<LyricsDraft | null>(null);
    const [rows, setRows] = useState<EditableDraftLine[]>([]);
    const [selected, setSelected] = useState<ReadonlySet<number>>(new Set());
    const [busy, setBusy] = useState<'translate' | null>(null);
    const [writing, setWriting] = useState(false);
    const [note, setNote] = useState<string | null>(null);
    const [failure, setFailure] = useState<string | null>(null);
    const [reading, setReading] = useState(true);
    const [unlockedSource, setUnlockedSource] = useState<ReadonlySet<number>>(new Set());
    /** 失焦触发的最近一次译文保存：点「暂存草稿」/「写入曲库」前先等它落盘，免得拿旧草稿覆盖。 */
    const pendingSave = useRef<Promise<void> | null>(null);
    /** 当前打开的歌曲：连点多个输入框时，旧保存完成不得覆盖切歌后的编辑内容。 */
    const songIdRef = useRef<string | null>(null);
    songIdRef.current = songId;

    const adopt = useCallback((next: LyricsDraft | null) => {
        setDraft(next);
        const lines = next ? readDraftLines(next.fia) : [];
        setRows(lines);
        setSelected(new Set(lines.map(line => line.index)));
    }, []);

    // A draft is the unit of work here. When the song has none yet, the lyrics it already has are
    // turned into one, so translation always has somewhere to live (and survives closing the panel).
    const load = useCallback(async () => {
        if (!songId) {
            adopt(null);
            setReading(false);
            return;
        }
        setReading(true);
        // 连带识别这份文本里已经存在的译文：直接从第 3 步进来时，译文栏不该是空的。
        adopt(await openTranslationDraft(songId, 'system', bilingualTarget));
        setReading(false);
    }, [adopt, bilingualTarget, songId]);

    useEffect(() => {
        void load();
    }, [load]);

    useEffect(() => {
        setUnlockedSource(new Set());
    }, [songId]);

    const allSelected = rows.length > 0 && selected.size === rows.length;
    const selectedCount = selected.size;

    const toggle = (index: number) => {
        setSelected((previous) => {
            const next = new Set(previous);
            if (next.has(index)) next.delete(index);
            else next.add(index);
            return next;
        });
        setNote(null);
        setFailure(null);
    };

    const toggleAll = () => {
        setSelected(allSelected ? new Set() : new Set(rows.map(line => line.index)));
        setNote(null);
        setFailure(null);
    };

    const run = async () => {
        if (!draft) return;
        const picked = [...selected];
        if (picked.length === 0) {
            setFailure(t('lyricsWorkspace.translateNoSelection'));
            return;
        }
        // 「翻译为中文」对本来就是中文的行是破坏性的，选中的行里先把它们摘掉，全中文就直接说清楚。
        const indices = picked.filter((index) => {
            const line = rows.find(item => item.index === index);
            return line ? !looksChinese(line.text) : true;
        });
        if (indices.length === 0) {
            setNote(t('lyricsWorkspace.translateAlreadyChinese'));
            setFailure(null);
            return;
        }
        // 歌名/歌手/专辑一起发过去，模型才知道「阿刁」是人名、「Faye」是歌手，不会硬翻。
        const songContext = currentSong ? {
            title: currentSong.name,
            artist: currentSong.artists.map(artist => artist.name).join(' / '),
            album: currentSong.album.name,
        } : undefined;
        setBusy('translate');
        setNote(null);
        setFailure(null);
        await pendingSave.current?.catch(() => undefined);
        const latest = (await getLyricsDraft(draft.songId).catch(() => null)) ?? draft;
        if (songIdRef.current !== latest.songId) {
            setBusy(null);
            return;
        }
        const result = await translateDraftLines(latest, indices, translateLanguageLabel(i18n.language), { context: songContext });
        setBusy(null);
        if (!result.ok) {
            setFailure(t(FAILURE_KEYS[result.failure]));
            return;
        }
        if (songIdRef.current !== latest.songId) return;
        adopt(result.draft);
        setNote(t('lyricsWorkspace.translateDone', { lines: result.lines }));
    };

    /** 连续编辑串行落盘，每次都基于最新草稿应用本次改动。 */
    const queueEdit = (apply: (fia: string) => string | null | undefined): void => {
        if (!draft) return;
        const { songId: targetSongId } = draft;
        const task = (pendingSave.current ?? Promise.resolve())
            .catch(() => undefined)
            .then(async () => {
                const latest = (await getLyricsDraft(targetSongId).catch(() => null)) ?? draft;
                const fia = apply(latest.fia);
                if (!fia) return;
                const saved = await saveLyricsDraft({
                    songId: latest.songId,
                    kind: latest.kind,
                    fia,
                    lines: readDraftLines(fia).length,
                    chars: latest.chars,
                    refined: latest.refined,
                    params: latest.params,
                    source: latest.source,
                    restored: latest.restored,
                });
                if (!saved) {
                    setFailure(t('lyricsWorkspace.translateWriteFailed'));
                    return;
                }
                if (songIdRef.current !== saved.songId) return;
                adopt(saved);
            });
        pendingSave.current = task;
    };

    // Editing an annotation writes it straight back into the draft: a machine translation the user
    // has fixed up is worth keeping even if they close the panel before saving it to the library.
    const editAnnotation = (index: number, value: string): void => {
        const layer = { translations: new Map([[index, value]]) };
        queueEdit(fia => writeLineAnnotations(fia, layer));
    };

    // 原文默认锁住，点一行旁边的锁形按钮才变成可编辑；失焦时只改这一行的正文，
    // 保留它的译文、时间轴和其余所有行（日语歌里模型翻错的原文常要手工修）。
    const editSource = (index: number, value: string): void => {
        const text = value.trim();
        if (!text) return;
        queueEdit(fia => applyDraftEditsPreservingWords(fia, { texts: new Map([[index, text]]) }));
    };

    /** 暂存：把当前草稿原样落盘。写进曲库在「写入曲库」按钮里做（第 2/3/4 步共用同一动作）。 */
    const stashDraft = async () => {
        if (!draft) return;
        await pendingSave.current?.catch(() => undefined);
        const latest = (await getLyricsDraft(draft.songId).catch(() => null)) ?? draft;
        const saved = await saveLyricsDraft({
            songId: latest.songId,
            kind: latest.kind,
            fia: latest.fia,
            lines: readDraftLines(latest.fia).length,
            chars: latest.chars,
            refined: latest.refined,
            params: latest.params,
            source: latest.source,
            restored: latest.restored,
        });
        if (!saved) {
            setFailure(t('lyricsWorkspace.translateWriteFailed'));
            return;
        }
        adopt(saved);
        setNote(t('lyricsWorkspace.translateAccepted'));
    };

    /** 写入曲库：与第 4 步同一个动作、同一句文案，写完后重新打开草稿（草稿已被删，会在曲库里认出已写入的歌词）。 */
    const writeLibrary = async () => {
        if (!draft || writing) return;
        setWriting(true);
        setNote(null);
        setFailure(null);
        await pendingSave.current?.catch(() => undefined);
        const result = await writeTranslationToLibrary(draft.songId, bilingualTarget, 'system').catch(() => null);
        setWriting(false);
        if (!result) {
            setFailure(t('lyricsTranslation.previewWriteFailed'));
            return;
        }
        if (result.translated === 0) {
            setNote(t('lyricsTranslation.previewWriteNothing'));
            return;
        }
        setNote(t('lyricsTranslation.previewWriteDone', { lines: result.lines, translated: result.translated }));
        await load();
    };

    const discardDraft = async () => {
        if (!draft) return;
        await pendingSave.current?.catch(() => undefined);
        await deleteLyricsDraft(draft.songId);
        setNote(null);
        setFailure(null);
        await load();
    };

    const meta = useMemo(() => (draft ? t('lyricsWorkspace.translateDraftMeta', { count: rows.length }) : null), [draft, rows.length, t]);

    if (reading) {
        return (
            <div className="flex h-full min-h-0 flex-col gap-2">
                <Hint>{t('lyricsWorkspace.sourceExistingReading')}</Hint>
            </div>
        );
    }

    if (!draft) {
        return (
            <div className="flex h-full min-h-0 flex-col gap-2">
                <Hint>{t('lyricsWorkspace.translateEmptyDraftHint')}</Hint>
            </div>
        );
    }

    return (
        <div className="flex h-full min-h-0 flex-col gap-2">
            <Bar testId="translate-bar">
                <div className="flex flex-wrap items-center gap-1.5">
                    <Btn tone="plain" onClick={toggleAll} testId="translate-select-all">
                        <Check className="h-3.5 w-3.5" />
                        {t('lyricsWorkspace.translateSelectAll')}
                    </Btn>
                    <Hint>{t('lyricsWorkspace.translateSelectedCount', { count: selectedCount })}</Hint>
                    {translationMode ? (
                        <Btn tone="primary" onClick={() => void run()} disabled={busy !== null} testId="translate-run">
                            {busy === 'translate' ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Languages className="h-3.5 w-3.5" />}
                            {busy === 'translate' ? t('lyricsWorkspace.translateRunning') : t('lyricsWorkspace.translateButton', { language: translateLanguageLabel(i18n.language) })}
                        </Btn>
                    ) : null}
                    <Btn tone="primary" onClick={() => void stashDraft()} testId="translate-accept">
                        {t('lyricsWorkspace.translateAccept')}
                    </Btn>
                    {translationMode ? (
                        <Btn tone="primary" onClick={() => void writeLibrary()} disabled={busy !== null || writing} testId="translate-write-library">
                            {writing ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : null}
                            {writing ? t('lyricsTranslation.previewWriting') : t('lyricsTranslation.previewWriteLibrary')}
                        </Btn>
                    ) : null}
                    <Btn tone="plain" onClick={() => void discardDraft()} testId="translate-discard">
                        <Trash2 className="h-3.5 w-3.5" />
                        {t('lyricsWorkspace.translateDiscard')}
                    </Btn>
                </div>
                <div className="mt-1 flex flex-wrap items-center gap-2">
                    {meta ? <Hint>{meta}</Hint> : null}
                    <Hint>{failure ?? note ?? t('lyricsWorkspace.translateEditHint')}</Hint>
                </div>
            </Bar>

            <div className="flex min-h-0 flex-1 flex-col gap-2 overflow-y-auto pr-1" data-lyrics-workspace-translate-list>
                {rows.map((line) => {
                    const checked = selected.has(line.index);
                    return (
                        <div
                            key={line.index}
                            className={`rounded-md border px-2 py-1.5 ${checked ? 'border-[color:var(--st-line2)]' : 'border-[color:var(--st-line)]'}`}
                            data-translate-line={line.index}
                        >
                            <div className="flex items-start gap-2">
                                <input
                                    type="checkbox"
                                    checked={checked}
                                    onChange={() => toggle(line.index)}
                                    className="mt-1"
                                    aria-label={t('lyricsWorkspace.translateSelectAll')}
                                />
                                {translationMode ? (
                                    <SourceField
                                        value={line.text}
                                        locked={!unlockedSource.has(line.index)}
                                        unlockLabel={t('lyricsWorkspace.translateSourceUnlock')}
                                        lockLabel={t('lyricsWorkspace.translateSourceLock')}
                                        onToggleLock={() => setUnlockedSource((previous) => {
                                            const next = new Set(previous);
                                            if (next.has(line.index)) next.delete(line.index);
                                            else next.add(line.index);
                                            return next;
                                        })}
                                        onCommit={(value) => editSource(line.index, value)}
                                    />
                                ) : (
                                    <div className="min-w-0 flex-1 text-[13px] leading-5 text-[var(--st-t1)]">{line.text}</div>
                                )}
                            </div>
                            <div className="mt-1 flex flex-col gap-1 pl-6">
                                {translationMode ? (
                                    <AnnotationField
                                        label={t('lyricsWorkspace.translateTranslationLabel')}
                                        value={line.translation ?? ''}
                                        rows={1}
                                        testId={`translation-${line.index}`}
                                        onCommit={(value) => editAnnotation(line.index, value)}
                                    />
                                ) : (
                                    <div className="flex flex-col gap-0.5">
                                        <span className="text-[11px] text-[var(--st-t3)]">{t('lyricsWorkspace.translateTranslationLabel')}</span>
                                        <div
                                            className="min-h-[22px] rounded border border-[color:var(--st-line)] px-1.5 py-1 text-[12px] text-[var(--st-t1)]"
                                            data-translation-readonly={line.index}
                                        >
                                            {line.translation?.trim()
                                                ? line.translation
                                                : <span className="text-[var(--st-t3)]">{t('lyricsWorkspace.translationReadOnlyEmpty')}</span>}
                                        </div>
                                    </div>
                                )}
                            </div>
                        </div>
                    );
                })}
            </div>
        </div>
    );
};

export default ContentSection;
