// shared/aiPromptOverrides.cjs
// The instructions the AI requests are sent, as the user may have rewritten them.
//
// Every AI task builds its system prompt in one of the shared prompt modules; the settings dialog
// lets the user replace that text, and the replacement is saved in the main process settings file
// under AI_PROMPT_OVERRIDES ({ [task]: string }). A task with no usable override keeps its built-in
// prompt, so an empty field or a stale file never sends a request with no instructions at all.
//
// The translation prompt is the one that is not fixed: its default text speaks about the target
// language, so an override may write {{language}} wherever the language belongs.

/** The tasks a prompt can be edited for, in the order the settings page lists them. */
const AI_PROMPT_TASKS = ['theme', 'segmentation', 'polish', 'lookup', 'translate', 'romanize', 'artist-bio', 'today-review', 'year-review'];

/** What an override writes where the target language belongs. */
const AI_PROMPT_LANGUAGE_TOKEN = '{{language}}';

/** The saved overrides, whatever the settings file happens to hold. */
const promptOverridesOf = (value) => (value && typeof value === 'object' && !Array.isArray(value) ? value : {});

/** The text saved for one task, or '' when it has none (or only whitespace). */
const promptOverrideOf = (overrides, task) => {
    const text = promptOverridesOf(overrides)[task];
    return typeof text === 'string' && text.trim() ? text : '';
};

/**
 * The prompt to send: the saved text when there is one, the built-in one otherwise. `language` fills
 * the token above; a task without one ignores it.
 */
// 内置的提示词也带 {{language}}：只在有覆盖时替换，等于没覆盖时把占位符原样发给模型，
// 模型只好从歌手名去猜语言（波兰歌手就用波兰语写）。
const overriddenPrompt = (fallback, overrides, task, language) => {
    const text = promptOverrideOf(overrides, task) || fallback;
    if (!text) return '';
    return typeof language === 'string' && language ? text.split(AI_PROMPT_LANGUAGE_TOKEN).join(language) : text;
};

module.exports = {
    AI_PROMPT_LANGUAGE_TOKEN,
    AI_PROMPT_TASKS,
    overriddenPrompt,
    promptOverrideOf,
    promptOverridesOf,
};
