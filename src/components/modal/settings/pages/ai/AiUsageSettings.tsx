import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { RefreshCw } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { AI_PROMPT_TASKS, type AiPromptTask } from '../../../../../services/aiPrompts';
import {
    AI_LIMIT_MAX_TOKENS,
    AI_LIMIT_UNIT_TOKENS,
    limitToUnits,
    readAiUsageSummary,
    saveAiDailyTokenLimit,
    unitsToLimit,
    type AiUsageSummary,
} from '../../../../../services/aiUsage';
import {
    Button,
    Group,
    NumberField,
    Row,
    Select,
    Status,
    Value,
    option,
    type SettingsGroupDef,
    type SettingsOptionDef,
} from '../../kit';

// src/components/modal/settings/pages/ai/AiUsageSettings.tsx
// What the AI asked for cost, as the main process wrote it down in userData/ai-usage.jsonl, plus the
// daily limit that stops the next ask. Only DeepSeek is offered: it reports token counts on every
// response, and this page's numbers are those counts, not an estimate. A limit of 0 means "no
// limit", which is the default: nobody knows how much a day of their listening is worth yet.

const USAGE: SettingsGroupDef = {
    id: 'aiUsage',
    tab: { id: 'ai', titleKey: 'options.settingsTabAi' },
    titleKey: 'options.settingsHeadingAiUsage',
    electronOnly: true,
};

/** The task rows, in the order the prompt page lists them, so the two pages read the same. */
const TASK_LABEL_KEYS: Record<AiPromptTask, string> = {
    theme: 'options.aiPromptTheme',
    segmentation: 'options.aiPromptSegmentation',
    polish: 'options.aiPromptPolish',
    lookup: 'options.aiPromptLookup',
    translate: 'options.aiPromptTranslate',
    romanize: 'options.aiPromptRomanize',
    'artist-bio': 'options.aiPromptArtistBio',
    'today-review': 'options.aiPromptTodayReview',
    'year-review': 'options.aiPromptYearReview',
};

const O = {
    provider: option(USAGE, 'aiUsageProvider', 'options.aiUsageProvider'),
    today: option(USAGE, 'aiUsageToday', 'options.aiUsageToday'),
    week: option(USAGE, 'aiUsageWeek', 'options.aiUsageWeek'),
    month: option(USAGE, 'aiUsageMonth', 'options.aiUsageMonth'),
    year: option(USAGE, 'aiUsageYear', 'options.aiUsageYear'),
    limit: option(USAGE, 'aiUsageDailyLimit', 'options.aiUsageDailyLimit'),
    tasks: Object.fromEntries(AI_PROMPT_TASKS.map(task => [
        task,
        option(USAGE, `aiUsageTask_${task}`, TASK_LABEL_KEYS[task]),
    ])) as Record<AiPromptTask, SettingsOptionDef>,
};

export const AI_USAGE_SETTINGS_OPTIONS: SettingsOptionDef[] = Object.values(O.tasks).concat(
    O.provider, O.today, O.week, O.month, O.year, O.limit,
);

const MAX_LIMIT_UNITS = AI_LIMIT_MAX_TOKENS / AI_LIMIT_UNIT_TOKENS;

const formatTokens = (tokens: number): string => new Intl.NumberFormat().format(Math.max(0, Math.round(tokens)));

const AiUsageSettings: React.FC = () => {
    const { t } = useTranslation();
    const [summary, setSummary] = useState<AiUsageSummary | null>(null);
    const [loading, setLoading] = useState(true);
    const [notice, setNotice] = useState<string | null>(null);
    const [limitDraft, setLimitDraft] = useState<number | null>(null);
    const [saving, setSaving] = useState(false);

    const refresh = useCallback(async () => {
        setLoading(true);
        try {
            const next = await readAiUsageSummary();
            setSummary(next);
            setLimitDraft(next ? limitToUnits(next.limit) : null);
            setNotice(null);
        } catch {
            setNotice(t('options.aiUsageReadFailed'));
        } finally {
            setLoading(false);
        }
    }, [t]);

    useEffect(() => {
        void refresh();
    }, [refresh]);

    const limit = summary?.limit ?? 0;
    const limitUnits = limitToUnits(limit);
    const reached = limit > 0 && (summary?.day ?? 0) >= limit;
    const changed = summary !== null && limitDraft !== null && limitDraft !== limitUnits;

    const save = useCallback(async () => {
        if (limitDraft === null) {
            return;
        }
        setSaving(true);
        try {
            await saveAiDailyTokenLimit(unitsToLimit(limitDraft));
            await refresh();
            setNotice(t('options.aiUsageLimitSaved'));
        } catch {
            setNotice(t('options.aiUsageLimitSaveFailed'));
        } finally {
            setSaving(false);
        }
    }, [limitDraft, refresh, t]);

    const taskRows = useMemo(() => {
        const byTask = new Map((summary?.tasks ?? []).map(task => [task.task, task]));
        return AI_PROMPT_TASKS.map(task => ({ task, row: byTask.get(task) }));
    }, [summary]);

    return (
        <Group def={USAGE} foot={notice ?? t('options.aiUsageNote')}>
            <Row option={O.provider} hint={t('options.aiUsageProviderHint')}>
                <Select
                    value="deepseek"
                    options={[{ value: 'deepseek', label: 'DeepSeek' }]}
                    onChange={() => undefined}
                />
            </Row>
            <Row option={O.today} hint={t('options.aiUsageWindowHint')}>
                <Value>{formatTokens(summary?.day ?? 0)}</Value>
            </Row>
            <Row option={O.week}>
                <Value>{formatTokens(summary?.week ?? 0)}</Value>
            </Row>
            <Row option={O.month}>
                <Value>{formatTokens(summary?.month ?? 0)}</Value>
            </Row>
            <Row option={O.year}>
                <Value>{formatTokens(summary?.year ?? 0)}</Value>
            </Row>
            <Row
                option={O.limit}
                hint={t('options.aiUsageLimitHint')}
                below={reached ? <Status tone="warn">{t('options.aiUsageLimitReached')}</Status> : undefined}
            >
                <NumberField
                    value={limitDraft ?? 0}
                    onChange={next => setLimitDraft(next ?? 0)}
                    min={0}
                    max={MAX_LIMIT_UNITS}
                    step={1}
                />
                <Button variant="primary" onClick={() => void save()} disabled={!changed || saving}>
                    {t('options.aiUsageSave')}
                </Button>
            </Row>
            {taskRows.map(({ task, row }) => (
                <Row
                    key={task}
                    option={O.tasks[task]}
                    sub
                    hint={row && row.calls > 0
                        ? t('options.aiUsageTaskLine', {
                            calls: formatTokens(row.calls),
                            average: formatTokens(row.average),
                            total: formatTokens(row.total),
                        })
                        : t('options.aiUsageTaskEmpty')}
                >
                    <Value>{formatTokens(row?.total ?? 0)}</Value>
                </Row>
            ))}
            <Row>
                {loading && <Status>{t('options.aiUsageLoading')}</Status>}
                <Button icon={RefreshCw} onClick={() => void refresh()} disabled={loading}>
                    {t('options.aiUsageRefresh')}
                </Button>
            </Row>
        </Group>
    );
};

export default AiUsageSettings;
