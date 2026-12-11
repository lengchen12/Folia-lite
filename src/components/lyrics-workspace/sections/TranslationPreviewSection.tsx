import React, { useCallback, useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Loader2 } from 'lucide-react';
import { useLyricsWorkspaceStore } from '../../../stores/useLyricsWorkspaceStore';
import { acceptTranslationDraft, loadWorkspaceLyrics, openTranslationDraft } from '../../../services/lyrics/lyricsDraftActions';
import { buildBilingualPairs, type BilingualPairRow } from '../../../services/lyrics/bilingualRepair';
import { userLanguageOfLocale } from '../../../services/lyrics/lyricsLanguage';
import { readDraftLines } from '../../../utils/lyrics/lyricsDraftEdit';
import { Btn, Group, Hint } from '../ui';

// src/components/lyrics-workspace/sections/TranslationPreviewSection.tsx
// 翻译工作台第四步：按播放器里的样子给「一行原文 + 一行译文」。
//
// 它不是两栏对照表——歌词一旦写进曲库，播放器就是上下两行叠着显示；这里先给同样的样子，
// 让人确认「写成这样对不对」。内容取自草稿（`loadWorkspaceLyrics` 草稿优先），
// 所以第三步暂存过的译文在这里一定看得见；右上的「写入曲库」把草稿落盘成 fia + tlrc 两个槽位。
type LoadStatus = 'loading' | 'ready' | 'empty';

const TranslationPreviewSection: React.FC = () => {
    const { t, i18n } = useTranslation();
    const song = useLyricsWorkspaceStore(state => state.translationSong);
    const songId = song?.id ?? null;
    const target = userLanguageOfLocale(i18n.language);
    const [status, setStatus] = useState<LoadStatus>('loading');
    const [rows, setRows] = useState<BilingualPairRow[]>([]);
    const [fromDraft, setFromDraft] = useState(false);
    const [writing, setWriting] = useState(false);
    const [written, setWritten] = useState<{ lines: number; translated: number } | null>(null);
    const [writeFailed, setWriteFailed] = useState(false);

    const load = useCallback(async () => {
        if (!songId) {
            setStatus('empty');
            setRows([]);
            return;
        }
        setStatus('loading');
        const view = await loadWorkspaceLyrics(songId).catch(() => null);
        if (!view) {
            setStatus('empty');
            setRows([]);
            setFromDraft(false);
            return;
        }
        // 配对失败（数据脏到脚本都分不出来）时退回「一行原文、没有译文」，
        // 不能因为一次计算异常就把整页打成白屏。
        let pairs: BilingualPairRow[];
        try {
            pairs = buildBilingualPairs(readDraftLines(view.fia), target, view.draft?.restored ?? []);
        } catch {
            pairs = readDraftLines(view.fia).map((line, index) => ({ index, text: line.text, translation: '', startMs: 0 }));
        }
        setRows(pairs);
        setFromDraft(view.fromDraft);
        setStatus(pairs.length > 0 ? 'ready' : 'empty');
    }, [songId, target]);

    useEffect(() => {
        setWritten(null);
        setWriteFailed(false);
        void load();
    }, [load]);

    const translated = rows.filter(row => row.translation.trim().length > 0).length;
    const canWrite = translated > 0 && !writing;

    const writeToLibrary = async () => {
        if (!songId || writing) return;
        setWriting(true);
        setWriteFailed(false);
        try {
            // 从第 2 步识别过就有草稿；万一直接点进第 4 步，这里按默认来源补建一份再认出译文，
            // 不能让「没有草稿」把「写入曲库」整个挡掉（用户 2026-12-11 第 4 条）。
            let view = await loadWorkspaceLyrics(songId);
            if (!view?.draft) {
                const created = await openTranslationDraft(songId, 'system', target);
                view = created ? await loadWorkspaceLyrics(songId) : view;
            }
            if (!view?.draft) {
                setWriteFailed(true);
                return;
            }
            const result = await acceptTranslationDraft(view.draft, target);
            if (!result) {
                setWriteFailed(true);
                return;
            }
            setWritten(result);
            // 写完草稿就没了，重读一遍让「内容来源」从草稿切到曲库。
            await load();
        } catch {
            setWriteFailed(true);
        } finally {
            setWriting(false);
        }
    };

    if (!songId) {
        return <Hint>{t('lyricsTranslation.pickSongFirst')}</Hint>;
    }

    return (
        <div className="flex min-h-0 flex-1 flex-col gap-2" data-translation-preview="">
            <div className="flex flex-wrap items-center gap-2" data-translation-preview-bar="">
                <span className="text-[11.5px] text-[var(--st-t3)]" data-translation-preview-source-of="">
                    {t('lyricsTranslation.previewSourceLabel', {
                        source: fromDraft
                            ? t('lyricsTranslation.previewSourceDraft')
                            : t('lyricsTranslation.previewSourceLibrary'),
                    })}
                </span>
                <span className="text-[11.5px] text-[var(--st-t3)]" data-translation-preview-count="">
                    {t('lyricsTranslation.previewTranslatedCount', { translated, lines: rows.length })}
                </span>
                <div className="ml-auto flex items-center gap-2">
                    {written ? (
                        <span className="text-[11.5px] text-[var(--st-t2)]" data-translation-preview-written="">
                            {t('lyricsTranslation.previewWriteDone', { lines: written.lines, translated: written.translated })}
                        </span>
                    ) : null}
                    <Btn tone="primary" onClick={() => void writeToLibrary()} disabled={!canWrite} testId="translation-preview-write">
                        {writing ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : null}
                        {writing
                            ? t('lyricsTranslation.previewWriting')
                            : t('lyricsTranslation.previewWriteLibrary')}
                    </Btn>
                </div>
            </div>
            {writeFailed || !(fromDraft || translated > 0) ? (
                <Hint>
                    {writeFailed
                        ? t('lyricsTranslation.previewWriteFailed')
                        : t('lyricsTranslation.previewWriteNothing')}
                </Hint>
            ) : null}
            <Group>
                <div
                    className="max-h-[520px] min-h-0 overflow-y-auto px-1"
                    data-translation-preview-pairs=""
                >
                    {status === 'loading' ? (
                        <div className="py-2 text-[13px] text-[var(--st-t3)]">{t('lyricsTranslation.plainLoading')}</div>
                    ) : rows.length === 0 ? (
                        <div className="py-2 text-[13px] text-[var(--st-t3)]">{t('lyricsTranslation.plainNoLyrics')}</div>
                    ) : (
                        rows.map(row => (
                            <div
                                key={row.index}
                                className="flex flex-col gap-0.5 border-b border-[color:var(--st-line)] py-1.5 last:border-b-0"
                                data-translation-preview-pair={row.index}
                            >
                                <div
                                    className="break-words text-[13px] leading-5 text-[var(--st-t1)]"
                                    data-translation-preview-source=""
                                >
                                    {row.text}
                                </div>
                                <div
                                    className={`break-words text-[12px] leading-5 ${row.translation.trim() ? 'text-[var(--st-t3)]' : 'italic text-[var(--st-t3)] opacity-60'}`}
                                    data-translation-preview-target=""
                                >
                                    {row.translation.trim() ? row.translation : t('lyricsTranslation.previewUntranslated')}
                                </div>
                            </div>
                        ))
                    )}
                </div>
            </Group>
        </div>
    );
};

export default TranslationPreviewSection;
