import React, { useState } from 'react';
import { RotateCcw } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { useShallow } from 'zustand/react/shallow';
import { LocalFolderUnavailableError, resyncAllFolders } from '../../../../services/localMusicService';
import { useLyricSettingsStore } from '../../../../stores/useLyricSettingsStore';
import { useTypographySettingsStore } from '../../../../stores/useTypographySettingsStore';
import { setStatusMessage } from '../../../../stores/useStatusMessageStore';
import { DEFAULT_LOCAL_LYRIC_FORMAT_ORDER, isSameLocalLyricFormatOrder, type LocalLyricFileFormat } from '../../../../utils/lyrics/localLyricFormatOrder';
import { LYRICS_SOURCE_ORDER_OPTIONS, normalizeLyricsSourceOrder } from '../../../../utils/lyrics/lyricsStatus';
import { Button, Group, OrderList, Reveal, Row, Select, Slider, TextField, Toggle, Value, option, type SettingsGroupDef, type SettingsOptionDef } from '../kit';
import { DEFAULT_INSTRUMENTAL_GENRES } from '../../../../services/instrumentalGenres';
import SubtitleOverlayRowsSetting from '../../../visualizer/window/SubtitleOverlayRowsSetting';
import { useSettingsPage } from './settingsPageContext';
import { ChosenSceneName } from '../../../scenes/settings/SceneWindow';
import { getVisualizerModeLabel } from '../../../visualizer/registry';
import { usePlayerChromeSettingsStore } from '../../../../stores/usePlayerChromeSettingsStore';
import { useVisualizerSettingsStore } from '../../../../stores/useVisualizerSettingsStore';
import { useInteractionSettingsStore } from '../../../../stores/useInteractionSettingsStore';
import { openLyricsTranslationWorkspace, openLyricsWorkspace } from '../../../../stores/useLyricsWorkspaceStore';
import { closeSettings } from '../../../../stores/useSettingsModalStore';
import { readWordDistribution, saveWordDistribution, type WordDistribution } from '../../../../services/lyrics/wordDistributionPreference';

// src/components/modal/settings/pages/LyricsPage.tsx
// The 歌词 page: where a song's lyrics come from (the source order already covers the old
// sidecar-vs-embedded switch, so that switch is gone), the two tools that shift and filter them,
// the switch that segments lyrics into words with AI by itself, and — folded into the source card —
// the order in which the lyric files beside a local song are preferred.

const RENDER: SettingsGroupDef = { id: 'lyricsRenderer',
    titleKey: 'options.lyricsRenderer' };
const SOURCE: SettingsGroupDef = { id: 'lyrics',
    titleKey: 'options.settingsHeadingLyricSource' };
const ADJUST: SettingsGroupDef = {
    id: 'lyricAdjust',
    titleKey: 'options.settingsHeadingLyricTiming',
};
const SUBTITLE: SettingsGroupDef = {
    id: 'subtitleSettings',
    titleKey: 'options.subtitleSettingsSection',
};
const WORKSPACE: SettingsGroupDef = {
    id: 'lyricsWorkspace',
    titleKey: 'lyricsWorkspace.title',
};

const O = {
    lyricsAnimation: option(RENDER, 'lyricsAnimationAdjust', 'options.lyricsAnimationAdjust'),
    doubleClickSwitch: option(RENDER, 'doubleClickVisualizerSwitch', 'options.doubleClickVisualizerSwitch'),
    scene: option(RENDER, 'scene', 'ui.scene'),
    // Not a row of its own: it lives in the scene window, so a search for it lands on the group with the scene row.
    soundTracing: option(RENDER, 'soundTracing', 'ui.soundTracing'),
    wordFirst: option(SOURCE, 'lyricsWordFirst', 'options.lyricsWordFirst'),
    sourceOrder: option(SOURCE, 'lyricsSourceOrder', 'options.lyricsSourceOrder'),
    instrumentalGenres: option(SOURCE, 'instrumentalGenres', 'options.instrumentalGenres'),
    // 格式顺序并进了歌词来源卡片；id 沿用旧锚点，命令面板的设置跳转因此不用改。
    formatOrder: option(SOURCE, 'localLyricFormatOrder', 'options.localLyricFormatOrderList'),
    globalOffset: option(ADJUST, 'globalLyricTimelineOffset', 'options.globalLyricTimelineOffset'),
    filter: option(ADJUST, 'lyricFilterRegex', 'options.lyricFilterRegex'),
    autoAiSegmentation: option(ADJUST, 'autoAiLyricSegmentation', 'options.autoAiLyricSegmentation'),
    openWorkspace: option(WORKSPACE, 'openLyricsWorkspace', 'options.openLyricsWorkspace'),
    openTranslationWorkspace: option(WORKSPACE, 'openLyricsWorkspaceTranslation', 'options.openLyricsWorkspaceTranslation'),
    wordDistribution: option(WORKSPACE, 'wordDistribution', 'options.wordDistribution'),
    subtitleEnabled: option(SUBTITLE, 'subtitleOverlayEnabled', 'options.subtitleOverlayEnabled'),
    subtitleRows: option(SUBTITLE, 'subtitleOverlayLayout', 'options.subtitleOverlayRows'),
    subtitleOpacity: option(SUBTITLE, 'subtitleOverlayOpacity', 'options.subtitleOverlayOpacity'),
    subtitleBackground: option(SUBTITLE, 'subtitleOverlayBackground', 'options.subtitleOverlayBackground'),
    subtitleBlur: option(SUBTITLE, 'subtitleUpcomingLyricsBlur', 'options.subtitleUpcomingLyricsBlur'),
    subtitleScale: option(SUBTITLE, 'subtitleFontScale', 'options.subtitleFontScale'),
    subtitleContent: option(SUBTITLE, 'subtitleContentMode', 'options.subtitleContentMode'),
    subtitleSpectrumPosition: option(SUBTITLE, 'subtitleSpectrumPosition', 'options.subtitleSpectrumPosition'),
    subtitleSpectrumStyle: option(SUBTITLE, 'subtitleSpectrumStyle', 'options.subtitleSpectrumStyle'),
};

export const OPTIONS: SettingsOptionDef[] = Object.values(O);

const LyricsPage: React.FC = () => {
    const { t } = useTranslation();
    const { onOpenGlobalLyricOffsetSettings, onOpenLyricFilterSettings } = useSettingsPage().viewProps.playback;
    const { onOpenVisPlayground, onOpenSceneWindow } = useSettingsPage();
    const visualizerMode = useVisualizerSettingsStore(state => state.visualizerMode);
    const randomEnabled = useVisualizerSettingsStore(state => state.randomVisualizerModePerSong);
    const doubleClickSwitch = useInteractionSettingsStore(state => state.visualizerDoubleClickSwitch);
    const setDoubleClickSwitch = useInteractionSettingsStore(state => state.setVisualizerDoubleClickSwitch);
    const { nativeBlurEnabled, handleTogglePlayerPageNativeBlur } = usePlayerChromeSettingsStore(useShallow(state => ({
        nativeBlurEnabled: state.enablePlayerPageNativeBlur,
        handleTogglePlayerPageNativeBlur: state.handleTogglePlayerPageNativeBlur,
    })));
    const lyric = useLyricSettingsStore(useShallow(state => ({
        preferredSource: state.preferredAlternativeLyricSource,
        wordFirst: state.lyricsWordFirst,
        sourceOrder: state.lyricsSourceOrder,
        formatOrder: state.localLyricFormatOrder,
        globalOffsetMs: state.globalLyricTimelineOffsetMs,
        autoAiSegmentation: state.autoAiLyricSegmentation,
        instrumentalGenres: state.instrumentalGenres,
        setPreferredSource: state.handleSetPreferredAlternativeLyricSource,
        setWordFirst: state.handleToggleLyricsWordFirst,
        setSourceOrder: state.handleSetLyricsSourceOrder,
        setFormatOrder: state.handleSetLocalLyricFormatOrder,
        setAutoAiSegmentation: state.handleToggleAutoAiLyricSegmentation,
        setInstrumentalGenres: state.handleSetInstrumentalGenres,
    })));
    // 流派名单是一个自由文本框：改完失焦（或回车）才落盘，免得每敲一个字都重建一次名单。
    const [genreDraft, setGenreDraft] = useState(() => lyric.instrumentalGenres.join(', '));

    const subtitles = useTypographySettingsStore(useShallow(state => ({
        isOverlayHidden: state.hidePlayerTranslationSubtitle,
        layout: state.subtitleOverlayLayout,
        opacity: state.subtitleOverlayOpacity,
        hasBackground: state.subtitleOverlayBackground,
        contentMode: state.subtitleContentMode,
        fontScale: state.subtitleFontScale,
        blursUpcoming: state.subtitleUpcomingLyricsBlur,
        setOverlayHidden: state.handleToggleHidePlayerTranslationSubtitle,
        setLayout: state.handleSetSubtitleOverlayLayout,
        setOpacity: state.handleSetSubtitleOverlayOpacity,
        setBackground: state.handleToggleSubtitleOverlayBackground,
        setContentMode: state.handleSetSubtitleContentMode,
        setFontScale: state.handleSetSubtitleFontScale,
        setBlursUpcoming: state.handleToggleSubtitleUpcomingLyricsBlur,
        spectrumPosition: state.subtitleSpectrumPosition,
        spectrumStyle: state.subtitleSpectrumStyle,
        setSpectrumPosition: state.handleSetSubtitleSpectrumPosition,
        setSpectrumStyle: state.handleSetSubtitleSpectrumStyle,
    })));
    // A new order only applies on the next scan of the local folders, so a change offers one.
    const [needsResync, setNeedsResync] = useState(false);
    const [isResyncing, setIsResyncing] = useState(false);
    // 逐字时间的行内分布：默认按字数均摊；关掉就回到对齐器自己的估算。
    const [wordDistribution, setWordDistribution] = useState<WordDistribution>(() => readWordDistribution());
    const applyWordDistribution = (next: WordDistribution) => {
        setWordDistribution(next);
        saveWordDistribution(next);
    };
    const applyFormatOrder = (next: LocalLyricFileFormat[]) => {
        lyric.setFormatOrder(next);
        setNeedsResync(true);
    };
    // The scan tells the library itself that the songs changed; nothing to pass on from here.
    const resync = async () => {
        setIsResyncing(true);
        try {
            const importedSongs = await resyncAllFolders();
            setNeedsResync(false);
            setStatusMessage({
                type: importedSongs === null ? 'info' : 'success',
                text: t(importedSongs === null ? 'options.localLyricFormatResyncNoFolders' : 'options.localLyricFormatResyncDone'),
            });
        } catch (error) {
            console.error('[LocalLyricFormatOrder] Failed to resync local folders:', error);
            // 文件夹读不到时扫描自己已经说过原因了，不拿笼统的「失败」把它盖掉。
            if (!(error instanceof LocalFolderUnavailableError)) {
                setStatusMessage({ type: 'error', text: t('options.localLyricFormatResyncFailed') });
            }
        } finally {
            setIsResyncing(false);
        }
    };

    return (
        <>
            <Group def={SOURCE}>
                <Row option={O.wordFirst} hint={t('options.lyricsWordFirstDesc')}>
                    <Toggle checked={lyric.wordFirst} onChange={lyric.setWordFirst} />
                </Row>
                <Row option={O.sourceOrder} hint={t('options.lyricsSourceOrderDesc')}>
                    <Select
                        value={lyric.sourceOrder.join(',')}
                        options={LYRICS_SOURCE_ORDER_OPTIONS.map(order => ({
                            value: order.join(','),
                            label: order.map(kind => t(kind === 'app'
                                ? 'options.lyricsSourceApp'
                                : kind === 'sidecar' ? 'options.lyricsSourceSidecar' : 'options.lyricsSourceEmbedded')).join(' → '),
                        }))}
                        onChange={value => lyric.setSourceOrder(normalizeLyricsSourceOrder(value.split(',')))}
                    />
                </Row>
                <Row
                    option={O.instrumentalGenres}
                    hint={t('options.instrumentalGenresDesc')}
                    note={t('options.instrumentalGenresNote')}
                >
                    <div className="flex items-center gap-2">
                        <TextField
                            value={genreDraft}
                            onChange={setGenreDraft}
                            onCommit={() => lyric.setInstrumentalGenres(genreDraft)}
                            placeholder={t('options.instrumentalGenresPlaceholder')}
                        />
                        <Button
                            icon={RotateCcw}
                            onClick={() => {
                                const next = DEFAULT_INSTRUMENTAL_GENRES.join(', ');
                                setGenreDraft(next);
                                lyric.setInstrumentalGenres(next);
                            }}
                        >
                            {t('options.instrumentalGenresReset')}
                        </Button>
                    </div>
                </Row>
                <Row
                    option={O.formatOrder}
                    hint={t('options.localLyricFormatOrderDesc')}
                    below={(
                        <OrderList
                            items={lyric.formatOrder.map(format => ({ id: format, label: `.${format}` }))}
                            onChange={applyFormatOrder}
                        />
                    )}
                >
                    <Button
                        icon={RotateCcw}
                        onClick={() => applyFormatOrder([...DEFAULT_LOCAL_LYRIC_FORMAT_ORDER])}
                        disabled={isSameLocalLyricFormatOrder(lyric.formatOrder, DEFAULT_LOCAL_LYRIC_FORMAT_ORDER)}
                    >
                        {t('options.localLyricFormatOrderReset')}
                    </Button>
                </Row>
                <Reveal when={needsResync}>
                    <Row notice={t('options.localLyricFormatResyncHint')}>
                        <Button onClick={() => void resync()} disabled={isResyncing}>
                            {t(isResyncing ? 'options.localLyricFormatResyncing' : 'options.localLyricFormatResync')}
                        </Button>
                    </Row>
                </Reveal>
            </Group>

            <Group def={SUBTITLE} foot={t('options.subtitleSettingsSectionDesc')}>
                {/* One master switch. Everything that shapes the overlay lives behind it: a switch
                    that is off leaves no half-configured rows behind, and search cannot land on one. */}
                <Row option={O.subtitleEnabled} hint={t('options.subtitleOverlayEnabledDesc')}>
                    <Toggle checked={!subtitles.isOverlayHidden} onChange={next => subtitles.setOverlayHidden(!next)} />
                </Row>
                <Reveal when={!subtitles.isOverlayHidden}>
                    {/* 行数与每行内容各占一行，和卡片里其他行同一条左边线：这块不再额外缩进一层。 */}
                    <SubtitleOverlayRowsSetting
                        t={t}
                        layout={subtitles.layout}
                        onChange={subtitles.setLayout}
                        countOption={O.subtitleRows}
                    />
                    <Row sub option={O.subtitleOpacity}>
                        <Slider
                            value={subtitles.opacity}
                            min={0.2}
                            max={1}
                            step={0.05}
                            format={value => `${Math.round(value * 100)}%`}
                            onChange={subtitles.setOpacity}
                        />
                    </Row>
                    <Row sub option={O.subtitleBackground} note={t('options.subtitleOverlayBackgroundDesc')}>
                        <Toggle checked={subtitles.hasBackground} onChange={subtitles.setBackground} />
                    </Row>
                    <Row sub option={O.subtitleBlur}>
                        <Toggle checked={subtitles.blursUpcoming} onChange={subtitles.setBlursUpcoming} />
                    </Row>
                    {/* The spectrum strip: where first (off draws nothing), then how it is coloured.
                        The style row is pointless while the strip is off, so it folds away with it. */}
                    <Row sub option={O.subtitleSpectrumPosition} note={t('options.subtitleSpectrumPositionDesc')}>
                        <Select
                            value={subtitles.spectrumPosition}
                            options={[
                                { label: t('options.subtitleSpectrumPositionOff'), value: 'off' },
                                { label: t('options.subtitleSpectrumPositionCenter'), value: 'center' },
                                { label: t('options.subtitleSpectrumPositionTop'), value: 'top' },
                                { label: t('options.subtitleSpectrumPositionLeft'), value: 'left' },
                                { label: t('options.subtitleSpectrumPositionRight'), value: 'right' },
                            ]}
                            onChange={subtitles.setSpectrumPosition}
                        />
                    </Row>
                    <Reveal when={subtitles.spectrumPosition !== 'off'}>
                        <Row sub option={O.subtitleSpectrumStyle}>
                            <Select
                                value={subtitles.spectrumStyle}
                                options={[
                                    { label: t('options.subtitleSpectrumStyleSpectrum'), value: 'spectrum' },
                                    { label: t('options.subtitleSpectrumStyleMono'), value: 'mono' },
                                    { label: t('options.subtitleSpectrumStyleAccent'), value: 'accent' },
                                ]}
                                onChange={subtitles.setSpectrumStyle}
                            />
                        </Row>
                    </Reveal>
                    <Row sub option={O.subtitleScale}>
                        <Slider
                            value={subtitles.fontScale}
                            min={0.85}
                            max={1.4}
                            step={0.05}
                            format={value => `${Math.round(value * 100)}%`}
                            onChange={subtitles.setFontScale}
                        />
                    </Row>
                    <Row sub option={O.subtitleContent} note={t('options.subtitleContentModeDesc')}>
                        <Select
                            value={subtitles.contentMode}
                            options={[
                                { label: t('options.subtitleContentTranslation'), value: 'translation' },
                                { label: t('options.subtitleContentBoth'), value: 'both' },
                                { label: t('options.subtitleContentNone'), value: 'none' },
                            ]}
                            onChange={subtitles.setContentMode}
                        />
                    </Row>
                </Reveal>
            </Group>

            <Group def={ADJUST}>
                <Row option={O.globalOffset} hint={t('options.globalLyricTimelineOffsetDesc')} onClick={onOpenGlobalLyricOffsetSettings}>
                    <Value>{`${lyric.globalOffsetMs > 0 ? '+' : ''}${lyric.globalOffsetMs} ms`}</Value>
                </Row>
                <Row option={O.filter} hint={t('options.lyricFilterRegexDesc')} onClick={onOpenLyricFilterSettings} />
                <Row option={O.autoAiSegmentation} note={t('options.autoAiLyricSegmentationDesc')}>
                    <Toggle checked={lyric.autoAiSegmentation} onChange={lyric.setAutoAiSegmentation} />
                </Row>
            </Group>

            <Group def={WORKSPACE} foot={t('options.openLyricsWorkspaceGroupDesc')}>
                <Row
                    option={O.openWorkspace}
                    hint={t('options.openLyricsWorkspaceHint')}
                >
                    <Button onClick={() => { closeSettings(); openLyricsWorkspace(); }}>
                        {t('options.openLyricsWorkspaceOpen')}
                    </Button>
                </Row>
                <Row
                    option={O.openTranslationWorkspace}
                    hint={t('options.openLyricsWorkspaceTranslationHint')}
                >
                    <Button onClick={() => { closeSettings(); openLyricsTranslationWorkspace(); }}>
                        {t('options.openLyricsWorkspaceTranslationOpen')}
                    </Button>
                </Row>
                <Row
                    option={O.wordDistribution}
                    hint={t('options.wordDistributionDesc')}
                >
                    <Toggle
                        checked={wordDistribution === 'proportional'}
                        onChange={next => applyWordDistribution(next ? 'proportional' : 'aligned')}
                    />
                </Row>
            </Group>

            <Group def={RENDER} bare>
                {nativeBlurEnabled && (
                    <Row notice={t('options.nativeBlurBackgroundNotice')}>
                        <Button variant="quiet" onClick={() => handleTogglePlayerPageNativeBlur(false)}>
                            {t('options.nativeBlurTurnOff')}
                        </Button>
                    </Row>
                )}
                <Row option={O.lyricsAnimation} hint={t('options.lyricsRendererDesc')} onClick={onOpenVisPlayground}>
                    <Value>{randomEnabled ? t('ui.visualizerRandom') : getVisualizerModeLabel(visualizerMode, t)}</Value>
                </Row>
                <Row option={O.doubleClickSwitch} hint={t('options.doubleClickVisualizerSwitchDesc')}>
                    <Toggle checked={doubleClickSwitch} onChange={setDoubleClickSwitch} />
                </Row>
                <Row option={O.scene} hint={t('options.sceneWindowDesc')} tag={t('ui.sceneBeta')} onClick={onOpenSceneWindow}>
                    <Value><ChosenSceneName /></Value>
                </Row>
            </Group>
        </>
    );
};

export default LyricsPage;
