import type { LocalLibraryAssignment, LocalLibraryEntity, LocalLibraryGroup, LocalPlaylist, LocalSong, SongResult, StatusMessage, Theme } from '../../../types';
import type { ProviderCollection, ProviderUser } from '../../../types/onlineMusic';
import type { NavidromeSong } from '../../../types/navidrome';
import type { GridViewCollectionDescriptor } from '../collection/collection.contract';
import type { SearchRoute } from '../search/search.contract';

// src/library/core/home/home.contract.ts
// 首页 surface 的数据契约：应用的首页模型（buildHomeModel）交给任何一套 suite 的同一份输入——账户与在线歌单、
// 本地曲库、Navidrome、舞台入口、播放回调。原先定义在 components/app/home/homeSurfaceTypes.ts（那里保留同名别名）；
// 放进 core 之后 suite 的首页组件按契约接收，不再依赖应用外壳的类型。P3.3 提取首页模型时在这里继续收拢。
// 契约只引用 src/types，所以 hook 里的几个类型（本地曲库快照、在线 provider 平台）在这里按结构写一份；
// 两边一旦不一致，Home.tsx 把首页模型交给 surface 的那一行就会编译失败。

export type LibraryHomeLocalMusicState = {
    activeRow: 0 | 1 | 2 | 3 | 4;
    selectedGroup: LocalLibraryGroup | null;
    detailStack: LocalLibraryGroup[];
    detailOriginView: 'home' | 'player' | null;
    focusedFolderIndex: number;
    focusedAlbumIndex: number;
    focusedArtistIndex: number;
    focusedPlaylistIndex: number;
};

/** 与 React 的 `Dispatch<SetStateAction<T>>` 同形；契约不 import react。 */
export type LibraryStateSetter<T> = (next: T | ((previous: T) => T)) => void;

/** 本地曲库的实体与归属快照（与 hooks/useLocalLibraryCatalog 的 LocalLibraryCatalogSnapshot 同形）。 */
export type LibraryLocalCatalogSnapshot = {
    entities: LocalLibraryEntity[];
    assignments: LocalLibraryAssignment[];
    ready: boolean;
    /** 读不出来，也没有之前的可用（hooks/useLocalLibraryCatalog）：等下去不会 ready。 */
    failed?: boolean;
    reload: () => Promise<void>;
    /** 本地专辑借给自己没封面的歌的那张（services/playbackAdapters 的 LocalLibraryDisplayCatalog.albumCoverOf，#1507）。 */
    albumCoverOf?: (albumEntityId: string, size?: number) => string | undefined;
};

/** 首页模型给出的数据与回调（即原 HomeSurfaceProps）。集合宿主与端口也从这里取来源回调。 */
export interface LibraryHomeData {
    /** `from`: the collection on whose page the queue `playlistCtx` is started; none for a queue started anywhere else. */
    onPlaySong: (song: SongResult, playlistCtx?: SongResult[], isFmCall?: boolean, from?: GridViewCollectionDescriptor) => void;
    onBackToPlayer: () => void;
    /**
     * fb3：暂停 / 继续正在播放的那首（与播放条、空格同一个开关）。资料库里「正在播放的那张卡」上的播放键用它，
     * 而不是再「立即播放」一次。身份稳定。
     */
    onTogglePlayback?: () => void;
    /**
     * fb3：进入播放视图——按「播放后进入的视图」去 Lattice 或播放页，「留在原处」时去播放页（与播放胶囊同一条规则）。
     * bravais 正在播放的聚焦卡上的「进入」按钮用它。身份稳定。
     */
    onEnterPlaybackView?: () => void;
    onRefreshUser: () => void;
    user: ProviderUser | null;
    playlists: ProviderCollection[];
    cloudPlaylist?: ProviderCollection | null;
    currentTrack?: SongResult | null;
    localSongs: LocalSong[];
    /**
     * 用户自己隐藏的歌曲 id（`LocalSong.hiddenByUser`）。这些行不在 `localSongs` 里，但仍在歌单的
     * `songIds` 里，和「文件暂时不在」（扫描器标的 `missing`）混在一起；两者都缺 `localSongs` 的
     * 那一份 id，只有这份集合能分开。歌单头的「另有 N 首已隐藏」只数这些（不传时按「没有」处理）。
     */
    hiddenSongIds?: string[];
    localLibraryCatalog: LibraryLocalCatalogSnapshot;
    localPlaylists: LocalPlaylist[];
    onRefreshLocalSongs: () => Promise<void> | void;
    onAddLocalSongToQueue?: (song: LocalSong) => void;
    focusedPlaylistIndex?: number;
    setFocusedPlaylistIndex?: (index: number) => void;
    localMusicState: LibraryHomeLocalMusicState;
    setLocalMusicState: LibraryStateSetter<LibraryHomeLocalMusicState>;
    onAddNavidromeSongsToQueue?: (songs: NavidromeSong[]) => void;
    navidromeFocusedAlbumIndex?: number;
    setNavidromeFocusedAlbumIndex?: (index: number) => void;
    /**
     * 当前的首页搜索态（词 + 范围）；没在搜索时是 null。宿主从地址（#search/…）解析出来，套件照着画墙。
     * 搜索是首页的一个状态而不是一张页面，所以它走首页契约，不再是一条独立的导航目的地。
     */
    searchRoute?: SearchRoute | null;
    /** 提交一次搜索。压历史、写地址都由宿主做，套件不自己改 URL。 */
    onSearchCommitted?: (route: SearchRoute) => void;
    /** 离开搜索结果（Esc 的最后一级、面包屑的「首页」）：宿主把地址退回搜索之前的那个页面。 */
    onSearchExit?: () => void;
    stageEnabled?: boolean;
    stageIsActive?: boolean;
    onOpenStagePlayer?: () => void;
    theme: Theme;
    onOpenSettings?: (initialTab?: 'help' | 'options') => void;
    /** `source`: what the wall shows (the app's LatticeSource in stores/useAppViewStore); the play queue when left out. */
    onOpenLattice?: (source?: 'queue' | 'discover') => void;
    navidromeEnabled?: boolean;
    onPlayAll?: (songs: SongResult[], from?: GridViewCollectionDescriptor) => void;
    onAddAllToQueue?: (songs: SongResult[], options?: { suppressToast?: boolean }) => number | void;
    onAddSongToQueue?: (song: SongResult) => void;
    onStatusMessage?: (message: StatusMessage) => void;
}
