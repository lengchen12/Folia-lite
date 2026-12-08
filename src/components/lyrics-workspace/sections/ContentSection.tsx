import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { Check, Languages, Loader2, Trash2 } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { usePlaybackStore } from '../../../stores/usePlaybackStore';
import { isLocalPlaybackSong } from '../../../utils/appPlaybackGuards';
import { loadCurrentLyricsFia } from '../../../services/lyrics/lyricsDraftActions';
import { deleteLyricsDraft, getLyricsDraft, saveLyricsDraft } from '../../../services/lyrics/lyricsDraft';
import {
    romanizeDraftLines,
    translateDraftLines,
    type LyricAnnotateFailure,
} from '../../../services/lyrics/lyricsAnnotate';
import type { LyricsDraft } from '../../../services/lyrics/lyricsDraftModel';
import { readDraftLines, writeLineAnnotations, type EditableDraftLine } from '../../../utils/lyrics/lyricsDraftEdit';
import { looksChinese } from '../../../utils/lyrics/lyricsLanguage';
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

const TRANSLATE_LANGUAGE = '中文';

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

const ContentSection: React.FC = () => {
    const { t } = useTranslation();
    const currentSong = usePlaybackStore(state => state.currentSong);
    const queued = usePlaybackStore(state => state.playQueue);
    const target = currentSong ?? queued.at(0) ?? null;
    // 草稿按本地歌曲 id 存（与第 1、3 步一致）。用 target.id 会指向另一个键，于是「第二步是空的」。
    const songId = target && isLocalPlaybackSong(target) ? target.localRef.songId : null;

    const [draft, setDraft] = useState<LyricsDraft | null>(null);
    const [rows, setRows] = useState<EditableDraftLine[]>([]);
    const [selected, setSelected] = useState<ReadonlySet<number>>(new Set());
    const [busy, setBusy] = useState<'translate' | 'romanize' | null>(null);
    const [note, setNote] = useState<string | null>(null);
    const [failure, setFailure] = useState<string | null>(null);
    const [reading, setReading] = useState(true);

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
        const existing = await getLyricsDraft(songId);
        if (existing) {
            adopt(existing);
            setReading(false);
            return;
        }
        const fia = await loadCurrentLyricsFia(songId);
        if (!fia) {
            adopt(null);
            setReading(false);
            return;
        }
        const saved = await saveLyricsDraft({
            songId,
            kind: 'import',
            fia,
            lines: readDraftLines(fia).length,
            chars: 0,
            refined: false,
        });
        adopt(saved);
        setReading(false);
    }, [adopt, songId]);

    useEffect(() => {
        void load();
    }, [load]);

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

    const run = async (kind: 'translate' | 'romanize') => {
        if (!draft) return;
        const picked = [...selected];
        if (picked.length === 0) {
            setFailure(t('lyricsWorkspace.translateNoSelection'));
            return;
        }
        // 「翻译为中文」对本来就是中文的行是破坏性的，选中的行里先把它们摘掉，全中文就直接说清楚。
        const indices = kind === 'translate'
            ? picked.filter((index) => {
                const line = rows.find(item => item.index === index);
                return line ? !looksChinese(line.text) : true;
            })
            : picked;
        if (indices.length === 0) {
            setNote(t('lyricsWorkspace.translateAlreadyChinese'));
            setFailure(null);
            return;
        }
        setBusy(kind);
        setNote(null);
        setFailure(null);
        const result = kind === 'translate'
            ? await translateDraftLines(draft, indices, TRANSLATE_LANGUAGE)
            : await romanizeDraftLines(draft, indices);
        setBusy(null);
        if (!result.ok) {
            setFailure(t(FAILURE_KEYS[result.failure]));
            return;
        }
        adopt(result.draft);
        setNote(t(kind === 'translate' ? 'lyricsWorkspace.translateDone' : 'lyricsWorkspace.translateRomanizeDone', { count: result.lines }));
    };

    // Editing an annotation writes it straight back into the draft: a machine translation the user
    // has fixed up is worth keeping even if they close the panel before saving it to the library.
    const editAnnotation = async (index: number, kind: 'translation' | 'romanization', value: string) => {
        if (!draft) return;
        const layer = kind === 'translation'
            ? { translations: new Map([[index, value]]) }
            : { romanizations: new Map([[index, value]]) };
        const fia = writeLineAnnotations(draft.fia, layer);
        if (!fia) return;
        const saved = await saveLyricsDraft({
            songId: draft.songId,
            kind: draft.kind,
            fia,
            lines: readDraftLines(fia).length,
            chars: draft.chars,
            refined: draft.refined,
            params: draft.params,
        });
        if (!saved) {
            setFailure(t('lyricsWorkspace.translateWriteFailed'));
            return;
        }
        adopt(saved);
    };

    /** 暂存：把当前草稿原样落盘。写进曲库在第 5 步做。 */
    const stashDraft = async () => {
        if (!draft) return;
        const saved = await saveLyricsDraft({
            songId: draft.songId,
            kind: draft.kind,
            fia: draft.fia,
            lines: readDraftLines(draft.fia).length,
            chars: draft.chars,
            refined: draft.refined,
            params: draft.params,
        });
        if (!saved) {
            setFailure(t('lyricsWorkspace.translateWriteFailed'));
            return;
        }
        adopt(saved);
        setNote(t('lyricsWorkspace.translateAccepted'));
    };

    const discardDraft = async () => {
        if (!draft) return;
        await deleteLyricsDraft(draft.songId);
        setNote(null);
        setFailure(null);
        await load();
    };

    const meta = useMemo(() => (draft ? t('lyricsWorkspace.translateDraftMeta', { count: rows.length }) : null), [draft, rows.length, t]);

    if (reading) {
        return <Hint>{t('lyricsWorkspace.sourceExistingReading')}</Hint>;
    }

    if (!draft) {
        return <Hint>{t('lyricsWorkspace.translateEmptyDraftHint')}</Hint>;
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
                    <Btn tone="primary" onClick={() => void run('translate')} disabled={busy !== null} testId="translate-run">
                        {busy === 'translate' ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Languages className="h-3.5 w-3.5" />}
                        {busy === 'translate' ? t('lyricsWorkspace.translateRunning') : t('lyricsWorkspace.translateButton')}
                    </Btn>
                    <Btn onClick={() => void run('romanize')} disabled={busy !== null} testId="romanize-run">
                        {busy === 'romanize' ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Languages className="h-3.5 w-3.5" />}
                        {busy === 'romanize' ? t('lyricsWorkspace.translateRomanizeRunning') : t('lyricsWorkspace.translateRomanizeButton')}
                    </Btn>
                    <Btn tone="primary" onClick={() => void stashDraft()} testId="translate-accept">
                        {t('lyricsWorkspace.translateAccept')}
                    </Btn>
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
                                <div className="min-w-0 flex-1 text-[13px] leading-5 text-[var(--st-t1)]">{line.text}</div>
                            </div>
                            <div className="mt-1 flex flex-col gap-1 pl-6">
                                <AnnotationField
                                    label={t('lyricsWorkspace.translateTranslationLabel')}
                                    value={line.translation ?? ''}
                                    rows={1}
                                    testId={`translation-${line.index}`}
                                    onCommit={(value) => void editAnnotation(line.index, 'translation', value)}
                                />
                                <AnnotationField
                                    label={t('lyricsWorkspace.translateRomanizationLabel')}
                                    value={line.romanization ?? ''}
                                    rows={1}
                                    testId={`romanization-${line.index}`}
                                    onCommit={(value) => void editAnnotation(line.index, 'romanization', value)}
                                />
                            </div>
                        </div>
                    );
                })}
            </div>
        </div>
    );
};

export default ContentSection;
