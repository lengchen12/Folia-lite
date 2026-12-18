import React, { useMemo, useRef } from 'react';
import { useTranslation } from 'react-i18next';
import type { LocalLibraryGroup, LocalPlaylist, LocalSong } from '../../../types';
import type { LibraryCollectionDescriptor } from '../../core/collection/collection.contract';
import type { LibraryDirectoryBatchController, LibraryHiddenScope } from '../../core/directory/directory.contract';
import type { LibraryLocalCatalogSnapshot } from '../../core/home/home.contract';
import type { LibraryHomeActionsController, LibraryHomeCard, LibraryHomeListState, LibraryLocalDirectoryTreesResource } from '../../core/home/homeModel.contract';
import type { LibraryDeclaredActions, LibraryHomeActionId } from '../../core/suite/suite.contract';
import { resolveLocalHomeActions, type LocalHomeRow } from '../../core/home/localHomeModel';
import { useLibraryHomeLocal, useLocalDirectoryTrees, useLocalHomeBatchConfig } from '../../core/home/useLibraryHomeLocal';
import { useLibraryHomeActions } from '../../core/home/useLibraryHomeActions';
import { useLibraryHomeListRegistration } from '../../core/home/useLibraryHomeSurfaceRegistration';
import type { BravaisSeamMenuItem } from './bravaisSeamModels';
import type { BravaisHomeChrome } from './useBravaisHomeChrome';
import BravaisHomeDirectory from './BravaisHomeDirectory';
import { getLocalCoverUrl } from '../../core/home/localHomeModel';
import { getLocalCoverAssetUrl } from '../../../services/localCoverAssetUrl';
import { openLyricsTranslationWorkspace, openLyricsWorkspace } from '../../../stores/useLyricsWorkspaceStore';
import { openMetadataWorkspace } from '../../../stores/useMetadataWorkspaceStore';
import { buildHistoryDoorCards } from './history/historyDoorCards';
import { useHistoryBoard } from './history/useHistoryBoard';
import { localWallHint } from './bravaisEmptyWallHint';

// src/library/suites/bravais/BravaisHomeSources.tsx
// bravais 首页两个来源的墙（设计稿 §10.5）：本地（文件夹 / 专辑 / 歌手 / 歌单四行是缝里的二级切换）、
// Navidrome（五个 section）。每个来源只在显示时挂载（Navidrome 概览、本地文件夹树都是进页签时 ensure），
// 数据、section、动作与打开都来自 Library Core 的首页模型与首页资源；每个来源把自己的列表交给首页 surface 句柄
// （useLibraryHomeListRegistration），行为探针读它。墙本身（目录会话、批量、隐藏、层描述）是 BravaisHomeDirectory。
// 特殊集合的直达入口：本地看文件夹与歌单两行（全部歌曲、「我喜欢」），Navidrome 看歌单 section（随机、收藏），
// 都不限当前 section。

type BravaisHomeSourceCommonProps = {
    chrome: BravaisHomeChrome;
    directoryKey: string;
    hiddenScope: LibraryHiddenScope;
    declaredActions: LibraryDeclaredActions;
    isInteractive: boolean;
    homeActions: LibraryHomeActionsController;
    onOpenGridView: (collection: LibraryCollectionDescriptor) => void;
    /** 搜索态：搜索的墙占着 'home' 槽位，首页层先让位（见 BravaisSearch 的说明）。 */
    layerRegistration?: boolean;
};

const LOCAL_ACTION_IDS: Record<string, LibraryHomeActionId> = {
    'import-folder': 'home-import-folder',
    'refresh-folders': 'home-refresh-folders',
    'import-playlist': 'home-import-playlist',
};

export const BravaisHomeLocal: React.FC<BravaisHomeSourceCommonProps & {
    meta: string;
    localSongs: LocalSong[];
    localPlaylists: LocalPlaylist[];
    catalog: LibraryLocalCatalogSnapshot;
    activeRow: number;
    setActiveRow: (row: LocalHomeRow) => void;
    treesResource: LibraryLocalDirectoryTreesResource;
    directoryActions?: LibraryDirectoryBatchController;
}> = ({ meta, localSongs, localPlaylists, catalog, activeRow, setActiveRow, treesResource, directoryActions, homeActions, onOpenGridView, ...common }) => {
    const { t } = useTranslation();
    const playlistFileInputRef = useRef<HTMLInputElement>(null);
    const directoryTrees = useLocalDirectoryTrees(treesResource, localSongs);
    const local = useLibraryHomeLocal({ localSongs, localPlaylists, catalog, activeRow });
    const { snapshot: actionState } = useLibraryHomeActions(homeActions);
    const batchConfig = useLocalHomeBatchConfig({
        controller: directoryActions,
        selectionType: local.batchSelectionType,
        trees: directoryTrees.trees,
        reloadTrees: directoryTrees.reload,
        reloadAllTrees: directoryTrees.reloadAll,
    });
    const activeSection = local.activeSection;
    const localActions = resolveLocalHomeActions(actionState)
        .filter(action => common.declaredActions.actions.includes(LOCAL_ACTION_IDS[action.id]));
    const runAction = (id: string) => {
        if (id === 'import-folder') void homeActions.importFolder();
        else if (id === 'refresh-folders') void homeActions.refreshFolders();
        else if (id === 'import-playlist') playlistFileInputRef.current?.click();
    };
    const runActionRef = useRef(runAction);
    runActionRef.current = runAction;
    const isEmptyLibrary = directoryTrees.loaded && localSongs.length === 0 && directoryTrees.trees.length === 0;
    // 空曲库时墙面上写一段背景说明（从缝的「⋯」导入文件夹）。
    const canImportFolder = localActions.some(action => action.id === 'import-folder');
    const wallHint = useMemo(() => (isEmptyLibrary ? localWallHint(canImportFolder, t) : undefined), [canImportFolder, isEmptyLibrary, t]);

    useLibraryHomeListRegistration({
        enabled: !isEmptyLibrary,
        getState: (): LibraryHomeListState => ({
            tab: 'local',
            directoryKey: common.directoryKey,
            hiddenScope: common.hiddenScope,
            sections: local.sections.map(section => ({ id: section.key, label: section.label, active: section.key === activeSection.key })),
            items: activeSection.cards,
            isLoading: false,
            actions: localActions.map(action => ({ id: action.id, label: t(action.labelKey), disabled: action.disabled })),
            batchSelectionType: batchConfig ? batchConfig.selectionType : null,
            ...(activeSection.key === 'folders' ? { directoryTrees: directoryTrees.trees } : {}),
        }),
        setSection: id => {
            const section = local.sections.find(candidate => candidate.key === id);
            if (!section) return false;
            setActiveRow(section.row);
            return true;
        },
        runAction: id => {
            const action = localActions.find(candidate => candidate.id === id);
            if (!action || action.disabled) return false;
            runAction(id);
            return true;
        },
        importPlaylistFile: common.declaredActions.actions.includes('home-import-playlist')
            ? async file => (await homeActions.importPlaylistFile(file)).ok
            : undefined,
    });

    // 缝：四行是二级切换（整面翻牌，不换层）；「⋯」里是导入文件夹、刷新、导入歌单文件。
    const sections = useMemo(() => local.sections.map(section => ({
        key: section.key,
        label: section.label,
        active: section.key === activeSection.key,
    })), [activeSection.key, local.sections]);
    const sectionsRef = useRef({ sections: local.sections, setActiveRow });
    sectionsRef.current = { sections: local.sections, setActiveRow };
    const onSelectSection = useMemo(() => (key: string) => {
        const section = sectionsRef.current.sections.find(candidate => candidate.key === key);
        if (section) sectionsRef.current.setActiveRow(section.row);
    }, []);
    const menuKey = localActions.map(action => `${action.id}:${action.labelKey}:${action.disabled}`).join('|');
    const menu = useMemo<BravaisSeamMenuItem[]>(() => [
        ...localActions.map(action => ({
            id: `home-${action.id}`,
            label: t(action.labelKey),
            disabled: action.disabled,
            run: () => runActionRef.current(action.id),
        })),
        // 歌词工作台是「这一首歌的歌词」的总入口，和「导入文件夹 / 刷新 / 导入歌单」同一排摆着，
        // 不用再记一条命令。工作台自己会落在当前播放（没有就队列第一首）那首歌上。
        // 逐字稿与翻译是两个工作台（同一套壳，模式不同），所以菜单里给两条入口。
        {
            id: 'home-lyrics-workspace',
            label: t('options.openLyricsWorkspace'),
            run: () => openLyricsWorkspace(),
        },
        {
            id: 'home-lyrics-translation',
            label: t('options.openLyricsWorkspaceTranslation'),
            run: () => openLyricsTranslationWorkspace(),
        },
        // 元数据工作台看的是整库（不是当前这首歌），所以和歌词工作台并排放在「⋯」里，
        // 而不是做成播放页上的某个按钮。
        {
            id: 'home-metadata-workspace',
            label: t('metadataWorkspace.title'),
            run: () => openMetadataWorkspace(),
        },
    // localActions 每次渲染都是新数组：按内容比较。
    // eslint-disable-next-line react-hooks/exhaustive-deps
    ], [menuKey, t]);
    // 看板快照：门卡读的是同一份窗口榜单，不在这里另算终身计数。只有站在历史看板那一行才读库
    // （其余四行挂载时白读一次几十毫秒，冷启动第一次切墙的掉帧有它一份）。
    const { snapshot: historySnapshot } = useHistoryBoard(activeSection.key === 'history');
    const latest = useRef({ homeActions, onOpenGridView });
    latest.current = { homeActions, onOpenGridView };
    // 看板上的每张卡都自带一组歌与自己的类型（专辑 / 艺人），点开就落在它自己那一页。
    const onOpen = useMemo(() => (card: { id?: string | number; raw?: unknown }) => {
        latest.current.homeActions.openLocalGroup(card.raw as LocalLibraryGroup, latest.current.onOpenGridView);
    }, []);
    // 直达入口（全部歌曲、本地「我喜欢」）不限当前 section：文件夹与歌单两行的卡片。
    const shortcutCards = useMemo(
        () => local.sections.filter(entry => entry.key === 'folders' || entry.key === 'playlists').flatMap(entry => entry.cards),
        [local.sections],
    );

    // 历史看板的门卡：顺序只认快照（窗口榜单），快照没读好就留空，
    // 免得先闪一版「终身计数」的榜、再被换掉。
    const historyCards = useMemo(() => {
        if (activeSection.key !== 'history' || !historySnapshot) return NO_CARDS;
        const songsById = new Map(localSongs.map(song => [song.id, song]));
        return buildHistoryDoorCards({
            snapshot: historySnapshot,
            songsById,
            t,
            // 榜单卡自带一张预览封面（组内最近加入的那首），真正的马赛克拼贴在点进去的集合页上。
            coverUrlFor: songs => getLocalCoverUrl([...songs], getLocalCoverAssetUrl),
        });
    }, [activeSection.key, historySnapshot, localSongs, t]);

    // ESC 的上一级：从历史看板（第五行）退回文件夹行。
    // 只有在真有地方可退时才把 onBack 交出去，folders 行不白吞 ESC。
    const onHomeBack = useMemo(() => {
        if (activeSection.row === 0) return undefined;
        return () => sectionsRef.current.setActiveRow(0);
    }, [activeSection.row]);

    return (
        <>
            <input
                ref={playlistFileInputRef}
                type="file"
                accept=".m3u,.m3u8,.xspf,audio/x-mpegurl,application/vnd.apple.mpegurl,application/xspf+xml"
                hidden
                data-bravais-playlist-file
                onChange={(event) => {
                    const file = event.target.files?.[0];
                    event.target.value = '';
                    if (file) void homeActions.importPlaylistFile(file);
                }}
            />
            <BravaisHomeDirectory
                {...common}
                layerRegistration={common.layerRegistration}
                layerKey="home:local"
                source="local"
                section={activeSection.key}
                items={isEmptyLibrary
                    ? []
                    : activeSection.key === 'history'
                        ? historyCards
                        : activeSection.cards}
                isLoading={false}
                emptyMessage={isEmptyLibrary ? t('localMusic.noLocalMusic') : activeSection.emptyMessage}
                wallHint={wallHint}
                meta={meta}
                sections={isEmptyLibrary ? undefined : sections}
                onSelectSection={onSelectSection}
                menu={menu}
                batchConfig={isEmptyLibrary ? undefined : batchConfig}
                panelTitle={activeSection.label}
                onOpen={onOpen}
                onHomeBack={onHomeBack}
                shortcutCards={isEmptyLibrary ? NO_CARDS : shortcutCards}
            />
        </>
    );
};

const NO_CARDS: LibraryHomeCard[] = [];
