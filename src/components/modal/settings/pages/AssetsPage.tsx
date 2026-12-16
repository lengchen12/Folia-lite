import React, { useCallback, useEffect, useState } from 'react';
import { Download, FileUp, FolderOpen, RefreshCw, Search, ShieldCheck } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import {
    componentsAvailable,
    downloadComponent,
    formatComponentBytes,
    importComponent,
    listComponents,
    onComponentDownloadProgress,
    openComponentFolder,
    verifyComponent,
    type ComponentEntry,
    type ComponentStatus,
    type ComponentsSnapshot,
} from '../../../../services/components/componentsClient';
import { useIntegrationSettingsStore } from '../../../../stores/useIntegrationSettingsStore';
import { setStatusMessage } from '../../../../stores/useStatusMessageStore';
import type { HifiRuntimeStatus } from '../../../../types/hifi';
import { Button, Group, Row, Status, option, type SettingsGroupDef, type SettingsOptionDef } from '../kit';

// src/components/modal/settings/pages/AssetsPage.tsx
// 外部组件 (M3-22): the weights and runtimes that are NOT in the installer — the beat tracker, the
// four-stem separator, the two aligner directories, the two speech-to-text models. The app ships
// without them, and every feature that needs one says so instead of failing quietly.
//
// Three ways in, all on this page: download it (the manifest names the mirrors), import a copy you
// already have, or open the folder and drop it there yourself. Every one of them ends at the same
// check — the manifest's bytes and sha256 — so a component is only ever "ready" when it is the file
// the build expects.
//
// The page never guesses: a component is ready when the files the manifest names are there at the
// right size, invalid when they are there at the wrong size, missing otherwise.

const ASSETS: SettingsGroupDef = {
    id: 'assetsSettings',
    titleKey: 'options.settingsHeadingAssets',
};

const O = {
    componentsFolder: option(ASSETS, 'componentsFolder', 'options.componentsFolder'),
    componentsCheck: option(ASSETS, 'componentsCheck', 'options.componentsCheck'),
    // 和 mpv 一样是「用户自己装的程序」：不随包分发，路径由人指定，不去机器上找。
    musicTag: option(ASSETS, 'musicTagPath', 'options.musicTagPath'),
};

export const OPTIONS: SettingsOptionDef[] = Object.values(O);

const TONE: Record<ComponentStatus, 'ok' | 'error' | undefined> = {
    ready: 'ok',
    invalid: 'error',
    mismatch: 'error',
    missing: undefined,
};

const AssetsPage: React.FC = () => {
    const { t } = useTranslation();
    const supported = componentsAvailable();
    const [snapshot, setSnapshot] = useState<ComponentsSnapshot | null>(null);
    const [busy, setBusy] = useState<'load' | 'refresh' | null>(null);
    const [importing, setImporting] = useState<string | null>(null);
    const [downloads, setDownloads] = useState<Partial<Record<string, { received: number; total: number }>>>({});
    const [checked, setChecked] = useState<Record<string, string | null>>({});
    const [mpv, setMpv] = useState<HifiRuntimeStatus | null>(null);
    const [mpvBusy, setMpvBusy] = useState(false);
    const musicTagPath = useIntegrationSettingsStore(state => state.musicTagPath);
    const setMusicTagPath = useIntegrationSettingsStore(state => state.setMusicTagPath);

    // mpv 不是我们分发的文件，是用户装在自己系统里的可执行文件，所以它没有「下载/导入」，
    // 只有探测结果与一个「指定路径…」。这条沿用 HiFi 设置页已有的那套通道，不另造一份判断。
    const hifiApi = typeof window !== 'undefined' ? window.electron?.hifi : undefined;

    const loadMpv = useCallback(async () => {
        if (typeof hifiApi?.getRuntimeStatus !== 'function') return;
        setMpvBusy(true);
        try {
            setMpv(await hifiApi.getRuntimeStatus());
        } catch (error) {
            console.error('[components] mpv status could not be read:', error);
            setMpv(null);
        } finally {
            setMpvBusy(false);
        }
    }, [hifiApi]);

    useEffect(() => {
        void loadMpv();
    }, [loadMpv]);

    const detectMpv = useCallback(async () => {
        if (typeof hifiApi?.detectRuntime !== 'function') return;
        setMpvBusy(true);
        try {
            setMpv(await hifiApi.detectRuntime());
        } finally {
            setMpvBusy(false);
        }
    }, [hifiApi]);

    const pickMpv = useCallback(async () => {
        if (typeof hifiApi?.pickRuntimePath !== 'function') return;
        const picked = await hifiApi.pickRuntimePath();
        if (picked) await loadMpv();
    }, [hifiApi, loadMpv]);

    // 和上面的组件一样给一个状态点：路径上还有这个文件才算就绪。不探测机器上别的位置。
    const [musicTagReady, setMusicTagReady] = useState(false);
    useEffect(() => {
        let live = true;
        const read = async () => {
            const ready = musicTagPath
                ? (await window.electron?.externalToolStatus(musicTagPath)) === true
                : false;
            if (live) setMusicTagReady(ready);
        };
        void read();
        return () => { live = false; };
    }, [musicTagPath]);

    const pickMusicTag = useCallback(async () => {
        const picked = await window.electron?.pickExternalTool();
        if (picked) setMusicTagPath(picked);
    }, [setMusicTagPath]);

    useEffect(() => onComponentDownloadProgress(progress => {
        setDownloads(current => ({ ...current, [progress.id]: { received: progress.received, total: progress.total } }));
    }), []);

    const load = useCallback(async (verify: boolean) => {
        setBusy(verify ? 'refresh' : 'load');
        const next = await listComponents({ verify });
        setSnapshot(next);
        setBusy(null);
    }, []);

    useEffect(() => {
        if (supported) void load(false);
    }, [load, supported]);

    const check = useCallback(async (entry: ComponentEntry) => {
        const result = await verifyComponent(entry.id);
        setChecked(current => ({ ...current, [entry.id]: result.ok ? null : result.detail ?? result.reason ?? 'invalid' }));
    }, []);

    const open = useCallback((target: { scope: 'root' | 'component'; id?: string }) => {
        void openComponentFolder(target);
    }, []);

    const runImport = useCallback(async (entry: ComponentEntry) => {
        setImporting(entry.id);
        const result = await importComponent(entry.id);
        setImporting(null);
        const name = t(`assetsPage.item_${entry.id}_name`);
        if (result.ok) {
            setStatusMessage({ type: 'success', text: t('assetsPage.imported', { name }) });
            await load(false);
            return;
        }
        if (result.status === 'cancelled') return;
        setStatusMessage({ type: 'error', text: t('assetsPage.importFailed', { name }) });
        setChecked(current => ({
            ...current,
            [entry.id]: result.detail?.missing?.length
                ? t('assetsPage.importMissing', { files: result.detail.missing.join(', ') })
                : result.reason ?? 'invalid',
        }));
    }, [load, t]);

    const runDownload = useCallback(async (entry: ComponentEntry) => {
        setDownloads(current => ({ ...current, [entry.id]: { received: 0, total: 0 } }));
        const result = await downloadComponent(entry.id);
        setDownloads(current => {
            const next = { ...current };
            Reflect.deleteProperty(next, entry.id);
            return next;
        });
        const name = t(`assetsPage.item_${entry.id}_name`);
        if (result.ok) {
            setStatusMessage({ type: 'success', text: t('assetsPage.downloaded', { name }) });
            await load(false);
            return;
        }
        setStatusMessage({ type: 'error', text: t('assetsPage.downloadFailed', { name }) });
        setChecked(current => ({
            ...current,
            [entry.id]: result.reason === 'no-url'
                ? t('assetsPage.downloadNoUrl')
                : result.reason === 'offline'
                    ? t('assetsPage.downloadOffline')
                    : result.detail?.message ?? result.reason ?? 'failed',
        }));
    }, [load, t]);

    if (!supported) {
        return (
            <Group def={ASSETS}>
                <Row notice={t('assetsPage.webOnly')} />
            </Group>
        );
    }

    const entries = snapshot?.entries ?? [];
    const ready = entries.filter(entry => entry.status === 'ready').length;

    return (
        <Group
            def={ASSETS}
            action={
                <Button variant="quiet" icon={RefreshCw} tip={t('assetsPage.refresh')} onClick={() => void load(true)}>
                    {busy === 'refresh' ? t('assetsPage.refreshing') : t('assetsPage.refresh')}
                </Button>
            }
            foot={t('assetsPage.foot')}
        >
            <Row notice={t('assetsPage.intro')} />
            <Row notice={t('assetsPage.summary', { ready, total: entries.length })} />
            <Row
                label={t('assetsPage.mpvName')}
                hint={mpv?.available
                    ? t('assetsPage.mpvReady', {
                        version: mpv.version ?? '—',
                        source: t(`assetsPage.mpvSource_${mpv.source ?? 'system'}`),
                    })
                    : t('assetsPage.mpvHint')}
                note={mpv?.path ?? undefined}
            >
                <span className="flex min-w-0 items-center gap-2">
                    <Status tone={mpv?.available ? 'ok' : mpv ? 'error' : undefined}>
                        {mpv?.available
                            ? t('assetsPage.status_ready')
                            : mpv?.errorCode === 'MPV_TOO_OLD'
                                ? t('assetsPage.mpvTooOld')
                                : t('assetsPage.status_missing')}
                    </Status>
                    <Button variant="quiet" icon={Search} tip={t('assetsPage.mpvDetect')} disabled={mpvBusy} onClick={() => void detectMpv()} />
                    <Button variant="quiet" icon={FolderOpen} tip={t('assetsPage.mpvPick')} onClick={() => void pickMpv()} />
                </span>
            </Row>
            <Row
                option={O.musicTag}
                hint={musicTagPath || t('options.musicTagPathUnset')}
                note={t('options.musicTagPathDesc')}
            >
                <span className="flex min-w-0 items-center gap-2">
                    <Status tone={musicTagReady ? 'ok' : undefined}>
                        {musicTagReady ? t('assetsPage.status_ready') : t('assetsPage.status_notSet')}
                    </Status>
                    <Button variant="quiet" icon={FolderOpen} tip={t('options.musicTagChoose')} onClick={() => { void pickMusicTag(); }}>
                        {musicTagPath ? t('options.musicTagPick') : t('options.musicTagChoose')}
                    </Button>
                    {musicTagPath && (
                        <Button variant="quiet" onClick={() => setMusicTagPath(null)}>
                            {t('options.musicTagClear')}
                        </Button>
                    )}
                </span>
            </Row>
            <Row option={O.componentsFolder} hint={snapshot?.modelsRoot ?? '—'}>
                <Button variant="quiet" icon={FolderOpen} tip={t('assetsPage.openRoot')} onClick={() => open({ scope: 'root' })}>
                    {t('assetsPage.openRoot')}
                </Button>
            </Row>
            {entries.map(entry => {
                const failure = checked[entry.id] ?? null;
                const status: ComponentStatus = failure ? 'invalid' : entry.status;
                const progress = downloads[entry.id];
                const percent = progress && progress.total > 0
                    ? Math.min(100, Math.floor((progress.received / progress.total) * 100))
                    : null;
                return (
                    <Row
                        key={entry.id}
                        label={t(`assetsPage.item_${entry.id}_name`)}
                        hint={t(`assetsPage.item_${entry.id}_desc`)}
                        note={t('assetsPage.note', {
                            size: formatComponentBytes(entry.bytes),
                            license: entry.license,
                            upstream: entry.upstream,
                        })}
                    >
                        <span className="flex min-w-0 items-center gap-2">
                            <Status tone={TONE[status]}>{t(`assetsPage.status_${status}`)}</Status>
                            {status === 'ready' ? (
                                <Button variant="quiet" icon={ShieldCheck} tip={t('assetsPage.verify')} onClick={() => void check(entry)} />
                            ) : null}
                            {progress ? (
                                <span className="text-[length:var(--text-xs)] text-[color:var(--st-t2)]">
                                    {percent === null
                                        ? t('assetsPage.downloading')
                                        : t('assetsPage.downloadPercent', { percent })}
                                </span>
                            ) : status !== 'ready' ? (
                                <Button
                                    variant="quiet"
                                    icon={Download}
                                    tip={t('assetsPage.download')}
                                    disabled={importing !== null}
                                    onClick={() => void runDownload(entry)}
                                />
                            ) : null}
                            <Button
                                variant="quiet"
                                icon={FileUp}
                                tip={t('assetsPage.import')}
                                disabled={importing !== null}
                                onClick={() => void runImport(entry)}
                            />
                            <Button variant="quiet" icon={FolderOpen} tip={t('assetsPage.open')} onClick={() => open({ scope: 'component', id: entry.id })} />
                        </span>
                    </Row>
                );
            })}
            <Row option={O.componentsCheck} hint={t('assetsPage.checked', { ready, total: entries.length })} />
        </Group>
    );
};

export default AssetsPage;
