import { motionValue } from 'framer-motion';
import { ArrowUpRight, Pause, Play, Star } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import ProgressBar from '../../ProgressBar';
import { PlayerState } from '../../../types';
import { getPlaybackSongKey } from '../../../utils/appPlaybackGuards';
import { resolvePlayerControlSlot } from '../../floating-player/playerControlSlotActions';
import { canOpenPlaylistPickerFor, openAddSongsToPlaylist } from '../../../stores/useAddToPlaylistStore';
import { useLatticePlaybackActions } from './LatticePlaybackProvider';
import { RatingHeart } from '../../ui/RatingHeart';
import { useLatticeTransport } from './LatticeTransportContext';
import type { LatticeSongTile } from './latticeModel';
import LatticeChromeTime from './LatticeChromeTime';
import LatticeExtraControls from './LatticeExtraControls';
import './LatticeChrome.css';

// Adapts the shared Player Chrome transport and progress bar to one expanded wall tile.

type LatticePlaybackControlsProps = {
    revealed: boolean;
    tile: LatticeSongTile;
    onPlay: (tile: LatticeSongTile) => void;
    onTogglePlayback: () => void;
    onSeek: (time: number) => void;
    onOpenPlayer: () => void;
};

const idleTime = motionValue(0);
const ignoreSeek = () => { };

export default function LatticePlaybackControls({
    revealed,
    tile,
    onPlay,
    onTogglePlayback,
    onSeek,
    onOpenPlayer,
}: LatticePlaybackControlsProps) {
    const { t } = useTranslation();
    // Subscribed here rather than threaded through every poster: only this card reads transport state.
    const { currentSong, playerState, currentTime, playbackDuration, canTogglePlayback } = useLatticeTransport();
    const isCurrentSong = Boolean(
        currentSong && getPlaybackSongKey(currentSong) === getPlaybackSongKey(tile.song),
    );
    const canControlCurrent = isCurrentSong && canTogglePlayback;
    // 右下角这一对与胶囊槽位共用同一套解析：红心就是槽位动作 like，五角星是「添加到歌单」。
    const slotContext = useLatticePlaybackActions();
    const like = resolvePlayerControlSlot('like', slotContext);
    const canAddToPlaylist = canOpenPlaylistPickerFor(tile.song);
    const isPlaying = canControlCurrent && playerState === PlayerState.PLAYING;
    const duration = canControlCurrent
        ? playbackDuration
        : Math.max(0, tile.song.durationMs / 1000);

    return (
        <div
            // 思索靠这个属性认出整条控制条。类名会随样式重构改名，属性不会 —— 见 ponderSelectorContract。
            data-ponder="lattice-chrome"
            className={`lattice-chrome ${revealed ? 'is-revealed' : ''}`}
            role="group"
            aria-label={t('home.latticePlaybackControls')}
        >
            <div className="lattice-chrome-transport">
                <button
                    type="button"
                    className="lattice-transport-button"
                    onClick={() => canControlCurrent ? onTogglePlayback() : onPlay(tile)}
                    aria-label={isPlaying ? t('player.pause') : t('player.play')}
                    title={isPlaying ? t('player.pause') : t('player.play')}
                >
                    {isPlaying ? <Pause fill="currentColor" /> : <Play fill="currentColor" />}
                </button>
                <div className="lattice-chrome-details" inert={!revealed} aria-hidden={!revealed}>
                    <LatticeExtraControls disabled={!canControlCurrent} />
                </div>
                <LatticeChromeTime currentTime={canControlCurrent ? currentTime : idleTime} duration={duration} />
                <button type="button" className="lattice-secondary-action" onClick={onOpenPlayer}
                    aria-label={t('home.latticeOpenPlayer')} title={t('home.latticeOpenPlayer')}>
                    <ArrowUpRight size={20} />
                </button>
            </div>
            <div className="lattice-progress">
                <div className="lattice-progress__bar">
                    <ProgressBar
                        currentTime={canControlCurrent ? currentTime : idleTime}
                        duration={duration}
                        onSeek={canControlCurrent ? onSeek : ignoreSeek}
                        primaryColor="var(--lattice-chrome-ink)"
                        secondaryColor="var(--lattice-chrome-ink)"
                        trackColor="color-mix(in srgb, var(--lattice-chrome-ink) 20%, transparent)"
                        disabled={!canControlCurrent}
                        chorusMarker={canControlCurrent}
                        edgeStyle="square"
                    />
                </div>
                <div className="lattice-chrome-corner" inert={!revealed} aria-hidden={!revealed}>
                    <button
                        type="button"
                        className={like.active ? 'lattice-quick-button is-active' : 'lattice-quick-button'}
                        disabled={like.disabled || !canControlCurrent}
                        aria-label={t(like.labelKey)}
                        title={t(like.labelKey)}
                        aria-pressed={like.active}
                        onClick={() => like.onActivate()}
                    >
                        <RatingHeart rating={slotContext.songRating} size={20} />
                    </button>
                    {canAddToPlaylist && (
                        <button
                            type="button"
                            className="lattice-quick-button"
                            aria-label={t('playlist.saveToPlaylist')}
                            title={t('playlist.saveToPlaylist')}
                            onClick={() => openAddSongsToPlaylist([tile.song])}
                        >
                            <Star size={20} />
                        </button>
                    )}
                </div>
            </div>
        </div>
    );
}
