import React, { useMemo, useState } from 'react';
import { Check, Merge, Trash2, X } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { readDraftLines, reviseDraftFia } from '../../utils/lyrics/lyricsDraftEdit';
import { Btn, Hint } from './ui';

// src/components/lyrics-workspace/DraftEditor.tsx
// 草稿的行列表：改字、删行、与下一行合并。保存时把行级修改拼回 `.fia`，
// 被改过的行只保留「整行一个词」的时间，避免逐字高亮错位。
type Props = {
    fia: string;
    onSave: (nextFia: string) => void;
    onCancel: () => void;
};

const DraftEditor: React.FC<Props> = ({ fia, onSave, onCancel }) => {
    const { t } = useTranslation();
    const original = useMemo(() => readDraftLines(fia), [fia]);
    const [texts, setTexts] = useState<Map<number, string>>(() => new Map());
    const [deleted, setDeleted] = useState<Set<number>>(() => new Set());
    const [merged, setMerged] = useState<Set<number>>(() => new Set());

    const textOf = (index: number): string => texts.get(index) ?? original.at(index)?.text ?? '';

    const editText = (index: number, value: string) => {
        setTexts(previous => {
            const next = new Map(previous);
            next.set(index, value);
            return next;
        });
    };

    const toggleDeleted = (index: number) => {
        setDeleted(previous => {
            const next = new Set(previous);
            if (next.has(index)) next.delete(index);
            else next.add(index);
            return next;
        });
    };

    const toggleMerged = (index: number) => {
        setMerged(previous => {
            const next = new Set(previous);
            if (next.has(index)) next.delete(index);
            else next.add(index);
            return next;
        });
    };

    const save = () => {
        const nextFia = reviseDraftFia(fia, texts, deleted, merged);
        if (nextFia) onSave(nextFia);
    };

    const visible = original.filter(line => !deleted.has(line.index));

    return (
        <div className="flex flex-col gap-2" data-lyrics-workspace-editor="">
            <Hint>{t('lyricsWorkspace.editorHint', { lines: visible.length })}</Hint>
            <div className="flex max-h-[330px] flex-col gap-1.5 overflow-y-auto pr-1">
                {original.map(line => {
                    const gone = deleted.has(line.index);
                    return (
                        <div
                            key={line.index}
                            data-lyrics-draft-line={line.index}
                            className={`flex items-start gap-1.5 ${gone ? 'opacity-40' : ''}`}
                        >
                            <input
                                value={textOf(line.index)}
                                onChange={event => editText(line.index, event.target.value)}
                                disabled={gone}
                                className="min-w-0 flex-1 rounded-md border border-[color:var(--st-line)] bg-transparent px-2 py-1 text-[12.5px] leading-[18px] text-[color:var(--st-t1)] outline-none focus:border-[color:var(--st-t2)]"
                            />
                            <button
                                type="button"
                                title={t('lyricsWorkspace.editorDelete')}
                                onClick={() => toggleDeleted(line.index)}
                                className="mt-0.5 rounded-md p-1 text-[color:var(--st-t3)] hover:bg-[var(--st-fill2)] hover:text-[color:var(--st-t1)]"
                            >
                                <Trash2 size={13} strokeWidth={1.9} />
                            </button>
                            <button
                                type="button"
                                title={t('lyricsWorkspace.editorMerge')}
                                disabled={gone || line.index === original.length - 1}
                                onClick={() => toggleMerged(line.index)}
                                className={`mt-0.5 rounded-md p-1 hover:bg-[var(--st-fill2)] disabled:opacity-30 ${
                                    merged.has(line.index) ? 'text-[color:var(--st-t1)]' : 'text-[color:var(--st-t3)]'
                                }`}
                            >
                                <Merge size={13} strokeWidth={1.9} />
                            </button>
                        </div>
                    );
                })}
            </div>
            <div className="flex items-center gap-2">
                <Btn tone="primary" testId="editor-save" onClick={save}>
                    <Check size={13} strokeWidth={2} />
                    {t('lyricsWorkspace.editorSave')}
                </Btn>
                <Btn testId="editor-cancel" onClick={onCancel}>
                    <X size={13} strokeWidth={1.9} />
                    {t('lyricsWorkspace.cancel')}
                </Btn>
            </div>
        </div>
    );
};

export default DraftEditor;
