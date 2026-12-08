import React, { useCallback, useEffect, useState } from 'react';
import { RefreshCw } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { useShallow } from 'zustand/react/shallow';
import { hifiEngine, useHifiEngineStore } from '../../../../../services/hifi/hifiEngine';
import { useHifiSettingsStore } from '../../../../../stores/useHifiSettingsStore';
import type { HifiDevice } from '../../../../../types/hifi';
import { Button, Group, Row, Select, Status, Toggle } from '../../kit';
import HifiDsdRows from './HifiDsdRows';
import { HIFI_PLATFORM, O, OUTPUT } from './options';

// src/components/modal/settings/pages/hifi/HifiOutputGroup.tsx
// The mpv output group, drawn only while mpv is the engine: the device mpv plays to, with its
// refresh button, exclusive mode, software volume and the DSD rows. Reading the devices starts mpv,
// so the list is only read when it is opened, refreshed, or when the saved device still has no
// name to show (a device chosen before the list arrived is stored as its endpoint path). On Linux the ALSA hw: devices, the ones that skip the sound server, are
// marked, and the hint says that choosing one of them is the bit-perfect path there. Linux has no
// exclusive switch: mpv's PipeWire and PulseAudio outputs always mix, so mpv runs with
// --audio-exclusive=no there; the saved value is left alone. By default mpv plays at 100% and the
// DAC or amplifier sets the loudness; software volume lets the app's slider scale the samples in
// mpv instead, which costs the bit-perfect path.

const IS_LINUX = HIFI_PLATFORM === 'linux';
// 重启音频服务是 Windows 独有的恢复手段（Audiosrv + AudioEndpointBuilder）。
const IS_WINDOWS = HIFI_PLATFORM === 'win32';

/** mpv's own value for "follow the system default". */
const AUTO_DEVICE = 'auto';

type ListState = 'idle' | 'loading' | 'loaded';

export const HifiOutputGroup: React.FC = () => {
    const { t } = useTranslation();
    const settings = useHifiSettingsStore(useShallow(state => ({
        audioDevice: state.audioDevice,
        audioDeviceLabel: state.audioDeviceLabel,
        setAudioDevice: state.setAudioDevice,
        exclusive: state.exclusive,
        setExclusive: state.setExclusive,
        softwareVolume: state.softwareVolume,
        seekRebuild: state.seekRebuild,
        setSeekRebuild: state.setSeekRebuild,
        setSoftwareVolume: state.setSoftwareVolume,
        enabled: state.enabled,
    })));
    const devices = useHifiEngineStore(state => state.devices);
    const runtime = useHifiEngineStore(state => state.runtime);
    // Without the engine (a build whose preload has no HiFi) nothing here does anything; the palette asks the same.
    const supported = useHifiEngineStore(state => state.supported);
    // 引擎此刻真正在做什么，和上面的设置分开说：设置是意图，这一行是事实。
    const engine = useHifiEngineStore(state => state.engine);
    const circuitOpen = useHifiEngineStore(state => state.circuitOpen);
    const endpointBroken = useHifiEngineStore(state => state.endpointBroken);
    // The engine store keeps the last list for the session, so a page opened again starts from it.
    const [listState, setListState] = useState<ListState>(() => (devices.length > 0 ? 'loaded' : 'idle'));
    const noMpv = runtime !== null && !runtime.available;
    const [restartingAudio, setRestartingAudio] = useState(false);
    const [restartNote, setRestartNote] = useState<string | undefined>();

    const refresh = useCallback(async () => {
        setListState('loading');
        await hifiEngine.listDevices();
        setListState('loaded');
    }, []);

    // 独占端点被系统音频服务挡住时，重启这两项服务就能把端点重挂回来（会弹一次 UAC）。
    const restartAudio = async () => {
        setRestartingAudio(true);
        setRestartNote(undefined);
        const result = await hifiEngine.restartAudioService();
        setRestartingAudio(false);
        setRestartNote(t(result.ok ? 'hifi.settings.restartAudioDone' : 'hifi.settings.restartAudioFailed'));
    };

    const ensureLoaded = () => {
        if (listState === 'idle' && !noMpv) {
            void refresh();
        }
    };

    // The saved device is stored as the name mpv gave it; before the list comes back we only have
    // that name, and a WASAPI endpoint path is not something to put in front of a listener.
    const savedLabel = settings.audioDevice === AUTO_DEVICE
        ? t('hifi.settings.deviceAuto')
        : settings.audioDeviceLabel || (/^[^{}/]+$/.test(settings.audioDevice)
            ? settings.audioDevice
            : t('hifi.settings.deviceUnnamed'));

    // The marker goes first: a long card name is cut off at the end in the narrow menu, and the
    // marker is what the device hint tells the listener to look for.
    const deviceLabel = (device: HifiDevice) => {
        const name = device.description || device.name;
        return IS_LINUX && device.direct ? `${t('hifi.settings.deviceDirect')} · ${name}` : name;
    };

    // mpv lists 'auto' itself; it is drawn once, first, under the app's own name.
    const listed = devices.filter(device => device.name !== AUTO_DEVICE);
    const options = [
        { value: AUTO_DEVICE, label: t('hifi.settings.deviceAuto') },
        ...listed.map(device => ({ value: device.name, label: deviceLabel(device) })),
    ];
    // Not read yet, or unplugged: the saved device still needs an entry so the list does not
    // look as if the default were in use.
    if (settings.audioDevice !== AUTO_DEVICE && !listed.some(device => device.name === settings.audioDevice)) {
        options.push({ value: settings.audioDevice, label: savedLabel });
    }

    // Once the list is here, keep the name with the saved device: without this the next launch
    // would again start from a bare endpoint path and only look right after a manual refresh.
    useEffect(() => {
        if (settings.audioDevice === AUTO_DEVICE) return;
        const device = listed.find(candidate => candidate.name === settings.audioDevice);
        const description = device?.description.trim();
        if (!description || description === settings.audioDeviceLabel) return;
        settings.setAudioDevice(settings.audioDevice, description);
    }, [listed, settings]);

    // One read of the list, only when there is a device to save but nothing to call it: this is
    // what keeps the row from asking the listener to press refresh before it names their device.
    useEffect(() => {
        if (listState !== 'idle' || noMpv || settings.audioDevice === AUTO_DEVICE || settings.audioDeviceLabel) return;
        void refresh();
    }, [listState, noMpv, settings.audioDevice, settings.audioDeviceLabel, refresh]);

    const chooseDevice = (name: string) => {
        const device = listed.find(candidate => candidate.name === name);
        const label = name === AUTO_DEVICE ? '' : device?.description ?? (name === settings.audioDevice ? settings.audioDeviceLabel : '');
        settings.setAudioDevice(name, label);
    };

    const state = noMpv
        ? t('hifi.settings.devicesNeedMpv')
        : listState === 'loading'
            ? t('hifi.settings.devicesLoading')
            : listState === 'loaded' && listed.length === 0
                ? t('hifi.settings.devicesEmpty')
                : undefined;
    // On Linux, with nothing else to say, the hint points at the one choice that skips the sound server.
    const deviceHint = state ?? (IS_LINUX ? t('hifi.settings.deviceLinuxHint') : undefined);

    // 本会话的实际输出：设置是意图，这里说事实（熔断、端点坏掉、被自动降级都只在这里看得见）。
    const session = !settings.enabled
        ? { tone: 'warn' as const, text: t('hifi.player.sessionOff') }
        : circuitOpen
            ? { tone: 'warn' as const, text: t('hifi.player.sessionCircuit') }
            : endpointBroken
                ? { tone: 'warn' as const, text: t('hifi.player.sessionEndpointBroken') }
                : engine?.exclusiveFallback
                    ? { tone: 'warn' as const, text: t('hifi.player.sessionSharedFallback') }
                    : !engine || !engine.track
                        ? { tone: 'ok' as const, text: t('hifi.player.sessionIdle') }
                        : engine.exclusive && engine.spdif === 'dsd'
                            ? { tone: 'ok' as const, text: t('hifi.player.sessionDop') }
                            // M3-14 S2：优先用四维里的实际输出模式（有证据才算独占）；老状态没有该字段时退回原判定，不动老行为。
                            : engine.outputMode === undefined
                                ? ((engine.exclusiveEstablished ?? engine.exclusive)
                                    ? { tone: 'ok' as const, text: t('hifi.player.sessionDirect') }
                                    : { tone: 'warn' as const, text: t('hifi.player.sessionShared') })
                                : engine.outputMode === 'exclusive'
                                    ? { tone: 'ok' as const, text: t('hifi.player.sessionDirect') }
                                    : engine.outputMode === 'shared'
                                        ? { tone: 'warn' as const, text: t('hifi.player.sessionShared') }
                                        // 证据还没到（刚切歌、或设备被占后失败）：说「正在确认」，不把未知说成共享。
                                        : { tone: 'ok' as const, text: t('hifi.player.sessionUnknown') };
    // 音量归谁管也是"事实"的一部分：软件音量关掉时 mpv 是 100，滑块不改样本（2026-11-19 起不再把端点音量折算进来）。
    const sessionText = engine?.track
        ? `${session.text} · ${t(settings.softwareVolume ? 'hifi.player.sessionVolumeSoftware' : 'hifi.player.sessionVolumeSystem')}`
        : session.text;

    // The search asks the same (OUTPUT.available).
    if (!settings.enabled) return null;

    return (
        <Group def={OUTPUT}>
            <Row label={t('hifi.player.sessionTitle')} note={t('hifi.player.sessionNote')}>
                <Status tone={session.tone}>
                    {sessionText}
                    {engine?.exclusiveRebuilds
                        ? ` · ${t('hifi.settings.sessionRebuilds', { n: engine.exclusiveRebuilds })}`
                        : ''}
                </Status>
            </Row>
            <Row option={O.device} hint={deviceHint} note={IS_LINUX ? t('hifi.settings.deviceDirectNote') : undefined} disabled={!supported}>
                <Button icon={RefreshCw} tip={t('hifi.settings.devicesRefresh')} onClick={() => void refresh()} disabled={listState === 'loading' || noMpv} />
                <Select value={settings.audioDevice} options={options} onChange={chooseDevice} onOpen={ensureLoaded} />
            </Row>
            {!IS_LINUX && (
                <Row option={O.exclusive} hint={t('hifi.settings.exclusiveDesc')} disabled={!supported}>
                    <Toggle checked={settings.exclusive} onChange={settings.setExclusive} />
                </Row>
            )}
            <Row option={O.softwareVolume} hint={t('hifi.settings.softwareVolumeDesc')} disabled={!supported}>
                <Toggle checked={settings.softwareVolume} onChange={settings.setSoftwareVolume} />
            </Row>
            {!IS_LINUX && (
                <Row option={O.seekRebuild} hint={t('hifi.settings.seekRebuildDesc')} disabled={!supported || !settings.exclusive}>
                    <Toggle checked={settings.seekRebuild} onChange={settings.setSeekRebuild} disabled={!supported || !settings.exclusive} />
                </Row>
            )}
            {IS_WINDOWS && (
                <Row option={O.restartAudio} hint={restartNote ?? t('hifi.settings.restartAudioDesc')} disabled={!supported}>
                    <Button icon={RefreshCw} onClick={() => void restartAudio()} disabled={restartingAudio || !supported}>
                        {t('hifi.settings.restartAudio')}
                    </Button>
                </Row>
            )}
            <HifiDsdRows />
        </Group>
    );
};

export default HifiOutputGroup;
