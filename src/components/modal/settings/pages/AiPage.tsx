import React from 'react';
import type { SettingsOptionDef } from '../kit';
import { useSettingsPage } from './settingsPageContext';
import AiProviderSettings, { AI_SETTINGS_OPTIONS } from './ai/AiProviderSettings';
import AiPromptsSettings, { AI_PROMPT_SETTINGS_OPTIONS } from './ai/AiPromptsSettings';
import AiUsageSettings, { AI_USAGE_SETTINGS_OPTIONS } from './ai/AiUsageSettings';

// src/components/modal/settings/pages/AiPage.tsx
// The AI assistant's own connection: the provider, the model and the key, the instructions each
// request is sent, and what those requests cost against the daily limit. The assistant is the one
// place that reaches the network, and it does so from the main process only, so this page exists in
// the desktop build alone.

export const OPTIONS: SettingsOptionDef[] = [
    ...AI_SETTINGS_OPTIONS,
    ...AI_PROMPT_SETTINGS_OPTIONS,
    ...AI_USAGE_SETTINGS_OPTIONS,
];

const AiPage: React.FC = () => {
    const { isElectron } = useSettingsPage();
    return isElectron ? (
        <>
            <AiProviderSettings />
            <AiPromptsSettings />
            <AiUsageSettings />
        </>
    ) : null;
};

export default AiPage;
