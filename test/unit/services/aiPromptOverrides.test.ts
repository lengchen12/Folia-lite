import { describe, expect, it } from 'vitest';
import { AI_PROMPT_TASKS, AI_PROMPT_LANGUAGE_TOKEN, aiPromptOverridesOf } from '../../../src/services/aiPrompts';
import {
    AI_PROMPT_TASKS as SHARED_TASKS,
    AI_PROMPT_LANGUAGE_TOKEN as SHARED_LANGUAGE_TOKEN,
    overriddenPrompt,
    promptOverrideOf,
    promptOverridesOf,
} from '../../../shared/aiPromptOverrides.cjs';

// The renderer cannot require a .cjs module and the main process cannot import a .ts one, so the
// task list exists twice. This test is the thing that keeps the two copies equal: a task added on
// one side and not the other fails here rather than in a request nobody can explain.
describe('the AI prompt task list', () => {
    it('is the same list in the renderer and in the main process', () => {
        expect([...SHARED_TASKS]).toEqual([...AI_PROMPT_TASKS]);
        expect(SHARED_LANGUAGE_TOKEN).toBe(AI_PROMPT_LANGUAGE_TOKEN);
    });
    it('drops everything the settings file may hold that is not a saved prompt', () => {
        expect(aiPromptOverridesOf(null)).toEqual({});
        expect(aiPromptOverridesOf([1, 2])).toEqual({});
        expect(aiPromptOverridesOf({ theme: '  ', segmentation: 3, polish: 'text' })).toEqual({ polish: 'text' });
    });
});

describe('the prompt an override replaces', () => {
    it('uses the built-in text when nothing was saved', () => {
        expect(overriddenPrompt('built in', {}, 'polish')).toBe('built in');
        expect(overriddenPrompt('built in', { polish: '   ' }, 'polish')).toBe('built in');
        expect(promptOverrideOf({ polish: '\n' }, 'polish')).toBe('');
    });
    it('uses the saved text when there is one, and leaves the other tasks alone', () => {
        const overrides = { polish: 'my own rules' };
        expect(overriddenPrompt('built in', overrides, 'polish')).toBe('my own rules');
        expect(overriddenPrompt('built in', overrides, 'lookup')).toBe('built in');
    });
    it('writes the target language where the translation prompt asks for it', () => {
        const overrides = { translate: `Translate into ${AI_PROMPT_LANGUAGE_TOKEN}, one line each.` };
        expect(overriddenPrompt('built in', overrides, 'translate', 'Japanese')).toBe('Translate into Japanese, one line each.');
        // A task without a language token ignores the language it is given.
        expect(overriddenPrompt('built in', { polish: 'no token here' }, 'polish', 'Japanese')).toBe('no token here');
    });
    it('reads only own properties of a saved object', () => {
        expect(promptOverridesOf(Object.create({ theme: 'inherited' }))).toEqual({});
        expect(promptOverridesOf({ theme: 'own' })).toEqual({ theme: 'own' });
    });
});
