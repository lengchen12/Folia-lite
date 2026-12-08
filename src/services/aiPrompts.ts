// src/services/aiPrompts.ts
// The AI tasks whose instructions the user may rewrite, in the order the settings page lists them.
// The same list lives in shared/aiPromptOverrides.cjs, which the main process reads; the two are
// kept in step by test/unit/services/aiPrompts.test.ts, because the renderer cannot require a .cjs
// module and the main process cannot import this one.

/** One AI task: theme generation, or one of the four lyric tasks. */
export const AI_PROMPT_TASKS = ['theme', 'segmentation', 'polish', 'lookup', 'translate', 'romanize', 'artist-bio', 'today-review', 'year-review'] as const;

export type AiPromptTask = (typeof AI_PROMPT_TASKS)[number];

/** What a translation override writes where the target language belongs. */
export const AI_PROMPT_LANGUAGE_TOKEN = '{{language}}';

/** The saved overrides, whatever the settings file happens to hold. */
export const aiPromptOverridesOf = (value: unknown): Record<string, string> => {
    if (!value || typeof value !== 'object' || Array.isArray(value)) {
        return {};
    }
    const saved: Record<string, string> = {};
    for (const task of AI_PROMPT_TASKS) {
        const text = (value as Record<string, unknown>)[task];
        if (typeof text === 'string' && text.trim()) {
            saved[task] = text;
        }
    }
    return saved;
};
