import React, { useEffect, useState } from 'react';
import { RefreshCw } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { useShallow } from 'zustand/react/shallow';
import ConfirmDialog from '../../../../shared/ConfirmDialog';
import { hifiEngine, useHifiEngineStore } from '../../../../../services/hifi/hifiEngine';
import { useHifiSettingsStore } from '../../../../../stores/useHifiSettingsStore';
import { Button, CopyValue, Group, Reveal, Row, Segmented, Status, Value, useSettingsKitTheme } from '../../kit';
import { ENGINE, HIFI_PLATFORM, O } from './options';
import { runtimeLine } from './runtimeState';

// src/components/modal/settings/pages/hifi/HifiEngineGroup.tsx
// The playback engine group at the top of the 播放控制 page: Web Audio or mpv for local and
// Navidrome songs (the first switch to mpv asks to accept that the output is at full volume), and
// what mpv turns off. With mpv chosen: which mpv is in use, an mpv file of one's own, on Linux the
// package-manager lines, and whether Navidrome songs use mpv too. mpv itself must already be
// installed. The settings are pushed to the main process by the playback bridge, not from here.

const IS_LINUX = HIFI_PLATFORM === 'linux';

/** mpv comes from the distribution on Linux; these lines show how. Commands are not translated. */
const LINUX_INSTALL_COMMANDS = [
    { distro: 'Arch Linux', command: 'sudo pacman -S mpv' },
    { distro: 'Debian / Ubuntu', command: 'sudo apt install mpv' },
    { distro: 'Fedora', command: 'sudo dnf install mpv' },
] as const;

export const HifiEngineGroup: React.FC = () => {
    const { t } = useTranslation();
    const { isDaylight } = useSettingsKitTheme();
    const settings = useHifiSettingsStore(useShallow(state => ({
        enabled: state.enabled,
        setEnabled: state.setEnabled,
        mpvPath: state.mpvPath,
        setMpvPath: state.setMpvPath,
        volumeConfirmed: state.volumeConfirmed,
        setVolumeConfirmed: state.setVolumeConfirmed,
    })));
    const engine = useHifiEngineStore(useShallow(state => ({
        supported: state.supported,
        runtime: state.runtime,
    })));
    const [asking, setAsking] = useState(false);
    const [detecting, setDetecting] = useState(false);

    // attach is idempotent, and the playback bridge has normally made it already.
    useEffect(() => {
        hifiEngine.attach();
        void hifiEngine.refreshRuntime();
    }, []);

    const { runtime } = engine;
    const line = runtimeLine(runtime, (key, values) => t(key, values));

    const runtimeHint = !runtime || runtime.available
        ? undefined
        : IS_LINUX
                ? t('hifi.settings.linuxInstallHint')
                : t('hifi.settings.runtimeMissingHint');

    const redetect = async () => {
        setDetecting(true);
        await hifiEngine.detect();
        setDetecting(false);
    };

    // Only the setting changes here: the playback bridge pushes it to the main process, and the
    // engine asks for the runtime again once the main process has the new path.
    const pickPath = async () => {
        const picked = await hifiEngine.pickRuntimePath();
        if (picked) {
            settings.setMpvPath(picked);
        }
    };

    const chooseEngine = (engineChoice: 'web' | 'mpv') => {
        const next = engineChoice === 'mpv';
        if (next && !settings.volumeConfirmed) {
            setAsking(true);
            return;
        }
        settings.setEnabled(next);
    };

    return (
        <>
            <Group def={ENGINE}>
                <Row option={O.engine} hint={t(engine.supported ? 'hifi.settings.engineDesc' : 'hifi.settings.unsupported')} disabled={!engine.supported}>
                    <Segmented
                        value={settings.enabled ? 'mpv' : 'web'}
                        options={[
                            { value: 'web', label: t('hifi.settings.engineWeb') },
                            { value: 'mpv', label: t('hifi.settings.engineMpv') },
                        ]}
                        onChange={chooseEngine}
                    />
                </Row>
                {engine.supported && (
                    <Reveal when={settings.enabled}>
                        <Row sub notice={t('hifi.settings.engineMpvNotice')} />
                        <Row sub option={O.runtime} hint={runtimeHint}>
                            <Status tone={line.tone}>{line.text}</Status>
                            <Button icon={RefreshCw} tip={t('hifi.settings.redetect')} onClick={() => void redetect()} disabled={detecting} />
                        </Row>
                        <Reveal when={Boolean(runtime?.manualPathRejected)}>
                            <Row sub label={<Status tone="warn">{t('hifi.settings.manualPathRejected')}</Status>} />
                        </Reveal>
                        <Reveal when={IS_LINUX && runtime !== null && !runtime.available}>
                            {LINUX_INSTALL_COMMANDS.map(({ distro, command }) => (
                                <Row key={distro} sub label={distro}>
                                    <CopyValue value={command} />
                                </Row>
                            ))}
                        </Reveal>
                        <Row sub option={O.mpvPath}>
                            {settings.mpvPath ? <CopyValue value={settings.mpvPath} /> : <Value>{t('hifi.settings.mpvPathAuto')}</Value>}
                            {settings.mpvPath && (
                                <Button variant="quiet" onClick={() => settings.setMpvPath(null)}>{t('hifi.settings.clearPath')}</Button>
                            )}
                            <Button onClick={() => void pickPath()}>{t('hifi.settings.pickPath')}</Button>
                        </Row>
                    </Reveal>
                )}
            </Group>

            <ConfirmDialog
                isOpen={asking}
                isDaylight={isDaylight}
                title={t('hifi.settings.confirmTitle')}
                description={t('hifi.settings.confirmDesc')}
                confirmText={t('hifi.settings.confirmAction')}
                onConfirm={() => {
                    settings.setVolumeConfirmed(true);
                    settings.setEnabled(true);
                    setAsking(false);
                }}
                onClose={() => setAsking(false)}
            />
        </>
    );
};

export default HifiEngineGroup;
