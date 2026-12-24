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

const formatPin = (pin: string): string => pin.replace(/(\d{3})(?=\d)/, '$1 ');
const onlyDigits = (value: string, maxLength: number): string => value.replace(/\D/g, '').slice(0, maxLength);
const PIN_SAVED_MS = 3000;

type LanRemoteGroupProps = {
    /** 嵌进专用浮窗时不重复画分组标题（外层已经有同名标题）。 */
    bare?: boolean;
    /** 嵌进专用浮窗时收紧行距和二维码，收起教程时不需要滚动。 */
    compact?: boolean;
};

export const LanRemoteGroup: React.FC<LanRemoteGroupProps> = ({ bare = false, compact = false }) => {
    const { t } = useTranslation();
    const [status, setStatus] = useState<LanRemoteStatus | null>(null);
    const [pending, setPending] = useState(false);
    const [selectedAddress, setSelectedAddress] = useState('');
    const [rotated, setRotated] = useState(false);
    const [pinDraft, setPinDraft] = useState('');
    const [pinEditing, setPinEditing] = useState(false);
    const [pinSaving, setPinSaving] = useState(false);
    const [pinSaved, setPinSaved] = useState(false);
    const [pinError, setPinError] = useState<string | null>(null);
    const [disconnecting, setDisconnecting] = useState(false);
    const [disconnected, setDisconnected] = useState(false);
    const [copiedBareUrl, setCopiedBareUrl] = useState(false);
    const pinInputRef = useRef<HTMLInputElement>(null);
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

    useEffect(() => {
        if (!pinSaved) {
            return undefined;
        }
        const timer = window.setTimeout(() => {
            if (mountedRef.current) {
                setPinSaved(false);
            }
        }, PIN_SAVED_MS);
        return () => window.clearTimeout(timer);
    }, [pinSaved]);

    useEffect(() => {
        if (!disconnected) {
            return undefined;
        }
        const timer = window.setTimeout(() => {
            if (mountedRef.current) {
                setDisconnected(false);
            }
        }, PIN_SAVED_MS);
        return () => window.clearTimeout(timer);
    }, [disconnected]);

    const statusPin = typeof status?.pin === 'string' && /^\d{6}$/.test(status.pin) ? status.pin : '';

    useEffect(() => {
        if (!pinEditing) {
            setPinDraft(statusPin);
        }
    }, [pinEditing, statusPin]);

    useEffect(() => {
        if (pinEditing) {
            pinInputRef.current?.focus();
            pinInputRef.current?.select();
        }
    }, [pinEditing]);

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
    const baseUrl = selected && status?.port
        ? `http://${selected.address}:${status.port}/`
        : null;
    const bareUrl = status?.running ? baseUrl : null;
    const statusLabel = status?.running
        ? t('options.lanRemoteRunning', { port: status.port })
        : t('options.lanRemoteStopped');
    const onlineCount = typeof status?.onlineCount === 'number' && Number.isFinite(status.onlineCount)
        ? Math.max(0, Math.round(status.onlineCount))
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

    const handleStartEditPin = () => {
        setPinError(null);
        setPinSaved(false);
        setPinDraft(statusPin);
        setPinEditing(true);
    };

    const handleCancelEditPin = () => {
        setPinError(null);
        setPinDraft(statusPin);
        setPinEditing(false);
    };

    const handleSavePin = async () => {
        if (pinSaving) {
            return;
        }
        if (!/^\d{6}$/.test(pinDraft)) {
            setPinError(t('options.lanRemotePinInvalid'));
            return;
        }
        setPinSaving(true);
        setPinError(null);
        try {
            const api = window.electron;
            if (typeof api?.setLanRemotePin === 'function') {
                applyStatus(await api.setLanRemotePin(pinDraft));
                if (mountedRef.current) {
                    setPinEditing(false);
                    setPinSaved(true);
                }
            } else {
                setPinEditing(false);
            }
        } catch {
            if (mountedRef.current) {
                setPinError(t('options.lanRemotePinInvalid'));
            }
            await refreshStatus();
        } finally {
            if (mountedRef.current) {
                setPinSaving(false);
            }
        }
    };

    const handleDisconnectAll = async () => {
        if (disconnecting) {
            return;
        }
        const api = window.electron;
        if (typeof api?.disconnectLanRemoteDevices !== 'function') {
            return;
        }
        setDisconnecting(true);
        try {
            applyStatus(await api.disconnectLanRemoteDevices());
            if (mountedRef.current) {
                setDisconnected(true);
            }
        } catch {
            await refreshStatus();
        } finally {
            if (mountedRef.current) {
                setDisconnecting(false);
            }
        }
    };

    const handleCopyBareUrl = async () => {
        if (!bareUrl) {
            return;
        }
        try {
            await navigator.clipboard.writeText(bareUrl);
            if (mountedRef.current) {
                setCopiedBareUrl(true);
                window.setTimeout(() => {
                    if (mountedRef.current) {
                        setCopiedBareUrl(false);
                    }
                }, PIN_SAVED_MS);
            }
        } catch {
            // Clipboard may be unavailable; the address is still visible and selectable.
        }
    };

    const error = status?.error ?? null;
    const errorMessage = error
        ? t(errorTextKey(error), { detail: error.detail ?? '' })
        : null;

    return (
        <Group def={REMOTE} bare={bare}>
            <Row option={O.enabled} hint={t('options.lanRemoteEnabledDesc')}>
                <Toggle checked={enabled} onChange={next => void handleToggle(next)} disabled={pending} />
            </Row>
            {enabled && (
                <>
                    <Row
                        label={t('options.lanRemoteChooseAddress')}
                        notice={errorMessage ? <span role="alert">{errorMessage}</span> : undefined}
                        below={
                            status?.running && addresses.length > 0 ? (
                                <div className="flex flex-col items-start gap-2">
                                    {addresses.length > 1 ? (
                                        <Select
                                            value={selected?.address ?? ''}
                                            name={t('options.lanRemoteChooseAddress')}
                                            options={addresses.map(entry => ({
                                                value: entry.address,
                                                label: entry.address,
                                            }))}
                                            onChange={setSelectedAddress}
                                        />
                                    ) : null}
                                    {baseUrl && (
                                        <div className="flex min-w-0 items-center gap-2">
                                            <span
                                                className="inline-block h-2 w-2 shrink-0 rounded-full"
                                                style={{ backgroundColor: '#4cd7a4' }}
                                                aria-hidden="true"
                                            />
                                            <code className="select-all break-all text-xs text-[color:var(--st-t1)]">
                                                {baseUrl}
                                            </code>
                                            {bareUrl && (
                                                <Button
                                                    onClick={() => void handleCopyBareUrl()}
                                                    aria-label={t('options.lanRemoteCopyAria', { url: bareUrl })}
                                                >
                                                    {copiedBareUrl ? t('options.lanRemoteCopied') : t('options.lanRemoteCopy')}
                                                </Button>
                                            )}
                                        </div>
                                    )}
                                </div>
                            ) : (
                                <div className="flex min-w-0 items-center gap-2">
                                    <span
                                        className="inline-block h-2 w-2 shrink-0 rounded-full"
                                        style={{ backgroundColor: '#ff7d7d' }}
                                        aria-hidden="true"
                                    />
                                    {baseUrl ? (
                                        <code className="select-all break-all text-xs text-[color:var(--st-t2)]">
                                            {baseUrl}
                                        </code>
                                    ) : null}
                                </div>
                            )
                        }
                    >
                        <span role="status" className="sr-only">
                            {statusLabel}
                        </span>
                    </Row>
                    {status?.running && addresses.length > 0 && (
                        <>
                            {statusPin && (
                                <Row
                                    label={t('options.lanRemotePin')}
                                    hint={t('options.lanRemotePinDesc')}
                                    below={(
                                        <div className="flex flex-col items-start gap-2">
                                            {pinSaved && (
                                                <span role="status" className="text-xs text-[color:var(--st-t2)]">
                                                    {t('options.lanRemotePinSaved')}
                                                </span>
                                            )}
                                            {pinError && (
                                                <span role="alert" className="text-xs text-[color:var(--st-t2)]">
                                                    {pinError}
                                                </span>
                                            )}
                                        </div>
                                    )}
                                >
                                    {pinEditing ? (
                                        <div className="flex items-center gap-2">
                                            <input
                                                ref={pinInputRef}
                                                type="text"
                                                inputMode="numeric"
                                                autoComplete="off"
                                                pattern="[0-9]*"
                                                maxLength={6}
                                                value={pinDraft}
                                                onChange={event => {
                                                    setPinDraft(onlyDigits(event.target.value, 6));
                                                    setPinError(null);
                                                }}
                                                onKeyDown={event => {
                                                    if (event.key === 'Enter') {
                                                        event.preventDefault();
                                                        void handleSavePin();
                                                    } else if (event.key === 'Escape') {
                                                        event.preventDefault();
                                                        handleCancelEditPin();
                                                    }
                                                }}
                                                aria-label={t('options.lanRemotePinInput')}
                                                className="h-8 w-24 rounded-md border border-[color:var(--st-line)] bg-transparent px-2 font-mono text-base tracking-[0.18em] text-[color:var(--st-t1)] outline-none focus:border-[color:var(--st-accent)]"
                                            />
                                            <Button
                                                onClick={() => void handleSavePin()}
                                                disabled={pinSaving || pinDraft.length !== 6}
                                            >
                                                {t('options.lanRemotePinSave')}
                                            </Button>
                                            <Button onClick={handleCancelEditPin} disabled={pinSaving}>
                                                {t('options.lanRemotePinCancel')}
                                            </Button>
                                        </div>
                                    ) : (
                                        <button
                                            type="button"
                                            onClick={handleStartEditPin}
                                            aria-label={t('options.lanRemotePinAria', {
                                                digits: statusPin.split('').join(' '),
                                            })}
                                            className="rounded-md border border-[color:var(--st-line)] px-3 py-1 font-mono text-base tracking-[0.18em] text-[color:var(--st-t1)] transition-colors hover:border-[color:var(--st-accent)]"
                                        >
                                            {formatPin(statusPin)}
                                        </button>
                                    )}
                                </Row>
                            )}
                            {onlineCount !== null && (
                                <Row
                                    label={t('options.lanRemoteOnline', { count: onlineCount })}
                                    hint={t('options.lanRemoteOnlineDesc')}
                                    notice={disconnected ? (
                                        <span role="status" className="text-xs text-[color:var(--st-t2)]">
                                            {t('options.lanRemoteDisconnected')}
                                        </span>
                                    ) : undefined}
                                >
                                    <Button
                                        onClick={() => void handleDisconnectAll()}
                                        disabled={disconnecting}
                                    >
                                        {t('options.lanRemoteDisconnectAll')}
                                    </Button>
                                </Row>
                            )}
                            {remoteUrl && (
                                <>
                                    <Row
                                        label={t('options.lanRemoteScanHint')}
                                        hint={t('options.lanRemoteRegenerateDesc')}
                                        below={(
                                            <div className="flex flex-col items-start gap-2">
                                                <QrCode
                                                    value={remoteUrl}
                                                    size={compact ? 168 : 208}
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
                                            <li>{t('options.lanRemoteTutorialStep6')}</li>
                                            <li>{t('options.lanRemoteTutorialStep7')}</li>
                                        </ol>
                                    </details>
                                </>
                            )}
                        </>
                    )}
                </>
            )}
        </Group>
    );
};

export default LanRemoteGroup;
