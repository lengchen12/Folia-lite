import React, { useCallback, useEffect, useRef, useState, useSyncExternalStore } from 'react';
import { Mic, MicOff, SlidersHorizontal, Volume1, Volume2, VolumeX } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { modelsPresent, subscribeModelAvailability } from '../../services/analysis/modelAvailability';
import { stemMixerDeviceBlock } from '../../services/stemMixer/stemMixerAvailability';
import { useAutomixSettingsStore } from '../../stores/useAutomixSettingsStore';
import { useHifiSettingsStore } from '../../stores/useHifiSettingsStore';
import { STEM_MIXER_PRESETS, useStemMixerStore } from '../../stores/useStemMixerStore';
import { setStemMixerVocalMode } from '../hifi/toggleStemMixerWithRoute';
import { useIsHifiRoute } from '../hifi/useHifiSignalPath';
import { PopoverSurface } from '../floating-base/PopoverSurface';
import { useIsExternalPlayerRoute } from '../panelTab/ExternalPlayerNotice';
import { formatVolumePercent, VOLUME_KEY_STEP, volumeRatioFromPointer } from './volumeTrack';

// src/components/floating-player/CapsuleVolumeBar.tsx
// 胶囊上按音量键弹出来的那一条滑杆。它和播放页面板里的 VolumeRow 是同一份音量的两条入口：
// 拖动只预听（预览走 App 里那条 rAF 节流的路，不逐帧写设置），松手才写回；
// 关掉的方式有三种 —— 再点一次音量键、点外面、Esc。
//
// 宽屏和紧凑档共用这一条：它挂在胶囊的兄弟位置（不在 overflow:hidden 的胶囊里），
// 所以 quick 态 104 高的时候它仍然浮在胶囊上面，不会被裁掉。

interface CapsuleVolumeBarProps {
    /** 0..1，来自应用设置里那一份音量。 */
    volume: number;
    isMuted: boolean;
    /** 拖动中：只预听，不落盘。 */
    onPreview: (volume: number) => void;
    /** 松手 / 键盘调整：写回设置。 */
    onChange: (volume: number) => void;
    onToggleMute: () => void;
    onClose: () => void;
    /** 打开分轨调音台（M2-37）：按钮收在音量条里，因为「声音」的操作都在这里。 */
    onOpenMixer?: () => void;
}

const CapsuleVolumeBar: React.FC<CapsuleVolumeBarProps> = ({
    volume,
    isMuted,
    onPreview,
    onChange,
    onToggleMute,
    onClose,
    onOpenMixer,
}) => {
    const { t } = useTranslation();
    const isHifiRoute = useIsHifiRoute();
    const isExternalRoute = useIsExternalPlayerRoute();
    const hifiSoftwareVolume = useHifiSettingsStore(state => state.softwareVolume);
    const hifiEngineEnabled = useHifiSettingsStore(state => state.enabled);
    const stemMixerEnabled = useStemMixerStore(state => state.stemMixerEnabled);
    const stemMixerGains = useStemMixerStore(state => state.stemMixerGains);
    const stemMixerPhase = useStemMixerStore(state => state.stemMixerStatus.phase);
    const automixEnabled = useAutomixSettingsStore(state => state.automixEnabled);
    // 模型可用性由主进程异步检查（下载/解包完会更新），订阅一下才能让胶囊跟着重算。
    useSyncExternalStore(subscribeModelAvailability, modelsPresent);
    // HiFi 没开软件音量时 mpv 固定 100%，响度在 DAC / 功放上：滑杆只显示实际输出（静音时 0%）。
    const isVolumeFixed = isHifiRoute && !hifiSoftwareVolume;
    const [routeError, setRouteError] = useState<string | null>(null);

    const barRef = useRef<HTMLDivElement | null>(null);
    const trackRef = useRef<HTMLDivElement | null>(null);
    const draggingRef = useRef(false);
    // 拖动中的值只喂显示，不进 store：每帧写设置会把 60 次 localStorage 写带进来。
    const [dragVolume, setDragVolume] = useState<number | null>(null);

    const shownVolume = isVolumeFixed ? (isMuted ? 0 : 1) : (isMuted ? 0 : (dragVolume ?? volume));

    // 点外面就收：捕获阶段跑在按钮的 click 之前，先关、再让按钮按自己的逻辑开。
    // 音量键自己例外 —— 它要能「再点一次收起」，那一下交给按钮的 toggle。
    useEffect(() => {
        const onPointerDown = (event: PointerEvent) => {
            const target = event.target;
            if (!(target instanceof Node)) {
                return;
            }
            if (barRef.current?.contains(target)) {
                return;
            }
            if (target instanceof Element && target.closest('[data-capsule-action="playback-volume"]')) {
                return;
            }
            onClose();
        };

        window.addEventListener('pointerdown', onPointerDown, true);
        return () => window.removeEventListener('pointerdown', onPointerDown, true);
    }, [onClose]);

    useEffect(() => {
        const onKeyDown = (event: KeyboardEvent) => {
            if (event.key === 'Escape') {
                onClose();
            }
        };

        window.addEventListener('keydown', onKeyDown);
        return () => window.removeEventListener('keydown', onKeyDown);
    }, [onClose]);

    const ratioAt = useCallback((clientX: number) => {
        const track = trackRef.current;
        if (!track) {
            return null;
        }
        return volumeRatioFromPointer(track.getBoundingClientRect(), clientX, shownVolume);
    }, [shownVolume]);

    const commit = useCallback((ratio: number | null) => {
        if (!draggingRef.current) {
            return;
        }
        draggingRef.current = false;
        setDragVolume(null);
        if (ratio !== null) {
            onChange(ratio);
        }
    }, [onChange]);

    const handlePointerDown = (event: React.PointerEvent<HTMLDivElement>) => {
        if (isVolumeFixed) {
            return;
        }
        event.preventDefault();
        event.stopPropagation();
        const ratio = ratioAt(event.clientX);
        if (ratio === null) {
            return;
        }
        draggingRef.current = true;
        event.currentTarget.setPointerCapture(event.pointerId);
        setDragVolume(ratio);
        onPreview(ratio);
    };

    const handlePointerMove = (event: React.PointerEvent<HTMLDivElement>) => {
        if (!draggingRef.current || isVolumeFixed) {
            return;
        }
        const ratio = ratioAt(event.clientX);
        if (ratio === null) {
            return;
        }
        event.preventDefault();
        setDragVolume(ratio);
        onPreview(ratio);
    };

    const handlePointerUp = (event: React.PointerEvent<HTMLDivElement>) => {
        if (!draggingRef.current) {
            return;
        }
        commit(ratioAt(event.clientX));
    };

    const handleKeyDown = (event: React.KeyboardEvent<HTMLDivElement>) => {
        if (isVolumeFixed) {
            return;
        }

        const step = (delta: number) => {
            event.preventDefault();
            onChange(Math.min(1, Math.max(0, shownVolume + delta)));
        };

        switch (event.key) {
            case 'ArrowRight':
            case 'ArrowUp':
                step(VOLUME_KEY_STEP);
                break;
            case 'ArrowLeft':
            case 'ArrowDown':
                step(-VOLUME_KEY_STEP);
                break;
            case 'Home':
                event.preventDefault();
                onChange(0);
                break;
            case 'End':
                event.preventDefault();
                onChange(1);
                break;
            default:
                break;
        }
    };

    const Icon = isMuted || shownVolume === 0 ? VolumeX : shownVolume < 0.5 ? Volume1 : Volume2;
    const ratioPercent = `${Math.min(1, Math.max(0, shownVolume)) * 100}%`;
    const stemActive = !hifiEngineEnabled || stemMixerEnabled;
    const karaokeOn = stemActive
        && STEM_MIXER_PRESETS.karaoke.every((gain, index) => gain === stemMixerGains[index]);
    // HiFi 路线可以点（点了自动把这歌交给 Web 引擎），智能过渡会在开启分离时自动关掉；
    // 只有设备不可用 / 外部播放器才是真阻塞。
    const vocalBlock = stemMixerDeviceBlock() ?? (isExternalRoute ? 'external' : null);
    // 已经在伴奏态时永远允许关掉：哪怕设备可用性后来变成 blocked，也不能把人声关死在伴奏里。
    const vocalDisabled = !karaokeOn && vocalBlock !== null;
    const vocalState = karaokeOn ? 'karaoke' : vocalBlock ? 'blocked' : 'original';
    const vocalStatus = karaokeOn
        ? (stemMixerPhase !== 'off' && stemMixerPhase !== 'blocked' && stemMixerPhase !== 'ready'
            ? t(`ui.stemMixer.status.${stemMixerPhase}`)
            : t('ui.stemMixer.preset.karaoke'))
        : vocalBlock
            ? t(`ui.stemMixer.block.${vocalBlock}`)
            : '';
    const vocalTitle = karaokeOn
        ? (isHifiRoute ? t('ui.stemMixer.block.hifi') : t('ui.stemMixer.hint'))
        : vocalBlock
            ? t(`ui.stemMixer.block.${vocalBlock}`)
            : isHifiRoute
                ? t('ui.stemMixer.block.hifi')
                : t('ui.stemMixer.hint');

    const handleToggleVocals = (event: React.MouseEvent<HTMLButtonElement>) => {
        event.stopPropagation();
        // 只有从原唱切到伴奏需要设备可用；已经在伴奏态时必须允许关掉，不能被后来的阻塞卡死。
        if (!karaokeOn && vocalBlock) {
            return;
        }
        setRouteError(null);
        const result = setStemMixerVocalMode(karaokeOn ? 'original' : 'accompaniment', {
            external: isExternalRoute,
        });
        if (result === 'swap-failed') {
            setRouteError(t('ui.stemMixer.swapFailed'));
        }
    };

    return (
        <PopoverSurface
            ref={barRef}
            placement="attached"
            zIndex={70}
            data-testid="capsule-volume-bar"
            data-capsule-volume={Math.round(shownVolume * 100)}
            data-capsule-volume-fixed={isVolumeFixed ? 'on' : 'off'}
            title={isVolumeFixed ? t('hifi.player.volumeFixed') : undefined}
            className="absolute bottom-full left-1/2 mb-2 flex w-[300px] -translate-x-1/2 flex-col gap-1.5 rounded-2xl px-3 py-2"
            onClick={event => event.stopPropagation()}
            onPointerDown={event => event.stopPropagation()}
        >
            <div className="flex items-center gap-2">
                <button
                    type="button"
                    data-capsule-volume-action="mute"
                    onClick={event => {
                        event.stopPropagation();
                        onToggleMute();
                    }}
                    className="rounded-full p-1 opacity-80 transition-opacity hover:opacity-100"
                    title={t('ui.volume')}
                    aria-label={t('ui.volume')}
                >
                    <Icon size={16} />
                </button>

                <div
                    ref={trackRef}
                    role="slider"
                    tabIndex={0}
                    aria-label={t('ui.volume')}
                    aria-valuemin={0}
                    aria-valuemax={100}
                    aria-valuenow={Math.round(shownVolume * 100)}
                    aria-disabled={isVolumeFixed}
                    data-testid="capsule-volume-track"
                    className={`relative h-5 flex-1 touch-none ${isVolumeFixed ? 'cursor-not-allowed opacity-40' : 'cursor-pointer'}`}
                    onPointerDown={handlePointerDown}
                    onPointerMove={handlePointerMove}
                    onPointerUp={handlePointerUp}
                    onPointerCancel={() => commit(null)}
                    onKeyDown={handleKeyDown}
                >
                    <span className="pointer-events-none absolute inset-x-0 top-1/2 h-[3px] -translate-y-1/2 rounded-full bg-current opacity-20" />
                    <span
                        className="pointer-events-none absolute left-0 top-1/2 h-[3px] -translate-y-1/2 rounded-full bg-current"
                        style={{ width: ratioPercent }}
                    />
                    <span
                        className="pointer-events-none absolute top-1/2 h-3 w-3 -translate-x-1/2 -translate-y-1/2 rounded-full bg-current"
                        style={{ left: ratioPercent }}
                    />
                </div>

                <span className="w-[42px] shrink-0 whitespace-nowrap text-right text-xs tabular-nums">
                    {formatVolumePercent(shownVolume)}
                </span>

                {onOpenMixer && (
                    <button
                        type="button"
                        data-capsule-volume-action="mixer"
                        onClick={event => {
                            event.stopPropagation();
                            onOpenMixer();
                        }}
                        className="rounded-full p-1 opacity-80 transition-opacity hover:opacity-100"
                        title={t('options.audioWorkspace')}
                        aria-label={t('options.audioWorkspace')}
                    >
                        <SlidersHorizontal size={16} />
                    </button>
                )}
            </div>

            <div className="flex items-center justify-between gap-2 border-t border-current/10 pt-1.5">
                <button
                    type="button"
                    role="switch"
                    aria-checked={!karaokeOn}
                    aria-label={t('ui.stemMixer.stem.vocals')}
                    data-capsule-volume-action="vocals"
                    data-vocal-state={vocalState}
                    title={vocalTitle}
                    disabled={vocalDisabled}
                    onClick={handleToggleVocals}
                    className="group flex shrink-0 items-center gap-1.5 rounded-md text-xs transition-opacity disabled:cursor-not-allowed disabled:opacity-45"
                >
                    {karaokeOn
                        ? <MicOff size={14} className="shrink-0 opacity-80" aria-hidden />
                        : <Mic size={14} className="shrink-0 opacity-80" aria-hidden />}
                    <span className="whitespace-nowrap">{t('ui.stemMixer.stem.vocals')}</span>
                    <span
                        aria-hidden
                        className={`relative inline-flex h-4 w-7 shrink-0 items-center rounded-full border transition-opacity ${karaokeOn ? 'border-current opacity-45' : 'border-current opacity-90'}`}
                    >
                        <span className={`h-2.5 w-2.5 rounded-full bg-current transition-transform group-enabled:group-active:scale-110 ${karaokeOn ? 'translate-x-px' : 'translate-x-[13px]'}`} />
                    </span>
                </button>
                {vocalStatus && (
                    <span
                        data-capsule-vocal-status
                        title={vocalState === 'blocked' ? vocalStatus : undefined}
                        className="min-w-0 flex-1 truncate text-right text-[11px] leading-4 opacity-65"
                    >
                        {vocalStatus}
                    </span>
                )}
            </div>
            {routeError && (
                <p role="alert" data-capsule-vocal-error className="text-[11px] leading-4 text-[color:var(--st-err,#f87171)]">
                    {routeError}
                </p>
            )}

        </PopoverSurface>
    );
};

export default CapsuleVolumeBar;
