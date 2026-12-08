import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Download, RotateCcw, Upload } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { AI_PROMPT_TASKS, aiPromptOverridesOf } from '../../../../../services/aiPrompts';
import { Button, Group, Row, TextArea, Value, option, type SettingsGroupDef, type SettingsOptionDef } from '../../kit';
import { useSettingsPage } from '../settingsPageContext';

// src/components/modal/settings/pages/ai/AiPromptsSettings.tsx
// The instructions each AI request is sent, as the user may rewrite them. The built-in text lives in
// the main process (it is the text a request actually uses), so this page asks for it rather than
// keeping a copy that could drift; what is saved here is only the replacement, under
// AI_PROMPT_OVERRIDES. Editing is a draft until Save: an empty field means "use the built-in text",
// and the whole set can be carried to another machine as JSON.

const PROMPTS: SettingsGroupDef = {
    id: 'aiPrompts',
    tab: { id: 'ai', titleKey: 'options.settingsTabAi' },
    titleKey: 'options.settingsHeadingAiPrompts',
    electronOnly: true,
};
const O = {
    theme: option(PROMPTS, 'aiPromptTheme', 'options.aiPromptTheme'),
    segmentation: option(PROMPTS, 'aiPromptSegmentation', 'options.aiPromptSegmentation'),
    polish: option(PROMPTS, 'aiPromptPolish', 'options.aiPromptPolish'),
    lookup: option(PROMPTS, 'aiPromptLookup', 'options.aiPromptLookup'),
    translate: option(PROMPTS, 'aiPromptTranslate', 'options.aiPromptTranslate'),
    romanize: option(PROMPTS, 'aiPromptRomanize', 'options.aiPromptRomanize'),
    'artist-bio': option(PROMPTS, 'aiPromptArtistBio', 'options.aiPromptArtistBio'),
    'today-review': option(PROMPTS, 'aiPromptTodayReview', 'options.aiPromptTodayReview'),
    'year-review': option(PROMPTS, 'aiPromptYearReview', 'options.aiPromptYearReview'),
};
export const AI_PROMPT_SETTINGS_OPTIONS: SettingsOptionDef[] = Object.values(O);

/** One row per task, in the order the page lists them. */
const TASK_ROWS = [
    { id: 'theme', option: O.theme, descKey: 'options.aiPromptThemeDesc' },
    { id: 'segmentation', option: O.segmentation, descKey: 'options.aiPromptSegmentationDesc' },
    { id: 'polish', option: O.polish, descKey: 'options.aiPromptPolishDesc' },
    { id: 'lookup', option: O.lookup, descKey: 'options.aiPromptLookupDesc' },
    { id: 'translate', option: O.translate, descKey: 'options.aiPromptTranslateDesc' },
    { id: 'romanize', option: O.romanize, descKey: 'options.aiPromptRomanizeDesc' },
    { id: 'artist-bio', option: O['artist-bio'], descKey: 'options.aiPromptArtistBioDesc' },
    { id: 'today-review', option: O['today-review'], descKey: 'options.aiPromptTodayReviewDesc' },
    { id: 'year-review', option: O['year-review'], descKey: 'options.aiPromptYearReviewDesc' },
] as const;

type Drafts = Partial<Record<string, string>>;

/** The drafts to show: the saved text where there is one, else the built-in text. */
const draftsFrom = (saved: Drafts, defaults: Drafts): Drafts => {
    const next: Drafts = {};
    for (const task of AI_PROMPT_TASKS) {
        next[task] = saved[task] ?? defaults[task] ?? '';
    }
    return next;
};

/** What is worth saving: only text that differs from the built-in one. */
const overridesFrom = (drafts: Drafts, defaults: Drafts): Record<string, string> => {
    const saved: Record<string, string> = {};
    for (const task of AI_PROMPT_TASKS) {
        const text = drafts[task] ?? '';
        if (text.trim() && text !== (defaults[task] ?? '')) {
            saved[task] = text;
        }
    }
    return saved;
};

const AiPromptsSettings: React.FC = () => {
    const { t } = useTranslation();
    const { viewProps } = useSettingsPage();
    const { electronSettings, setElectronSettings } = viewProps.desktop.model;
    const savedOverrides = useMemo(
        () => aiPromptOverridesOf(electronSettings.AI_PROMPT_OVERRIDES),
        [electronSettings.AI_PROMPT_OVERRIDES],
    );
    const [defaults, setDefaults] = useState<Drafts | null>(null);
    const [drafts, setDrafts] = useState<Drafts>(() => draftsFrom(savedOverrides, {}));
    const [status, setStatus] = useState<'idle' | 'saving' | 'saved' | 'failed'>('idle');
    const [notice, setNotice] = useState<string | null>(null);
    const fileRef = useRef<HTMLInputElement>(null);
    const liveRef = useRef(true);
    const savedOverridesRef = useRef(savedOverrides);
    savedOverridesRef.current = savedOverrides;

    // The built-in text comes from the process that sends it; until it arrives the fields show what
    // was saved and stand empty otherwise, rather than a second copy of the text.
    useEffect(() => {
        liveRef.current = true;
        void (async () => {
            const answer = await window.electron?.getAiPromptDefaults?.();
            if (!liveRef.current || !answer || typeof answer !== 'object') {
                return;
            }
            const prompts: Partial<Record<string, string>> = answer.prompts;
            const loaded: Drafts = {};
            for (const task of AI_PROMPT_TASKS) {
                const text = prompts[task];
                if (typeof text === 'string') {
                    loaded[task] = text;
                }
            }
            setDefaults(loaded);
            setDrafts(draftsFrom(savedOverridesRef.current, loaded));
        })();
        return () => { liveRef.current = false; };
        // The saved overrides are read once, when the built-in text arrives.
         
    }, []);

    const dirty = useMemo(() => {
        if (!defaults) {
            return false;
        }
        const next = overridesFrom(drafts, defaults);
        return AI_PROMPT_TASKS.some(task => (next[task] ?? '') !== (savedOverrides[task] ?? ''));
    }, [defaults, drafts, savedOverrides]);

    const save = useCallback(async () => {
        if (!defaults) {
            return;
        }
        const overrides = overridesFrom(drafts, defaults);
        setStatus('saving');
        setNotice(null);
        try {
            await window.electron?.saveSettings('AI_PROMPT_OVERRIDES', overrides);
            setElectronSettings(previous => ({ ...previous, AI_PROMPT_OVERRIDES: overrides }));
            setStatus('saved');
            setNotice(t('options.aiPromptSaved', { count: Object.keys(overrides).length }));
        } catch {
            setStatus('failed');
            setNotice(t('options.aiPromptSaveFailed'));
        }
    }, [defaults, drafts, setElectronSettings, t]);

    const resetAll = useCallback(() => {
        if (!defaults) {
            return;
        }
        setDrafts({ ...defaults });
        setStatus('idle');
        setNotice(t('options.aiPromptResetDone'));
    }, [defaults, t]);

    const exportPrompts = useCallback(() => {
        const payload = { version: 1, prompts: overridesFrom(drafts, defaults ?? {}) };
        const blob = new Blob([JSON.stringify(payload, null, 2)], { type: 'application/json' });
        const url = URL.createObjectURL(blob);
        const anchor = document.createElement('a');
        anchor.href = url;
        anchor.download = 'folia-ai-prompts.json';
        anchor.click();
        URL.revokeObjectURL(url);
    }, [defaults, drafts]);

    const importPrompts = useCallback(async (file: File) => {
        try {
            const parsed = JSON.parse(await file.text()) as unknown;
            const source = parsed && typeof parsed === 'object' && 'prompts' in (parsed as Record<string, unknown>)
                ? (parsed as { prompts: unknown }).prompts
                : parsed;
            const incoming = aiPromptOverridesOf(source);
            const count = Object.keys(incoming).length;
            if (count === 0) {
                setNotice(t('options.aiPromptImportEmpty'));
                return;
            }
            setDrafts(previous => ({ ...previous, ...incoming }));
            setStatus('idle');
            setNotice(t('options.aiPromptImported', { count }));
        } catch {
            setNotice(t('options.aiPromptImportFailed'));
        }
    }, [t]);

    return (
        <Group def={PROMPTS} foot={notice ?? t('options.aiPromptsNote')}>
            {TASK_ROWS.map(row => (
                <Row
                    key={row.id}
                    option={row.option}
                    hint={savedOverrides[row.id] ? t('options.aiPromptCustomizedHint') : t(row.descKey)}
                    below={(
                        <TextArea
                            value={drafts[row.id] ?? ''}
                            onChange={value => {
                                setDrafts(previous => ({ ...previous, [row.id]: value }));
                                setStatus('idle');
                            }}
                            placeholder={defaults?.[row.id] ?? ''}
                        />
                    )}
                />
            ))}
            <Row>
                <input
                    ref={fileRef}
                    type="file"
                    accept="application/json,.json"
                    className="hidden"
                    onChange={event => {
                        const file = event.target.files?.[0];
                        event.target.value = '';
                        if (file) {
                            void importPrompts(file);
                        }
                    }}
                />
                {status === 'saved' && <Value>{t('options.settingsSaved')}</Value>}
                <Button icon={Upload} onClick={() => fileRef.current?.click()}>{t('options.aiPromptImport')}</Button>
                <Button icon={Download} onClick={exportPrompts} disabled={!defaults}>{t('options.aiPromptExport')}</Button>
                <Button icon={RotateCcw} onClick={resetAll} disabled={!defaults}>{t('options.aiPromptReset')}</Button>
                <Button variant="primary" onClick={() => void save()} disabled={!defaults || !dirty || status === 'saving'}>
                    {t(status === 'saving' ? 'options.settingsSaving' : 'options.aiPromptSave')}
                </Button>
            </Row>
        </Group>
    );
};

export default AiPromptsSettings;
