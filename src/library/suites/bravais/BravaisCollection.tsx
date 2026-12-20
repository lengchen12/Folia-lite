import React, { useCallback, useMemo, useRef } from 'react';
import { useIsPresent } from 'framer-motion';
import { useTranslation } from 'react-i18next';
import type { LocalPlaylistUnresolvedEntry, SongResult } from '../../../types';
import type { LibraryActionId, LibraryCollectionSurfaceProps } from '../../core/suite/suite.contract';
import { collectionKey } from '../../core/collection/collectionIdentity';
import { buildCoreSurfaceParams, buildGridSurfaceState, runGridSurfaceAction } from '../../core/collection/collectionSurface';
import { resolveDeclaredMutationActions } from '../../core/suite/librarySuites';
import { resolveTrackAlbumLink, resolveTrackArtistLinks } from '../../core/shared/trackLinks';
import { useCollectionResourceState } from '../../core/collection/resource/useCollectionResourceState';
import { useCollectionView } from '../../core/collection/useCollectionView';
import { applyPlaylistOrderDraft } from './bravaisPlaylistOrder';
import { useBravaisPlaylistOrderStore } from './useBravaisPlaylistOrderStore';
import { useCollectionActions } from '../../core/collection/mutations/useCollectionActions';
import { useCollectionMutationSnapshot } from '../../core/collection/mutations/useCollectionMutations';
import { useLocalTrackSortStore } from '../../core/directory/useLocalTrackSortStore';
import { useGridSurfaceRegistration } from '../../../hooks/useGridSurfaceRegistration';
import type { CollectionArtistResolver } from '../../core/shared/collectionArtistLinks';
import { useNavigationPageKey } from '../../../components/app/playing-song-locator/useNavigationPageKey';
import type { BravaisItem, BravaisLayer, BravaisLayerLocate, BravaisPlaylistRemove, BravaisSeamModel } from './bravaisLayer';
import { usePlaylistRemoveMode } from './usePlaylistRemoveMode';
import { getPlaybackSongKey } from '../../../utils/appPlaybackGuards';
import type { BravaisSeamAlbumArtist, BravaisSeamArtistSongs } from './bravaisSeamModels';
import { pickFallbackCover } from './fallbackCoverPool';
import { useFallbackCovers } from './fallbackCoverStore';
import { ARTIST_SONGS_COLLECTION_TYPE } from '../../core/artist/artistModel';

// M3-09：没有未解析条目时 seam 拿到的总是这一份（渲染之间身份不变）。
const NO_UNRESOLVED_ROWS: readonly LocalPlaylistUnresolvedEntry[] = [];

// 离线版没有在线目录引用（在线集合已无处产生）：保住签名，恒为 undefined。
const resolveCollectionArtistCatalogId: CollectionArtistResolver = () => undefined;
import { collectQueuedKeys, findNowPlayingKey, projectCollectionTracks } from './bravaisProjection';
import { describeBravaisTrack } from './describeBravaisTrack';
import type { BravaisPlaylistScope } from './bravaisFormModel';
import { useBravaisCollectionFilter } from './useBravaisCollectionFilter';
import { useBravaisCollectionForms } from './useBravaisCollectionForms';
import { useBravaisCollectionSeam } from './useBravaisCollectionSeam';
import { useBravaisLayerRegistration } from './useBravaisLayerRegistration';
import { useBravaisPopTo } from './useBravaisPopTo';
import { useBravaisMutationNotice } from './useBravaisMutationNotice';
import { useBravaisPlaybackMarks } from './useBravaisPlaybackMarks';
import { useBravaisSessionFocus } from './useBravaisSessionFocus';
import { projectBravaisSeamAlbum } from './bravaisAlbumModel';
import { assignAlbumCoverArt } from './bravaisAlbumWall';
import { resolveCollectionCountMeta } from './bravaisPlaylistUnresolved';

// src/library/suites/bravais/BravaisCollection.tsx
// 集合 surface（B7：全部 23 个动作）。它不画墙：订阅 core binding，把曲目投影成层描述推进 stage store，再向命令面板注册
// 集合动作（useGridSurfaceRegistration + buildCoreSurfaceParams，按 entry 的声明过滤）。画面上只有一个不可见、铺满的
// 锚点（页面教程的 none 标记与探针要的语义属性）。
// 双模式（设计稿 §4）：没有过滤时层是无限拼贴（全部条目），过滤时退化为有限拼贴（只放匹配项，严格 rank），清空后翻回
// 无限拼贴、起点偏移保留——这两种层只差 mode / items / wall.filterKey，stage 按它们翻牌。缝里的集合块、列表面板、
// 表单态与结果提示的投影在 useBravaisCollectionSeam，过滤在 useBravaisCollectionFilter。

const NO_KEYS: ReadonlySet<string> = new Set();

const BravaisCollection: React.FC<LibraryCollectionSurfaceProps> = ({
    collection,
    resource,
    playback,
    mutations,
    localSongs,
    isInteractive,
    onBack,
    onDone,
    onOpenAlbum,
    onOpenArtist,
    declaredActions,
    onPopTo,
}) => {
    const { t } = useTranslation();
    const isPresent = useIsPresent();
    const isActive = isInteractive && isPresent;
    const sessionKey = collectionKey(collection);
    const popTo = useBravaisPopTo(onPopTo);

    const { snapshot } = useCollectionResourceState(resource);
    const tracks = useMemo(() => snapshot?.tracks ?? [], [snapshot?.tracks]);
    const filter = useBravaisCollectionFilter({ sessionKey, isActive });
    // 与网格、TUI 同一条规则：只有本地文件夹（含「全部歌曲」）按本地排序。
    const supportsLocalTrackSorting = collection.source === 'local' && collection.type === 'folder';
    const sortField = useLocalTrackSortStore(state => state.field);
    const sortDirection = useLocalTrackSortStore(state => state.direction);
    const setSortField = useLocalTrackSortStore(state => state.setField);
    const setSortDirection = useLocalTrackSortStore(state => state.setDirection);
    const localSongsById = useMemo(() => new Map(localSongs?.map(song => [song.id, song])), [localSongs]);
    const localSort = useMemo(() => (
        supportsLocalTrackSorting ? { songsById: localSongsById, field: sortField, direction: sortDirection } : null
    ), [localSongsById, sortDirection, sortField, supportsLocalTrackSorting]);
    const view = useCollectionView({ tracks, committedQuery: filter.committedQuery, localSort });
    const mutationSnapshot = useCollectionMutationSnapshot(mutations);
    const actions = useCollectionActions({
        resource, snapshot, view, port: playback, collectionType: collection.type,
    });

    // 命令面板：与网格、TUI 同一个构建函数，按 entry 的声明过滤；bravais 没有网格的三个局部动作（见 entry）。
    const surfaceParams = buildCoreSurfaceParams({
        declaredActions,
        supportsLocalTrackSorting,
        canReloadOnlineCollection: actions.capabilities.reload.enabled,
        filteredTrackCount: view.contextTracks.length,
        isFilterActive: view.isFilterActive,
        sortField,
        sortDirection,
        playFiltered: actions.playScope,
        enqueueFiltered: actions.enqueueScope,
        setSortField,
        setSortDirection,
        reloadOnlineCollection: actions.reload,
        mutationSnapshot,
        mutations,
    });
    useGridSurfaceRegistration({
        isInteractive: isActive,
        getState: () => buildGridSurfaceState(surfaceParams),
        run: action => runGridSurfaceAction(action, surfaceParams),
    });

    // 入口：suite 声明了、控制器也说这个集合支持（声明 ∩ 能力）。
    const offered = useMemo(
        () => new Set<LibraryActionId>(mutations ? resolveDeclaredMutationActions(declaredActions, mutationSnapshot.capabilities) : []),
        [declaredActions, mutationSnapshot.capabilities, mutations],
    );
    const offers = useCallback((action: LibraryActionId) => offered.has(action), [offered]);
    const declares = useCallback((action: LibraryActionId) => declaredActions.actions.includes(action), [declaredActions]);

    const focus = useBravaisSessionFocus(sessionKey);
    const { playbackKey, queuedPlaybackKeys } = useBravaisPlaybackMarks();
    const unknownArtist = t('player.unknownArtist');
    // 专辑页：曲目封面的画法（整面墙拼成封面，或带单曲封面时切成碎片，bravaisAlbumWall）；只在专辑海报在场时画出来。
    // 墙上没封面的歌用集合描述的 automaticCoverUrl：本地专辑是专辑借给它们的那张（设了自定义专辑封面就是它，
    // 与播放器、列表行一致，#1507）；自带封面的歌照旧画自己的。
    const wallCoverUrl = collection.source === 'local' && collection.automaticCoverUrl !== undefined
        ? collection.automaticCoverUrl
        : collection.coverUrl;
    // 虚拟专辑（历史看板的 TOP10/30/100 与最近收听）：库里的专辑记录不存在，曲目各自带着封面，
    // 所以既不套用「专辑封面」也不把单曲封面统一成一张——拼贴封面就是靠这个保持下来的。
    const isVirtualAlbum = collection.type === 'album' && collection.source === 'local' && Boolean(collection.isVirtual);
    const albumCoverUrl = collection.type === 'album' && !isVirtualAlbum
        ? snapshot?.detail?.coverUrl || wallCoverUrl || undefined
        : undefined;
    // 缝顶部那块封面：专辑沿用海报那张；歌单与文件夹用「自定义 > 自动」，都没有时借一张同 key 稳定的真封面
    // （空歌单也有东西可看，不再是一片空墙）。一张都借不到才交给组件画程序化封面。
    const fallbackCovers = useFallbackCovers();
    const seamCoverUrl = collection.type === 'album'
        ? (isVirtualAlbum ? wallCoverUrl || undefined : albumCoverUrl)
        : wallCoverUrl || pickFallbackCover(fallbackCovers, `collection:${collection.id}`);
    const isAlbum = collection.type === 'album';
    const isLocalAlbum = isAlbum && collection.source === 'local';
    const allItems = useMemo(() => {
        const listenCountLabel = (count: number) => t('listeningRank.listenCount', { count });
        const projected = projectCollectionTracks(view.displayTracks, view.entryKeyAt, describeBravaisTrack, unknownArtist, listenCountLabel);
        return isAlbum && !isVirtualAlbum
            ? assignAlbumCoverArt(projected, albumCoverUrl, { lendsToCoverless: isLocalAlbum })
            : projected;
    }, [albumCoverUrl, isAlbum, isLocalAlbum, isVirtualAlbum, t, unknownArtist, view.displayTracks, view.entryKeyAt]);
    // 过滤时只放匹配项（序号徽标保留它在整张列表里的位置）。
    const items = useMemo<readonly BravaisItem[]>(() => {
        if (!view.matchIndexes) return allItems;
        const byKey = new Map(allItems.map(item => [item.key, item]));
        return view.matchIndexes
            .map(index => byKey.get(view.entryKeyAt(index) ?? ''))
            .filter((item): item is BravaisItem => Boolean(item));
    }, [allItems, view]);
    // M2-09 刀 B：歌单条目刚被上下移时，先按草稿排序画出来（落盘期间墙和列表一起动）。
    const playlistId = collection.source === 'local' && collection.type === 'playlist' ? collection.playlistId : undefined;
    // M3-09：歌单里认不出来的条目。收藏视图（isVirtual）永远没有；这里读描述上宿主带下来的那份。
    // 没有时用同一份空数组（每次渲染造新的会让 seam 的 entries 白换身份）。
    const unresolvedRows = collection.source === 'local' && collection.type === 'playlist' && !collection.isVirtual
        ? collection.unresolved ?? NO_UNRESOLVED_ROWS
        : NO_UNRESOLVED_ROWS;
    // 被隐藏的成员：不出行，只在 meta 尾巴上说一句「另有 N 首已隐藏」。
    const hiddenTrackCount = collection.source === 'local' && collection.type === 'playlist' && !collection.isVirtual
        ? collection.hiddenTrackCount ?? 0
        : 0;
    const orderDraft = useBravaisPlaylistOrderStore(state => (playlistId ? state.orders[playlistId] : undefined));
    const trackByKey = useMemo(() => {
        const map = new Map<string, SongResult>();
        view.displayTracks.forEach((track, index) => {
            const key = view.entryKeyAt(index);
            if (key) map.set(key, track);
        });
        return map;
    }, [view]);
    const orderedItems = useMemo(
        () => applyPlaylistOrderDraft(allItems, orderDraft, key => trackByKey.get(key)),
        [allItems, orderDraft, trackByKey],
    );
    const nowPlayingKey = useMemo(() => findNowPlayingKey(orderedItems, playbackKey), [orderedItems, playbackKey]);
    const queuedKeys = useMemo(
        () => (queuedPlaybackKeys.size ? collectQueuedKeys(orderedItems, queuedPlaybackKeys) : NO_KEYS),
        [orderedItems, queuedPlaybackKeys],
    );

    // B13 歌单的批量移除：条目 key → songId（只有歌曲条目有；认法与播放键同一条）。
    const songIdOfKey = useCallback((itemKey: string) => {
        const track = trackByKey.get(itemKey);
        if (!track) return null;
        const playbackKey = getPlaybackSongKey(track);
        const separator = playbackKey.indexOf(':');
        return separator >= 0 ? playbackKey.slice(separator + 1) : null;
    }, [trackByKey]);
    const removeMode = usePlaylistRemoveMode({
        sessionKey,
        playlistId: playlistId ?? null,
        isActive,
        songIdOf: songIdOfKey,
    });
    const {
        active: removeActive,
        selected: removeSelected,
        selectedCount: removeSelectedCount,
        selectable: removeSelectable,
        toggle: removeToggle,
        toggleMode: removeToggleMode,
        remove: removeRun,
        available: removeAvailable,
    } = removeMode;
    // 层里的条目带上勾选态：选中 = 实心勾，没选中 = 空心勾选框 + 灰显（与首页批量模式同一套视觉）。
    const layerItems = useMemo<readonly BravaisItem[]>(() => {
        if (!removeActive) return orderedItems;
        return orderedItems.map(item => (
            item.kind === 'track' && removeSelectable(item.key)
                ? { ...item, removable: true, selected: removeSelected.has(item.key), dimmed: !removeSelected.has(item.key) }
                : item
        ));
    }, [orderedItems, removeActive, removeSelectable, removeSelected]);
    const layerRemove = useMemo<BravaisPlaylistRemove | undefined>(() => (
        playlistId && removeAvailable
            ? { active: removeActive, selected: removeSelected, selectable: removeSelectable, toggle: removeToggle }
            : undefined
    ), [playlistId, removeActive, removeAvailable, removeSelectable, removeSelected, removeToggle]);
    const seamRemove = useMemo(() => (
        playlistId && removeAvailable
            ? {
                active: removeActive,
                selectedCount: removeSelectedCount,
                onToggle: removeToggleMode,
                onRemove: () => { void removeRun(); },
            }
            : undefined
    ), [playlistId, removeActive, removeAvailable, removeRun, removeSelectedCount, removeToggleMode]);

    // 表单态与结果提示。
    const displayTitle = mutationSnapshot.renamedTo ?? collection.name;
    const notice = useBravaisMutationNotice();
    const latest = useRef({ trackByKey, actions, view, onOpenAlbum, onOpenArtist, onBack, onDone, declaredActions, focus, filter });
    latest.current = { trackByKey, actions, view, onOpenAlbum, onOpenArtist, onBack, onDone, declaredActions, focus, filter };
    const tracksFor = useCallback((scope: BravaisPlaylistScope): SongResult[] => {
        if (scope.kind === 'collection') return latest.current.view.playableTracks;
        const track = latest.current.trackByKey.get(scope.entryKey);
        return track ? [track] : [];
    }, []);
    const onBackStable = useCallback(() => latest.current.onBack(), []);
    const forms = useBravaisCollectionForms({
        mutations,
        displayTitle,
        tracksFor,
        onBack: onBackStable,
        run: notice.run,
        describe: notice.describe,
    });
    const { seamCollection, filter: seamFilter, wall, entries, matchLabel } = useBravaisCollectionSeam({
        collection,
        mutations,
        snapshot,
        mutationSnapshot,
        view,
        actions,
        offers,
        declares,
        displayTitle,
        itemCount: allItems.length,
        matchCount: items.length,
        query: filter.query,
        coverUrl: seamCoverUrl,
        committedQuery: filter.committedQuery,
        setQuery: filter.setQuery,
        sort: {
            supported: supportsLocalTrackSorting,
            field: sortField,
            direction: sortDirection,
            setField: setSortField,
            setDirection: setSortDirection,
        },
        trackByKey,
        unresolvedEntries: unresolvedRows,
        forms,
        notice,
        remove: seamRemove,
    });

    // 回调身份稳定：执行时读最新的映射、动作与导航（层描述因此只在数据变化时换身份）。
    const callbacks = useMemo(() => {
        const trackOf = (key: string) => latest.current.trackByKey.get(key);
        const declared = (action: LibraryActionId) => latest.current.declaredActions.actions.includes(action);
        const albumLink = (key: string) => {
            const track = trackOf(key);
            return track && declared('open-album') ? resolveTrackAlbumLink(track) : null;
        };
        const artistLink = (key: string, index: number) => {
            const track = trackOf(key);
            if (!track || !declared('open-artist')) return null;
            const link = resolveTrackArtistLinks(track)[index];
            return link && link.targetId !== undefined ? link : null;
        };
        return {
            onPlayItem: (key: string) => {
                const track = trackOf(key);
                if (!track || !declared('play')) return;
                latest.current.focus.persistFocus(key);
                latest.current.actions.playTrack(track);
            },
            onEnqueueItem: (key: string) => {
                const track = trackOf(key);
                if (track && declared('enqueue')) latest.current.actions.enqueueTrack(track);
            },
            canSaveItemToPlaylist: (key: string) => {
                const track = trackOf(key);
                return Boolean(track) && declared('save-to-playlist') && latest.current.actions.canSaveTrackToPlaylist(track!);
            },
            onSaveItemToPlaylist: (key: string) => {
                const track = trackOf(key);
                if (track && declared('save-to-playlist')) latest.current.actions.saveTrackToPlaylist(track);
            },
            canOpenAlbum: (key: string) => Boolean(albumLink(key)),
            onOpenAlbum: (key: string) => {
                const track = trackOf(key);
                const link = albumLink(key);
                if (!track || !link) return;
                latest.current.focus.persistFocus(key);
                latest.current.onOpenAlbum(link.targetId, { ...link.album }, track);
            },
            canOpenArtist: (key: string, index: number) => Boolean(artistLink(key, index)),
            onOpenArtist: (key: string, index: number) => {
                const track = trackOf(key);
                const link = artistLink(key, index);
                if (!track || !link || link.targetId === undefined) return;
                latest.current.focus.persistFocus(key);
                latest.current.onOpenArtist(link.targetId, { ...link.artist }, track);
            },
            onFocusEntry: (key: string | null) => latest.current.focus.noteFocus(key),
            onBack: () => latest.current.onBack(),
            onDone: () => latest.current.onDone(),
            onPlayScope: () => latest.current.actions.playScope(),
            onEnqueueScope: () => latest.current.actions.enqueueScope(),
            clearFilter: () => latest.current.filter.setQuery(''),
        };
    }, []);

    // 「定位正在播放」：与网格的集合页同一个页键（导航栈栈顶的那一份），列表全不全的读法也与网格相同（GridView）。
    const navigationPageKey = useNavigationPageKey();
    const locatePageKey = navigationPageKey ?? sessionKey;
    const isFiltered = Boolean(filter.query || filter.committedQuery);
    const cardsStillArriving = snapshot
        ? snapshot.status === 'idle' || snapshot.status === 'loading' || snapshot.sync.status === 'syncing'
        : false;
    const hasReadFailed = Boolean(snapshot?.error || snapshot?.sync.status === 'interrupted');
    const locate = useMemo<BravaisLayerLocate>(() => ({
        pageKey: locatePageKey,
        isFiltered,
        cardsStillArriving,
        hasReadFailed,
        clearFilter: callbacks.clearFilter,
    }), [callbacks, cardsStillArriving, hasReadFailed, isFiltered, locatePageKey]);

    const scopeEnabled = actions.capabilities.scope.enabled;
    const declaresScope = declaredActions.actions.includes('play-scope');
    const declaresEnqueueScope = declaredActions.actions.includes('enqueue-scope');
    // 专辑页的海报信息（左边的凝彩海报）：只有专辑类型的集合有，详情盖在集合描述上。
    const totalTracks = snapshot?.detail?.trackCount ?? collection.trackCount ?? allItems.length;
    // 专辑歌手可以点开歌手页（#1058）：能打开的（core/shared/collectionArtistLinks）交给宿主的 onOpenArtist（不带曲目，按这张专辑的来源打开）。
    const declaresOpenArtist = declaredActions.actions.includes('open-artist');
    const seamAlbum = useMemo(() => {
        const album = projectBravaisSeamAlbum({
            collection,
            detail: snapshot?.detail,
            trackCount: totalTracks,
            labels: { kind: t('libraryBravais.kind.album'), trackCount: count => t('libraryBravais.trackCount', { count }) },
            resolveOnlineArtist: resolveCollectionArtistCatalogId,
        });
        if (!album || !declaresOpenArtist || !album.artists.some(artist => artist.targetId !== undefined)) return album;
        return {
            ...album,
            onOpenArtist: ({ name, targetId, catalogRef }: BravaisSeamAlbumArtist) => {
                if (targetId === undefined) return;
                latest.current.onOpenArtist(targetId, { name, ...(catalogRef ? { catalogRef } : {}) });
            },
        };
    }, [collection, declaresOpenArtist, snapshot?.detail, t, totalTracks]);
    // 歌手的「全部歌曲」（#918）：完整等级画成歌手海报的变体（大字是歌手名，热门三首换成歌曲总数）。
    const seamArtistSongs = useMemo<BravaisSeamArtistSongs | undefined>(() => (
        collection.type === ARTIST_SONGS_COLLECTION_TYPE
            ? { name: collection.artists?.[0]?.name || displayTitle, coverUrl: collection.coverUrl, trackCount: totalTracks }
            : undefined
    ), [collection.artists, collection.coverUrl, collection.type, displayTitle, totalTracks]);
    // 过滤中「播放全部」「加入队列」只处理筛出的那些，按钮照网格写出条数。
    const scopeCount = view.contextTracks.length;
    const scopeLabels = useMemo(() => (view.isFilterActive ? {
        play: t('playlist.playFilteredTracks', { count: scopeCount }),
        enqueue: t('libraryBravais.enqueueFiltered', { count: scopeCount }),
    } : undefined), [scopeCount, t, view.isFilterActive]);
    const seam = useMemo<BravaisSeamModel>(() => {
        const countMeta = resolveCollectionCountMeta({
            isFilterActive: view.isFilterActive,
            matchLabel,
            trackCount: allItems.length,
            unresolvedCount: unresolvedRows.length,
        });
        return {
            title: displayTitle,
            crumb: displayTitle,
            // 过滤中显示「匹配 / 总数」（书脊上也是它）。
            // M3-09：一首都没解析出来、只剩未找到条目时，说「N 条未找到」而不是「0 首」。
            meta: hiddenTrackCount > 0
                ? `${countMeta.kind === 'match'
                    ? countMeta.label
                    : (countMeta.kind === 'unresolved'
                        ? t('localMusic.playlistUnresolvedCount', { count: countMeta.count })
                        : t('libraryBravais.trackCount', { count: countMeta.count }))} · ${t('libraryBravais.hiddenMembers', { count: hiddenTrackCount })}`
                : (countMeta.kind === 'match'
                    ? countMeta.label
                    : (countMeta.kind === 'unresolved'
                        ? t('localMusic.playlistUnresolvedCount', { count: countMeta.count })
                        : t('libraryBravais.trackCount', { count: countMeta.count }))),
            onPlayScope: declaresScope && scopeEnabled ? callbacks.onPlayScope : undefined,
            onEnqueueScope: declaresEnqueueScope && scopeEnabled ? callbacks.onEnqueueScope : undefined,
            scopeLabels,
            filter: seamFilter,
            collection: seamCollection,
            album: seamAlbum,
            artistSongs: seamArtistSongs,
        };
    }, [seamAlbum, seamArtistSongs, allItems.length, callbacks, declaresEnqueueScope, declaresScope, displayTitle, matchLabel, scopeEnabled, scopeLabels, seamCollection, seamFilter, t, unresolvedRows.length, view.isFilterActive, hiddenTrackCount]);

    const layer = useMemo<BravaisLayer>(() => ({
        key: sessionKey,
        sessionKey,
        surface: 'collection',
        mode: view.isFilterActive ? 'finite' : 'infinite',
        items: layerItems,
        seam,
        isInteractive: isActive,
        focusedEntryKey: focus.initialKey,
        nowPlayingKey,
        queuedKeys,
        remove: layerRemove,
        onPlayItem: callbacks.onPlayItem,
        onEnqueueItem: callbacks.onEnqueueItem,
        canSaveItemToPlaylist: callbacks.canSaveItemToPlaylist,
        onSaveItemToPlaylist: callbacks.onSaveItemToPlaylist,
        canOpenAlbum: callbacks.canOpenAlbum,
        onOpenAlbum: callbacks.onOpenAlbum,
        canOpenArtist: callbacks.canOpenArtist,
        onOpenArtist: callbacks.onOpenArtist,
        onFocusEntry: callbacks.onFocusEntry,
        onBack: callbacks.onBack,
        onDone: callbacks.onDone,
        onPopTo: popTo,
        wall,
        entries,
        locate,
    }), [callbacks, entries, focus.initialKey, isActive, layerItems, layerRemove, locate, popTo, nowPlayingKey, queuedKeys, seam, sessionKey, view.isFilterActive, wall]);
    useBravaisLayerRegistration('top', layer, isPresent);

    // 不可见的锚点：铺满但不接指针，画面全在 stage 里。Ponder 的页面标记（bravais-wall）要有尺寸才参与解析。
    return (
        <div
            data-library-renderer="bravais"
            data-library-surface="collection"
            data-ponder-page-scope="bravais-wall"
            data-bravais-layer={sessionKey}
            data-bravais-mode={view.isFilterActive ? 'finite' : 'infinite'}
            aria-hidden
            className="pointer-events-none fixed inset-0"
        />
    );
};

export default BravaisCollection;
