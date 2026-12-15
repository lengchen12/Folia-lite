import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import ConfirmDialog from '../../../../shared/ConfirmDialog';
import {
    IgnoreFileError,
    listIgnoreRoots,
    loadIgnoreSongSnapshot,
    planIgnorePreview,
    readIgnoreFile,
    removeIgnoreRuleFromText,
    writeIgnoreFile,
    type IgnoreFileFailure,
    type IgnorePreview,
    type IgnoreRootEntry,
    type IgnoreSongSnapshot,
} from '../../../../../services/localLibraryIgnoreFiles';
import type { FoliaIgnoreRuleDescription } from '../../../../../utils/foliaIgnore';
import { Button, Group, Row, Status, TextArea, useSettingsKitTheme } from '../../kit';
import { useSettingsPage } from '../settingsPageContext';
import { IGNORE_RULES, O } from './options';

// src/components/modal/settings/pages/storage/IgnoreRulesGroup.tsx
// The 忽略规则 card of the 应用数据 page: one row for each imported library folder, and under it an
// editor for that folder's .foliaignore — the whole text, the rules it parses to, and how many songs
// it would take out of the library right now.
//
// Editing never starts from an empty template: the file is read from disk when the editor opens and
// after "read from disk again", and only the newest read is used, so an outside change wins over a
// half-read one. Saving asks first when the text would take songs out, and a write that fails says
// why here instead of claiming success. Removing a rule only puts the text back (and saves it); no
// scan is started from this card. Edits not saved yet are not dropped for another folder, a reload
// or closing the editor without asking first.

const REASON_KEY: Record<IgnoreFileFailure, string> = {
    permission: 'options.ignoreRulesReasonPermission',
    busy: 'options.ignoreRulesReasonBusy',
    readonly: 'options.ignoreRulesReasonReadonly',
    missing: 'options.ignoreRulesReasonMissing',
    unknown: 'options.ignoreRulesReasonUnknown',
};

const shapeKeyOf = (rule: FoliaIgnoreRuleDescription): string | null => {
    if (rule.negated) return 'options.ignoreRulesShapeException';
    if (rule.directoryOnly) return 'options.ignoreRulesShapeDirectory';
    if (rule.glob) return 'options.ignoreRulesShapeGlob';
    return null;
};

/** A save waiting on its confirmation: the text, and what it would take out. */
type PendingWrite = { text: string; removed: number };

export const IgnoreRulesGroup: React.FC = () => {
    const { t } = useTranslation();
    const { isElectron } = useSettingsPage();
    const { isDaylight } = useSettingsKitTheme();

    const [roots, setRoots] = useState<IgnoreRootEntry[]>([]);
    const [loading, setLoading] = useState(true);
    const [listFailure, setListFailure] = useState<IgnoreFileFailure | null>(null);
    const [editing, setEditing] = useState<string | null>(null);
    const [text, setText] = useState('');
    // The text as read (or as last saved): the editor has changes of its own while `text` differs.
    const [originalText, setOriginalText] = useState('');
    const [reading, setReading] = useState(false);
    const [readFailure, setReadFailure] = useState<IgnoreFileFailure | null>(null);
    const [songs, setSongs] = useState<readonly IgnoreSongSnapshot[]>([]);
    const [saving, setSaving] = useState(false);
    const [saveFailure, setSaveFailure] = useState<IgnoreFileFailure | null>(null);
    const [saved, setSaved] = useState(false);
    const [pending, setPending] = useState<PendingWrite | null>(null);
    /** What to do once the user agrees to drop the editor's unsaved changes. */
    const [discardThen, setDiscardThen] = useState<(() => void) | null>(null);
    // Reads can finish out of order; only the newest one may write the editor.
    const readToken = useRef(0);
    // Listings can finish out of order too; only the newest one may write the folder rows.
    const listToken = useRef(0);

    const root = editing ? roots.find(entry => entry.rootFolderName === editing) ?? null : null;
    const reasonText = useCallback((failure: IgnoreFileFailure) => t(REASON_KEY[failure]), [t]);

    const refresh = useCallback(async () => {
        const token = listToken.current + 1;
        listToken.current = token;
        setLoading(true);
        try {
            const next = await listIgnoreRoots();
            if (listToken.current !== token) return;
            setRoots(next);
            setListFailure(null);
        } catch (error) {
            if (listToken.current !== token) return;
            setListFailure(error instanceof IgnoreFileError ? error.code : 'unknown');
        } finally {
            if (listToken.current === token) setLoading(false);
        }
    }, []);

    useEffect(() => {
        if (!isElectron) return;
        void refresh();
    }, [isElectron, refresh]);

    /** Open (or re-open) the editor on what is on disk now; a later open always beats an earlier one. */
    const openEditor = useCallback(async (rootFolderName: string) => {
        const token = readToken.current + 1;
        readToken.current = token;
        setEditing(rootFolderName);
        setReading(true);
        setReadFailure(null);
        setSaveFailure(null);
        setSaved(false);
        setText('');
        setOriginalText('');
        setSongs([]);
        try {
            const [content, snapshot] = await Promise.all([readIgnoreFile(rootFolderName), loadIgnoreSongSnapshot()]);
            if (readToken.current !== token) return;
            setText(content.text);
            setOriginalText(content.text);
            setSongs(snapshot);
        } catch (error) {
            if (readToken.current !== token) return;
            setReadFailure(error instanceof IgnoreFileError ? error.code : 'unknown');
        } finally {
            if (readToken.current === token) setReading(false);
        }
    }, []);

    const closeEditor = useCallback(() => {
        readToken.current += 1;
        setEditing(null);
        setText('');
        setOriginalText('');
        setReadFailure(null);
        setSaveFailure(null);
        setSaved(false);
        setPending(null);
    }, []);

    const hasUnsavedChanges = editing !== null && !reading && text !== originalText;
    /** Runs `action` at once, or after asking when the open editor has changes not saved yet. */
    const afterUnsavedChanges = (action: () => void) => {
        if (hasUnsavedChanges) setDiscardThen(() => action);
        else action();
    };

    const preview: IgnorePreview | null = useMemo(
        () => (root ? planIgnorePreview(text, songs, root.rootFolderName) : null),
        [root, text, songs],
    );

    const commit = useCallback(async (nextText: string) => {
        if (!editing) return;
        setSaving(true);
        setSaveFailure(null);
        setSaved(false);
        const token = readToken.current;
        try {
            await writeIgnoreFile(editing, nextText);
            if (readToken.current !== token) return;
            setOriginalText(nextText);
            setSaved(true);
            void refresh();
        } catch (error) {
            if (readToken.current !== token) return;
            setSaveFailure(error instanceof IgnoreFileError ? error.code : 'unknown');
        } finally {
            if (readToken.current === token) setSaving(false);
        }
    }, [editing, refresh]);

    /** A write the page asked for: it asks about the songs first, then writes. */
    const requestWrite = useCallback((nextText: string) => {
        if (!root) return;
        const removed = planIgnorePreview(nextText, songs, root.rootFolderName).removed;
        if (removed > 0) {
            setPending({ text: nextText, removed });
            return;
        }
        void commit(nextText);
    }, [commit, root, songs]);

    const onTextChange = useCallback((value: string) => {
        setText(value);
        setSaved(false);
        setSaveFailure(null);
    }, []);

    /** 撤销一条忽略: the rule's line leaves the text, and the file is saved without that rule. */
    const unignore = useCallback((rule: FoliaIgnoreRuleDescription) => {
        const nextText = removeIgnoreRuleFromText(text, rule.line);
        setText(nextText);
        setSaved(false);
        if (nextText !== text) requestWrite(nextText);
    }, [requestWrite, text]);

    if (!isElectron) return null;

    const canWrite = !reading && !saving && readFailure === null;

    return (
        <Group def={IGNORE_RULES} foot={t('options.ignoreRulesFoot')}>
            {loading && <Row sub label={<Status>{t('options.ignoreRulesLoading')}</Status>} />}

            {!loading && listFailure !== null && (
                <Row sub label={<Status tone="error">{t('options.ignoreRulesListFailed', { reason: reasonText(listFailure) })}</Status>} />
            )}

            {!loading && listFailure === null && roots.length === 0 && (
                <Row option={O.ignoreRules} sub label={<Status>{t('options.ignoreRulesNone')}</Status>} />
            )}

            {roots.map((entry, index) => (
                <React.Fragment key={entry.rootFolderName}>
                    <Row
                        sub
                        option={index === 0 ? O.ignoreRules : undefined}
                        label={entry.rootFolderName}
                        hint={entry.rootPath ?? undefined}
                        notice={entry.failure ? t('options.ignoreRulesReadFailed', { reason: reasonText(entry.failure) }) : undefined}
                    >
                        <Status tone={entry.failure ? 'error' : entry.exists ? 'ok' : undefined}>
                            {entry.failure
                                ? t('options.ignoreRulesReadFailed', { reason: reasonText(entry.failure) })
                                : entry.exists
                                    ? t('options.ignoreRulesRuleCount', { count: entry.ruleCount })
                                    : t('options.ignoreRulesNoFile')}
                        </Status>
                        <Button
                            onClick={() => afterUnsavedChanges(() => void openEditor(entry.rootFolderName))}
                            disabled={saving}
                        >
                            {entry.exists ? t('options.ignoreRulesEdit') : t('options.ignoreRulesCreate')}
                        </Button>
                    </Row>

                    {editing === entry.rootFolderName && (
                        <Row
                            sub
                            label={t('options.ignoreRulesFile')}
                            below={(
                                <div className="flex flex-col gap-2">
                                    {reading && <Status>{t('options.ignoreRulesLoading')}</Status>}

                                    {!reading && readFailure !== null && (
                                        <Status tone="error">{t('options.ignoreRulesReadFailed', { reason: reasonText(readFailure) })}</Status>
                                    )}

                                    {!reading && (
                                        <TextArea
                                            value={text}
                                            onChange={onTextChange}
                                            disabled={saving}
                                            rows={12}
                                            placeholder={t('options.ignoreRulesPlaceholder')}
                                        />
                                    )}

                                    {!reading && preview && (
                                        <>
                                            <div className="text-xs font-medium leading-[18px] text-[color:var(--st-t2)]">
                                                {t('options.ignoreRulesPreview')}
                                            </div>
                                            {preview.rules.length === 0 ? (
                                                <Status>{t('options.ignoreRulesNoRules')}</Status>
                                            ) : (
                                                <ul className="st-scroll flex max-h-40 flex-col gap-1 overflow-y-auto">
                                                    {preview.rules.map(rule => (
                                                        <li key={rule.line} className="flex items-center gap-2">
                                                            <code className="min-w-0 flex-1 truncate text-xs leading-[18px] text-[color:var(--st-t1)]" title={rule.text}>
                                                                {rule.text}
                                                            </code>
                                                            {shapeKeyOf(rule) && (
                                                                <span className="shrink-0 rounded bg-[var(--st-fill)] px-1.5 text-[11px] leading-[18px] text-[color:var(--st-t2)]">
                                                                    {t(shapeKeyOf(rule) ?? '')}
                                                                </span>
                                                            )}
                                                            <Button variant="quiet" onClick={() => unignore(rule)} disabled={!canWrite}>
                                                                {t('options.ignoreRulesUnignore')}
                                                            </Button>
                                                        </li>
                                                    ))}
                                                </ul>
                                            )}
                                            <Status tone={preview.removed > 0 ? 'warn' : undefined}>
                                                {preview.removed > 0
                                                    ? t('options.ignoreRulesBudget', { count: preview.removed })
                                                    : t('options.ignoreRulesBudgetZero')}
                                            </Status>
                                        </>
                                    )}

                                    {!reading && saveFailure !== null && (
                                        <Status tone="error">{t('options.ignoreRulesSaveFailed', { reason: reasonText(saveFailure) })}</Status>
                                    )}
                                    {saved && saveFailure === null && <Status tone="ok">{t('options.ignoreRulesSaved')}</Status>}

                                    <div className="flex items-center gap-2">
                                        <Button
                                            variant="primary"
                                            onClick={() => {
                                                if (!root) return;
                                                requestWrite(text);
                                            }}
                                            disabled={!canWrite}
                                        >
                                            {t('options.ignoreRulesSave')}
                                        </Button>
                                        <Button
                                            variant="quiet"
                                            onClick={() => afterUnsavedChanges(() => {
                                                if (root) void openEditor(root.rootFolderName);
                                            })}
                                            disabled={reading || saving}
                                        >
                                            {t('options.ignoreRulesReload')}
                                        </Button>
                                        <Button variant="quiet" onClick={() => afterUnsavedChanges(closeEditor)} disabled={saving}>
                                            {t('options.ignoreRulesCancel')}
                                        </Button>
                                    </div>
                                </div>
                            )}
                        >
                            {!reading && preview
                                ? <Status>{t('options.ignoreRulesRuleCount', { count: preview.ruleCount })}</Status>
                                : null}
                        </Row>
                    )}
                </React.Fragment>
            ))}

            <ConfirmDialog
                isOpen={pending !== null}
                isDaylight={isDaylight}
                title={t('options.ignoreRulesConfirmTitle')}
                description={pending ? t('options.ignoreRulesConfirmBody', { count: pending.removed }) : ''}
                confirmText={t('options.ignoreRulesConfirmSave')}
                confirmVariant="danger"
                onConfirm={() => {
                    const write = pending;
                    setPending(null);
                    if (write) void commit(write.text);
                }}
                onClose={() => setPending(null)}
            />
            <ConfirmDialog
                isOpen={discardThen !== null}
                isDaylight={isDaylight}
                title={t('options.ignoreRulesDiscardTitle')}
                description={t('options.ignoreRulesDiscardBody')}
                confirmText={t('options.ignoreRulesDiscardAction')}
                confirmVariant="danger"
                onConfirm={() => {
                    const action = discardThen;
                    setDiscardThen(null);
                    action?.();
                }}
                onClose={() => setDiscardThen(null)}
            />
        </Group>
    );
};

export default IgnoreRulesGroup;
