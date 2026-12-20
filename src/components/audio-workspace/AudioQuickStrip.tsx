import React from 'react';
import { useTranslation } from 'react-i18next';
import { AudioWaveform, ChevronRight, Volume2, VolumeX } from 'lucide-react';
import { Slider } from '../modal/settings/kit';
import { useAudioSettingsStore } from '../../stores/useAudioSettingsStore';
import { useHifiSettingsStore } from '../../stores/useHifiSettingsStore';
import { usePlaybackStore } from '../../stores/usePlaybackStore';
import { useIsHifiRoute } from '../hifi/useHifiSignalPath';
import { useIsExternalPlayerRoute } from '../panelTab/ExternalPlayerNotice';
import { useAudioWorkspaceStore } from '../../stores/useAudioWorkspaceStore';

// src/components/audio-workspace/AudioQuickStrip.tsx
// 工作台顶部的状态与快捷条：只保留当前输出路线（同时是去「输出」分区的入口）、音量与静音。
// 第二套均衡 / 预设 / 伴奏 / 人声按钮不再塞在这里，避免和分区里的控件重复、语义打架。

const AudioQuickStrip: React.FC = () => {
    const { t } = useTranslation();
    const volume = useAudioSettingsStore(state => state.volume);
    const isMuted = useAudioSettingsStore(state => state.isMuted);
    const setVolume = useAudioSettingsStore(state => state.handleSetVolume);
    const toggleMute = useAudioSettingsStore(state => state.handleToggleMute);
    const hasSong = usePlaybackStore(state => state.currentSong !== null);
    const hifi = useIsHifiRoute();
    const hifiSoftwareVolume = useHifiSettingsStore(state => state.softwareVolume);
    const external = useIsExternalPlayerRoute();
    const setSection = useAudioWorkspaceStore(state => state.setSection);
    const isVolumeFixed = hifi && !hifiSoftwareVolume;

    const routeKind = external ? 'external' : hifi ? 'hifi' : hasSong ? 'web' : 'none';
    const routeLabel = external
        ? t('audioWorkspace.routeExternal')
        : hifi
            ? t('audioWorkspace.routeHifi')
            : hasSong
                ? t('audioWorkspace.routeWeb')
                : t('audioWorkspace.routeNone');
    const routeNote = external
        ? t('audioWorkspace.routeNoteExternal')
        : hifi
            ? t(hifiSoftwareVolume ? 'audioWorkspace.outputWhyVolumeHifiSoftware' : 'audioWorkspace.outputWhyVolumeHifiFixed')
            : hasSong
                ? t('audioWorkspace.routeNoteWeb')
                : t('audioWorkspace.routeNoteNone');
    const RouteIcon = hifi || external ? AudioWaveform : Volume2;

    return (
        <div
            data-audio-workspace-quick-strip=""
            className="flex flex-wrap items-center gap-3 border-b border-[var(--st-fill2)] px-1 pb-3"
        >
            <button
                type="button"
                data-audio-workspace-route-status=""
                data-route={routeKind}
                onClick={() => setSection('output')}
                title={t('audioWorkspace.quickOutput')}
                className="flex min-w-0 flex-1 items-center gap-2.5 rounded-xl bg-[var(--st-fill)] px-3 py-2 text-left transition-colors hover:bg-[var(--st-fill2)]"
            >
                <RouteIcon size={16} strokeWidth={1.9} className="shrink-0 text-[color:var(--st-t2)]" aria-hidden />
                <span className="flex min-w-0 flex-1 flex-col">
                    <span className="text-[12px] font-medium leading-4 text-[color:var(--st-t1)]">{routeLabel}</span>
                    <span className="truncate text-[11px] leading-4 text-[color:var(--st-t3)]">{routeNote}</span>
                </span>
                <ChevronRight size={14} className="shrink-0 text-[color:var(--st-t3)]" aria-hidden />
            </button>

            <div className="flex shrink-0 items-center gap-2">
                <button
                    type="button"
                    data-audio-workspace-mute=""
                    aria-pressed={isMuted}
                    aria-label={isMuted ? t('audioWorkspace.quickUnmute') : t('audioWorkspace.quickMute')}
                    title={isMuted ? t('audioWorkspace.quickUnmute') : t('audioWorkspace.quickMute')}
                    onClick={toggleMute}
                    className="flex h-8 w-8 items-center justify-center rounded-full bg-[var(--st-fill)] text-[color:var(--st-t2)] transition-colors hover:bg-[var(--st-fill2)] hover:text-[color:var(--st-t1)]"
                >
                    {isMuted ? <VolumeX size={16} /> : <Volume2 size={16} />}
                </button>
                <div className="flex w-44 flex-col gap-1">
                    <span className="text-[11px] leading-4 text-[color:var(--st-t3)]">
                        {isMuted ? t('audioWorkspace.quickMute') : t('audioWorkspace.quickVolume')}
                    </span>
                    <Slider
                        value={isVolumeFixed ? (isMuted ? 0 : 1) : (isMuted ? 0 : volume)}
                        min={0}
                        max={1}
                        step={0.01}
                        onChange={value => {
                            if (isMuted) toggleMute();
                            setVolume(value);
                        }}
                        disabled={isVolumeFixed}
                        format={value => `${Math.round(value * 100)}%`}
                    />
                </div>
            </div>
        </div>
    );
};

export default AudioQuickStrip;
