import type React from 'react';
import { useTranslation } from 'react-i18next';
import { useShallow } from 'zustand/react/shallow';
import { useAudioSettingsStore } from '../../../../stores/useAudioSettingsStore';
import { openAudioWorkspace as openAudioWorkspacePanel } from '../../../../stores/useAudioWorkspaceStore';
import { useSettingsModalStore } from '../../../../stores/useSettingsModalStore';
import { Button, Group, Row, Segmented, Toggle, option, type SettingsGroupDef, type SettingsOptionDef } from '../kit';
import AudioOutputDeviceRow from './AudioOutputDeviceRow';
import { useSettingsPage } from './settingsPageContext';
import HifiSettings, { HIFI_OPTIONS } from './hifi/HifiSettings';

// src/components/modal/settings/pages/PlaybackEnginePage.tsx
// 播放引擎: which engine plays a local or Navidrome song — Web Audio, or mpv with its own two groups
// underneath — and what happens to the sound on the way out. The desktop engine switch belongs here
// rather than with the queue rules: everything on this page answers "what makes the sound".

const SOUND: SettingsGroupDef = {
    id: 'audioOutputSettings',
    titleKey: 'options.settingsHeadingSound',
};

const O = {
    outputDevice: option(SOUND, 'audioOutputDevice', 'options.audioOutputDevice'),
    replayGain: option(SOUND, 'replayGainSettings', 'options.replayGainMode'),
    fade: option(SOUND, 'playbackFade', 'options.playbackFade'),
    // 2026-11-24：音频处理工作台接管这一行（原来是「打开分轨调音台」，现在整个音频处理都在那个窗口里）。
    audioWorkspace: option(SOUND, 'audioWorkspace', 'options.audioWorkspace'),
};

export const OPTIONS: SettingsOptionDef[] = [...HIFI_OPTIONS, ...Object.values(O)];

const PlaybackEnginePage: React.FC = () => {
    const { t } = useTranslation();
    const { isElectron, viewProps } = useSettingsPage();
    const audio = useAudioSettingsStore(useShallow(state => ({
        fade: state.playbackFadeEnabled,
        setFade: state.handleTogglePlaybackFade,
    })));
    const { replayGainMode, onReplayGainModeChange, onAudioOutputDeviceChange } = viewProps.playback;
    // 音频处理工作台是「听感 / 改造这首 / 衔接 / 看这首 / 输出」的总入口，这里只放一行：
    // 关掉设置再开工作台。能不能用不在这里判断——工作台里每个分区自己说明原因。
    const openAudioWorkspace = () => {
        useSettingsModalStore.getState().closeSettings();
        openAudioWorkspacePanel();
    };

    return (
        <>
            {isElectron && <HifiSettings />}
            <Group def={SOUND}>
                <AudioOutputDeviceRow option={O.outputDevice} onDeviceChange={onAudioOutputDeviceChange} />
                <Row option={O.replayGain} note={t('options.replayGainModeDesc')}>
                    <Segmented
                        value={replayGainMode}
                        options={[
                            { value: 'off', label: t('localMusic.replayGainOff') },
                            { value: 'auto', label: t('localMusic.replayGainAuto') },
                            { value: 'track', label: t('localMusic.replayGainTrack') },
                            { value: 'album', label: t('localMusic.replayGainAlbum') },
                        ]}
                        onChange={onReplayGainModeChange}
                    />
                </Row>
                <Row option={O.fade} hint={t('options.playbackFadeDesc')}>
                    <Toggle checked={audio.fade} onChange={audio.setFade} />
                </Row>
                <Row option={O.audioWorkspace} hint={t('options.audioWorkspaceDesc')}>
                    <Button onClick={openAudioWorkspace}>{t('options.audioWorkspaceOpen')}</Button>
                </Row>
            </Group>
        </>
    );
};

export default PlaybackEnginePage;
