import { useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { FileJson, FileText } from 'lucide-react';
import { useLyricSettingsStore } from '../../stores/useLyricSettingsStore';
import { setStatusMessage } from '../../stores/useStatusMessageStore';
import { runLyricExport } from '../../services/lyricExport/runLyricExport';
import { triggerBlobDownload } from '../../services/lyricExport/lyricExportFiles';
import type { LyricExportFormat, LyricExportOptions, LyricExportProgress } from '../../services/lyricExport/types';
import Sheet from '../shared/Sheet';
import { createLyricExportTone, ExtraChip, OptionCard, RunBar, SectionHeading } from './lyricExportParts';

// src/components/panelTab/LyricExportDialog.tsx
// Batch lyric export: pick what to include, run, and download one zip. The run lives in this
// component, so unmounting (closing the window) aborts it rather than leaving it orphaned.
//
// Layout follows the questions in order — which formats — under its own heading. There used to be a
// scope card row (online cache / local library) and a "look titles up online" toggle; neither did
// anything once the online providers left, so the export is simply the local library, named from the
// metadata this device already has. Format is a multi-select pair of cards, and the LRC-only extras
// sit inside the format section so they read as belonging to LRC.
// The action bar is pinned below the scroll area so Export never scrolls out of reach.

type LyricExportDialogProps = {
    isOpen: boolean;
    onClose: () => void;
    isDaylight: boolean;
    /** A hex colour: the selected cards tint it by appending an alpha pair. */
    accent: string;
};

type RunState =
    | { kind: 'idle' }
    | { kind: 'running'; progress: LyricExportProgress }
    | { kind: 'done'; exported: number; skipped: number };

const DEFAULT_OPTIONS: LyricExportOptions = {
    formats: ['fia', 'lrc'],
    includeTranslation: true,
    includeRomanization: true,
};

/** The formats other players read; `.fia` and `.lrc` get cards of their own above these chips. */
const SUBTITLE_FORMATS: LyricExportFormat[] = ['vtt', 'ttml'];

const toggleIn = <T,>(items: T[], item: T): T[] => (
    items.includes(item) ? items.filter(entry => entry !== item) : [...items, item]
);

const isAbortError = (error: unknown) => error instanceof DOMException && error.name === 'AbortError';

export default function LyricExportDialog({
    isOpen,
    onClose,
    isDaylight,
    accent,
}: LyricExportDialogProps) {
    const { t } = useTranslation();
    const [options, setOptions] = useState<LyricExportOptions>(DEFAULT_OPTIONS);
    const [runState, setRunState] = useState<RunState>({ kind: 'idle' });
    const controllerRef = useRef<AbortController | null>(null);

    useEffect(() => () => controllerRef.current?.abort(), []);

    const tone = createLyricExportTone(accent, isDaylight);
    const isRunning = runState.kind === 'running';
    const canStart = !isRunning && options.formats.length > 0;

    const start = async () => {
        if (!canStart) return;
        const controller = new AbortController();
        controllerRef.current = controller;
        setRunState({ kind: 'running', progress: { phase: 'collect', done: 0, total: 0 } });

        try {
            const result = await runLyricExport(options, useLyricSettingsStore.getState().localLyricsPriority, {
                signal: controller.signal,
                onProgress: progress => {
                    if (!controller.signal.aborted) setRunState({ kind: 'running', progress });
                },
            });
            if (controller.signal.aborted) return;
            if (result.archive) {
                triggerBlobDownload(result.archive.blob, result.archive.fileName);
            }
            setRunState({ kind: 'done', exported: result.exportedCount, skipped: result.skippedCount });
            setStatusMessage({
                type: result.archive ? 'success' : 'info',
                text: result.archive
                    ? t('lyricExport.done', { exported: result.exportedCount, skipped: result.skippedCount })
                    : t('lyricExport.empty'),
            });
        } catch (error) {
            if (isAbortError(error) || controller.signal.aborted) {
                setRunState({ kind: 'idle' });
                setStatusMessage({ type: 'info', text: t('lyricExport.cancelled') });
                return;
            }
            console.error('[LyricExport] Batch export failed', error);
            setRunState({ kind: 'idle' });
            setStatusMessage({ type: 'error', text: t('lyricExport.failed') });
        } finally {
            if (controllerRef.current === controller) controllerRef.current = null;
        }
    };

    const toggleFormat = (format: LyricExportFormat) => () => (
        setOptions(current => ({ ...current, formats: toggleIn(current.formats, format) }))
    );

    const statusText = (() => {
        if (runState.kind === 'done') {
            return runState.exported > 0
                ? t('lyricExport.done', { exported: runState.exported, skipped: runState.skipped })
                : t('lyricExport.empty');
        }
        if (runState.kind !== 'running') {
            return canStart ? t('lyricExport.closeCancels') : t('lyricExport.nothingSelected');
        }
        const { phase, done, total } = runState.progress;
        if (phase === 'package') return t('lyricExport.phasePackage');
        if (phase === 'metadata') return t('lyricExport.phaseMetadata', { done, total });
        return total > 0 ? t('lyricExport.phaseCollect', { done, total }) : t('lyricExport.phaseCollectStart');
    })();

    const lrcSelected = options.formats.includes('lrc');

    return (
        <Sheet
            isOpen={isOpen}
            onClose={onClose}
            isDaylight={isDaylight}
            size="l"
            title={t('lyricFile.batchTitle')}
            subtitle={t('lyricExport.surfaceDesc')}
        >
            <div data-ponder="lyric-export-surface" className="flex min-h-0 flex-1 flex-col">
                <div className="min-h-0 flex-1 overflow-y-auto px-4 pb-6 pt-6">
                    <div className="mx-auto w-full max-w-lg space-y-6">
                        <section data-ponder-lyric-export-formats>
                            <SectionHeading icon={FileText} label={t('lyricExport.sectionFormats')} />
                            <div className="grid grid-cols-2 gap-2">
                                <OptionCard tone={tone} icon={FileJson} label={t('lyricExport.formatFia')} description={t('lyricExport.formatFiaDesc')}
                                    selected={options.formats.includes('fia')} disabled={isRunning} onClick={toggleFormat('fia')} />
                                <OptionCard tone={tone} icon={FileText} label={t('lyricExport.formatLrc')} description={t('lyricExport.formatLrcDesc')}
                                    selected={lrcSelected} disabled={isRunning} onClick={toggleFormat('lrc')} />
                            </div>
                            <div className="mt-2 flex flex-wrap items-center gap-2">
                                {SUBTITLE_FORMATS.map(format => (
                                    <ExtraChip
                                        key={format}
                                        tone={tone}
                                        label={t(`lyricExport.format_${format}`)}
                                        hint={t(`lyricExport.formatDesc_${format}`)}
                                        checked={options.formats.includes(format)}
                                        disabled={isRunning}
                                        onClick={() => setOptions(current => ({ ...current, formats: toggleIn(current.formats, format) }))}
                                    />
                                ))}
                            </div>
                            {lrcSelected && (
                                <div
                                    className="ml-auto mt-2 flex w-[calc(50%-0.25rem)] flex-wrap items-center gap-2 rounded-xl border px-3 py-2.5"
                                    style={{ borderColor: tone.idleBorder }}
                                >
                                    <span className="w-full text-[11px] opacity-50" style={{ color: 'var(--text-secondary)' }}>
                                        {t('lyricExport.lrcExtras')}
                                    </span>
                                    <ExtraChip tone={tone} label={t('lyricExport.extraTranslation')} hint={t('lyricExport.includeTranslationDesc')}
                                        checked={options.includeTranslation} disabled={isRunning}
                                        onClick={() => setOptions(current => ({ ...current, includeTranslation: !current.includeTranslation }))} />
                                    <ExtraChip tone={tone} label={t('lyricExport.extraRomanization')} hint={t('lyricExport.includeRomanizationDesc')}
                                        checked={options.includeRomanization} disabled={isRunning}
                                        onClick={() => setOptions(current => ({ ...current, includeRomanization: !current.includeRomanization }))} />
                                </div>
                            )}
                        </section>
                    </div>
                </div>

                <RunBar
                    tone={tone}
                    statusText={statusText}
                    isRunning={isRunning}
                    canStart={canStart}
                    startLabel={t('lyricExport.start')}
                    cancelLabel={t('lyricExport.cancel')}
                    onStart={() => void start()}
                    onCancel={() => controllerRef.current?.abort()}
                />
            </div>
        </Sheet>
    );
}
