// @vitest-environment jsdom
import React, { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import AiPromptsSettings from '../../../src/components/modal/settings/pages/ai/AiPromptsSettings';
import { SettingsPageContext, type ElectronSettingsState, type SettingsPageContextValue } from '../../../src/components/modal/settings/pages/settingsPageContext';

// The page asks the main process for the built-in text and saves only what differs from it; these
// tests hold that contract, since a wrong override silently changes every request that follows.
vi.mock('react-i18next', () => ({ useTranslation: () => ({ t: (key: string) => key }) }));

const DEFAULTS = {
    theme: 'built-in theme prompt',
    segmentation: 'built-in segmentation prompt',
    polish: 'built-in polish prompt',
    lookup: 'built-in lookup prompt',
    translate: 'built-in translate prompt into {{language}}',
    romanize: 'built-in romanization prompt',
    'artist-bio': 'built-in artist bio prompt',
    'today-review': 'built-in daily review prompt',
    'year-review': 'built-in year review prompt',
};

let root: Root | null = null;
let host: HTMLDivElement;
const saveSettings = vi.fn().mockResolvedValue(undefined);
const getAiPromptDefaults = vi.fn().mockResolvedValue({ languageToken: '{{language}}', prompts: DEFAULTS });
const setElectronSettings = vi.fn();

const base: ElectronSettingsState = {
    AI_PROVIDER: 'openai', AI_PROVIDER_PRESET: 'custom', OPENAI_API_URL: 'https://custom.example/v1',
    OPENAI_API_MODEL: 'selected-model', OPENAI_API_KEY: '', OPENAI_API_TEMPERATURE: '0.7',
    OPENAI_API_STREAM: false, GEMINI_API_KEY: '', GEMINI_API_MODEL: '', USE_SYSTEM_PROXY_FOR_AI: false,
    AI_PROMPT_OVERRIDES: {}, STAGE_MODE_SOURCE: '',
};

const render = async (patch: Partial<ElectronSettingsState> = {}) => {
    const value = {
        isElectron: true,
        viewProps: { desktop: { model: {
            electronSettings: { ...base, ...patch },
            setElectronSettings,
        } } },
    } as unknown as SettingsPageContextValue;
    if (!root) {
        host = document.createElement('div');
        document.body.append(host);
        root = createRoot(host);
    }
    await act(async () => {
        root!.render(React.createElement(SettingsPageContext.Provider, { value }, React.createElement(AiPromptsSettings)));
    });
    // The defaults arrive from IPC after the first paint.
    await act(async () => { await Promise.resolve(); });
};

const textareas = () => [...host.querySelectorAll<HTMLTextAreaElement>('textarea')];
const button = (key: string) => [...host.querySelectorAll('button')].find(item => item.textContent === key)!;
/** Types into a controlled textarea the way React reads it. */
const type = async (index: number, text: string) => {
    const node = textareas()[index];
    const setValue = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')!.set!;
    await act(async () => {
        setValue.call(node, text);
        node.dispatchEvent(new Event('input', { bubbles: true }));
    });
};

beforeAll(() => { (globalThis as any).IS_REACT_ACT_ENVIRONMENT = true; });
afterEach(async () => {
    await act(async () => { root?.unmount(); });
    host?.remove();
    root = null;
    vi.clearAllMocks();
    delete (window as any).electron;
});

describe('AI prompts settings', () => {
    it('shows the built-in text of every task until something else is saved', async () => {
        (window as any).electron = { getAiPromptDefaults, saveSettings };
        await render();
        expect(getAiPromptDefaults).toHaveBeenCalledTimes(1);
        expect(textareas().map(node => node.value)).toEqual(Object.values(DEFAULTS));
        expect(button('options.aiPromptSave').disabled).toBe(true);
    });
    it('saves only the task that was rewritten, and keeps the others on the built-in text', async () => {
        (window as any).electron = { getAiPromptDefaults, saveSettings };
        await render();
        await type(2, 'my own proofreading rules');
        expect(button('options.aiPromptSave').disabled).toBe(false);
        await act(async () => { button('options.aiPromptSave').click(); });
        expect(saveSettings).toHaveBeenCalledWith('AI_PROMPT_OVERRIDES', { polish: 'my own proofreading rules' });
        expect(setElectronSettings).toHaveBeenCalledTimes(1);
    });
    it('treats a field emptied back to the built-in text as no override at all', async () => {
        (window as any).electron = { getAiPromptDefaults, saveSettings };
        await render({ AI_PROMPT_OVERRIDES: { lookup: 'saved lookup rules' } });
        expect(textareas()[3].value).toBe('saved lookup rules');
        await type(3, '');
        await act(async () => { button('options.aiPromptSave').click(); });
        expect(saveSettings).toHaveBeenCalledWith('AI_PROMPT_OVERRIDES', {});
    });
    it('restores the built-in text without touching what is saved until Save', async () => {
        (window as any).electron = { getAiPromptDefaults, saveSettings };
        await render({ AI_PROMPT_OVERRIDES: { theme: 'saved theme rules' } });
        await act(async () => { button('options.aiPromptReset').click(); });
        expect(textareas()[0].value).toBe(DEFAULTS.theme);
        expect(saveSettings).not.toHaveBeenCalled();
    });
});
