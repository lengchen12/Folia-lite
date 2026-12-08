import React from 'react';
import { useTranslation } from 'react-i18next';
import { CustomSelect } from '../shared/CustomSelect';

// src/components/scenes/sceneParams.tsx
// 场景设置表的契约与表单（从已删的模组系统里收进来的那一小部分）。
// 离线版没有模组，但内建场景（cinema 的 houseLights）和前模组场景的清单格式仍然用这套字段描述：
// key + type + 多语种 label + 默认值。表单只画值，不管存取。
//
// A field the host cannot use (no key, unknown type, a default of the wrong kind, a select without
// options) is dropped by `cleanSceneSettings`.

/** 多语种文案：键是语言，值是该语言的文字。缺语言的回落到 zh-CN、en，再回落到调用方给的兜底。 */
export type SceneLabel = Record<string, string | undefined>;

export type SceneSettingType = 'number' | 'text' | 'boolean' | 'select' | 'color';

export interface SceneSettingOption {
    /** The stored value. */
    value: string;
    /** What the user sees. */
    label: SceneLabel;
}

/** One declarative field of a scene's settings table. */
export interface SceneSetting {
    key: string;
    type: SceneSettingType;
    label: SceneLabel;
    description?: SceneLabel;
    /** Fields sharing a group label render together under that heading. */
    group?: SceneLabel;
    /** Used until the user changes the field; also what `reset` restores. */
    defaultValue?: string | number | boolean;
    /** `number`: lower bound (values are clamped). */
    min?: number;
    /** `number`: upper bound (values are clamped). */
    max?: number;
    /** `number`: the step the arrows and the slider take. */
    step?: number;
    /** `select`: the choices, in the order they are shown. */
    options?: SceneSettingOption[];
}

export type SceneSettingValues = Record<string, unknown>;

export const resolveSceneLabel = (label: SceneLabel | undefined, language: string, fallback: string): string => {
    if (!label) return fallback;
    return label[language] ?? label['zh-CN'] ?? label.en ?? fallback;
};

const coerce = (field: SceneSetting, value: unknown): unknown => {
    switch (field.type) {
        case 'number': {
            const number = typeof value === 'number' ? value : Number(value);
            if (!Number.isFinite(number)) return undefined;
            const min = field.min ?? -Infinity;
            const max = field.max ?? Infinity;
            return Math.min(Math.max(number, min), max);
        }
        case 'boolean':
            return typeof value === 'boolean' ? value : value === 'true' ? true : value === 'false' ? false : undefined;
        case 'select': {
            const text = typeof value === 'string' ? value : undefined;
            return text !== undefined && (field.options ?? []).some(option => option.value === text) ? text : undefined;
        }
        case 'color':
            return typeof value === 'string' && /^#[0-9a-f]{6}$/i.test(value) ? value.toLowerCase() : undefined;
        case 'text':
            return typeof value === 'string' ? value : undefined;
        default:
            return undefined;
    }
};

const defaultValueOf = (field: SceneSetting): unknown => {
    const declared = field.defaultValue !== undefined ? coerce(field, field.defaultValue) : undefined;
    if (declared !== undefined) return declared;
    switch (field.type) {
        case 'number':
            return field.min ?? 0;
        case 'boolean':
            return false;
        case 'select':
            return field.options?.[0]?.value ?? '';
        case 'color':
            return '#ffffff';
        case 'text':
            return '';
        default:
            return '';
    }
};

/** Drops declarations the form could not render: no key, a key used twice, an unknown type, a select without options. */
export const cleanSceneSettings = (schema: readonly (SceneSetting | undefined)[]): SceneSetting[] => {
    const seen = new Set<string>();
    return schema.filter((field): field is SceneSetting => {
        if (!field || typeof field.key !== 'string' || field.key === '' || seen.has(field.key)) return false;
        if (!['number', 'text', 'boolean', 'select', 'color'].includes(field.type)) return false;
        if (field.type === 'select' && (field.options ?? []).length === 0) return false;
        seen.add(field.key);
        return true;
    });
};

/** The values of `schema`, stored ones where they are still valid, the field's default everywhere else. */
export const mergeSceneValues = (schema: readonly SceneSetting[], stored: Record<string, unknown> | undefined): SceneSettingValues => {
    const out: SceneSettingValues = {};
    for (const field of schema) {
        const saved = stored && field.key in stored ? coerce(field, stored[field.key]) : undefined;
        out[field.key] = saved !== undefined ? saved : defaultValueOf(field);
    }
    return out;
};

export interface SceneParamFieldsProps {
    schema: readonly SceneSetting[];
    values: SceneSettingValues;
    onChange: (field: SceneSetting, value: string | number | boolean) => void;
    /** Labels for the two states of a boolean field. */
    booleanLabels?: { on: string; off: string };
}

/** 存下来的值可能是导入的旧数据，显示时只认能直接读的那几种，别让 String() 拼出 [object Object]。 */
const asInputText = (value: unknown, fallback: string): string => (
    typeof value === 'string' || typeof value === 'number' || typeof value === 'boolean' ? String(value) : fallback
);

const inputClass = 'w-full min-w-0 rounded-lg bg-[var(--st-fill)] px-2.5 py-1.5 text-xs text-[color:var(--st-t1)] outline-none';

/** The scene's settings table as a form: number, text, colour, boolean and choice fields, grouped by `group`. */
export const SceneParamFields: React.FC<SceneParamFieldsProps> = ({ schema, values, onChange, booleanLabels }) => {
    const { t, i18n } = useTranslation();
    const groups = new Map<string, SceneSetting[]>();
    for (const field of schema) {
        const heading = field.group ? resolveSceneLabel(field.group, i18n.language, '') : '';
        const list = groups.get(heading) ?? [];
        list.push(field);
        groups.set(heading, list);
    }
    const fieldNode = (field: SceneSetting) => {
        const id = `scene-param-${field.key}`;
        const value = values[field.key];
        const label = resolveSceneLabel(field.label, i18n.language, field.key);
        const description = field.description ? resolveSceneLabel(field.description, i18n.language, '') : '';
        if (field.type === 'boolean') {
            const on = value === true;
            return (
                <label key={field.key} htmlFor={id} className="flex items-center justify-between gap-3">
                    <span className="text-xs text-[color:var(--st-t2)]">{label}</span>
                    <button
                        id={id}
                        type="button"
                        role="switch"
                        aria-checked={on}
                        title={description || undefined}
                        className={`rounded-full px-2.5 py-1 text-[11px] ${on ? 'bg-[var(--st-fill2)] text-[color:var(--st-t1)]' : 'bg-[var(--st-fill)] text-[color:var(--st-t2)]'}`}
                        onClick={() => onChange(field, !on)}
                    >
                        {on ? booleanLabels?.on ?? t('options.modVisualizerSettingsOn') : booleanLabels?.off ?? t('options.modVisualizerSettingsOff')}
                    </button>
                </label>
            );
        }
        if (field.type === 'select') {
            return (
                <div key={field.key} className="flex items-center justify-between gap-3">
                    <span className="text-xs text-[color:var(--st-t2)]">{label}</span>
                    <CustomSelect
                        value={asInputText(value, '')}
                        onChange={next => onChange(field, next)}
                        options={(field.options ?? []).map(option => ({
                            value: option.value,
                            label: resolveSceneLabel(option.label, i18n.language, option.value),
                        }))}
                        ariaLabel={label}
                        size="compact"
                    />
                </div>
            );
        }
        if (field.type === 'color') {
            return (
                <label key={field.key} htmlFor={id} className="flex items-center justify-between gap-3">
                    <span className="text-xs text-[color:var(--st-t2)]">{label}</span>
                    <input
                        id={id}
                        type="color"
                        className="h-6 w-10 rounded border-0 bg-transparent p-0"
                        value={asInputText(value, '#ffffff')}
                        title={description || undefined}
                        onChange={event => onChange(field, event.target.value)}
                    />
                </label>
            );
        }
        return (
            <label key={field.key} htmlFor={id} className="flex items-center justify-between gap-3">
                <span className="text-xs text-[color:var(--st-t2)]">{label}</span>
                <input
                    id={id}
                    type={field.type === 'number' ? 'number' : 'text'}
                    className={inputClass}
                    value={asInputText(value, '')}
                    min={field.min}
                    max={field.max}
                    step={field.step}
                    title={description || undefined}
                    onChange={event => onChange(field, field.type === 'number' ? Number(event.target.value) : event.target.value)}
                />
            </label>
        );
    };
    return (
        <div className="flex w-full flex-col gap-3">
            {[...groups.entries()].map(([heading, fields]) => (
                <div key={heading || '#'} className="flex flex-col gap-2">
                    {heading !== '' && <span className="text-xs font-medium text-[color:var(--st-t2)] pt-2">{heading}</span>}
                    {fields.map(fieldNode)}
                </div>
            ))}
        </div>
    );
};
