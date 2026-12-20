import React from 'react';
import {
    GripVertical,
    ListEnd,
    ListMusic,
    ListPlus,
    PanelsTopLeft,
    Star,
    Trash2,
    X,
} from 'lucide-react';
import { useTranslation } from 'react-i18next';
import type { SongResult, Theme } from '../../../../types';
import { useQueuePanelStore } from '../../../../stores/useQueuePanelStore';
import { toggleLocalFavorite } from '../../../../services/localFavorites';
import { RatingHeart } from '../../../ui/RatingHeart';
import { useLocalRatings } from '../../../../hooks/useLocalFavorites';
import { canOpenPlaylistPickerFor, openAddSongsToPlaylist } from '../../../../stores/useAddToPlaylistStore';
import { getSongAlbumLabel, getSongArtistLabel, getSongTag, isSongUnavailable } from '../../../../services/songFacts';
import { getPlaybackSongKey } from '../../../../utils/appPlaybackGuards';
import { setStatusMessage } from '../../../../stores/useStatusMessageStore';
import { localHistorySongIdOf } from '../../../../services/history/playTracker';
import { queueIndexOfKey } from '../../../../utils/playbackNeighbors';
import TextInputDialog from '../../../shared/TextInputDialog';
import { panelTokens } from '../../../panelTab/shell/panelTheme';
import { useKitReducedMotion } from '../../../modal/settings/kit/motion';
import { motion, useTransform } from 'framer-motion';
import { usePlayerBottomBarBottomPx } from '../../../../hooks/usePlayerBottomBarBottomPx';
import './queuePanel.css';
import { useGlassSurface } from '../../../glass/useGlassSurface';
import { useFloatingPanelHost } from '../../../floating-base/useFloatingPanelHost';

// src/components/app/overlays/queue-panel/QueuePanel.tsx
// 播放队列的独立浮层（居中）。
//
// 数据同源：只读 usePlaybackStore 派发下来的 playQueue / currentSong，所有改动都走 App 传进来的
// 那组队列变更（createQueueMutations）——与播放面板、墙面、命令面板看到的是同一个队列。
//
// 交互：
//   · 点行 = 从这一首开始播（与面板里一样，传整条队列）
//   · 每行右侧：红心（我喜欢）、五角星（添加到歌单）、下一首播、移到末尾、移除
//   · 鼠标拖动行 = 排序（HTML5 拖放，落点行高亮）
//   · 键盘：空格播放光标那首、上下移光标、左右把光标那首在队列里前后挪、Esc 关闭

export type QueuePanelProps = {
    isDaylight: boolean;
    /** 与侧边面板同一套玻璃令牌：颜色跟着主题走，别自立一套紫色。 */
    theme: Theme;
    playQueue: SongResult[];
    currentSong: SongResult | null;
    onPlaySong: (song: SongResult, queue: SongResult[]) => void;
    onRemoveSong: (index: number) => void;
    onMoveSongToNext: (index: number) => void;
    onMoveSongToEnd: (index: number) => void;
    onMoveSong: (from: number, to: number) => void;
    onOpenLattice?: () => void;
    onSaveCurrentQueueAsPlaylist?: (name: string) => Promise<void>;
    canSaveLocalPlaylist?: boolean;
    /**
     * A list borrowed from somewhere else (a section of the smart playlist page): its rows play, but
     * nothing here edits, reorders or saves — those buttons would act on the real queue, which is not
     * what the reader is looking at.
     */
    readOnly?: boolean;
};

const ROW_PX = 52;
/** 默认一屏十首：超出的部分在列表里滚动。 */
const VISIBLE_ROWS = 10;

const QueuePanel: React.FC<QueuePanelProps> = ({
    isDaylight,
    theme,
    playQueue,
    currentSong,
    onPlaySong,
    onRemoveSong,
    onMoveSongToNext,
    onMoveSongToEnd,
    onMoveSong,
    onOpenLattice,
    onSaveCurrentQueueAsPlaylist,
    canSaveLocalPlaylist = false,
    readOnly = false,
}) => {
    const { t } = useTranslation();
    const open = useQueuePanelStore(state => state.open);
    // 底边咬着悬浮播放器的底边；窗口太矮时高度自己收，不越出视口。
    const bottomPx = usePlayerBottomBarBottomPx();
    const maxHeightPx = useTransform(bottomPx, value => `min(760px, calc(100dvh - ${value}px - 20px))`);
    const reducedMotion = useKitReducedMotion();
    const closeQueuePanel = useQueuePanelStore(state => state.closeQueuePanel);
    // 临时浮层最多开一个：打开队列会顶掉歌词可视化/那一天，反之亦然。
    useFloatingPanelHost({ id: 'queue', open, onClose: closeQueuePanel });
    const songRatings = useLocalRatings();
    const panelRef = React.useRef<HTMLDivElement | null>(null);
    const glass = useGlassSurface({ preset: 'overlay-panel', targetRef: panelRef, daylight: isDaylight });
    const currentSongKey = currentSong ? getPlaybackSongKey(currentSong) : null;
    const [cursor, setCursor] = React.useState(0);
    const [dragging, setDragging] = React.useState<number | null>(null);
    const [dropTarget, setDropTarget] = React.useState<number | null>(null);
    const [isSaveDialogOpen, setIsSaveDialogOpen] = React.useState(false);

    // 打开时把光标放到正在播放那首，并把焦点交给浮层（这样上下左右与空格立即生效）。
    React.useEffect(() => {
        if (!open) return;
        const index = currentSongKey ? queueIndexOfKey(playQueue, currentSongKey) : -1;
        setCursor(index >= 0 ? index : 0);
        setDragging(null);
        setDropTarget(null);
        const timer = window.setTimeout(() => panelRef.current?.focus(), 0);
        return () => window.clearTimeout(timer);
        // playQueue 不入依赖：每次队列变化都重置光标会把键盘操作打断。
        // eslint-disable-next-line react-hooks/exhaustive-deps -- 只在打开与当前歌变化时归位光标，队列增删有意不触发
    }, [open, currentSongKey]);

    // 焦点可能不在浮层里（点过播放器、按过别处的按钮）：Esc 也在 window 上兜一层。
    React.useEffect(() => {
        if (!open) return;
        const onKeyDown = (event: KeyboardEvent) => {
            if (event.key !== 'Escape') return;
            event.preventDefault();
            event.stopPropagation();
            closeQueuePanel();
        };
        window.addEventListener('keydown', onKeyDown, true);
        return () => window.removeEventListener('keydown', onKeyDown, true);
    }, [open, closeQueuePanel]);

    // 队列变短时别把光标留在不存在的行上。
    React.useEffect(() => {
        setCursor(previous => Math.max(0, Math.min(previous, playQueue.length - 1)));
    }, [playQueue.length]);

    // 键盘换光标时把那一行带进视野：一屏只显示十行，超过就得滚。
    React.useEffect(() => {
        if (!open) return;
        const row = panelRef.current?.querySelector<HTMLElement>(`[data-row-index="${cursor}"]`);
        row?.scrollIntoView({ block: 'nearest' });
    }, [cursor, open]);

    const moveCursor = React.useCallback((delta: number) => {
        setCursor(previous => Math.max(0, Math.min(playQueue.length - 1, previous + delta)));
    }, [playQueue.length]);

    const handleReorder = React.useCallback((from: number, to: number) => {
        if (readOnly) return;
        if (from === to || from < 0 || to < 0 || from >= playQueue.length || to >= playQueue.length) return;
        onMoveSong(from, to);
        setCursor(to);
    }, [onMoveSong, playQueue.length, readOnly]);

    const handleKeyDown = React.useCallback((event: React.KeyboardEvent<HTMLDivElement>) => {
        switch (event.key) {
            case 'Escape':
                event.preventDefault();
                event.stopPropagation();
                closeQueuePanel();
                break;
            case ' ':
            case 'Enter': {
                const song = playQueue.at(cursor);
                if (!song) break;
                event.preventDefault();
                onPlaySong(song, playQueue);
                break;
            }
            case 'ArrowDown':
                event.preventDefault();
                moveCursor(1);
                break;
            case 'ArrowUp':
                event.preventDefault();
                moveCursor(-1);
                break;
            case 'ArrowRight':
                event.preventDefault();
                handleReorder(cursor, cursor + 1);
                break;
            case 'ArrowLeft':
                event.preventDefault();
                handleReorder(cursor, cursor - 1);
                break;
            default:
                break;
        }
    }, [closeQueuePanel, cursor, handleReorder, moveCursor, onPlaySong, playQueue]);

    if (!open) return null;

    const surfaceTokens = panelTokens(isDaylight, theme, reducedMotion);

    const listMaxHeight = ROW_PX * VISIBLE_ROWS;

    return (
        <>
            <div className="qp__scrim" data-glass={glass.on ? 'on' : 'off'} onClick={closeQueuePanel} aria-hidden />
            <motion.div
                ref={panelRef}
                className="qp"
                role="dialog"
                aria-modal="true"
                aria-label={t('queue.title')}
                tabIndex={-1}
                data-daylight={isDaylight || undefined}
                data-glass={glass.on ? 'on' : 'off'}
                style={{ ...surfaceTokens, ...glass.style, maxHeight: maxHeightPx }}
                onKeyDown={handleKeyDown}
            >
                {glass.defs}
                <header className="qp__head">
                    <ListMusic size={15} aria-hidden />
                    <span className="qp__title">
                        {t(readOnly ? 'queue.previewTitle' : 'queue.title')}
                        <span className="qp__count">{playQueue.length}</span>
                    </span>
                    {canSaveLocalPlaylist && onSaveCurrentQueueAsPlaylist && (
                        <button
                            type="button"
                            className="qp__button qp__button--text"
                            onClick={() => setIsSaveDialogOpen(true)}
                        >
                            {t('localMusic.saveQueueAsPlaylist')}
                        </button>
                    )}
                    {onOpenLattice && (
                        <button
                            type="button"
                            className="qp__button"
                            data-tip={t('home.lattice')}
                            data-tip-side="bottom"
                            aria-label={t('home.lattice')}
                            onClick={onOpenLattice}
                        >
                            <PanelsTopLeft size={15} />
                        </button>
                    )}
                    <button
                        type="button"
                        className="qp__button"
                        data-tip={t('ui.close')}
                        data-tip-side="bottom"
                        aria-label={t('ui.close')}
                        onClick={closeQueuePanel}
                    >
                        <X size={15} />
                    </button>
                </header>

                {playQueue.length === 0 ? (
                    <p className="qp__empty">{t('queue.empty')}</p>
                ) : (
                    <ol
                        className="qp__list"
                        style={{ maxHeight: listMaxHeight }}
                        data-dragging={dragging !== null || undefined}
                    >
                        {playQueue.map((song, index) => {
                            const key = `${getPlaybackSongKey(song)}#${index}`;
                            const isActive = currentSongKey === getPlaybackSongKey(song);
                            const unavailable = isSongUnavailable(song);
                            const tag = getSongTag(song, {
                                unavailable: t('status.songUnavailableTag'),
                                video: t('status.songVideoTag'),
                            });
                            const canSave = canOpenPlaylistPickerFor(song);
                            // 专辑名走 labels：没有专辑的歌拿到空串，不在这里读 song.album。
                            const albumLabel = getSongAlbumLabel(song);
                            // 收藏歌单记的是曲库 id（localRef.songId），不是 SongResult.id。
                            const favoriteSongId = localHistorySongIdOf(song);
                            const rating = favoriteSongId ? songRatings.get(favoriteSongId) ?? null : null;
                            const liked = rating !== null;
                            return (
                                <li
                                    key={key}
                                    className="qp__row"
                                    data-active={isActive || undefined}
                                    data-cursor={cursor === index || undefined}
                                    data-drop-target={dropTarget === index || undefined}
                                    data-row-index={index}
                                    style={{ height: ROW_PX }}
                                    draggable
                                    onDragStart={(event) => {
                                        setDragging(index);
                                        event.dataTransfer.effectAllowed = 'move';
                                        // Firefox 里不设数据就不开始拖动。
                                        event.dataTransfer.setData('text/plain', String(index));
                                    }}
                                    onDragOver={(event) => {
                                        if (dragging === null) return;
                                        event.preventDefault();
                                        event.dataTransfer.dropEffect = 'move';
                                        setDropTarget(index);
                                    }}
                                    onDragLeave={() => setDropTarget(target => (target === index ? null : target))}
                                    onDrop={(event) => {
                                        event.preventDefault();
                                        if (dragging !== null) handleReorder(dragging, index);
                                        setDragging(null);
                                        setDropTarget(null);
                                    }}
                                    onDragEnd={() => {
                                        setDragging(null);
                                        setDropTarget(null);
                                    }}
                                    onMouseDown={() => setCursor(index)}
                                    onClick={() => onPlaySong(song, playQueue)}
                                >
                                    <span className="qp__grip" aria-hidden>
                                        <GripVertical size={13} />
                                    </span>
                                    <span className="qp__index">{index + 1}</span>
                                    <span className={`qp__text ${unavailable ? 'is-unavailable' : ''}`}>
                                        <span className="qp__name">
                                            <span className="qp__label">{song.name}</span>
                                            {tag && <span className="qp__tag">{tag}</span>}
                                        </span>
                                        <span className="qp__meta">
                                            {getSongArtistLabel(song)}
                                            {albumLabel && <span className="qp__album">· {albumLabel}</span>}
                                        </span>
                                    </span>
                                    <span className="qp__actions">
                                        {favoriteSongId && (
                                            <button
                                                type="button"
                                                className={`qp__icon ${liked ? 'is-on' : ''}`}
                                                aria-pressed={liked}
                                                data-tip={t('options.playerControlSlotAction_like')}
                                                aria-label={t('options.playerControlSlotAction_like')}
                                                onClick={(event) => {
                                                    event.stopPropagation();
                                                    void toggleLocalFavorite(favoriteSongId);
                                                }}
                                            >
                                                <RatingHeart rating={rating} size={18} />
                                            </button>
                                        )}
                                        {canSave && (
                                            <button
                                                type="button"
                                                className="qp__icon"
                                                data-tip={t('options.playerControlSlotAction_addToPlaylist')}
                                                aria-label={t('options.playerControlSlotAction_addToPlaylist')}
                                                onClick={(event) => {
                                                    event.stopPropagation();
                                                    openAddSongsToPlaylist([song]);
                                                }}
                                            >
                                                <Star size={14} />
                                            </button>
                                        )}
                                        {!readOnly && (
                                            <>
                                                <button
                                                    type="button"
                                                    className="qp__icon qp__icon--quiet"
                                                    data-tip={t('queue.playNext')}
                                                    aria-label={t('queue.playNext')}
                                                    onClick={(event) => {
                                                        event.stopPropagation();
                                                        onMoveSongToNext(index);
                                                        setStatusMessage({
                                                            type: 'success',
                                                            text: t('status.queuePlayNext', { name: song.name }),
                                                            nonce: Date.now(),
                                                            durationMs: 1600,
                                                        });
                                                    }}
                                                >
                                                    <ListPlus size={14} />
                                                </button>
                                                <button
                                                    type="button"
                                                    className="qp__icon qp__icon--quiet"
                                                    data-tip={t('queue.moveToEnd')}
                                                    aria-label={t('queue.moveToEnd')}
                                                    onClick={(event) => {
                                                        event.stopPropagation();
                                                        onMoveSongToEnd(index);
                                                    }}
                                                >
                                                    <ListEnd size={14} />
                                                </button>
                                                <button
                                                    type="button"
                                                    className="qp__icon qp__icon--quiet"
                                                    data-tip={t('queue.remove')}
                                                    aria-label={t('queue.remove')}
                                                    onClick={(event) => {
                                                        event.stopPropagation();
                                                        onRemoveSong(index);
                                                    }}
                                                >
                                                    <Trash2 size={14} />
                                                </button>
                                            </>
                                        )}
                                    </span>
                                </li>
                            );
                        })}
                    </ol>
                )}
            </motion.div>

            <TextInputDialog
                isOpen={isSaveDialogOpen}
                onClose={() => setIsSaveDialogOpen(false)}
                isDaylight={isDaylight}
                title={t('localMusic.saveQueueAsPlaylist')}
                placeholder={t('localMusic.enterPlaylistName')}
                confirmLabel={t('localMusic.save')}
                onConfirm={async (playlistName: string) => {
                    try {
                        await onSaveCurrentQueueAsPlaylist?.(playlistName);
                    } catch (error) {
                        console.error('[QueuePanel] 保存本地歌单失败', error);
                    }
                }}
            />
        </>
    );
};

export default QueuePanel;
