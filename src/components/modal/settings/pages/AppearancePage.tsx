import React from 'react';
import { useTranslation } from 'react-i18next';
import { useShallow } from 'zustand/react/shallow';
import {
    IMMERSIVE_GLASS_BEVEL,
    IMMERSIVE_GLASS_BLUR,
    IMMERSIVE_GLASS_STRENGTH,
    IMMERSIVE_GLASS_TINT,
    IMMERSIVE_GLASS_WARP,
    useImmersiveGlassStore,
} from '../../../../stores/useImmersiveGlassStore';
import { openSettings } from '../../../../stores/useSettingsModalStore';
import { useThemeSettingsStore } from '../../../../stores/useThemeSettingsStore';
import { Button, Group, Reveal, Row, Segmented, Slider, Toggle, option, type SettingsGroupDef, type SettingsOptionDef } from '../kit';
import { settingsAnchorSubview } from '../navigation/settingsAnchorModel';
import { useSettingsPage } from './settingsPageContext';

// src/components/modal/settings/pages/AppearancePage.tsx
// The 外观 page: which lyric animation the player uses, which scene (its window holds each scene's
// settings and sound tracing), light or dark, the colour theme, how a
// song's own theme is made and applied. The AI provider that makes those themes lives on the AI page.
// The lyric animation workbench and the theme colour editor are the existing overlays; their rows
// here only open them.

const THEME: SettingsGroupDef = { id: 'themePresets',
    titleKey: 'options.settingsHeadingTheme' };
const SONG_THEME: SettingsGroupDef = { id: 'songTheme',
    titleKey: 'options.settingsHeadingSongTheme' };
const IMMERSIVE: SettingsGroupDef = { id: 'immersiveGlass',
    titleKey: 'options.settingsHeadingImmersive' };

const O = {
    daylight: option(THEME, 'daylightMode', 'options.daylightMode'),
    preset: option(THEME, 'themePreset', 'options.themePresets'),
    themePark: option(THEME, 'openThemePark', 'options.openThemePark'),
    autoSwitch: option(SONG_THEME, 'autoSwitchSongTheme', 'options.autoSwitchSongTheme'),
    autoGenerate: option(SONG_THEME, 'autoGenerateSongTheme', 'options.autoGenerateSongTheme'),
    source: option(SONG_THEME, 'themeGenerationSource', 'options.themeGenerationSource'),
    preferCustom: option(SONG_THEME, 'preferCustomTheme', 'options.preferCustomTheme'),
    immersiveGlass: option(IMMERSIVE, 'immersiveGlass', 'options.immersiveGlass'),
    immersiveStrength: option(IMMERSIVE, 'immersiveStrength', 'options.immersiveStrength'),
    immersiveBevel: option(IMMERSIVE, 'immersiveBevel', 'options.immersiveBevel'),
    immersiveTint: option(IMMERSIVE, 'immersiveTint', 'options.immersiveTint'),
    immersiveBlur: option(IMMERSIVE, 'immersiveBlur', 'options.immersiveBlur'),
    immersiveWarp: option(IMMERSIVE, 'immersiveWarp', 'options.immersiveWarp'),

};

export const OPTIONS: SettingsOptionDef[] = [...Object.values(O)];

type DaylightChoice = 'light' | 'dark' | 'system';

const AppearancePage: React.FC = () => {
    const { t } = useTranslation();
    const { themeControls, onOpenThemePark } = useSettingsPage();
    const { isDaylight, followSystemTheme, setDaylightPreference, setFollowSystemTheme } = useThemeSettingsStore(useShallow(state => ({
        isDaylight: state.isDaylight,
        followSystemTheme: state.followSystemTheme,
        setDaylightPreference: state.setDaylightPreference,
        setFollowSystemTheme: state.setFollowSystemTheme,
    })));
    const immersive = useImmersiveGlassStore(useShallow(state => ({
        enabled: state.enabled,
        strength: state.strength,
        bevel: state.bevel,
        tint: state.tint,
        blur: state.blur,
        warp: state.warp,
        echo: state.echo,
        setEnabled: state.setImmersiveGlass,
        setStrength: state.setImmersiveStrength,
        setBevel: state.setImmersiveBevel,
        setTint: state.setImmersiveTint,
        setBlur: state.setImmersiveBlur,
        setWarp: state.setImmersiveWarp,
    })));

    return (
        <>
            <Group def={THEME}>
                <Row option={O.daylight} note={t('options.followSystemThemeDesc')}>
                    <Segmented<DaylightChoice>
                        value={followSystemTheme ? 'system' : isDaylight ? 'light' : 'dark'}
                        options={[
                            { value: 'light', label: t('options.daylightModeLight') },
                            { value: 'dark', label: t('options.daylightModeDark') },
                            { value: 'system', label: t('options.daylightModeSystem') },
                        ]}
                        onChange={(choice) => {
                            if (choice === 'system') {
                                setFollowSystemTheme(true);
                            } else {
                                // A light or dark picked by hand also stops following the system.
                                setDaylightPreference(choice === 'light');
                            }
                        }}
                    />
                </Row>
                <Row option={O.preset} hint={t('options.themePresetsDesc')}>
                    <Segmented
                        value={themeControls.bgMode}
                        options={[
                            { value: 'default', label: t('options.themePresetsDefault') },
                            { value: 'custom', label: t('options.customTheme'), disabled: !themeControls.hasCustomTheme },
                        ]}
                        onChange={mode => (mode === 'custom' ? themeControls.onApplyCustomTheme() : themeControls.onApplyDefaultTheme())}
                    />
                </Row>
                <Row option={O.themePark} hint={t('options.themeParkDesc')} onClick={onOpenThemePark} />
            </Group>

            <Group def={SONG_THEME}>
                <Row option={O.autoSwitch} note={t('options.autoSwitchSongThemeDesc')}>
                    <Toggle checked={themeControls.songThemeAutoSwitchEnabled} onChange={themeControls.onToggleSongThemeAutoSwitch} />
                </Row>
                <Reveal when={themeControls.songThemeAutoSwitchEnabled}>
                    <Row
                        sub
                        option={O.autoGenerate}
                        note={t(themeControls.themeGenerationSource === 'cover' ? 'options.autoGenerateSongThemeCoverDesc' : 'options.autoGenerateSongThemeDesc')}
                    >
                        <Toggle checked={themeControls.songThemeAutoGenerateEnabled} onChange={themeControls.onToggleSongThemeAutoGenerate} />
                    </Row>
                </Reveal>
                <Row
                    option={O.source}
                    note={t(themeControls.themeGenerationSource === 'cover' ? 'options.themeGenerationSourceCoverDesc' : 'options.themeGenerationSourceAiDesc')}
                >
                    <Segmented
                        value={themeControls.themeGenerationSource}
                        options={[
                            { value: 'ai', label: t('options.themeGenerationSourceAi'), disabled: themeControls.aiApiKeyStatus !== 'configured' },
                            { value: 'cover', label: t('options.themeGenerationSourceCover') },
                        ]}
                        onChange={themeControls.onChangeThemeGenerationSource}
                    />
                </Row>
                <Reveal when={themeControls.aiApiKeyStatus === 'missing'}>
                    <Row sub notice={t('options.themeGenerationSourceAiUnavailable')}>
                        <Button onClick={() => openSettings('options', settingsAnchorSubview('electronSettings'), null, 'electronSettings')}>
                            {t('options.configureAiApiKey')}
                        </Button>
                    </Row>
                </Reveal>
                <Row option={O.preferCustom} hint={t('options.preferCustomThemeDesc')}>
                    <Toggle
                        checked={themeControls.isCustomThemePreferred}
                        onChange={themeControls.onToggleCustomThemePreferred}
                        disabled={!themeControls.hasCustomTheme}
                    />
                </Row>
            </Group>

            <Group def={IMMERSIVE}>
                <Row notice={t('options.immersiveGlassNote')} />
                <Row option={O.immersiveGlass} note={t('options.immersiveGlassDesc')}>
                    <Toggle checked={immersive.enabled} onChange={immersive.setEnabled} />
                </Row>
                <Reveal when={immersive.enabled}>
                    <Row sub option={O.immersiveStrength} note={t('options.immersiveStrengthDesc')}>
                        <Slider
                            stacked
                            value={immersive.strength}
                            min={IMMERSIVE_GLASS_STRENGTH.min}
                            max={IMMERSIVE_GLASS_STRENGTH.max}
                            step={5}
                            format={value => `${value}%`}
                            marks={[
                                { value: IMMERSIVE_GLASS_STRENGTH.min, label: t('options.immersiveStrengthNone') },
                                { value: 50 },
                                { value: IMMERSIVE_GLASS_STRENGTH.max, label: t('options.immersiveStrengthFull') },
                            ]}
                            onChange={immersive.setStrength}
                        />
                    </Row>
                    <Row sub option={O.immersiveBevel} note={t('options.immersiveBevelDesc')}>
                        <Slider
                            stacked
                            value={immersive.bevel}
                            min={IMMERSIVE_GLASS_BEVEL.min}
                            max={IMMERSIVE_GLASS_BEVEL.max}
                            step={1}
                            format={value => `${value}px`}
                            marks={[
                                { value: IMMERSIVE_GLASS_BEVEL.min, label: t('options.immersiveBevelThin') },
                                { value: 8 },
                                { value: IMMERSIVE_GLASS_BEVEL.max, label: t('options.immersiveBevelThick') },
                            ]}
                            onChange={immersive.setBevel}
                        />
                    </Row>
                    <Row sub option={O.immersiveTint} note={t('options.immersiveTintDesc')}>
                        <Slider
                            stacked
                            value={immersive.tint}
                            min={IMMERSIVE_GLASS_TINT.min}
                            max={IMMERSIVE_GLASS_TINT.max}
                            step={2}
                            format={value => `${value}%`}
                            marks={[
                                { value: IMMERSIVE_GLASS_TINT.min, label: t('options.immersiveTintClear') },
                                { value: 30 },
                                { value: IMMERSIVE_GLASS_TINT.max, label: t('options.immersiveTintSolid') },
                            ]}
                            onChange={immersive.setTint}
                        />
                    </Row>
                    <Row sub option={O.immersiveBlur} note={t('options.immersiveBlurDesc')}>
                        <Slider
                            stacked
                            value={immersive.blur}
                            min={IMMERSIVE_GLASS_BLUR.min}
                            max={IMMERSIVE_GLASS_BLUR.max}
                            step={1}
                            format={value => `${value}px`}
                            marks={[
                                { value: IMMERSIVE_GLASS_BLUR.min, label: t('options.immersiveBlurClear') },
                                { value: 2 },
                                { value: IMMERSIVE_GLASS_BLUR.max, label: t('options.immersiveBlurSoft') },
                            ]}
                            onChange={immersive.setBlur}
                        />
                    </Row>
                    <Row sub option={O.immersiveWarp} note={t('options.immersiveWarpDesc')}>
                        <Slider
                            stacked
                            value={immersive.warp}
                            min={IMMERSIVE_GLASS_WARP.min}
                            max={IMMERSIVE_GLASS_WARP.max}
                            step={5}
                            format={value => `${value}%`}
                            marks={[
                                { value: IMMERSIVE_GLASS_WARP.min, label: t('options.immersiveWarpFlat') },
                                { value: 45 },
                                { value: IMMERSIVE_GLASS_WARP.max, label: t('options.immersiveWarpWavy') },
                            ]}
                            onChange={immersive.setWarp}
                        />
                    </Row>
                </Reveal>
            </Group>
        </>
    );
};

export default AppearancePage;
