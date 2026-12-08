import React, { useCallback, useEffect, useRef, useState } from 'react';
import { SlidersHorizontal, Volume1, Volume2, VolumeX } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import type { ReplayGainMode } from '../../types';
import { useHifiSettingsStore } from '../../stores/useHifiSettingsStore';
import { useIsHifiRoute } from '../hifi/useHifiSignalPath';
import { PopoverSurface } from '../floating-base/PopoverSurface';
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
    /**
     * 音频增益（ReplayGain）四档。歌曲信息面板的「控制」页退休后，这是它唯一的入口，
     * 所以跟着音量一起出现 —— 两者都是「输出响度」这一类设置。
     */
    /** 打开分轨调音台（M2-37）：按钮收在音量条里，因为「声音」的操作都在这里。 */
    onOpenMixer?: () => void;
    replayGain?: {
        mode: ReplayGainMode;
        onChangeMode: (mode: ReplayGainMode) => void;
    };
}

const GAIN_MODES: ReplayGainMode[] = ['off', 'auto', 'track', 'album'];

const GAIN_LABEL_KEYS: Record<ReplayGainMode, string> = {
    off: 'localMusic.replayGainOff',
    auto: 'localMusic.replayGainAuto',
    track: 'localMusic.replayGainTrack',
    album: 'localMusic.replayGainAlbum',
};

const CapsuleVolumeBar: React.FC<CapsuleVolumeBarProps> = ({
    volume,
    isMuted,
    onPreview,
    onChange,
    onToggleMute,
    onClose,
    onOpenMixer,
    replayGain,
}) => {
    const { t } = useTranslation();
    const isHifiRoute = useIsHifiRoute();
    const hifiSoftwareVolume = useHifiSettingsStore(state => state.softwareVolume);
    // HiFi 没开软件音量时 mpv 固定 100%，响度在 DAC / 功放上：滑杆只显示实际输出（静音时 0%）。
    const isVolumeFixed = isHifiRoute && !hifiSoftwareVolume;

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

            {replayGain && (
                <div
                    data-testid="capsule-gain-row"
                    className="flex items-center gap-1 border-t border-current/10 pt-1.5"
                >
                    {GAIN_MODES.map(mode => {
                        const active = replayGain.mode === mode;
                        return (
                            <button
                                key={mode}
                                type="button"
                                data-capsule-gain={mode}
                                aria-pressed={active}
                                onClick={event => {
                                    event.stopPropagation();
                                    replayGain.onChangeMode(mode);
                                }}
                                className={`flex-1 whitespace-nowrap rounded-full px-1.5 py-0.5 text-[11px] leading-4 transition-colors ${
                                    active
                                        ? 'bg-current/10 font-medium'
                                        : 'opacity-65 hover:opacity-100'
                                }`}
                            >
                                {t(GAIN_LABEL_KEYS[mode])}
                            </button>
                        );
                    })}
                </div>
            )}
        </PopoverSurface>
    );
};

export default CapsuleVolumeBar;
