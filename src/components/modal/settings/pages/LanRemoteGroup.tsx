import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import type { LanRemoteAddress, LanRemoteError, LanRemoteStatus } from '../../../../types/lanRemote';
import { Button, Group, Row, Select, Toggle, option, type SettingsGroupDef, type SettingsOptionDef } from '../kit';
import QrCode from '../../../../components/shared/QrCode';

// src/components/modal/settings/pages/LanRemoteGroup.tsx
// 局域网遥控（手机网页） (desktop app only): a default-off local hub that serves a small phone
// page for playback control. The settings page owns the toggle, the address choice, the QR code and
// the short tutorial; the main process owns the server and token (see docs/plans/lan-remote-task-book.md).

const REMOTE: SettingsGroupDef = {
    id: 'lanRemote',
    titleKey: 'options.lanRemoteTitle',
    electronOnly: true,
};

const O = {
    enabled: option(REMOTE, 'lanRemoteEnabled', 'options.lanRemoteEnabled'),
};

export const OPTIONS: SettingsOptionDef[] = Object.values(O);

const LINK_LOCAL_PREFIX = '169.254.';
const VIRTUAL_IFACE_PATTERN = /(vethernet|docker|vmware|virtualbox|vbox|hyper-v|wsl|tailscale|zerotier|loopback)/i;

/** Non-link-local adapters first, virtual adapters last; keep the hub's interface order otherwise. */
const orderAddresses = (addresses: LanRemoteAddress[]): LanRemoteAddress[] => {
    const list = Array.isArray(addresses) ? addresses.filter(entry => typeof entry.address === 'string' && entry.address.length > 0) : [];
    if (list.length === 0) {
        return [];
    }
    const real = list.filter(entry => !entry.address.startsWith(LINK_LOCAL_PREFIX));
    const candidates = real.length > 0 ? real : list;
    const physical = candidates.filter(entry => !VIRTUAL_IFACE_PATTERN.test(entry.iface));
    const virtual = candidates.filter(entry => VIRTUAL_IFACE_PATTERN.test(entry.iface));
    return [...physical, ...virtual];
};

const errorTextKey = (error: LanRemoteError): string => {
    if (error.code === 'port-in-use') {
        return 'options.lanRemoteErrPortInUse';
    }
    if (error.code === 'bind-failed') {
        return 'options.lanRemoteErrBindFailed';
    }
    return 'options.lanRemoteErrNoNetwork';
};

export const LanRemoteGroup: React.FC = () => {
    const { t } = useTranslation();
    const [status, setStatus] = useState<LanRemoteStatus | null>(null);
    const [pending, setPending] = useState(false);
    const [selectedAddress, setSelectedAddress] = useState('');
    const [rotated, setRotated] = useState(false);
    const mountedRef = useRef(true);

    const applyStatus = useCallback((next: LanRemoteStatus | null | undefined) => {
        if (mountedRef.current && next && typeof next === 'object') {
            setStatus(next);
        }
    }, []);

    const refreshStatus = useCallback(async () => {
        const api = window.electron;
        if (typeof api?.getLanRemoteStatus !== 'function') {
            return;
        }
        try {
            applyStatus(await api.getLanRemoteStatus());
        } catch {
            // A status read failing does not change the switch; the next poll tries again.
        }
    }, [applyStatus]);

    useEffect(() => {
        mountedRef.current = true;
        void refreshStatus();
        return () => {
            mountedRef.current = false;
        };
    }, [refreshStatus]);

    const enabled = Boolean(status?.enabled);

    // While enabled, keep the address list fresh: adapters come and go and an unexpected server stop shows up here.
    useEffect(() => {
        if (!enabled) {
            return undefined;
        }
        const timer = window.setInterval(() => {
            if (document.visibilityState === 'hidden') {
                return;
            }
            void refreshStatus();
        }, 2000);
        return () => window.clearInterval(timer);
    }, [enabled, refreshStatus]);

    useEffect(() => {
        if (!rotated) {
            return undefined;
        }
        const timer = window.setTimeout(() => {
            if (mountedRef.current) {
                setRotated(false);
            }
        }, 3000);
        return () => window.clearTimeout(timer);
    }, [rotated]);

    const addresses = useMemo(() => orderAddresses(status?.addresses ?? []), [status?.addresses]);

    useEffect(() => {
        if (addresses.length === 0) {
            if (selectedAddress) {
                setSelectedAddress('');
            }
            return;
        }
        if (!addresses.some(entry => entry.address === selectedAddress)) {
            setSelectedAddress(addresses[0].address);
        }
    }, [addresses, selectedAddress]);

    const selected = addresses.find(entry => entry.address === selectedAddress)
        ?? (addresses.length > 0 ? addresses[0] : undefined);
    const remoteUrl = selected && status?.token
        ? (status.urls.find(url => url.startsWith(`http://${selected.address}:${status.port}/`))
            ?? `http://${selected.address}:${status.port}/#t=${status.token}`)
        : null;

    const handleToggle = async (next: boolean) => {
        if (pending) {
            return;
        }
        setPending(true);
        setRotated(false);
        try {
            const api = window.electron;
            if (typeof api?.setLanRemoteEnabled === 'function') {
                applyStatus(await api.setLanRemoteEnabled(next));
            }
        } catch {
            await refreshStatus();
        } finally {
            if (mountedRef.current) {
                setPending(false);
            }
        }
    };

    const handleRegenerate = async () => {
        if (pending) {
            return;
        }
        setPending(true);
        try {
            const api = window.electron;
            if (typeof api?.regenerateLanRemoteToken === 'function') {
                applyStatus(await api.regenerateLanRemoteToken());
                if (mountedRef.current) {
                    setRotated(true);
                }
            }
        } catch {
            await refreshStatus();
        } finally {
            if (mountedRef.current) {
                setPending(false);
            }
        }
    };

    const error = status?.error ?? null;
    const errorMessage = error
        ? t(errorTextKey(error), { detail: error.detail ?? '' })
        : null;

    return (
        <Group def={REMOTE}>
            <Row option={O.enabled} hint={t('options.lanRemoteEnabledDesc')}>
                <Toggle checked={enabled} onChange={next => void handleToggle(next)} disabled={pending} />
            </Row>
            {enabled && (
                <>
                    <Row label={t('options.lanRemoteStatus')}>
                        <span
                            role="status"
                            className={`text-xs ${status?.running ? 'text-[color:var(--st-t1)]' : 'text-[color:var(--st-t2)]'}`}
                        >
                            {status?.running
                                ? t('options.lanRemoteRunning', { port: status.port })
                                : t('options.lanRemoteStopped')}
                        </span>
                    </Row>
                    {errorMessage && (
                        <Row notice={<span role="alert">{errorMessage}</span>} />
                    )}
                    {status?.running && addresses.length > 0 && remoteUrl && (
                        <>
                            <Row label={t('options.lanRemoteChooseAddress')}>
                                {addresses.length > 1 ? (
                                    <Select
                                        value={selected?.address ?? ''}
                                        name={t('options.lanRemoteChooseAddress')}
                                        options={addresses.map(entry => ({
                                            value: entry.address,
                                            label: t('options.lanRemoteAddressOption', { iface: entry.iface, address: entry.address }),
                                        }))}
                                        onChange={setSelectedAddress}
                                    />
                                ) : (
                                    <span className="text-xs text-[color:var(--st-t2)]">
                                        {t('options.lanRemoteAddressOption', { iface: selected?.iface ?? '', address: selected?.address ?? '' })}
                                    </span>
                                )}
                            </Row>
                            <Row
                                label={t('options.lanRemoteScanHint')}
                                hint={t('options.lanRemoteRegenerateDesc')}
                                below={(
                                    <div className="flex flex-col items-start gap-2">
                                        <QrCode
                                            value={remoteUrl}
                                            size={208}
                                            label={remoteUrl}
                                            tooLongText={t('options.lanRemoteErrAddressTooLong')}
                                        />
                                        {rotated && (
                                            <span role="status" className="text-xs text-[color:var(--st-t2)]">
                                                {t('options.lanRemoteTokenRotated')}
                                            </span>
                                        )}
                                    </div>
                                )}
                            >
                                <Button onClick={() => void handleRegenerate()} disabled={pending}>
                                    {t('options.lanRemoteRegenerate')}
                                </Button>
                            </Row>
                            <details className="px-4 py-3">
                                <summary className="cursor-pointer select-none text-sm leading-5 text-[color:var(--st-t1)]">
                                    {t('options.lanRemoteTutorialTitle')}
                                </summary>
                                <ol className="mt-2 list-decimal space-y-1 pl-5 text-xs leading-[19px] text-[color:var(--st-t2)]">
                                    <li>{t('options.lanRemoteTutorialStep1')}</li>
                                    <li>{t('options.lanRemoteTutorialStep2')}</li>
                                    <li>{t('options.lanRemoteTutorialStep3')}</li>
                                    <li>{t('options.lanRemoteTutorialStep4')}</li>
                                    <li>{t('options.lanRemoteTutorialStep5')}</li>
                                </ol>
                            </details>
                        </>
                    )}
                </>
            )}
        </Group>
    );
};

export default LanRemoteGroup;
