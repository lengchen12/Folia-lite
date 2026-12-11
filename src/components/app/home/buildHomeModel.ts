import type { SongResult } from '../../../types';
import type { GridViewCollectionDescriptor } from './gridViewCollectionAdapters';
import type { HomeSurfaceProps } from './homeSurfaceTypes';
import type { SearchRoute } from '../../../library/search/searchRoute';
import { openSettings } from '../../../stores/useSettingsModalStore';
import { noteQueueStarted } from '../playing-song-locator/playingSongLocator';

// src/components/app/home/buildHomeModel.ts

export type HomeViewModel = {
    surfaceProps: HomeSurfaceProps;
    onOpenCollection: (collection: GridViewCollectionDescriptor) => void;
    onPushCollection: (collection: GridViewCollectionDescriptor) => void;
    /** 跳到集合栈的第 depth 层（保留的层数，0 为整个关掉），浏览器历史同步退回；见 useAppNavigation 的 popCollectionTo。 */
    onPopCollectionTo: (depth: number) => void;
    onBackCollection: () => void;
};

// What this file can read for itself, so the caller never names it. See useHomeModel below.
type HomeModelAmbient = {
    currentSong: HomeSurfaceProps['currentTrack'];
    activePlaybackContext: 'main' | 'stage';
    navidromeEnabled: HomeSurfaceProps['navidromeEnabled'];
};

export type HomeModelDeps = {
    // App's playSong: its 4th argument is navigation options, not the surface's `from`, so it is wrapped below.
    playSong: (song: SongResult, queue?: SongResult[], isFmCall?: boolean) => void;
    navigateToPlayer: HomeSurfaceProps['onBackToPlayer'];
    navigateToLattice: NonNullable<HomeSurfaceProps['onOpenLattice']>;
    /** fb3：暂停 / 继续（应用的 togglePlay；useHomeModel 给它稳定身份）。 */
    togglePlayback: NonNullable<HomeSurfaceProps['onTogglePlayback']>;
    /** fb3：按「播放后进入的视图」进入播放视图（播放胶囊的同一个导航）。 */
    enterPlaybackView: NonNullable<HomeSurfaceProps['onEnterPlaybackView']>;
    focusedPlaylistIndex?: HomeSurfaceProps['focusedPlaylistIndex'];
    setFocusedPlaylistIndex?: HomeSurfaceProps['setFocusedPlaylistIndex'];
    navigateToSearch: (route: SearchRoute) => void;
    /** 当前的首页搜索态（地址解析而来）；没在搜索时为 null。 */
    searchRoute: SearchRoute | null;
    /** 退出搜索：宿主把地址退回搜索前的页面。 */
    onSearchExit: () => void;
    localSongs: HomeSurfaceProps['localSongs'];
    /** 用户手动隐藏的 id：`localSongs` 里没有它们，歌单头却要按它们数「已隐藏」。 */
    hiddenSongIds: HomeSurfaceProps['hiddenSongIds'];
    localLibraryCatalog: HomeSurfaceProps['localLibraryCatalog'];
    localPlaylists: HomeSurfaceProps['localPlaylists'];
    onRefreshLocalSongs: HomeSurfaceProps['onRefreshLocalSongs'];
    onAddLocalSongToQueue?: HomeSurfaceProps['onAddLocalSongToQueue'];
    localMusicState: HomeSurfaceProps['localMusicState'];
    setLocalMusicState: HomeSurfaceProps['setLocalMusicState'];
    onAddNavidromeSongsToQueue?: HomeSurfaceProps['onAddNavidromeSongsToQueue'];
    navidromeFocusedAlbumIndex?: HomeSurfaceProps['navidromeFocusedAlbumIndex'];
    setNavidromeFocusedAlbumIndex?: HomeSurfaceProps['setNavidromeFocusedAlbumIndex'];
    theme: HomeSurfaceProps['theme'];
    playAll: (songs: SongResult[]) => void;
    addAllToQueue: (songs: SongResult[], options?: { suppressToast?: boolean }) => number | void;
    addSongToQueue: (song: SongResult) => void;
    onStatusMessage?: HomeSurfaceProps['onStatusMessage'];
    onOpenCollection: (collection: GridViewCollectionDescriptor) => void;
    onPushCollection: (collection: GridViewCollectionDescriptor) => void;
    onPopCollectionTo: (depth: number) => void;
    onBackCollection: () => void;
};

type BuildHomeModelParams = HomeModelAmbient & HomeModelDeps;

// Builds the full Home model from raw app dependencies so App.tsx no longer assembles nested props inline.
export const buildHomeModel = ({
    playSong,
    navigateToPlayer,
    navigateToLattice,
    togglePlayback,
    enterPlaybackView,
    currentSong,
    focusedPlaylistIndex,
    setFocusedPlaylistIndex,
    navigateToSearch,
    searchRoute,
    onSearchExit,
    localSongs,
    hiddenSongIds,
    localLibraryCatalog,
    localPlaylists,
    onRefreshLocalSongs,
    onAddLocalSongToQueue,
    localMusicState,
    setLocalMusicState,
    onAddNavidromeSongsToQueue,
    navidromeFocusedAlbumIndex,
    setNavidromeFocusedAlbumIndex,
    theme,
    navidromeEnabled,
    playAll,
    addAllToQueue,
    addSongToQueue,
    onStatusMessage,
    onOpenCollection,
    onPushCollection,
    onPopCollectionTo,
    onBackCollection,
}: BuildHomeModelParams): HomeViewModel => {
    // Whatever starts a queue from the home screen says where: on a collection's page (`from`),
    // or anywhere else (the explore tab, an artist's page, a card's own "play", the personal
    // radio). "Locate the playing song" goes by it (playing-song-locator/playingSongLocator.ts).
    return {
        onOpenCollection,
        onPushCollection,
        onPopCollectionTo,
        onBackCollection,
        surfaceProps: {
            onPlaySong: (song, queue, isFmCall, from) => {
                // (A song played with no queue of its own joins the queue there is.)
                if (queue?.length) noteQueueStarted(from ?? null, [song, ...queue]);
                playSong(song, queue, isFmCall);
            },
            onBackToPlayer: navigateToPlayer,
            onOpenLattice: navigateToLattice,
            onTogglePlayback: togglePlayback,
            onEnterPlaybackView: enterPlaybackView,
            onRefreshUser: () => undefined,
            currentTrack: currentSong,
            onPlayAll: (songs, from) => {
                noteQueueStarted(from ?? null, songs);
                playAll(songs);
            },
            onAddAllToQueue: addAllToQueue,
            onAddSongToQueue: addSongToQueue,
            onStatusMessage,
            focusedPlaylistIndex,
            setFocusedPlaylistIndex,
            onOpenSettings: openSettings,
            // 搜索是首页的一个状态：提交只把「词 + 范围」交给导航层（它写 #search/… 并压历史），
            // 套件照着 searchRoute 画墙。
            onSearchCommitted: navigateToSearch,
            searchRoute,
            onSearchExit,
            localSongs,
            hiddenSongIds,
            localLibraryCatalog,
            user: null,
            playlists: [],
            localPlaylists,
            onRefreshLocalSongs,
            onAddLocalSongToQueue,
            localMusicState,
            setLocalMusicState,
            onAddNavidromeSongsToQueue,
            navidromeFocusedAlbumIndex,
            setNavidromeFocusedAlbumIndex,
            theme,
            navidromeEnabled,
        },
    };
};
