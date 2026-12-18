import React, { useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useShallow } from 'zustand/react/shallow';
import { GPU_PREFERENCES, useDesktopSettingsStore, type GpuPreference } from '../../../../../stores/useDesktopSettingsStore';
import { Button, Reveal, Row, Segmented, Value, type SettingsOptionDef } from '../../kit';

// src/components/modal/settings/pages/graphics/GpuPreferenceRow.tsx
// The 渲染显卡 row of the 动画与性能 page (Windows desktop only): the saved choice, a reminder that
// a changed choice waits for a restart, and an on-demand read of the adapter Chromium renders on.

type GpuPreferenceState = Awaited<ReturnType<NonNullable<NonNullable<Window['electron']>['getGpuPreferenceState']>>>;

const LABEL_KEYS: Record<GpuPreference, string> = {
    auto: 'options.gpuPreferenceAuto',
    'high-performance': 'options.gpuPreferenceHighPerformance',
    'low-power': 'options.gpuPreferenceLowPower',
};

export const GpuPreferenceRow: React.FC<{ option: SettingsOptionDef }> = ({ option }) => {
    const { t } = useTranslation();
    const { preference, setPreference } = useDesktopSettingsStore(useShallow(state => ({
        preference: state.gpuPreference,
        setPreference: state.handleSetGpuPreference,
    })));
    // What this run started with; it does not change until the app restarts.
    const [state, setState] = useState<GpuPreferenceState>(null);
    // Reading the active adapter asks Chromium for its complete GPU info, which on Windows stops
    // the GPU process for about half a second and freezes every window's frames. So it is never
    // requested when the settings page opens; only when the user presses 检测.
    const [activeGpu, setActiveGpu] = useState<string | null>(null);
    const [readingActiveGpu, setReadingActiveGpu] = useState(false);
    const mountedRef = useRef(true);

    useEffect(() => {
        mountedRef.current = true;
        let cancelled = false;
        window.electron?.getGpuPreferenceState?.()
            .then(next => { if (!cancelled) setState(next); })
            .catch((error: unknown) => console.warn('[GpuPreference] Reading the GPU state failed', error));
        return () => {
            cancelled = true;
            mountedRef.current = false;
        };
    }, []);

    const detectActiveGpu = () => {
        const readActiveGpu = window.electron?.getActiveGpu;
        if (readingActiveGpu || !readActiveGpu) return;
        setReadingActiveGpu(true);
        readActiveGpu()
            .then(name => { if (mountedRef.current) setActiveGpu(name); })
            .catch((error: unknown) => console.warn('[GpuPreference] Reading the active GPU failed', error))
            .finally(() => { if (mountedRef.current) setReadingActiveGpu(false); });
    };

    const fromCommandLine = state?.source === 'command-line';
    const waitsForRestart = state !== null && !fromCommandLine && state.applied !== preference;

    return (
        <>
            <Row option={option} hint={t('options.gpuPreferenceHint')} note={t('options.gpuPreferenceDesc')}>
                <Segmented
                    value={preference}
                    options={GPU_PREFERENCES.map(value => ({ value, label: t(LABEL_KEYS[value]) }))}
                    onChange={setPreference}
                />
            </Row>
            <Reveal when={waitsForRestart}>
                <Row sub notice={t('options.gpuPreferenceRestartNotice')} />
            </Reveal>
            <Reveal when={fromCommandLine}>
                <Row sub notice={t('options.gpuPreferenceCommandLineNotice')} />
            </Reveal>
            {activeGpu ? (
                <Row sub label={t('options.gpuPreferenceActive')}>
                    <Value tip={activeGpu}>{activeGpu}</Value>
                </Row>
            ) : (
                <Row sub label={t('options.gpuPreferenceActive')}>
                    <Button
                        variant="quiet"
                        disabled={readingActiveGpu || !window.electron?.getActiveGpu}
                        tip={t('options.gpuPreferenceDetectTip')}
                        onClick={detectActiveGpu}
                    >
                        {readingActiveGpu ? t('options.gpuPreferenceDetecting') : t('options.gpuPreferenceDetect')}
                    </Button>
                </Row>
            )}
        </>
    );
};

export default GpuPreferenceRow;
