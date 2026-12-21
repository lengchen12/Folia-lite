import React from 'react';
import { useTranslation } from 'react-i18next';
import type { SongResult } from '../../../types';
import { getPlaybackAnalysisKey } from '../../../services/playbackRecovery/representationRegistry';
import {
    ensureTrackProfileOnDemand,
    onProgramMeasured,
    readStoredTrackProfile,
} from '../../../services/automix/profileService';
import type { TrackProfile } from '../../../services/automix/trackProfile';

// src/components/audio-workspace/inspect/LoudnessCard.tsx
// 「看这首」响度与动态：读整曲分析缓存的 BS.1770 综合响度（LUFS-I）与采样峰值（dBFS）。
// 没测过时只显示「开始分析」，点了才触发后台按需分析（只写既有 automix_profile_* 缓存），不自动解码。

export interface LoudnessCardProps {
    song: SongResult | null;
    active: boolean;
}

interface LoudnessNumbers {
    integrated: number | null;
    peakDb: number | null;
    rmsDb: number | null;
}

const numbersOf = (profile: TrackProfile | null): LoudnessNumbers => {
    if (!profile) return { integrated: null, peakDb: null, rmsDb: null };
    const integrated = typeof profile.programLoudness === 'number' && Number.isFinite(profile.programLoudness)
        ? profile.programLoudness
        : null;
    const peak = typeof profile.peak === 'number' && Number.isFinite(profile.peak) && profile.peak > 0
        ? 20 * Math.log10(profile.peak)
        : null;
    const rmsDb = typeof profile.loudness === 'number' && Number.isFinite(profile.loudness) ? profile.loudness : null;
    return { integrated, peakDb: peak, rmsDb };
};

const formatSigned = (value: number): string => `${value > 0 ? '+' : value < 0 ? '−' : ''}${Math.abs(value).toFixed(1)}`;

export const LoudnessCard: React.FC<LoudnessCardProps> = ({ song, active }) => {
    const { t } = useTranslation();
    const analysisKey = song ? getPlaybackAnalysisKey(song) : null;
    const [profile, setProfile] = React.useState<TrackProfile | null>(null);
    const [analysing, setAnalysing] = React.useState(false);
    const [failed, setFailed] = React.useState(false);
    const keyRef = React.useRef<string | null>(analysisKey);
    keyRef.current = analysisKey;

    React.useEffect(() => {
        let live = true;
        setProfile(null);
        setFailed(false);
        setAnalysing(false);
        if (!analysisKey || !active) return () => { live = false; };
        void readStoredTrackProfile(analysisKey).then(stored => {
            if (live) setProfile(stored);
        }).catch(() => undefined);
        return () => { live = false; };
    }, [analysisKey, active]);

    // 别处（音量平衡的预取）测到同曲时先显示数字，不等整曲 profile 落盘。
    React.useEffect(() => {
        if (!analysisKey || !active) return undefined;
        return onProgramMeasured(measurement => {
            if (measurement.key !== keyRef.current) return;
            setProfile(current => ({
                ...(current ?? ({} as TrackProfile)),
                programLoudness: measurement.loudness,
                peak: measurement.peak,
            }));
        });
    }, [analysisKey, active]);

    const analyse = React.useCallback(async () => {
        if (!song || !analysisKey || analysing) return;
        setAnalysing(true);
        setFailed(false);
        try {
            await ensureTrackProfileOnDemand(song);
            const stored = await readStoredTrackProfile(analysisKey);
            if (keyRef.current !== analysisKey) return;
            if (stored) setProfile(stored);
            else setFailed(true);
        } catch {
            if (keyRef.current === analysisKey) setFailed(true);
        } finally {
            if (keyRef.current === analysisKey) setAnalysing(false);
        }
    }, [analysisKey, analysing, song]);

    const numbers = numbersOf(profile);
    const measured = numbers.integrated !== null && numbers.peakDb !== null;
    const card = 'rounded-xl bg-[var(--st-fill)] px-3 py-3';
    const title = 'text-[13px] leading-[18px] text-[color:var(--st-t1)]';
    const hint = 'text-[11px] leading-4 text-[color:var(--st-t3)]';
    const value = 'font-mono text-[15px] leading-6 tabular-nums text-[color:var(--st-t1)]';

    return (
        <div className={card} data-audio-workspace-loudness="">
            <span className={title}>{t('audioWorkspace.inspectLoudnessTitle')}</span>
            {!song ? (
                <p className={`mt-1 ${hint}`} data-loudness-status="empty">{t('audioWorkspace.inspectLoudnessEmpty')}</p>
            ) : measured ? (
                <div className="mt-2 grid grid-cols-2 gap-x-4 gap-y-1">
                    <div className="flex flex-col" data-loudness-value="integrated">
                        <span className={hint}>{t('audioWorkspace.inspectLoudnessIntegrated')}</span>
                        <span className={value}>{formatSigned(numbers.integrated as number)} {t('audioWorkspace.inspectLoudnessLufsUnit')}</span>
                    </div>
                    <div className="flex flex-col" data-loudness-value="peak">
                        <span className={hint}>{t('audioWorkspace.inspectLoudnessPeak')}</span>
                        <span className={value}>{formatSigned(numbers.peakDb as number)} {t('audioWorkspace.inspectLoudnessDbfsUnit')}</span>
                    </div>
                    {numbers.rmsDb !== null && (
                        <div className="flex flex-col" data-loudness-value="rms">
                            <span className={hint}>{t('audioWorkspace.inspectLoudnessRms')}</span>
                            <span className={`${hint} font-mono tabular-nums`}>{formatSigned(numbers.rmsDb)} {t('audioWorkspace.inspectLoudnessDbfsUnit')}</span>
                        </div>
                    )}
                </div>
            ) : (
                <div className="mt-1 flex items-start justify-between gap-3">
                    <p className={`min-w-0 ${hint}`} data-loudness-status={failed ? 'failed' : 'idle'}>
                        {failed ? t('audioWorkspace.inspectLoudnessUnavailable') : t('audioWorkspace.inspectLoudnessHint')}
                    </p>
                    <button
                        type="button"
                        onClick={() => void analyse()}
                        disabled={analysing}
                        className="st-t-fast h-7 shrink-0 rounded-lg bg-[var(--st-fill2)] px-3 text-[12px] text-[color:var(--st-t2)] transition-colors hover:bg-[var(--st-fill)] disabled:opacity-40"
                        data-loudness-analyse=""
                    >
                        {analysing ? t('audioWorkspace.inspectLoudnessAnalysing') : t('audioWorkspace.inspectLoudnessAnalyse')}
                    </button>
                </div>
            )}
        </div>
    );
};

export default LoudnessCard;
