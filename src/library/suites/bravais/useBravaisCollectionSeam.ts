import { useMemo, useRef } from 'react';
import { useTranslation } from 'react-i18next';
import { HISTORY_BOARD_ID } from '../../../types/localHistory';
import type { SongResult, UnifiedSong, LocalPlaylistUnresolvedEntry } from '../../../types';
import type { LibraryActionId, LibraryCollectionSurfaceProps } from '../../core/suite/suite.contract';
import type { CollectionMutationController, CollectionMutationSnapshot, LibraryMutationResult } from '../../core/collection/mutations/mutations.contract';
import type { CollectionResourceSnapshot } from '../../core/shared/resource.contract';
import { resolveCollectionSyncCounts } from '../../core/collection/collectionProgress';
import { resolveCollectionDescription } from '../../core/collection/collectionDescription';
import { describeDailyStyle, sameDailyStyle } from '../../core/collection/dailyStyle';
import type { CollectionActions } from '../../core/collection/mutations/useCollectionActions';
import type { CollectionView } from '../../core/collection/useCollectionView';
import type { LocalSongFolderSortDirection, LocalSongFolderSortField } from '../../../utils/localSongSorting';
import type { DailyStyleSelection } from '../../../types/onlineMusic';
import { projectCollectionStatus, resolveWallPeriodCount } from './bravaisCollectionStatus';
import { moveEntryByDelta, songIdOf } from './bravaisPlaylistOrder';
import { useBravaisPlaylistOrderStore } from './useBravaisPlaylistOrderStore';
import { describeUnresolvedEntry } from './bravaisPlaylistUnresolved';
import { reorderLocalPlaylistSongs } from '../../../services/localPlaylistService';
import { setStatusMessage } from '../../../stores/useStatusMessageStore';
import type { BravaisLayerEntries, BravaisLayerWall, BravaisSeamCollection, BravaisSeamFilter, BravaisSeamMenuItem, BravaisSeamReload } from './bravaisSeamModels';
import type { useBravaisCollectionForms } from './useBravaisCollectionForms';
import type { useBravaisMutationNotice } from './useBravaisMutationNotice';

// src/library/suites/bravais/useBravaisCollectionSeam.ts
// 集合层在缝与墙上的投影（设计稿 §10.2 / §10.6）：缝里标题下的描述、收藏星标、补页进度 / 续传、状态行、过滤输入位、每日推荐的日期步进、
// 「⋯ 更多」与表单态；墙的内容规则（补页期间的循环周期、有限拼贴的规划条目数、过滤身份、首屏呼吸）；列表面板的排序
// 与聚焦卡「⋯」的条目动作。入口只在「suite 声明 ∩ 控制器能力」时出现（与 TUI、网格同一条规则）。
// 回调一律经 latest ref 读最新的视图、动作与控制器，层描述只在显示的东西变了时换身份。

type Forms = ReturnType<typeof useBravaisCollectionForms>;
type Notice = ReturnType<typeof useBravaisMutationNotice>;

export type BravaisCollectionSeamInput = {
    collection: LibraryCollectionSurfaceProps['collection'];
    mutations: LibraryCollectionSurfaceProps['mutations'];
    snapshot: CollectionResourceSnapshot | null;
    mutationSnapshot: CollectionMutationSnapshot;
    view: CollectionView;
    actions: CollectionActions;
    /** 「声明 ∩ 能力」的变更动作，与只看声明的动作。 */
    offers: (action: LibraryActionId) => boolean;
    declares: (action: LibraryActionId) => boolean;
    displayTitle: string;
    itemCount: number;
    matchCount: number;
    query: string;
    /** 集合页顶部要画的封面（自定义 > 自动 > 借来的）；都没有就不给，组件画程序化封面。 */
    coverUrl?: string;
    /** 墙与范围实际用的过滤词（防抖、组词按住之后）。 */
    committedQuery: string;
    setQuery: (query: string) => void;
    sort: {
        supported: boolean;
        field: LocalSongFolderSortField;
        direction: LocalSongFolderSortDirection;
        setField: (field: LocalSongFolderSortField) => void;
        setDirection: (direction: LocalSongFolderSortDirection) => void;
    };
    trackByKey: ReadonlyMap<string, SongResult>;
    /** 歌单里认不出来的条目（M3-09）：列表末尾的灰行；收藏视图永远给空数组。 */
    unresolvedEntries: readonly LocalPlaylistUnresolvedEntry[];
    forms: Forms;
    notice: Notice;
    /** B13 歌单的批量移除：选中数与两个动作（文案在这里补，缝只拿成品）。 */
    remove?: {
        active: boolean;
        selectedCount: number;
        onToggle: () => void;
        onRemove: () => void;
    };
};

const isLocalSong = (track: SongResult | undefined) => Boolean((track as UnifiedSong | undefined)?.localRef?.songId);

export const useBravaisCollectionSeam = (input: BravaisCollectionSeamInput) => {
    const { t } = useTranslation();
    const latest = useRef(input);
    latest.current = input;
    const { collection, snapshot, mutationSnapshot: mutation, view, actions, offers, declares, forms, notice } = input;
    const branches = mutation.branches;
    const isDaily = branches.isDailyRecommendationsCollection;
    const isLocalFolder = branches.isLocalFolderCollection;
    // 曲库里没有上一级的页面：文件夹、歌单（含「喜欢」）、虚拟的「全部歌曲」。它们走同一条信息条范式
    // （顶上只留 home、没有面包屑与「过滤当前页」），路径型的文件夹另外还要按最后一段取标题。
    // 历史看板是「用现有统计临时拼出来的集合」：它的海报不是封面，而是五块阅读区（BoardPoster），
    // 所以要在缝上带一个标记，让 stage 与 poster 分支认出它来。
    const isHistoryBoard = collection.source === 'local' && collection.id === HISTORY_BOARD_ID;
    const isRootLevel = isLocalFolder
        || branches.isLocalAllSongsCollection
        || branches.isLocalPlaylistCollection
        || branches.isLocalFavoritePlaylist;
    const pending = mutation.sourceActionPending;
    const isLoading = !snapshot || snapshot.status === 'idle' || snapshot.status === 'loading';
    const totalCount = snapshot?.detail?.trackCount ?? collection.trackCount;
    const sync = snapshot?.sync ?? { status: 'none' as const };

    // 状态行与补页进度（错误与空分开；中断时整行是「续传」）。
    const counts = resolveCollectionSyncCounts(snapshot?.tracks.length ?? 0, totalCount);
    const projection = projectCollectionStatus(
        {
            status: snapshot?.status ?? null,
            error: snapshot?.error ?? null,
            sync,
            loadedCount: snapshot?.tracks.length ?? 0,
            totalCount,
            itemCount: input.itemCount,
            matchCount: input.matchCount,
            isFilterActive: view.isFilterActive,
        },
        {
            loading: t('playlist.loading'),
            notPublic: t('playlist.loadNotPublic'),
            loadFailed: message => t('playlist.loadFailed', { error: message }),
            empty: t('home.loadingLibrary'),
            noMatch: t('home.gridSearchNoResults'),
            retry: t('ui.retry'),
            clearFilter: t('libraryBravaisCollection.clearFilter'),
            syncProgress: value => (value ? t('playlist.syncProgress', value) : t('playlist.loading')),
            syncInterrupted: value => `${value ? t('playlist.syncInterruptedProgress', value) : t('playlist.syncInterrupted')} · ${t('ui.retry')}`,
            syncFailedHint: message => t('playlist.syncFailedHint', { error: message }),
        },
        {
            reload: actions.capabilities.reload.supported && declares('reload') ? () => latest.current.actions.reload() : undefined,
            clearFilter: () => latest.current.setQuery(''),
            resumeSync: () => latest.current.actions.resumeSync(),
        },
        counts,
    );
    const status = projection.status;
    const syncLine = projection.sync && (projection.sync.onResume && !declares('resume-sync') ? { ...projection.sync, onResume: undefined } : projection.sync);

    // 重新拉取：画在元数据行（「N 首」）上，不进「⋯ 更多」。
    const reloadCapability = actions.capabilities.reload;
    const reload = useMemo<BravaisSeamReload | undefined>(() => (declares('reload') && reloadCapability.supported ? {
        label: t('playlist.reload'),
        disabled: !reloadCapability.enabled,
        pending: reloadCapability.pending,
        run: () => latest.current.actions.reload(),
    } : undefined), [declares, reloadCapability, t]);

    // 「⋯ 更多」：低频的集合动作（改名、加入歌单、重扫、整理、导出、实体信息、设置封面、删除）。
    const menu = useMemo<BravaisSeamMenuItem[]>(() => {
        const items: BravaisSeamMenuItem[] = [];
        const runMutation = (action: (controller: CollectionMutationController) => Promise<LibraryMutationResult>) => () => {
            const controller = latest.current.mutations;
            if (controller) void latest.current.notice.run(() => action(controller));
        };
        if (offers('rename')) items.push({ id: 'rename', label: t('libraryBravaisCollection.rename'), disabled: pending, run: forms.openRename });
        if (offers('add-to-playlist')) {
            items.push({
                id: 'add-to-playlist',
                label: t('localMusic.addToPlaylist'),
                disabled: pending || view.playableTracks.length === 0,
                run: () => latest.current.forms.openPick({ kind: 'collection' }),
            });
        }
        if (offers('resync-folder')) items.push({ id: 'resync-folder', label: t('localMusic.reimport'), disabled: pending, run: runMutation(c => c.resyncFolder()) });
        if (offers('resync-all-folders')) items.push({ id: 'resync-all-folders', label: t('localMusic.reimport'), disabled: pending, run: runMutation(c => c.resyncAllFolders()) });
        if (offers('organize-song-info')) items.push({ id: 'organize-song-info', label: t('localMusic.organizeSongInfo'), run: runMutation(c => c.organizeSongInfo()) });
        if (offers('export-playlist')) items.push({ id: 'export-playlist', label: t('localMusic.exportPlaylist'), disabled: pending, run: runMutation(c => c.exportPlaylist()) });
        if (offers('export-playlist-xspf')) items.push({ id: 'export-playlist-xspf', label: t('localMusic.exportPlaylistXspf'), disabled: pending, run: runMutation(c => c.exportPlaylistXspf()) });
        if (offers('edit-entity')) {
            items.push({
                id: 'edit-entity',
                label: t('localMusic.entityInfo', { kind: collection.type === 'album' ? t('localMusic.albumLabel') : t('localMusic.artistLabel') }),
                run: runMutation(c => c.editEntity()),
            });
        }
        if (offers('set-cover')) items.push({ id: 'set-cover', label: t('localCollectionCover.menuLabel'), run: runMutation(c => c.setCover()) });
        if (offers('delete-collection')) {
            items.push({
                id: 'delete-collection',
                label: isLocalFolder ? t('localMusic.delete') : t('localMusic.deletePlaylist'),
                danger: true,
                disabled: pending,
                run: forms.openDelete,
            });
        }
        return items;
    }, [collection.type, forms.openDelete, forms.openRename, isLocalFolder, offers, pending, t, view.playableTracks.length]);

    // 每日推荐的日期步进：‹ 更早 · 日期 · 更近 ›，今天还能「刷新今天」。换日期就是换内容：整面翻牌，不换层。
    // 平台有风格推荐（#938）时上面多一行「默认推荐 / 风格推荐」；看风格推荐时步进换成选中的风格，点它翻出风格选择。
    // 平台声明了每日推荐的偏好入口时，那个位置是「偏好设置」（两样都有就都在）。
    const dailyStyleLabel = describeDailyStyle(mutation.dailyStyleGroups, mutation.dailyStyleSelection);
    const daily = useMemo<BravaisSeamCollection['daily']>(() => {
        if (!offers('daily-date')) return undefined;
        const dates = ['', ...mutation.dailyHistoryDates];
        const index = Math.max(0, dates.indexOf(mutation.dailyDate));
        const run = (action: (controller: CollectionMutationController) => Promise<LibraryMutationResult>) => () => {
            const controller = latest.current.mutations;
            if (controller) void latest.current.notice.run(() => action(controller));
        };
        const setDate = (date: string, afresh = false) => run(controller => controller.setDailyDate(date, { afresh }));
        const styleShown = mutation.dailyStyleShown;
        return {
            label: mutation.dailyDate || t('home.todayRecommendations'),
            ariaLabel: t('home.recommendationDate'),
            disabled: isLoading,
            onPrevious: !styleShown && index + 1 < dates.length ? setDate(dates[index + 1]) : undefined,
            onNext: !styleShown && index > 0 ? setDate(dates[index - 1]) : undefined,
            refreshLabel: t('home.refreshRecommendations'),
            onRefresh: mutation.dailyDate || styleShown ? undefined : setDate('', true),
            modes: mutation.dailyStyleAvailable ? {
                ariaLabel: t('home.dailyRecommendationMode'),
                items: [
                    { id: 'default', label: t('home.dailyDefaultRecommendations'), active: !styleShown, run: setDate('') },
                    { id: 'style', label: t('home.dailyStyleRecommendations'), active: styleShown, run: run(controller => controller.showDailyStyle()) },
                ],
            } : undefined,
            style: styleShown ? {
                label: dailyStyleLabel || t('home.dailyStylePick'),
                title: t('home.dailyStylePickerTitle'),
                onOpen: () => latest.current.forms.openDailyStyle(),
            } : undefined,
        };
    }, [dailyStyleLabel, isLoading, mutation.dailyDate, mutation.dailyHistoryDates, mutation.dailyStyleAvailable, mutation.dailyStyleShown, offers, t]);

    const subscribe = useMemo<BravaisSeamCollection['subscribe']>(() => {
        if (!offers('subscribe')) return undefined;
        const isAlbum = branches.isOnlineAlbum;
        const subscribed = Boolean(mutation.subscribed);
        return {
            subscribed,
            pending: mutation.subscribing,
            title: subscribed
                ? t(isAlbum ? 'options.unsubscribeAlbum' : 'options.unsubscribePlaylist')
                : t(isAlbum ? 'options.subscribeAlbum' : 'options.subscribePlaylist'),
            onToggle: () => {
                const controller = latest.current.mutations;
                if (controller) void latest.current.notice.run(() => controller.toggleSubscribe());
            },
        };
    }, [branches.isOnlineAlbum, mutation.subscribed, mutation.subscribing, offers, t]);

    const matchLabel = t('libraryBravaisCollection.matchCount', { matches: input.matchCount, total: input.itemCount });
    // 缝里的过滤输入位（「过滤当前页」）：读写的就是浏览会话的 query。
    const filter = useMemo<BravaisSeamFilter | undefined>(() => (declares('filter') ? {
        query: input.query,
        placeholder: t('libraryBravais.filterPlaceholder'),
        matchLabel,
        clearLabel: t('libraryBravaisCollection.clearFilter'),
        setQuery: (query: string) => latest.current.setQuery(query),
    } : undefined), [declares, input.query, matchLabel, t]);

    // 表单态（改名、删除确认、加入歌单选择 / 新建）。
    const formState = forms.state;
    const playlists = mutation.availablePlaylists;
    const { dailyStyleGroups, dailyStyleGroupsFailed, dailyStyleSelection } = mutation;
    const dailyPending = mutation.capabilities.dailyDate.pending;
    const form = useMemo<BravaisSeamCollection['form']>(() => {
        if (!formState) return null;
        const cancel = t('libraryBravaisCollection.cancel');
        const base = { state: formState, pending, onSubmit: (value: string) => void forms.submit(value), onCancel: forms.cancel };
        if (formState.kind === 'rename') {
            return { ...base, labels: { title: t('libraryBravaisCollection.renameTitle'), submit: t('libraryBravaisCollection.save'), cancel, placeholder: t('libraryBravaisCollection.rename') } };
        }
        if (formState.kind === 'pick-daily-style') {
            return {
                ...base,
                pending: pending || dailyPending,
                labels: {
                    title: t('home.dailyStylePickerTitle'),
                    message: t('home.dailyStylePickerDescription'),
                    submit: t('libraryBravaisCollection.save'),
                    cancel,
                    empty: t('home.dailyStyleLoading'),
                },
                dailyStyle: {
                    groups: dailyStyleGroups,
                    selection: dailyStyleSelection,
                    failed: dailyStyleGroupsFailed,
                    failedLabel: t('home.dailyStyleGroupsFailed'),
                    retryLabel: t('ui.retry'),
                    onRetry: () => latest.current.mutations?.loadDailyStyleGroups(),
                },
                onPickDailyStyle: (selection: DailyStyleSelection) => {
                    const current = latest.current.mutationSnapshot;
                    // 选的就是正在看的风格：不再存一遍，直接收起。
                    if (current.dailyStyleShown && sameDailyStyle(current.dailyStyleSelection, selection)) {
                        forms.cancel();
                        return;
                    }
                    void forms.pickDailyStyle(selection);
                },
            };
        }
        if (formState.kind === 'confirm-delete') {
            const folderMessage = collection.name.replace(/\\/g, '/').includes('/') ? 'localMusic.deleteSubfolderMessage' : 'localMusic.deleteRootFolderMessage';
            return {
                ...base,
                labels: {
                    title: isLocalFolder ? t('localMusic.deleteFolderTitle') : t('libraryTui.confirmDelete', { name: input.displayTitle }),
                    message: isLocalFolder ? t(folderMessage, { folderName: collection.name }) : undefined,
                    submit: isLocalFolder ? t('localMusic.deleteFromLibrary') : t('localMusic.delete'),
                    cancel,
                },
            };
        }
        return {
            ...base,
            labels: {
                title: t('localMusic.addToPlaylist'),
                submit: t('localMusic.createPlaylist'),
                cancel,
                placeholder: t('localMusic.enterPlaylistName'),
                createLabel: offers('create-playlist') ? t('libraryBravaisCollection.createPlaylistEntry') : undefined,
                empty: t('libraryBravaisCollection.noPlaylists'),
            },
            playlists: playlists.map(playlist => ({ id: String(playlist.id), name: playlist.name })),
            onPick: (id: string) => {
                const target = latest.current.mutationSnapshot.availablePlaylists.find(playlist => String(playlist.id) === id);
                if (target) void forms.pick(target.id);
            },
            onStartCreate: offers('create-playlist') ? forms.startCreate : undefined,
        };
    }, [collection.name, dailyPending, dailyStyleGroups, dailyStyleGroupsFailed, dailyStyleSelection, formState, forms, input.displayTitle, isLocalFolder, offers, pending, playlists, t]);

    // 标题下的描述：详情盖在集合描述上（与网格信息面板同一条规则），空的不给。
    const description = resolveCollectionDescription(collection, snapshot?.detail);
    const seamCollection = useMemo<BravaisSeamCollection>(() => ({
        coverUrl: input.coverUrl,
        folder: isLocalFolder || undefined,
        rootLevel: isRootLevel || undefined,
        historyBoard: isHistoryBoard || undefined,
        description,
        subscribe,
        sync: syncLine,
        status,
        notice: notice.notice,
        daily,
        reload,
        menu,
        moreLabel: t('libraryBravaisCollection.more'),
        listLabel: t('libraryBravaisCollection.list'),
        form,
        // B13：歌单的批量移除。文案按选中数现算（「移除所选 3」），0 首时那颗是禁用的。
        remove: input.remove ? {
            active: input.remove.active,
            selectedCount: input.remove.selectedCount,
            enterLabel: t('libraryBravaisCollection.removeMode'),
            exitLabel: t('libraryBravaisCollection.removeModeExit'),
            removeLabel: t('libraryBravaisCollection.removeSelected', { count: input.remove.selectedCount }),
            onToggle: input.remove.onToggle,
            onRemove: input.remove.onRemove,
        } : undefined,
    // status / syncLine 是每次渲染新算的小对象：按它们的文案比较，免得层描述白换身份。
    // eslint-disable-next-line react-hooks/exhaustive-deps -- 只比 status/syncLine 的文案字段，对象本身每次渲染都是新的
    }), [daily, description, form, input.coverUrl, input.remove, isHistoryBoard, isLocalFolder, isRootLevel, menu, notice.notice, reload, status?.tone, status?.text, subscribe, syncLine?.state, syncLine?.label, t]);

    // 墙的内容规则：补页期间的循环周期（新页只翻新 slot）、有限拼贴的规划条目数、过滤身份、首屏呼吸。
    const periodCount = resolveWallPeriodCount({ itemCount: input.itemCount, totalCount, sync });
    // 空集合（比如还没往里加歌的歌单）：给墙面一条说明。舞台拿到 hint 会顺手从回退池里借一张封面铺成模糊底，
    // 于是这一页不再是「一片空墙」——不必为此另外造一张空白封面。过滤中的空结果不算空集合，那是搜不到。
    const emptyHint = useMemo(() => (input.itemCount === 0 && !projection.loading && !view.isFilterActive
        ? { title: t('libraryBravais.emptyCollection') }
        : undefined), [input.itemCount, projection.loading, t, view.isFilterActive]);
    const wall = useMemo<BravaisLayerWall>(() => ({
        periodCount,
        planCount: periodCount,
        filterKey: view.isFilterActive ? input.committedQuery : '',
        loading: projection.loading,
        hint: emptyHint,
    }), [emptyHint, input.committedQuery, periodCount, projection.loading, view.isFilterActive]);

    // 列表面板与聚焦卡「⋯」。
    const sortInput = input.sort;
    // M2-09 刀 B：只有本地歌单有作者顺序（文件夹的默认顺序由排序字段决定，专辑/艺术家是派生的）。
    const playlistIdForReorder = collection.source === 'local' && collection.type === 'playlist' ? collection.playlistId : undefined;
    const isFavoritePlaylist = collection.source === 'local' ? Boolean(collection.isVirtual) : false;
    const entries = useMemo<BravaisLayerEntries>(() => ({
        hasPanel: true,
        panelTitle: t('libraryBravaisCollection.panelTitle'),
        listCrumb: t('libraryBravaisCollection.listCrumb'),
        sort: sortInput.supported && declares('sort') ? {
            field: sortInput.field,
            fields: [
                { value: 'fileName', label: t('localMusic.sortByName') },
                { value: 'releaseYear', label: t('localMusic.sortByYear') },
                { value: 'fileLastModified', label: t('localMusic.sortByModifiedDate') },
                { value: 'albumTrack', label: t('localMusic.sortByAlbumTrack') },
            ],
            direction: sortInput.direction,
            directionLabel: sortInput.direction === 'asc' ? t('localMusic.sortAscending') : t('localMusic.sortDescending'),
            setField: field => latest.current.sort.setField(field as LocalSongFolderSortField),
            toggleDirection: () => latest.current.sort.setDirection(latest.current.sort.direction === 'asc' ? 'desc' : 'asc'),
        } : undefined,
        reorder: playlistIdForReorder ? {
            // 只有本地歌单有作者顺序；收藏视图（isVirtual）按收藏时间排，不归用户管；
            // 过滤中序号会错位，也不许动——三种「不许」共用一句说明。
            canReorder: !isFavoritePlaylist && !view.isFilterActive,
            unavailableLabel: t('localMusic.reorderUnavailable'),
            moveUpLabel: t('localMusic.moveEntryUp'),
            moveDownLabel: t('localMusic.moveEntryDown'),
            onMove: (key, delta) => {
                const { view: currentView } = latest.current;
                const tracks = currentView.displayTracks;
                let index = -1;
                for (let cursor = 0; cursor < tracks.length; cursor += 1) {
                    if (currentView.entryKeyAt(cursor) === key) {
                        index = cursor;
                        break;
                    }
                }
                if (index < 0) return;
                const songIds = tracks.map(track => songIdOf(track)).filter((id): id is string => id !== null);
                const next = moveEntryByDelta(songIds, index, delta);
                if (!next) return;
                const target = playlistIdForReorder;
                const store = useBravaisPlaylistOrderStore.getState();
                // 先按草稿画（墙与列表同一份），落盘成功后撤掉草稿让快照接管；失败撤掉并说明。
                store.setOrder(target, next);
                void reorderLocalPlaylistSongs(target, next)
                    .then(result => {
                        store.clearOrder(target);
                        if (!result) {
                            setStatusMessage({ type: 'error', text: t('localMusic.reorderFailed'), nonce: Date.now(), durationMs: 3000 });
                        }
                    })
                    .catch(() => {
                        store.clearOrder(target);
                        setStatusMessage({ type: 'error', text: t('localMusic.reorderFailed'), nonce: Date.now(), durationMs: 3000 });
                    });
            },
        } : undefined,
        menuFor: key => {
            const { offers: has, trackByKey } = latest.current;
            const track = trackByKey.get(key);
            if (!track) return [];
            const entryMenu = [];
            if (has('remove-entry')) {
                entryMenu.push(isDaily
                    ? { id: 'remove-entry', label: t('libraryBravaisCollection.dislike') }
                    : { id: 'remove-entry', label: t('libraryBravaisCollection.removeEntry'), danger: true });
            }
            if (has('match-song') && isLocalSong(track)) entryMenu.push({ id: 'match-song', label: t('localMusic.manualMetadataMatch') });
            if (has('add-to-playlist')) entryMenu.push({ id: 'add-to-playlist', label: t('localMusic.addToPlaylist') });
            return entryMenu;
        },
        onMenuAction: (key, actionId) => {
            const { mutations: controller, trackByKey, notice: notices } = latest.current;
            const track = trackByKey.get(key);
            if (!controller || !track) return;
            if (actionId === 'remove-entry') void notices.run(() => controller.removeEntry({ entryKey: key, track }), { isDailyRemoval: isDaily });
            else if (actionId === 'match-song') void notices.run(() => controller.matchSong(track));
            else if (actionId === 'add-to-playlist') latest.current.forms.openPick({ kind: 'entry', entryKey: key });
        },
        hasQuery: Boolean(input.query),
        clearQuery: () => latest.current.setQuery(''),
        hasForm: Boolean(formState),
        cancelForm: forms.cancel,
        // M3-09：歌单里认不出来的条目画在列表末尾（不进墙、不进 items，也就不会被播放/选中）。
        unresolved: input.unresolvedEntries.length > 0 ? {
            rows: input.unresolvedEntries.map(entry => {
                const draft = describeUnresolvedEntry(entry);
                const hint = draft.candidates > 0
                    ? t('localMusic.playlistUnresolvedCandidates', { count: draft.candidates })
                    : undefined;
                return {
                    path: draft.path,
                    label: draft.label,
                    ...(hint ? { hint } : {}),
                };
            }),
            notFoundLabel: t('localMusic.playlistUnresolvedRow'),
            removeLabel: t('localMusic.playlistUnresolvedRemove'),
            selectFileLabel: t('localMusic.playlistUnresolvedSelectFile'),
            selectFileUnavailableLabel: t('localMusic.playlistUnresolvedSelectFileUnavailable'),
            onRemove: (path: string) => {
                // 只抓当次渲染挂上的控制器：通知队列是延迟执行的，别再读 latest。
                const controller = latest.current.mutations;
                if (!controller?.removeUnresolvedEntry) return;
                const remove = controller.removeUnresolvedEntry.bind(controller);
                void latest.current.notice.run(() => remove(path));
            },
        } : undefined,
    }), [declares, formState, forms.cancel, input.unresolvedEntries, input.query, isDaily, isFavoritePlaylist, playlistIdForReorder, sortInput.direction, sortInput.field, sortInput.supported, t, view.isFilterActive]);

    return { seamCollection, filter, wall, entries, matchLabel };
};
