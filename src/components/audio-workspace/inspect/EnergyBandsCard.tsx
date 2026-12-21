import React from 'react';
import { useTranslation } from 'react-i18next';
import { bands } from '../../../stores/motionSignals';
import {
    advanceEnergyMeter,
    createEnergyMeter,
    ENERGY_BANDS,
    energyBandWeights,
    resetEnergyMeter,
    type EnergyBandId,
    type EnergyMeterState,
} from './bandEnergy';

// src/components/audio-workspace/inspect/EnergyBandsCard.tsx
// 「看这首」六频带能量：6 行固定 DOM（标签 / 线性占比条 / 3 秒平均细线 / dB 数字）。
// 逐帧只经 rAF 读 motionSignals 并直接改 style.width 与 textContent，不进 React state。

const REDRAW_MS = 1000 / 30;
const WEIGHTS = energyBandWeights();
const BAND_LABEL_KEYS: Record<EnergyBandId, string> = {
    sub: 'audioWorkspace.inspectBandSub',
    bass: 'audioWorkspace.inspectBandBass',
    lowMid: 'audioWorkspace.inspectBandLowMid',
    mid: 'audioWorkspace.inspectBandMid',
    highMid: 'audioWorkspace.inspectBandHighMid',
    high: 'audioWorkspace.inspectBandHigh',
};

export interface EnergyBandsCardProps {
    /** 当前曲的分析键；变化时清空慢平均。 */
    analysisKey: string | null;
    active: boolean;
}

const formatDb = (value: number): string => `${value <= -99.95 ? '−∞' : value.toFixed(1)} dB`;

export const EnergyBandsCard: React.FC<EnergyBandsCardProps> = ({ analysisKey, active }) => {
    const { t } = useTranslation();
    const meterRef = React.useRef<EnergyMeterState | null>(null);
    if (!meterRef.current) meterRef.current = createEnergyMeter();
    const barRefs = React.useRef<Array<HTMLDivElement | null>>([]);
    const avgRefs = React.useRef<Array<HTMLDivElement | null>>([]);
    const dbRefs = React.useRef<Array<HTMLSpanElement | null>>([]);
    const lastDrawRef = React.useRef(0);

    React.useEffect(() => {
        const meter = meterRef.current;
        if (!meter) return;
        resetEnergyMeter(meter);
        lastDrawRef.current = 0;
        for (let index = 0; index < ENERGY_BANDS.length; index += 1) {
            const bar = barRefs.current[index];
            if (bar) bar.style.width = '0%';
            const avg = avgRefs.current[index];
            if (avg) avg.style.left = '0%';
            const db = dbRefs.current[index];
            if (db) db.textContent = '−∞ dB';
        }
    }, [analysisKey]);

    React.useEffect(() => {
        if (!active) return;
        let frame = 0;
        const tick = (now: number) => {
            frame = requestAnimationFrame(tick);
            if (now - lastDrawRef.current < REDRAW_MS) return;
            lastDrawRef.current = now;
            const meter = meterRef.current;
            if (!meter) return;
            const readings = advanceEnergyMeter(meter, bands.get(), now / 1000, WEIGHTS);
            for (let index = 0; index < readings.length; index += 1) {
                const reading = readings[index];
                const bar = barRefs.current[index];
                if (bar) bar.style.width = `${(reading.share * 100).toFixed(1)}%`;
                const avg = avgRefs.current[index];
                if (avg) avg.style.left = `${Math.max(0, Math.min(100, reading.averageShare * 100)).toFixed(1)}%`;
                const db = dbRefs.current[index];
                if (db) db.textContent = formatDb(reading.db);
            }
        };
        frame = requestAnimationFrame(tick);
        return () => cancelAnimationFrame(frame);
    }, [active]);

    const card = 'rounded-xl bg-[var(--st-fill)] px-3 py-3';
    const title = 'text-[13px] leading-[18px] text-[color:var(--st-t1)]';
    const hint = 'text-[11px] leading-4 text-[color:var(--st-t3)]';

    return (
        <div className={card} data-audio-workspace-energy="">
            <span className={title}>{t('audioWorkspace.inspectEnergyTitle')}</span>
            <p className={`mt-0.5 ${hint}`}>{t('audioWorkspace.inspectEnergyHint')}</p>
            <div className="mt-2 flex flex-col gap-1.5">
                {ENERGY_BANDS.map((def, index) => (
                    <div key={def.id} className="flex items-center gap-2" data-energy-band={def.id}>
                        <span className="w-10 shrink-0 text-[11px] leading-4 text-[color:var(--st-t2)]" data-energy-label="">
                            {t(BAND_LABEL_KEYS[def.id])}
                        </span>
                        <div className="relative h-2 min-w-0 flex-1 overflow-hidden rounded-full bg-[var(--st-fill2)]">
                            <div
                                ref={node => { barRefs.current[index] = node; }}
                                className="absolute inset-y-0 left-0 rounded-full bg-[var(--st-accent)]"
                                style={{ width: '0%' }}
                                data-energy-bar=""
                            />
                            <div
                                ref={node => { avgRefs.current[index] = node; }}
                                className="absolute inset-y-0 w-px bg-[var(--st-t2)] opacity-80"
                                style={{ left: '0%' }}
                                data-energy-average=""
                            />
                        </div>
                        <span
                            ref={node => { dbRefs.current[index] = node; }}
                            className="w-14 shrink-0 text-right font-mono text-[11px] leading-4 tabular-nums text-[color:var(--st-t3)]"
                            data-energy-db=""
                        >
                            −∞ dB
                        </span>
                    </div>
                ))}
            </div>
        </div>
    );
};

export default EnergyBandsCard;
