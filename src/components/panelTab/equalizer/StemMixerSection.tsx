import React, { useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Toggle } from '../../modal/settings/kit';
import { useAutomixSettingsStore } from '../../../stores/useAutomixSettingsStore';
import {
    STEM_MIXER_GAIN_MAX,
    STEM_MIXER_GAIN_MIN,
    STEM_MIXER_STEMS,
    STEM_MIXER_PRESETS,
    useStemMixerStore,
    type StemMixerBlock,
    type StemMixerPreset,
    type StemMixerStatus,
} from '../../../stores/useStemMixerStore';
import { stemMixerBlock } from '../../../services/stemMixer/stemMixerAvailability';
import { useStemExportStore } from '../../../stores/useStemExportStore';
import { STEM_VOCAL_PERCENTS, normalizeStemVocalPercent, type StemVocalPercent } from '../../../services/stemMixer/stemExport';
import { currentHifiRouteSwap } from '../../hifi/hifiRouteTransport';
import { useAudioSettingsStore } from '../../../stores/useAudioSettingsStore';
import { usePlaybackStore } from '../../../stores/usePlaybackStore';
import { useHifiSettingsStore } from '../../../stores/useHifiSettingsStore';
import EqualizerSection from './EqualizerSection';
import Fader from './Fader';

// src/components/panelTab/equalizer/StemMixerSection.tsx
// 音效窗口里的「分轨调音台」一节：总开关（开着时在 GPU 上实时分离正在放的歌）、鼓 / 贝斯 / 其他 / 人声四个
// 推子（0.0–2.0×，1.0× 在正中）、三组强度（原样、伴奏、只听人声），标题行右边是此刻的状态。
// 不能用时说明原因：automix 开着（给一个关掉它的按钮，不替用户关）、HiFi 或外部播放器在放、GPU 分不了。
// 开关与强度在 useStemMixerStore，发声在 services/stemMixer。

const PRESETS: StemMixerPreset[] = ['reset', 'karaoke', 'vocals'];
const FADER_STEP = 0.05;

// 预设按钮的样子同 ModCurveNotice 的动作按钮；选中的那组同 PresetChips 选中的样子。
const CHIP_CLASS = 'st-t-fast h-7 whitespace-nowrap rounded-lg px-3 text-[13px] transition-[background-color,color,scale] active:scale-[0.96]';
const CHIP_IDLE = 'bg-[var(--st-fill)] text-[color:var(--st-t2)] hover:bg-[var(--st-fill2)] hover:text-[color:var(--st-t1)]';
const CHIP_CHOSEN = 'bg-[var(--st-accent)] text-[color:var(--st-on-accent)]';

const formatGain = (gain: number) => `${gain.toFixed(2)}×`;

type StemMixerSectionProps = {
    isHifiRoute: boolean;
    isExternalRoute: boolean;
};

/** 标题行右边的一句：此刻在做什么。 */
const statusHint = (status: StemMixerStatus, t: (key: string, options?: Record<string, unknown>) => string): string | undefined => {
    switch (status.phase) {
        case 'waiting': return t('ui.stemMixer.status.waiting');
        case 'separating': return t('ui.stemMixer.status.separating');
        case 'ready': return t('ui.stemMixer.status.ready');
        case 'notFollowing': return t('ui.stemMixer.status.notFollowing');
        case 'tooLong': return t('ui.stemMixer.status.tooLong');
        case 'failed': return t('ui.stemMixer.status.failed');
        case 'off':
        case 'blocked':
            return undefined;
    }
};

const StemMixerSection: React.FC<StemMixerSectionProps> = ({ isHifiRoute, isExternalRoute }) => {
    const { t } = useTranslation();
    const enabled = useStemMixerStore(state => state.stemMixerEnabled);
    const gains = useStemMixerStore(state => state.stemMixerGains);
    const status = useStemMixerStore(state => state.stemMixerStatus);
    const toggle = useStemMixerStore(state => state.handleToggleStemMixer);
    const setGain = useStemMixerStore(state => state.handleSetStemMixerGain);
    const commitGains = useStemMixerStore(state => state.handleCommitStemMixerGains);
    const applyPreset = useStemMixerStore(state => state.handleApplyStemMixerPreset);
    const automixEnabled = useAutomixSettingsStore(state => state.automixEnabled);
    // 全局用 Web 引擎时分轨开关必须开着、也不许关：分轨只在 Web 上存在。
    const hifiSettingOn = useHifiSettingsStore(state => state.enabled);
    const forcedOn = !hifiSettingOn;
    const toggleAutomix = useAutomixSettingsStore(state => state.handleToggleAutomix);
    // 设置页有一行「音轨分离」直接开到这里：它只说这一次要落到哪一节，滚过就撤。
    const focus = useAudioSettingsStore(state => state.audioEqualizerFocus);
    const clearFocus = useAudioSettingsStore(state => state.clearAudioEqualizerFocus);
    const sectionRef = useRef<HTMLDivElement | null>(null);

    useEffect(() => {
        if (focus !== 'stemMixer') {
            return;
        }
        // 等这一帧排完再滚，否则窗口刚开、内容还没量高，scrollIntoView 会停在顶上。
        const frame = requestAnimationFrame(() => {
            sectionRef.current?.scrollIntoView({ block: 'start', behavior: 'smooth' });
            clearFocus();
        });
        return () => cancelAnimationFrame(frame);
    }, [focus, clearFocus]);

    // 每次按此刻的设置判断（不用播放端报的，它晚一拍）；关着时也先说清楚开了会怎样。
    const block: StemMixerBlock | null = stemMixerBlock({ automix: automixEnabled, hifi: isHifiRoute, external: isExternalRoute });
    // GPU 分不了：开关也够不着（命令面板按同一个判断不出现）。
    const deviceBlocked = block === 'noGpu' || block === 'tooSlow';
    // Web 引擎下分轨强制开启（开关不可关）：此时即使 store 仍为 false，分轨已经在跑，导出也必须可用。
    const mixerEnabled = enabled || forcedOn;
    const live = mixerEnabled && block === null;
    // 开关会把这一首挪到 Web 引擎。记住是我们挪的只用于说明，不用于决定要不要送回 HiFi：面板会随
    // 音频工作台关掉再打开，ref 到那时已经丢了，用户关掉开关却还停在 Web 上（「必须切歌才会回独占」）。
    const movedForMixer = useRef(false);
    const playbackRoute = usePlaybackStore(state => state.playbackRoute);
    // 挪不过去（播放桥还没准备好、或者这首歌不在 HiFi 上）时，说清楚，而不是把开关点亮了却什么都不发生。
    const [routeNote, setRouteNote] = useState<string | null>(null);
    const chosen = PRESETS.find(preset => STEM_MIXER_PRESETS[preset].every((gain, index) => gain === gains[index])) ?? null;

    // 「导出伴奏」：分轨边播边分，所以导出也只能边播边录（伴奏 = 原曲 − 人声，见 services/stemMixer/stemExport.ts）。
    // 只有从头放、一路放到尾才攒得齐；中途跳转、切歌、关分轨都会判失败，让人重来——比写出一段接错的伴奏诚实。
    const exportPhase = useStemExportStore(state => state.phase);
    const exportSongId = useStemExportStore(state => state.songId);
    const exportCovered = useStemExportStore(state => state.coveredSamples);
    const exportDuration = useStemExportStore(state => state.durationSamples);
    const exportPath = useStemExportStore(state => state.filePath);
    const exportFailure = useStemExportStore(state => state.failure);
    const currentSong = usePlaybackStore(state => state.currentSong);
    // 导出时保留多少人声是独立选项：默认 0（纯伴奏），不跟播放时的「人声」推子绑定。
    const [vocalExportPercent, setVocalExportPercent] = useState<StemVocalPercent>(0);
    const canStartExport = live && status.phase === 'ready' && Boolean(currentSong?.durationMs);
    const exportRatio = exportDuration > 0 ? Math.min(1, exportCovered / exportDuration) : 0;
    const exporting = exportPhase === 'recording' || exportPhase === 'saving';

    // 放到尾就收尾写盘（多等一会儿，让最后一块和余下的分离一起进来）。
    useEffect(() => {
        if (exportPhase !== 'recording' || exportDuration <= 0) return;
        if (exportCovered + 44100 < exportDuration) return;
        const timer = setTimeout(() => { void useStemExportStore.getState().finish(); }, 500);
        return () => clearTimeout(timer);
    }, [exportPhase, exportCovered, exportDuration]);

    // 换歌：这一轮攒不成了，作废。
    useEffect(() => {
        if (exportPhase !== 'recording' || exportSongId === null) return;
        if (currentSong?.id !== exportSongId) useStemExportStore.getState().cancel();
    }, [exportPhase, exportSongId, currentSong?.id]);

    const exportHint = exportPhase === 'saving'
        ? t('ui.stemMixer.export.saving')
        : exportPhase === 'done'
            ? t('ui.stemMixer.export.done')
            : exportPhase === 'failed' && exportFailure
                ? t(`ui.stemMixer.export.failed.${exportFailure}`)
                : exportPhase === 'idle' && !canStartExport
                    ? t(
                        live
                            ? (status.phase !== 'ready'
                                ? 'ui.stemMixer.export.waiting'
                                : (!currentSong?.durationMs ? 'ui.stemMixer.export.noSong' : 'ui.stemMixer.export.needsLive'))
                            : 'ui.stemMixer.export.needsLive',
                    )
                    : t('ui.stemMixer.export.idle');

    const exportRow = (
        <div className="flex flex-wrap items-center gap-2 border-t border-[color:var(--st-line)] px-4 py-3" data-stem-export="">
            {exportPhase === 'recording' || exportPhase === 'saving' ? (
                <>
                    <div
                        className="h-1.5 min-w-[120px] flex-1 overflow-hidden rounded-full bg-[var(--st-fill2)]"
                        role="progressbar"
                        aria-valuenow={Math.round(exportRatio * 100)}
                        aria-valuemin={0}
                        aria-valuemax={100}
                        aria-label={t('ui.stemMixer.export.title')}
                    >
                        <div className="h-full rounded-full bg-[var(--st-accent)] transition-[width] duration-300" style={{ width: `${Math.round(exportRatio * 100)}%` }} />
                    </div>
                    <span className="st-t-fast text-xs text-[color:var(--st-t2)]">
                        {t('ui.stemMixer.export.progress', { percent: Math.round(exportRatio * 100) })}
                    </span>
                    {exportPhase === 'recording' && (
                        <button type="button" className={`${CHIP_CLASS} ${CHIP_IDLE}`} onClick={() => useStemExportStore.getState().cancel()}>
                            {t('ui.stemMixer.export.cancel')}
                        </button>
                    )}
                </>
            ) : (
                <>
                    <button
                        type="button"
                        className={`${CHIP_CLASS} ${CHIP_IDLE} disabled:cursor-not-allowed disabled:opacity-40`}
                        disabled={!canStartExport}
                        onClick={() => {
                            if (!currentSong?.durationMs) return;
                            useStemExportStore.getState().start(
                                String(currentSong.id),
                                currentSong.name || '',
                                Math.round((currentSong.durationMs / 1000) * 44100),
                                ((currentSong.artists as typeof currentSong.artists | undefined) ?? [])
                                    .map(artist => artist.name).filter(Boolean).join(' / '),
                                vocalExportPercent,
                            );
                        }}
                    >
                        {t('ui.stemMixer.export.start')}
                    </button>
                    <span className="st-t-fast text-xs leading-[18px] text-[color:var(--st-t2)]">{exportHint}</span>
                    {exportPhase === 'done' && exportPath && (
                        <button
                            type="button"
                            className={`${CHIP_CLASS} ${CHIP_IDLE}`}
                            onClick={() => { void window.electron?.revealArtifact(exportPath); }}
                        >
                            {t('ui.stemMixer.export.reveal')}
                        </button>
                    )}
                </>
            )}
        </div>
    );

    // 关着时变淡、仍够得着：先调好再开。
    const controls = (
        <div className={`st-t-move transition-opacity${live ? '' : ' opacity-40'}`}>
            <div className="grid grid-cols-4 gap-2 px-4 pt-3">
                {STEM_MIXER_STEMS.map((stem, index) => {
                    const gain = gains[index];
                    const name = t(`ui.stemMixer.stem.${stem}`);
                    return (
                        <div key={stem} className="flex min-h-[168px] flex-col items-center gap-1.5 font-mono text-[11px] leading-4">
                            <span aria-hidden className={gain === 1 ? 'text-[color:var(--st-t3)]' : 'text-[color:var(--st-t1)]'}>{formatGain(gain)}</span>
                            <Fader
                                value={gain}
                                min={STEM_MIXER_GAIN_MIN}
                                max={STEM_MIXER_GAIN_MAX}
                                step={FADER_STEP}
                                label={name}
                                valueText={formatGain(gain)}
                                onPreview={value => setGain(stem, value)}
                                onCommit={commitGains}
                            />
                            <span aria-hidden className="font-sans text-xs text-[color:var(--st-t2)]">{name}</span>
                        </div>
                    );
                })}
            </div>
            <div className="flex flex-wrap gap-1.5 px-4 pb-3.5 pt-3">
                {PRESETS.map(preset => (
                    <button
                        key={preset}
                        type="button"
                        aria-pressed={chosen === preset}
                        className={`${CHIP_CLASS} ${chosen === preset ? CHIP_CHOSEN : CHIP_IDLE}`}
                        onClick={() => applyPreset(preset)}
                    >
                        {t(`ui.stemMixer.preset.${preset}`)}
                    </button>
                ))}
            </div>
            <div className="flex flex-wrap items-center gap-1.5 px-4 pb-3.5">
                <span className="mr-1 text-xs text-[color:var(--st-t2)]">{t('ui.stemMixer.vocalVolume')}</span>
                {STEM_VOCAL_PERCENTS.map(percent => (
                    <button
                        key={percent}
                        type="button"
                        aria-pressed={vocalExportPercent === percent}
                        disabled={exporting}
                        className={`${CHIP_CLASS} ${vocalExportPercent === percent ? CHIP_CHOSEN : CHIP_IDLE} disabled:cursor-not-allowed disabled:opacity-40`}
                        onClick={() => setVocalExportPercent(normalizeStemVocalPercent(percent))}
                    >
                        {t('ui.stemMixer.vocalPercent', { percent })}
                    </button>
                ))}
            </div>
            {exportRow}
        </div>
    );

    return (
        <div ref={sectionRef}>
            <EqualizerSection title={t('ui.stemMixer.title')} hint={live ? statusHint(status, t) : undefined}>
                <div className="flex items-start gap-3 px-4 pt-3">
                    <div className="min-w-0 flex-1">
                        <p className="text-[13px] leading-5">{t('ui.stemMixer.hint')}</p>
                        <p className="mt-0.5 text-xs leading-[18px] text-[color:var(--st-t2)]">
                            {forcedOn
                                ? t('ui.stemMixer.block.forcedOn')
                                : block ? t(`ui.stemMixer.block.${block}`) : t('ui.stemMixer.status.off')}
                        </p>
                        {routeNote && (
                            <p className="mt-0.5 text-xs leading-[18px] text-[color:var(--st-err)]" data-stem-route-note="">
                                {routeNote}
                            </p>
                        )}
                        {block === 'automix' && enabled && (
                            <button type="button" className={`mt-2 ${CHIP_CLASS} ${CHIP_IDLE}`} onClick={() => toggleAutomix(false)}>
                                {t('ui.stemMixer.block.automixAction')}
                            </button>
                        )}
                    </div>
                    <label className="flex shrink-0 cursor-pointer items-center pt-0.5">
                        <span className="sr-only">{t('ui.stemMixer.toggle')}</span>
                        <Toggle
                            checked={(forcedOn || enabled) && !deviceBlocked}
                            onChange={next => {
                                if (forcedOn) return;
                                setRouteNote(null);
                                // 开在 HiFi 上：这首歌先挪到 Web 引擎，分轨才可能生效（比特完美让位）。
                                if (next && block === 'hifi') {
                                    let moved = false;
                                    try {
                                        moved = currentHifiRouteSwap()?.toWeb('the stem mixer was turned on') ?? false;
                                    } catch (error) {
                                        console.warn('[stems] moving the song to the Web engine failed', error);
                                    }
                                    if (!moved) {
                                        setRouteNote(t('ui.stemMixer.swapFailed'));
                                        return;
                                    }
                                    movedForMixer.current = true;
                                }
                                // 关掉，且全局仍要 HiFi：不管是不是这一个面板实例挪的，都把歌送回去。
                                // 只看 movedForMixer 会漏掉「关掉工作台再打开」之后的场景。
                                if (!next && playbackRoute === 'web') {
                                    try {
                                        currentHifiRouteSwap()?.toHifi('the stem mixer was turned off');
                                    } catch (error) {
                                        console.warn('[stems] moving the song back to HiFi failed', error);
                                    }
                                }
                                if (!next) movedForMixer.current = false;
                                toggle(next);
                            }}
                            disabled={forcedOn || deviceBlocked || block === 'external'}
                        />
                    </label>
                </div>
                {/* GPU 分不了、或者外部播放器在放时，不画推子，只留原因；HiFi 时画着但变淡，开启会把歌挪到 Web。 */}
                {deviceBlocked || block === 'external' ? <div className="pb-3.5" /> : controls}
            </EqualizerSection>
        </div>
    );
};

export default StemMixerSection;
