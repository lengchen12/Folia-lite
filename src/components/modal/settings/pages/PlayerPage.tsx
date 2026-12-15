import React, { useEffect, useState } from 'react';
import { RotateCcw, X } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { useShallow } from 'zustand/react/shallow';
import FastColorPicker from '../../../shared/FastColorPicker';
import { useColorPreviewThrottle } from '../../../shared/useColorPreviewThrottle';
import { playerBottomBarLiveOffset } from '../../../../stores/motionSignals';
import { useLatticeSettingsStore } from '../../../../stores/useLatticeSettingsStore';
import { usePlaybackEntryViewStore } from '../../../../stores/usePlaybackEntryViewStore';
import { usePlaybackStore } from '../../../../stores/usePlaybackStore';
import { usePlayerBottomBarLayoutStore } from '../../../../stores/usePlayerBottomBarLayoutStore';
import { usePlayerChromeSettingsStore } from '../../../../stores/usePlayerChromeSettingsStore';
import { setStatusMessage } from '../../../../stores/useStatusMessageStore';
import { ensureVideoLayerFileRestored, useVideoLayerSettingsStore, VIDEO_LAYER_OPACITY_BOUNDS } from '../../../../stores/useVideoLayerSettingsStore';
import { PLAYER_BOTTOM_BAR_BASE_OFFSET_PX, resolvePlayerBottomBarMaxOffset } from '../../../../utils/playerBottomBarLayout';
import { Button, Group, PictureChoice, Reveal, Row, Segmented, Slider, TextField, Toggle, Value, option, type SettingsGroupDef, type SettingsOptionDef } from '../kit';
import PlayerControlSlotsField from './PlayerControlSlotsField';
import { EntryViewPicture } from './pictures';
import { useSettingsPage } from './settingsPageContext';

// src/components/modal/settings/pages/PlayerPage.tsx
// The 播放页 page: what the playing screen looks like. Which view play opens and the look of the
// queue collage, the control bar, and the video behind the lyrics, plus a folded group of switches
// that hide or pin parts of the player.

const VIEW: SettingsGroupDef = { id: 'playbackEntryView',
    titleKey: 'options.settingsHeadingView' };
const BAR: SettingsGroupDef = { id: 'bottomUiSettings',
    titleKey: 'options.settingsHeadingControlBar' };
// The video backdrop is "the rest of the corner": one card.
const OTHER: SettingsGroupDef = { id: 'videoLayer',
    titleKey: 'options.settingsHeadingOther' };

const O = {
    entryView: option(VIEW, 'playbackEntryViewChoice', 'options.playbackEntryView'),
    autoFocusOnSongChange: option(VIEW, 'latticeAutoFocusOnSongChange', 'options.latticeAutoFocusOnSongChange'),
    vignette: option(VIEW, 'latticeSettings', 'options.latticeVignette'),
    tint: option(VIEW, 'latticePosterTint', 'options.latticePosterTint'),
    tintCustomColor: option(VIEW, 'latticePosterTintCustomColor', 'options.latticePosterTintCustomColor'),
    tintColor: option(VIEW, 'latticePosterTintColor', 'options.latticePosterTintColor'),
    tintIntensity: option(VIEW, 'latticePosterTintIntensity', 'options.latticePosterTintIntensity'),
    autoHide: option(BAR, 'autoHidePlayerChrome', 'options.autoHidePlayerChrome'),
    autoHideCursor: option(BAR, 'autoHideCursorWithPlayerChrome', 'options.autoHideCursorWithPlayerChrome'),
    idleCursorHide: option(BAR, 'hideCursorWhenIdle', 'options.hideCursorWhenIdle'),
    barOffset: option(BAR, 'playerBottomBarOffset', 'options.playerBottomBarOffset'),
    barReposition: option(BAR, 'playerBottomBarReposition', 'options.playerBottomBarReposition'),
    controlSlots: option(BAR, 'playerControlSlots', 'options.playerControlSlots'),
    titleSlots: option(BAR, 'playerControlTitleSlots', 'options.playerControlTitleSlots'),
    hidePanelButton: option(VIEW, 'hidePlayerRightPanelButton', 'options.hidePlayerRightPanelButton'),
    alwaysBackButton: option(VIEW, 'alwaysShowPlayerBackButton', 'options.alwaysShowPlayerBackButton'),
    chorusMarker: option(BAR, 'progressBarChorusMarker', 'options.progressBarChorusMarker'),

    // The titlebar it sits behind is only drawn by the desktop window.
    headerBlur: option(VIEW, 'playerHeaderBlur', 'options.playerHeaderBlur', { electronOnly: true }),
    hideProgressBar: option(BAR, 'hidePlayerProgressBar', 'options.hidePlayerProgressBar'),
    alwaysTrackSwitch: option(BAR, 'alwaysShowTrackSwitchButtons', 'options.alwaysShowTrackSwitchButtons'),
    videoEnabled: option(OTHER, 'videoLayerEnabled', 'options.videoLayerEnabled'),
    videoFile: option(OTHER, 'videoLayerLocalFile', 'options.videoLayerLocalFile'),
    videoUrl: option(OTHER, 'videoLayerUrl', 'options.videoLayerUrl'),
    videoOpacity: option(OTHER, 'videoLayerOpacity', 'options.videoLayerOpacity'),
    videoFit: option(OTHER, 'videoLayerFit', 'options.videoLayerFit'),
};

export const OPTIONS: SettingsOptionDef[] = Object.values(O);

const percent = (value: number) => `${Math.round(value * 100)}%`;

const PlayerPage: React.FC = () => {
    const { t } = useTranslation();
    const { isElectron } = useSettingsPage();
    const { playbackEntryView, setPlaybackEntryView } = usePlaybackEntryViewStore(useShallow(state => ({
        playbackEntryView: state.playbackEntryView,
        setPlaybackEntryView: state.setPlaybackEntryView,
    })));
    const lattice = useLatticeSettingsStore(useShallow(state => ({
        vignette: state.latticeVignette,
        autoFocusOnSongChange: state.autoFocusOnSongChange,
        tintEnabled: state.latticePosterTintEnabled,
        tintUseCustomColor: state.latticePosterTintUseCustomColor,
        tintColor: state.latticePosterTintColor,
        tintIntensity: state.latticePosterTintIntensity,
        setVignette: state.handleToggleLatticeVignette,
        setAutoFocusOnSongChange: state.handleToggleAutoFocusOnSongChange,
        setTintEnabled: state.handleToggleLatticePosterTint,
        setTintUseCustomColor: state.handleToggleLatticePosterTintCustomColor,
        setTintColor: state.handleSetLatticePosterTintColor,
        setTintIntensity: state.handleSetLatticePosterTintIntensity,
    })));
    const chrome = usePlayerChromeSettingsStore(useShallow(state => ({
        autoHide: state.autoHidePlayerChrome,
        autoHideCursor: state.autoHideCursorWithPlayerChrome,
        hideCursorWhenIdle: state.hideCursorWhenIdle,
        barOffset: state.playerBottomBarOffset,
        slots: state.playerControlSlots,
        titleSlots: state.playerControlTitleSlots,
        hideProgressBar: state.hidePlayerProgressBar,
        chorusMarker: state.progressBarChorusMarker,
        hidePanelButton: state.hidePlayerRightPanelButton,
        alwaysBackButton: state.alwaysShowPlayerBackButton,
        alwaysTrackSwitch: state.alwaysShowTrackSwitchButtons,
        headerBlur: state.playerHeaderBlur,
        setAutoHide: state.handleToggleAutoHidePlayerChrome,
        setAutoHideCursor: state.handleToggleAutoHideCursorWithPlayerChrome,
        setHideCursorWhenIdle: state.handleToggleHideCursorWhenIdle,
        setBarOffset: state.handleSetPlayerBottomBarOffset,
        setSlot: state.handleSetPlayerControlSlot,
        resetSlots: state.handleResetPlayerControlSlots,
        setTitleSlot: state.handleSetPlayerControlTitleSlot,
        resetTitleSlots: state.handleResetPlayerControlTitleSlots,
        setHideProgressBar: state.handleToggleHidePlayerProgressBar,
        setChorusMarker: state.handleToggleProgressBarChorusMarker,
        setHidePanelButton: state.handleToggleHidePlayerRightPanelButton,
        setAlwaysBackButton: state.handleToggleAlwaysShowPlayerBackButton,
        setAlwaysTrackSwitch: state.handleToggleAlwaysShowTrackSwitchButtons,
        setHeaderBlur: state.handleTogglePlayerHeaderBlur,
    })));
    const video = useVideoLayerSettingsStore(useShallow(state => ({
        enabled: state.videoLayerEnabled,
        url: state.videoLayerUrl,
        opacity: state.videoLayerOpacity,
        fit: state.videoLayerFit,
        localFileName: state.localFileName,
        localFileStatus: state.localFileStatus,
        canPersistLocalFile: state.canPersistLocalFile,
        setEnabled: state.setVideoLayerEnabled,
        setUrl: state.setVideoLayerUrl,
        setOpacity: state.setVideoLayerOpacity,
        setFit: state.setVideoLayerFit,
        pickLocalFile: state.pickLocalFile,
        clearLocalFile: state.clearLocalFile,
        regrantLocalFile: state.regrantLocalFile,
    })));
    const hasCurrentSong = usePlaybackStore(state => Boolean(state.currentSong));
    const requestPositioning = usePlayerBottomBarLayoutStore(state => state.requestPositioning);
    const tintColorPreview = useColorPreviewThrottle(lattice.setTintColor);

    // The slider's upper end follows the viewport height, also while the settings are open.
    const [viewportHeight, setViewportHeight] = useState(() => (typeof window === 'undefined' ? 0 : window.innerHeight));
    useEffect(() => {
        const syncHeight = () => setViewportHeight(window.innerHeight);
        window.addEventListener('resize', syncHeight);
        return () => window.removeEventListener('resize', syncHeight);
    }, []);
    const maxBarOffset = resolvePlayerBottomBarMaxOffset(viewportHeight);
    // The slider and dragging on the player change the same value, so the live MotionValue gets it
    // too; otherwise the player would not move while the slider does.
    const applyBarOffset = (next: number) => {
        chrome.setBarOffset(next);
        playerBottomBarLiveOffset.set(next);
    };
    const canReposition = hasCurrentSong && !chrome.hideProgressBar;

    // The URL commits on blur/Enter, so a half-typed address never reaches the <video>.
    const [urlDraft, setUrlDraft] = useState(video.url);
    useEffect(() => {
        ensureVideoLayerFileRestored();
    }, []);
    useEffect(() => {
        setUrlDraft(video.url);
    }, [video.url]);
    const pickVideo = async () => {
        try {
            await video.pickLocalFile();
        } catch (error) {
            console.error('[VideoLayer] Failed to pick a video:', error);
            setStatusMessage({ type: 'error', text: t('options.videoLayerPickFailed') });
        }
    };

    return (
        <>
            <Group def={VIEW}>
                <Row option={O.entryView} hint={t('options.playbackEntryViewDesc')}>
                    <PictureChoice
                        value={playbackEntryView}
                        options={[
                            { value: 'player', label: t('playbackEntryView.player.title'), picture: <EntryViewPicture view="player" /> },
                            { value: 'lattice', label: t('playbackEntryView.lattice.title'), picture: <EntryViewPicture view="lattice" /> },
                            { value: 'stay', label: t('playbackEntryView.stay.title'), picture: <EntryViewPicture view="stay" /> },
                        ]}
                        onChange={setPlaybackEntryView}
                    />
                </Row>
                <Row option={O.autoFocusOnSongChange} note={t('options.latticeAutoFocusOnSongChangeDesc')}>
                    <Toggle checked={lattice.autoFocusOnSongChange} onChange={lattice.setAutoFocusOnSongChange} />
                </Row>
                <Row option={O.vignette} note={t('options.latticeVignetteDesc')}>
                    <Toggle checked={lattice.vignette} onChange={lattice.setVignette} />
                </Row>
                <Row option={O.tint} note={t('options.latticePosterTintDesc')}>
                    <Toggle checked={lattice.tintEnabled} onChange={lattice.setTintEnabled} />
                </Row>
                <Reveal when={lattice.tintEnabled}>
                    <Row sub option={O.tintCustomColor} hint={t('options.latticePosterTintCustomColorDesc')}>
                        <Toggle checked={lattice.tintUseCustomColor} onChange={lattice.setTintUseCustomColor} />
                    </Row>
                    <Reveal when={lattice.tintUseCustomColor}>
                        <Row
                            sub
                            option={O.tintColor}
                            below={(
                                <div onPointerUpCapture={tintColorPreview.flushColor} onPointerCancelCapture={tintColorPreview.flushColor}>
                                    <FastColorPicker color={lattice.tintColor} height={128} onChange={tintColorPreview.previewColor} />
                                </div>
                            )}
                        >
                            <Value>{lattice.tintColor.toUpperCase()}</Value>
                        </Row>
                    </Reveal>
                    <Row sub option={O.tintIntensity}>
                        <Slider value={lattice.tintIntensity} min={0} max={1} step={0.01} onChange={lattice.setTintIntensity} format={percent} />
                    </Row>
                </Reveal>
                <Row option={O.hidePanelButton} note={t('options.hidePlayerRightPanelButtonDesc')}>
                    <Toggle checked={chrome.hidePanelButton} onChange={chrome.setHidePanelButton} />
                </Row>
                <Row option={O.alwaysBackButton} hint={t('options.alwaysShowPlayerBackButtonDesc')}>
                    <Toggle checked={chrome.alwaysBackButton} onChange={chrome.setAlwaysBackButton} />
                </Row>
                {isElectron && (
                    <Row option={O.headerBlur} hint={t('options.playerHeaderBlurDesc')}>
                        <Toggle checked={chrome.headerBlur} onChange={chrome.setHeaderBlur} />
                    </Row>
                )}
            </Group>

            <Group def={BAR}>
                <Row option={O.autoHide} note={t('options.autoHidePlayerChromeDesc')}>
                    <Toggle checked={chrome.autoHide} onChange={chrome.setAutoHide} />
                </Row>
                <Reveal when={chrome.autoHide}>
                    <Row sub option={O.autoHideCursor} note={t('options.autoHideCursorWithPlayerChromeDesc')}>
                        <Toggle checked={chrome.autoHideCursor} onChange={chrome.setAutoHideCursor} />
                    </Row>
                </Reveal>
                <Row option={O.idleCursorHide} note={t('options.hideCursorWhenIdleDesc')}>
                    <Toggle checked={chrome.hideCursorWhenIdle} onChange={chrome.setHideCursorWhenIdle} />
                </Row>
                <Row option={O.hideProgressBar} note={t('options.labHidePlayerUiDesc')}>
                    <Toggle checked={chrome.hideProgressBar} onChange={chrome.setHideProgressBar} />
                </Row>
                <Row option={O.alwaysTrackSwitch} note={t('options.alwaysShowTrackSwitchButtonsDesc')}>
                    <Toggle checked={chrome.alwaysTrackSwitch} onChange={chrome.setAlwaysTrackSwitch} />
                </Row>
                <Row option={O.chorusMarker} note={t('options.progressBarChorusMarkerDesc')}>
                    <Toggle checked={chrome.chorusMarker} onChange={chrome.setChorusMarker} />
                </Row>
                <Row option={O.barOffset} note={t('options.playerBottomBarOffsetDesc')}>
                    <Button
                        icon={RotateCcw}
                        tip={t('options.playerBottomBarReset')}
                        onClick={() => applyBarOffset(PLAYER_BOTTOM_BAR_BASE_OFFSET_PX)}
                        disabled={chrome.barOffset === PLAYER_BOTTOM_BAR_BASE_OFFSET_PX}
                    />
                    <Slider
                        value={chrome.barOffset}
                        min={PLAYER_BOTTOM_BAR_BASE_OFFSET_PX}
                        max={maxBarOffset}
                        onChange={applyBarOffset}
                        format={value => `${value}px`}
                    />
                </Row>
                <Row
                    option={O.barReposition}
                    hint={canReposition ? undefined : t('options.playerBottomBarRepositionUnavailable')}
                    onClick={requestPositioning}
                    disabled={!canReposition}
                />
                <Row
                    option={O.controlSlots}
                    note={t('options.playerControlSlotsDesc')}
                    below={
                        <PlayerControlSlotsField
                            slots={chrome.slots}
                            onChange={chrome.setSlot}
                            onReset={chrome.resetSlots}
                        />
                    }
                />
                <Row
                    option={O.titleSlots}
                    note={t('options.playerControlTitleSlotsDesc')}
                    below={
                        <PlayerControlSlotsField
                            slots={chrome.titleSlots}
                            onChange={chrome.setTitleSlot}
                            onReset={chrome.resetTitleSlots}
                        />
                    }
                />
            </Group>

            <Group def={OTHER}>
                <Row
                    option={O.videoEnabled}
                    note={(
                        <>
                            {t('options.videoLayerDesc')}
                            <br />
                            {t('options.videoLayerNotInExport')}
                        </>
                    )}
                >
                    <Toggle checked={video.enabled} onChange={video.setEnabled} />
                </Row>
                <Reveal when={video.enabled || video.localFileStatus !== 'none'}>
                    <Row
                        sub
                        option={O.videoFile}
                        note={t(video.canPersistLocalFile ? 'options.videoLayerLocalFileDesc' : 'options.videoLayerLocalFileSessionDesc')}
                    >
                        {video.localFileStatus !== 'none' && (
                            <>
                                <Value tip={video.localFileName ?? undefined}>{video.localFileName}</Value>
                                <Button icon={X} tip={t('options.videoLayerClearFile')} onClick={() => void video.clearLocalFile()} />
                            </>
                        )}
                        {video.localFileStatus === 'needs-permission' && (
                            <Button onClick={() => void video.regrantLocalFile()}>{t('options.videoLayerRegrant')}</Button>
                        )}
                        <Button onClick={() => void pickVideo()}>{t('options.videoLayerPickFile')}</Button>
                    </Row>
                </Reveal>
                <Reveal when={video.enabled}>
                    <Row sub option={O.videoUrl} hint={t('options.videoLayerUrlDesc')}>
                        <TextField
                            type="url"
                            value={urlDraft}
                            onChange={setUrlDraft}
                            onCommit={() => video.setUrl(urlDraft)}
                            placeholder="https://example.com/loop.mp4"
                        />
                    </Row>
                    <Row sub option={O.videoOpacity}>
                        <Slider
                            value={video.opacity}
                            min={VIDEO_LAYER_OPACITY_BOUNDS.min}
                            max={VIDEO_LAYER_OPACITY_BOUNDS.max}
                            step={0.05}
                            onChange={video.setOpacity}
                            format={percent}
                        />
                    </Row>
                    <Row sub option={O.videoFit}>
                        <Segmented
                            value={video.fit}
                            options={[
                                { value: 'cover', label: t('options.videoLayerFitCover') },
                                { value: 'contain', label: t('options.videoLayerFitContain') },
                            ]}
                            onChange={video.setFit}
                        />
                    </Row>
                </Reveal>
            </Group>

        </>
    );
};

export default PlayerPage;
