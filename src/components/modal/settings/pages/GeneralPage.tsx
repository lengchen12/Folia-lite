import React from 'react';
import { useTranslation } from 'react-i18next';
import type { AppLanguagePreference } from '../../../../i18n/config';
import { useSettingsModalStore } from '../../../../stores/useSettingsModalStore';
import { Group, Row, Select, option, type SettingsGroupDef, type SettingsOptionDef } from '../kit';

// src/components/modal/settings/pages/GeneralPage.tsx
// The 通用 page: the interface language.
//
// What the app does when it starts (continue the last song, open the playback view) moved to
// 播放行为 › 播放行为, next to the other things that decide what pressing play does. The paths of
// the programs this build hands work to (MusicTag) live with the rest of the external components,
// on 高级 › 外部组件.

const LANGUAGE: SettingsGroupDef = {
    id: 'languageSettings',
    titleKey: 'options.settingsHeadingLanguage',
};

const O = {
    language: option(LANGUAGE, 'appLanguage', 'options.appLanguage'),
};

export const OPTIONS: SettingsOptionDef[] = Object.values(O);

const GeneralPage: React.FC = () => {
    const { t, i18n } = useTranslation();
    const languagePreference = useSettingsModalStore(state => state.appLanguagePreference);
    const setLanguagePreference = useSettingsModalStore(state => state.handleSetAppLanguagePreference);

    const resolvedLanguage = i18n.resolvedLanguage;
    const resolvedLanguageLabel = resolvedLanguage === 'zh-TW'
        ? t('options.appLanguageZhTW')
        : resolvedLanguage?.startsWith('zh')
            ? t('options.appLanguageZhCN')
            : resolvedLanguage === 'in' || resolvedLanguage?.startsWith('id')
                ? t('options.appLanguageInID')
                : t('options.appLanguageEnUS');

    return (
        <>
            <Group def={LANGUAGE}>
                <Row
                    option={O.language}
                    hint={languagePreference === 'system' ? t('options.appLanguageSystemHint', { language: resolvedLanguageLabel }) : undefined}
                >
                    <Select<AppLanguagePreference>
                        value={languagePreference}
                        options={[
                            { value: 'system', label: t('options.appLanguageSystem') },
                            { value: 'zh-CN', label: t('options.appLanguageZhCN') },
                            { value: 'zh-TW', label: t('options.appLanguageZhTW') },
                            { value: 'en', label: t('options.appLanguageEnUS') },
                            { value: 'in', label: t('options.appLanguageInID') },
                        ]}
                        onChange={preference => void setLanguagePreference(preference)}
                    />
                </Row>
            </Group>
        </>
    );
};

export default GeneralPage;
