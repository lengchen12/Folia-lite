import React from 'react';
import { useTranslation } from 'react-i18next';
import {
    AUDIO_PREAMP_MAX_DB,
    AUDIO_PREAMP_MIN_DB,
    AUDIO_PREAMP_STEP_DB,
} from '../../../utils/audioPreamp';

// src/components/panelTab/equalizer/EqualizerPreampControl.tsx
// 静态预增益：自动按曲线峰值留 0.5 dB 余量，手动可在 [-24, 0] 里以 0.1 dB 微调。
// 拖动只改草稿，松手才落 store；自动/手动是独立于总开关的编辑操作。

type EqualizerPreampControlProps = {
    preampDb: number;
    preampAuto: boolean;
    autoPreampDb: number;
    onChange: (value: number) => void;
    onCommit: () => void;
    onResetAuto: () => void;
    readOnly?: boolean;
};

const formatDb = (value: number) => {
    const normalized = Math.abs(value) < 0.05 ? 0 : value;
    return `${normalized < 0 ? '−' : ''}${Math.abs(normalized).toFixed(1)} dB`;
};

const EqualizerPreampControl: React.FC<EqualizerPreampControlProps> = ({
    preampDb,
    preampAuto,
    autoPreampDb,
    onChange,
    onCommit,
    onResetAuto,
    readOnly = false,
}) => {
    const { t } = useTranslation();
    const clippingRisk = !preampAuto && preampDb > autoPreampDb + 0.05;
    const step = (delta: number) => {
        if (readOnly) return;
        const next = Math.max(AUDIO_PREAMP_MIN_DB, Math.min(AUDIO_PREAMP_MAX_DB, Math.round((preampDb + delta) * 10) / 10));
        onChange(next);
        onCommit();
    };
    const resetAuto = () => {
        if (readOnly) return;
        onResetAuto();
        onCommit();
    };

    return (
        <div
            data-eq-preamp=""
            data-eq-preamp-auto={preampAuto ? 'true' : 'false'}
            data-eq-preamp-value={preampDb.toFixed(1)}
            className={`mt-3 rounded-xl bg-[var(--st-fill)] px-3 py-2.5 transition-opacity${readOnly ? ' opacity-40' : ''}`}
        >
            <div className="flex items-center justify-between gap-3">
                <div className="flex min-w-0 items-baseline gap-2">
                    <span className="text-[12px] leading-4 text-[color:var(--st-t1)]">{t('ui.equalizerPreamp')}</span>
                    <span
                        data-eq-preamp-mode={preampAuto ? 'auto' : 'manual'}
                        className="rounded-md bg-[var(--st-fill2)] px-1.5 py-0.5 text-[10px] leading-4 text-[color:var(--st-t2)]"
                    >
                        {t(preampAuto ? 'ui.equalizerPreampAuto' : 'ui.equalizerPreampManual')}
                    </span>
                </div>
                <span data-eq-preamp-readout="" className="shrink-0 font-mono text-[12px] leading-4 text-[color:var(--st-t1)]">
                    {formatDb(preampDb)}
                </span>
            </div>
            <div className="mt-2 flex items-center gap-2">
                <button
                    type="button"
                    aria-label={t('ui.equalizerPreampDecrease')}
                    disabled={readOnly || preampDb <= AUDIO_PREAMP_MIN_DB}
                    onClick={() => step(-AUDIO_PREAMP_STEP_DB)}
                    className="st-t-fast h-7 w-7 shrink-0 rounded-lg bg-[var(--st-fill2)] text-[14px] text-[color:var(--st-t1)] disabled:opacity-30"
                >
                    −
                </button>
                <input
                    type="range"
                    aria-label={t('ui.equalizerPreamp')}
                    min={AUDIO_PREAMP_MIN_DB}
                    max={AUDIO_PREAMP_MAX_DB}
                    step={AUDIO_PREAMP_STEP_DB}
                    value={preampDb}
                    disabled={readOnly}
                    onChange={event => onChange(Number(event.target.value))}
                    onPointerUp={onCommit}
                    onKeyUp={onCommit}
                    className="h-1.5 min-w-0 flex-1 accent-[var(--st-t1)] disabled:opacity-50"
                />
                <button
                    type="button"
                    aria-label={t('ui.equalizerPreampIncrease')}
                    disabled={readOnly || preampDb >= AUDIO_PREAMP_MAX_DB}
                    onClick={() => step(AUDIO_PREAMP_STEP_DB)}
                    className="st-t-fast h-7 w-7 shrink-0 rounded-lg bg-[var(--st-fill2)] text-[14px] text-[color:var(--st-t1)] disabled:opacity-30"
                >
                    +
                </button>
                {!preampAuto && (
                    <button
                        type="button"
                        data-eq-preamp-reset=""
                        disabled={readOnly}
                        onClick={resetAuto}
                        className="st-t-fast h-7 shrink-0 rounded-lg bg-[var(--st-fill2)] px-2 text-[11px] text-[color:var(--st-t1)] disabled:opacity-30"
                    >
                        {t('ui.equalizerPreampResetAuto')}
                    </button>
                )}
            </div>
            <div className="mt-1.5 flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1 text-[11px] leading-4 text-[color:var(--st-t3)]">
                <span>{t('ui.equalizerPreampAutoValue', { value: formatDb(autoPreampDb) })}</span>
                {clippingRisk && (
                    <span data-eq-preamp-warning="" className="text-[color:var(--st-danger,#e5484d)]">
                        {t('ui.equalizerPreampClippingRisk')}
                    </span>
                )}
            </div>
        </div>
    );
};

export default EqualizerPreampControl;
