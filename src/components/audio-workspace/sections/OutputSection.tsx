import React, { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useShallow } from 'zustand/react/shallow';
import { Button, Select, Toggle } from '../../modal/settings/kit';
import { hifiEngine, useHifiEngineStore } from '../../../services/hifi/hifiEngine';
import { useHifiSettingsStore } from '../../../stores/useHifiSettingsStore';
import { usePlaybackStore } from '../../../stores/usePlaybackStore';
import { useHifiSignalPath } from '../../hifi/useHifiSignalPath';
import { useIsExternalPlayerRoute } from '../../panelTab/ExternalPlayerNotice';
import { formatHifiBadge } from '../../hifi/hifiSignalText';
import type { HifiDevice } from '../../../types/hifi';
import { HIFI_PLATFORM } from '../../modal/settings/pages/hifi/options';

// src/components/audio-workspace/sections/OutputSection.tsx
// 输出：先把「现在的声音走哪条路」说清楚，再给 HiFi 引擎那几项（设备、独占、DSD、软件音量）与
// 「重启系统音频服务」。这些都改的是设置意图；真正的会话状态由设置页的 HiFi 区块展示，这里不重复。
// 与设置页共用同一批 store 与同一个 hifiEngine，所以两边永远一致。

const IS_LINUX = HIFI_PLATFORM === 'linux';
const IS_WINDOWS = HIFI_PLATFORM === 'win32';
const AUTO_DEVICE = 'auto';

const OutputSection: React.FC<{ active: boolean }> = () => {
    const { t, i18n } = useTranslation();
    const song = usePlaybackStore(state => state.currentSong);
    const hifiPath = useHifiSignalPath();
    const hifi = hifiPath !== null;
    const external = useIsExternalPlayerRoute();
    const settings = useHifiSettingsStore(useShallow(state => ({
        enabled: state.enabled,
        audioDevice: state.audioDevice,
        audioDeviceLabel: state.audioDeviceLabel,
        setAudioDevice: state.setAudioDevice,
        exclusive: state.exclusive,
        setExclusive: state.setExclusive,
        dsdMode: state.dsdMode,
        setDsdMode: state.setDsdMode,
        softwareVolume: state.softwareVolume,
        setSoftwareVolume: state.setSoftwareVolume,
    })));
    const devices = useHifiEngineStore(state => state.devices);
    const runtime = useHifiEngineStore(state => state.runtime);
    const [loaded, setLoaded] = useState(() => devices.length > 0);
    const [restarting, setRestarting] = useState(false);
    const [restartNote, setRestartNote] = useState<string | undefined>();

    const noMpv = runtime !== null && !runtime.available;
    const listed = devices.filter(device => device.name !== AUTO_DEVICE);
    const deviceLabel = (device: HifiDevice) => {
        const name = device.description || device.name;
        return IS_LINUX && device.direct ? `${t('hifi.settings.deviceDirect')} · ${name}` : name;
    };
    const deviceOptions = [
        { value: AUTO_DEVICE, label: t('hifi.settings.deviceAuto') },
        ...listed.map(device => ({ value: device.name, label: deviceLabel(device) })),
    ];
    if (settings.audioDevice !== AUTO_DEVICE && !listed.some(device => device.name === settings.audioDevice)) {
        deviceOptions.push({ value: settings.audioDevice, label: settings.audioDeviceLabel || settings.audioDevice });
    }

    const chooseDevice = (name: string) => {
        const device = listed.find(candidate => candidate.name === name);
        settings.setAudioDevice(name, name === AUTO_DEVICE ? '' : device?.description ?? '');
    };

    const restartAudio = async () => {
        setRestarting(true);
        setRestartNote(undefined);
        const result = await hifiEngine.restartAudioService();
        setRestarting(false);
        setRestartNote(t(result.ok ? 'hifi.settings.restartAudioDone' : 'hifi.settings.restartAudioFailed'));
    };

    const card = 'rounded-xl bg-[var(--st-fill)] px-3 py-3';
    const title = 'text-[13px] leading-[18px] text-[color:var(--st-t1)]';
    const hint = 'text-[11px] leading-4 text-[color:var(--st-t3)]';
    const line = 'flex items-center justify-between gap-3';

    const route = external
        ? { text: t('audioWorkspace.routeExternal'), badge: null }
        : hifi
            ? { text: t('audioWorkspace.routeHifi'), badge: formatHifiBadge(hifiPath, t, i18n.language) }
            : song
                ? { text: t('audioWorkspace.routeWeb'), badge: null }
                : { text: t('audioWorkspace.routeNone'), badge: null };

    return (
        <div className="flex flex-col gap-3" data-audio-workspace-output="">
            <div className={card}>
                <div className={line}>
                    <span className={title}>{t('audioWorkspace.outputRoute')}</span>
                    <span className="text-[12px] text-[color:var(--st-t2)]">{route.text}</span>
                </div>
                {route.badge && <span className={`mt-1 block ${hint}`}>{route.badge.text}</span>}
            </div>

            <div className={card}>
                <div className="flex flex-col gap-2">
                    <span className={title}>{t('audioWorkspace.outputDevice')}</span>
                    <Select
                        value={settings.audioDevice}
                        options={deviceOptions}
                        onChange={chooseDevice}
                        disabled={!settings.enabled}
                        onOpen={() => {
                            if (!loaded && !noMpv) {
                                setLoaded(true);
                                void hifiEngine.listDevices();
                            }
                        }}
                    />
                    <span className={hint}>
                        {noMpv
                            ? t('hifi.settings.devicesNeedMpv')
                            : !settings.enabled
                                ? t('audioWorkspace.outputHifiOff')
                                : listed.length === 0 && loaded
                                    ? t('audioWorkspace.outputDeviceMissing')
                                    : (IS_LINUX ? t('hifi.settings.deviceLinuxHint') : t('audioWorkspace.outputDeviceMissing'))}
                    </span>
                </div>
            </div>

            <div className={card}>
                <div className={line}>
                    <div className="flex flex-col">
                        <span className="text-[12px] leading-4 text-[color:var(--st-t2)]">{t('audioWorkspace.outputExclusive')}</span>
                        <span className={hint}>{t('hifi.settings.exclusiveDesc')}</span>
                    </div>
                    <Toggle checked={settings.exclusive} onChange={settings.setExclusive} disabled={!settings.enabled || IS_LINUX} />
                </div>
                <div className={`${line} mt-3`}>
                    <div className="flex flex-col">
                        <span className="text-[12px] leading-4 text-[color:var(--st-t2)]">{t('audioWorkspace.outputDsd')}</span>
                        <span className={hint}>{t('hifi.settings.dsdModeDesc')}</span>
                    </div>
                    <Toggle
                        checked={settings.dsdMode === 'dop'}
                        onChange={next => settings.setDsdMode(next ? 'dop' : 'pcm')}
                        disabled={!settings.enabled}
                    />
                </div>
                <div className={`${line} mt-3`}>
                    <div className="flex flex-col">
                        <span className="text-[12px] leading-4 text-[color:var(--st-t2)]">{t('audioWorkspace.outputSoftwareVolume')}</span>
                        <span className={hint}>{t('hifi.settings.softwareVolumeDesc')}</span>
                    </div>
                    <Toggle checked={settings.softwareVolume} onChange={settings.setSoftwareVolume} disabled={!settings.enabled} />
                </div>
            </div>

            <div className={card}>
                <span className={title}>{t('audioWorkspace.outputFormats')}</span>
                <span className={`mt-1 block ${hint}`}>{t('audioWorkspace.outputFormatsBody')}</span>
            </div>

            {IS_WINDOWS && (
                <div className={card}>
                    <div className={line}>
                        <div className="flex flex-col">
                            <span className="text-[12px] leading-4 text-[color:var(--st-t2)]">{t('audioWorkspace.outputRestart')}</span>
                            <span className={hint}>{restartNote ?? t('audioWorkspace.outputRestartHint')}</span>
                        </div>
                        <Button variant="quiet" disabled={restarting || !settings.enabled} onClick={() => void restartAudio()}>
                            {t('audioWorkspace.outputRestart')}
                        </Button>
                    </div>
                </div>
            )}
        </div>
    );
};

export default OutputSection;
