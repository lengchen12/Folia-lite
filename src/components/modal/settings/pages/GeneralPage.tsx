import React from 'react';
import { useTranslation } from 'react-i18next';
import type { AppLanguagePreference } from '../../../../i18n/config';
import { useSettingsModalStore } from '../../../../stores/useSettingsModalStore';
import { useIntegrationSettingsStore } from '../../../../stores/useIntegrationSettingsStore';
import { Button, CopyValue, Group, Row, Select, Value, option, type SettingsGroupDef, type SettingsOptionDef } from '../kit';

// src/components/modal/settings/pages/GeneralPage.tsx
// The 通用 page: the interface language, and the paths of programs this build hands work to.
//
// What the app does when it starts (continue the last song, open the playback view) moved to
// 播放行为 › 播放行为, next to the other things that decide what pressing play does.
//
// MusicTag is the one external program: an open-source tagger the user installs themselves. Its
// path is picked by hand — nothing is searched for on the machine — and an empty path just means
// the metadata workspace shows a hint instead of a link.

const LANGUAGE: SettingsGroupDef = {
    id: 'languageSettings',
    titleKey: 'options.settingsHeadingLanguage',
};

const EXTERNAL: SettingsGroupDef = {
    id: 'externalToolsSettings',
    titleKey: 'options.settingsHeadingExternalTools',
};

const O = {
    language: option(LANGUAGE, 'appLanguage', 'options.appLanguage'),
    musicTagPath: option(EXTERNAL, 'musicTagPath', 'options.musicTagPath'),
};

export const OPTIONS: SettingsOptionDef[] = Object.values(O);

const GeneralPage: React.FC = () => {
    const { t, i18n } = useTranslation();
    const languagePreference = useSettingsModalStore(state => state.appLanguagePreference);
    const setLanguagePreference = useSettingsModalStore(state => state.handleSetAppLanguagePreference);
    const musicTagPath = useIntegrationSettingsStore(state => state.musicTagPath);
    const setMusicTagPath = useIntegrationSettingsStore(state => state.setMusicTagPath);

    const resolvedLanguage = i18n.resolvedLanguage;
    const resolvedLanguageLabel = resolvedLanguage === 'zh-TW'
        ? t('options.appLanguageZhTW')
        : resolvedLanguage?.startsWith('zh')
            ? t('options.appLanguageZhCN')
            : resolvedLanguage === 'in' || resolvedLanguage?.startsWith('id')
                ? t('options.appLanguageInID')
                : t('options.appLanguageEnUS');

    const pickMusicTag = async () => {
        const picked = await window.electron?.pickExternalTool();
        if (picked) setMusicTagPath(picked);
    };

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
            <Group def={EXTERNAL}>
                <Row option={O.musicTagPath} hint={t('options.musicTagPathDesc')}>
                    {musicTagPath ? <CopyValue value={musicTagPath} /> : <Value>{t('options.musicTagPathUnset')}</Value>}
                    <Button variant="quiet" onClick={() => { void pickMusicTag(); }}>
                        {musicTagPath ? t('options.musicTagPick') : t('options.musicTagChoose')}
                    </Button>
                    {musicTagPath && (
                        <Button variant="quiet" onClick={() => setMusicTagPath(null)}>
                            {t('options.musicTagClear')}
                        </Button>
                    )}
                </Row>
            </Group>
        </>
    );
};

export default GeneralPage;
