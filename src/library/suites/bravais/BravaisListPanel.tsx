import React, { useCallback, useEffect, useMemo } from 'react';
import {
    ArrowDown,
    ArrowDownWideNarrow,
    ArrowUp,
    ArrowUpDown,
    ArrowUpNarrowWide,
    CalendarClock,
    CalendarDays,
    Check,
    DiscAlbum,
    House,
    LayoutGrid,
    ListOrdered,
    ListPlus,
    Music,
    Play,
    Star,
    type LucideIcon,
} from 'lucide-react';
import { List, useListRef, type RowComponentProps } from 'react-window';
import { useTranslation } from 'react-i18next';
import type { BravaisItem, BravaisLayer, BravaisPlaylistRemove } from './bravaisLayer';
import type { BravaisListReorder } from './bravaisSeamModels';
import { BRAVAIS_ARTIST_VIEW_LABEL } from './bravaisArtistView';
import { BravaisSeamStatusLine } from './BravaisSeamCollection';
import { setBravaisLinkedKey, useBravaisUiStore } from './bravaisUiStore';
import { toggleBravaisFavorite, useBravaisFavorites } from './useBravaisFavorites';
import { RatingHeart } from '../../../components/ui/RatingHeart';
import { useLocalRatings } from '../../../hooks/useLocalFavorites';
import BravaisListHead from './BravaisListHead';
import BravaisUnresolvedRows from './BravaisUnresolvedRows';

// src/library/suites/bravais/BravaisListPanel.tsx
// 列表面板（设计稿 §5「面板」「歌曲列表」）：缝加宽到 min(420, 视口 − 52)。
// 顶部是一套统一的字头（BravaisListHead）：大字标题（集合名，允许换行、不带底纹）→「N 首」小标签 →
// 一行 38px 圆形图标（排序字段循环 · 升/降序 · 空白 · 回首页，AABA）→ 一条细分割线。原来的面包屑
// （‹ 曲库 › 歌单 › 列表）和那个下拉框都撤了：同一件事说两遍，而且把标题挤成一行省略号。
// 下面是可滚动列表（react-window 虚拟化）和底部的播放 / 入队；底部留出悬浮播放器的高度，最后一行不会被压住。
// 列表 ↔ 墙双向联动：悬停一行，墙上这一项的所有可见副本高亮（is-linked）；单击一行，相机飞到离缝最近的那一份并聚焦它
// （歌曲直接展开聚焦卡）；双击播放；悬停墙上的磁贴，这一行高亮并滚到可见。

export const BRAVAIS_LIST_ROW_HEIGHT = 44;

export type BravaisPanelActions = {
    close: () => void;
    /** 定位到离缝最近的一份并聚焦（歌曲展开聚焦卡）。 */
    locate: (itemKey: string) => void;
    play: (itemKey: string) => void;
    /**
     * 双击专辑 / 艺术家 / 歌单这类「里面还有东西」的行：进它自己那一层集合页。
     * 不给时退回 play——不是所有面板都能打开（比如队列本身）。
     */
    open?: (itemKey: string) => void;
    /** 顶部那颗房子：回首页。宿主不给时这一颗不画。 */
    home?: () => void;
    fold: () => void;
};

/** 排序字段 → 图标。**同一个概念一个字形**（与 tools/check-icon-contract.mjs 的口径一致）。
 *  名称这一档原来用 ArrowDownAZ：字母 A/Z 加一支下箭头，既像「按字母降序」又像「展开」，
 *  而它其实是「切换排序字段」，所以换成没有字母的双向箭头。 */
const SORT_FIELD_ICONS: Record<string, LucideIcon> = {
    fileName: ArrowUpDown,
    releaseYear: CalendarDays,
    fileLastModified: CalendarClock,
    albumTrack: ListOrdered,
};

type RowProps = {
    items: readonly BravaisItem[];
    highlightKey: string | null;
    nowPlayingKey: string | null;
    actions: BravaisPanelActions;
    /** M2-09 刀 B：本地歌单的行内上移/下移（Alt+↑/↓ 同一件事）。 */
    reorder?: BravaisListReorder;
    /** 收藏歌单里的 songId：行上的红心靠它判断点亮（与悬浮播放器那颗同一份数据）。 */
    likedSongIds: ReadonlySet<string>;
    /** 「添加到歌单」那一颗：能不能做、做（layer 的 canSaveItemToPlaylist / onSaveItemToPlaylist）。 */
    saveToPlaylist?: { can: (key: string) => boolean; run: (key: string) => void };
    /** B13 歌单移除模式：行点击改成切换勾选，不定位也不播放。 */
    remove?: BravaisPlaylistRemove;
};

/** 本地歌的 songId 就在播放键里（`local:<songId>`）：列表行只拿得到 playbackKey，没有歌曲对象。 */
const localSongIdOf = (playbackKey: string | undefined): string | null => {
    if (!playbackKey) return null;
    const [kind, mediaId] = playbackKey.split(':');
    return kind === 'local' && mediaId ? mediaId : null;
};

const ListRow = ({ index, style, items, highlightKey, nowPlayingKey, actions, reorder, saveToPlaylist, remove }: RowComponentProps<RowProps>): React.ReactElement | null => {
    const { t } = useTranslation();
    const songRatings = useLocalRatings();
    const item = items[index];
    if (!item) return null;
    const songId = item.kind === 'track' && !item.unavailable ? localSongIdOf(item.playbackKey) : null;
    const rating = songId ? songRatings.get(songId) ?? null : null;
    const liked = rating !== null;
    const canSave = Boolean(songId) && Boolean(saveToPlaylist?.can(item.key));
    const movable = Boolean(reorder?.canReorder);
    const canMoveUp = movable && index > 0;
    const canMoveDown = movable && index < items.length - 1;
    const reorderHint = reorder && !reorder.canReorder ? reorder.unavailableLabel : undefined;
    const classes = [
        'bravais-list-row',
        item.key === highlightKey ? 'is-linked' : '',
        item.key === nowPlayingKey ? 'is-current' : '',
        item.unavailable ? 'is-unavailable' : '',
        item.dimmed ? 'is-dimmed' : '',
        item.selected ? 'is-selected' : '',
        remove?.active ? 'is-remove-mode' : '',
    ].filter(Boolean).join(' ');
    return (
        <div
            style={style}
            className={classes}
            role="option"
            aria-selected={item.key === highlightKey}
            data-bravais-list-row={item.key}
            onMouseEnter={() => setBravaisLinkedKey(item.key)}
            onMouseLeave={() => setBravaisLinkedKey(null)}
            tabIndex={0}
            onClick={() => {
                // B13 歌单移除模式：点一行只切换勾选，不定位、不播放。
                if (remove?.active) {
                    if (remove.selectable(item.key)) remove.toggle(item.key);
                    return;
                }
                actions.locate(item.key);
            }}
            onDoubleClick={() => (
                remove?.active
                    ? undefined
                    : (item.kind === 'track' || !actions.open
                        ? actions.play(item.key)
                        : actions.open(item.key))
            )}
            onKeyDown={event => {
                if (!reorder || !event.altKey) return;
                if (event.key === 'ArrowUp' && canMoveUp) {
                    event.preventDefault();
                    reorder.onMove(item.key, -1);
                } else if (event.key === 'ArrowDown' && canMoveDown) {
                    event.preventDefault();
                    reorder.onMove(item.key, 1);
                }
            }}
        >
            <span className="bravais-list-badge">{item.badge}</span>
            <span className="bravais-list-text">
                <strong>{item.title}</strong>
                {item.lyricsLines?.length ? (
                    <small className="bravais-list-lyric">
                        {item.lyricsLines[0].segments.map((segment, segmentIndex) => (
                            segment.hit
                                ? <mark key={segmentIndex}>{segment.text}</mark>
                                : <span key={segmentIndex}>{segment.text}</span>
                        ))}
                    </small>
                ) : item.subtitle && <small>{item.subtitle}</small>}
            </span>
            {/* 空也画：网格按列排，缺一个孩子后面的列会串位。 */}
            <span className="bravais-list-time">{item.durationLabel}</span>
            {(songId || canSave) ? (
                <span className="bravais-list-actions">
                    {songId ? (
                        <button
                            type="button"
                            className={liked ? 'bravais-list-actions__button is-on' : 'bravais-list-actions__button'}
                            data-bravais-action="like"
                            data-bravais-like-song={songId}
                            aria-pressed={liked}
                            aria-label={t('options.playerControlSlotAction_like')}
                            title={t('options.playerControlSlotAction_like')}
                            onClick={event => {
                                event.stopPropagation();
                                if (event.detail > 0) event.currentTarget.blur();
                                void toggleBravaisFavorite(songId);
                            }}
                        >
                            <RatingHeart rating={rating} aria-hidden />
                        </button>
                    ) : null}
                    {canSave ? (
                        <button
                            type="button"
                            className="bravais-list-actions__button"
                            data-bravais-action="save-to-playlist"
                            aria-label={t('playlist.saveToPlaylist')}
                            title={t('playlist.saveToPlaylist')}
                            onClick={event => {
                                event.stopPropagation();
                                if (event.detail > 0) event.currentTarget.blur();
                                saveToPlaylist?.run(item.key);
                            }}
                        >
                            <Star aria-hidden />
                        </button>
                    ) : null}
                </span>
            ) : <span className="bravais-list-actions" aria-hidden />}
            {reorder ? (
                <span className="bravais-list-move">
                    <button
                        type="button"
                        className="bravais-list-move__button"
                        data-bravais-list-move="up"
                        data-bravais-list-move-key={item.key}
                        disabled={!canMoveUp}
                        title={reorderHint ?? reorder.moveUpLabel}
                        aria-label={reorder.moveUpLabel}
                        onClick={event => {
                            event.stopPropagation();
                            reorder.onMove(item.key, -1);
                        }}
                    >
                        <ArrowUp aria-hidden />
                    </button>
                    <button
                        type="button"
                        className="bravais-list-move__button"
                        data-bravais-list-move="down"
                        data-bravais-list-move-key={item.key}
                        disabled={!canMoveDown}
                        title={reorderHint ?? reorder.moveDownLabel}
                        aria-label={reorder.moveDownLabel}
                        onClick={event => {
                            event.stopPropagation();
                            reorder.onMove(item.key, 1);
                        }}
                    >
                        <ArrowDown aria-hidden />
                    </button>
                </span>
            ) : null}
            {/* B13 歌单移除模式：右上角那颗勾选框（与墙上的 .bravais-tile-check 同一套视觉）。 */}
            {remove?.active && item.kind === 'track' ? (
                <span
                    className={item.selected ? 'bravais-list-check' : 'bravais-list-check is-empty'}
                    data-bravais-list-check={item.selected ? 'on' : 'off'}
                    aria-hidden
                >
                    {item.selected ? <Check /> : null}
                </span>
            ) : null}
        </div>
    );
};

const BravaisListPanel: React.FC<{
    layer: BravaisLayer;
    depth: number;
    actions: BravaisPanelActions;
    /**
     * 换一套顶部：搜索结果页用它（大字是「关键词 + 结果数」，图标行是范围 / 排序 / 视图 / 回首页，
     * 都属于搜索自己那一份状态）。不给就是集合页的默认字头。
     */
    head?: React.ReactNode;
}> = ({ layer, actions, head }) => {
    const { t } = useTranslation();
    const listRef = useListRef(null);
    const { seam, entries } = layer;
    const collection = seam.collection;
    const linkedKey = useBravaisUiStore(state => state.linkedKey);
    const wallHoverKey = useBravaisUiStore(state => state.wallHoverKey);
    const highlightKey = wallHoverKey ?? linkedKey;
    const items = layer.items;
    // 收藏歌单里的歌（红心）；一份快照给整张列表用，不为每行单独查。
    const likedSongIds = useBravaisFavorites();

    // 悬停墙上的磁贴：滚到对应的行（离散事件，不跟指针逐帧）。
    useEffect(() => {
        if (!wallHoverKey) return;
        const index = items.findIndex(item => item.key === wallHoverKey);
        if (index >= 0) listRef.current?.scrollToRow({ index, align: 'smart', behavior: 'smooth' });
    }, [items, listRef, wallHoverKey]);

    // 面板关掉时撤掉联动高亮。
    useEffect(() => () => {
        setBravaisLinkedKey(null);
        useBravaisUiStore.setState({ wallHoverKey: null });
    }, []);

    const rowProps = useMemo<RowProps>(() => ({
        items,
        highlightKey,
        nowPlayingKey: layer.nowPlayingKey,
        actions,
        reorder: entries?.reorder,
        likedSongIds,
        saveToPlaylist: layer.canSaveItemToPlaylist && layer.onSaveItemToPlaylist
            ? { can: layer.canSaveItemToPlaylist, run: layer.onSaveItemToPlaylist }
            : undefined,
        remove: layer.remove,
    }), [actions, entries?.reorder, highlightKey, items, layer.canSaveItemToPlaylist, layer.nowPlayingKey, layer.onSaveItemToPlaylist, layer.remove, likedSongIds]);
    const sort = entries?.sort;

    // 第一组：排序字段循环切换（名称 → 修改日期 → 专辑号 → 名称…）。原来是个 <select>，占了三行之一。
    const cycleSortField = useCallback(() => {
        if (!sort || sort.fields.length === 0) return;
        const current = sort.fields.findIndex(field => field.value === sort.field);
        const next = sort.fields[(current + 1) % sort.fields.length];
        if (next) sort.setField(next.value);
    }, [sort]);

    const sortFieldLabel = sort?.fields.find(field => field.value === sort.field)?.label ?? '';
    const SortFieldIcon = (sort && SORT_FIELD_ICONS[sort.field]) || ArrowUpDown;
    // 歌手页：这颗和海报上那颗是同一个开关（状态在 BravaisArtist），切了列表与墙一起换排法。
    const artistViewLabel = seam.artistView
        ? t(BRAVAIS_ARTIST_VIEW_LABEL[seam.artistView.mode])
        : '';

    return (
        <div className="bravais-seam-panel is-list-head" data-bravais-list={layer.key}>
            {head ?? (
                <BravaisListHead
                    title={<h2 className="bravais-list-head__title" data-bravais-seam-title>{seam.title}</h2>}
                    note={seam.meta ? <span className="bravais-list-head__meta" data-bravais-list-count>{seam.meta}</span> : undefined}
                    tools={(
                        <>
                            {seam.artistView ? (
                                <button
                                    type="button"
                                    className="bravais-list-head__tool"
                                    data-bravais-seam-action="artist-view"
                                    data-bravais-artist-view={seam.artistView.mode}
                                    onClick={seam.artistView.onToggle}
                                    aria-label={artistViewLabel}
                                    data-tip={artistViewLabel}
                                >
                                    {seam.artistView.mode === 'mixed'
                                        ? <LayoutGrid aria-hidden />
                                        : (seam.artistView.mode === 'songs' ? <Music aria-hidden /> : <DiscAlbum aria-hidden />)}
                                </button>
                            ) : null}
                            {sort ? (
                                <>
                                    <button
                                        type="button"
                                        className="bravais-list-head__tool"
                                        data-bravais-list-sort-field={sort.field}
                                        onClick={cycleSortField}
                                        aria-label={sortFieldLabel}
                                        data-tip={sortFieldLabel}
                                    >
                                        <SortFieldIcon aria-hidden />
                                    </button>
                                    <button
                                        type="button"
                                        className="bravais-list-head__tool"
                                        data-bravais-list-sort-direction={sort.direction}
                                        onClick={sort.toggleDirection}
                                        aria-label={sort.directionLabel}
                                        data-tip={sort.directionLabel}
                                    >
                                        {sort.direction === 'asc' ? <ArrowUpNarrowWide aria-hidden /> : <ArrowDownWideNarrow aria-hidden />}
                                    </button>
                                </>
                            ) : null}
                            {actions.home ? (
                                <button
                                    type="button"
                                    className="bravais-list-head__tool is-home"
                                    data-bravais-seam-action="home"
                                    onClick={actions.home}
                                    aria-label={t('libraryBravais.backToHome')}
                                    data-tip={t('libraryBravais.backToHome')}
                                >
                                    <House aria-hidden />
                                </button>
                            ) : null}
                        </>
                    )}
                />
            )}
            <div className="bravais-panel-list" role="listbox" aria-label={entries?.panelTitle}>
                {items.length > 0 ? (
                    <List
                        listRef={listRef}
                        rowCount={items.length}
                        rowHeight={BRAVAIS_LIST_ROW_HEIGHT}
                        rowComponent={ListRow}
                        rowProps={rowProps}
                        overscanCount={6}
                        className="custom-scrollbar"
                        style={{ height: '100%', width: '100%' }}
                    />
                ) : collection?.status && <BravaisSeamStatusLine status={collection.status} />}
            </div>
            {/* M3-09：歌单里认不出来的条目——灰行落在列表与底部动作之间，不参与列表的选中/播放。 */}
            {entries?.unresolved ? <BravaisUnresolvedRows model={entries.unresolved} /> : null}
            <div className="bravais-seam-actions">
                {seam.onPlayScope && (
                    <button type="button" className="bravais-chrome-button is-primary" data-bravais-seam-action="play-scope" onClick={seam.onPlayScope}>
                        <Play aria-hidden />{seam.scopeLabels?.play ?? t('libraryBravais.playAll')}
                    </button>
                )}
                {seam.onEnqueueScope && (
                    <button type="button" className="bravais-chrome-button" data-bravais-seam-action="enqueue-scope" onClick={seam.onEnqueueScope}>
                        <ListPlus aria-hidden />{seam.scopeLabels?.enqueue ?? t('libraryBravais.enqueueAll')}
                    </button>
                )}
            </div>
        </div>
    );
};

export default BravaisListPanel;
