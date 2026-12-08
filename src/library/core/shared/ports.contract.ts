import type { SongResult, StatusMessage } from '../../../types';
import type { LocalGridViewCollectionDescriptor, OnlineGridViewCollectionDescriptor } from '../collection/collection.contract';

// src/library/core/shared/ports.contract.ts
// 宿主提供给 Library Core 的端口：播放端口（交给应用的播放控制器）与变更动作的来源端口
// （本地曲库、对话框、账户刷新、应用内通知）。Core 只依赖这些接口，不知道它们怎么实现。

/** 把「播放 / 入队」交给应用现有的播放控制器；核心层不知道队列怎么构造。 */
export interface LibraryPlaybackPort {
    playTrack(track: SongResult, queue: SongResult[]): void;
    playAll(tracks: SongResult[]): void;
    enqueueTrack(track: SongResult): void;
    /**
     * 整批入队。`suppressToast` 让队列不弹自己的「已加入」提示（调用方要报自己的，例如歌手页的「已加入 N 首热门歌曲」）；
     * 返回队列真正收下的条数（已在队列里的不算），宿主不报数时为 void。
     */
    enqueueAll(tracks: SongResult[], options?: LibraryEnqueueOptions): number | void;
    /**
     * fb3：暂停 / 继续正在播放的那首（宿主的播放开关）。「播放后进入的视图」是「留在原处」时，网格卡片上正在播放的
     * 那首的播放键改为它。宿主没给时为 undefined（卡片照旧「立即播放」）。
     */
    togglePlayback?(): void;
    /**
     * 打开应用的歌单选择器（按歌自己的来源列歌单），把这几首放进去；与集合变更里写本地歌单的
     * add-to-playlist 不是一回事。宿主没给时为 undefined。
     */
    pickPlaylistFor?(tracks: SongResult[]): void;
    /** 这首能不能交给选择器（来源支持歌单或红心）；与 pickPlaylistFor 一起给。 */
    canPickPlaylistFor?(track: SongResult): boolean;
}

/** 整批入队的选项（与应用播放控制器 addOnlineSongsToQueue 的同名选项一致）。 */
export type LibraryEnqueueOptions = { suppressToast?: boolean };

/** 「加入歌单」选择器里的一项。 */
export type LibraryPlaylistOption = { id: string | number; name: string; description?: string };

/** 本地曲库的来源动作；最后四个只打开宿主挂载的对话框。 */
export interface LibraryLocalMutationPort {
    removePlaylistSongs?: (playlistId: string, songIds: string[]) => Promise<void> | void;
    /** 收藏视图里「从歌单移除」：按 songId 取消收藏（收藏歌单的 id 由宿主自己解析）。 */
    unfavoriteSongs?: (songIds: string[]) => Promise<void> | void;
    /** 「加入歌单」选择器里的候选歌单：应用内的本地歌单。 */
    availablePlaylists?: LibraryPlaylistOption[];
    /** 把这几首加进已有的本地歌单（歌单里存的是曲库记录，端口负责按 localRef 解析）。 */
    addToPlaylist?: (playlistId: string | number, songs: SongResult[]) => Promise<void> | void;
    /** 用这几首新建一个本地歌单。 */
    createPlaylist?: (name: string, songs: SongResult[]) => Promise<void> | void;
    /** 重新读取本地曲库（歌单、歌曲）。 */
    refresh?: () => Promise<void> | void;
    renamePlaylist?: (playlistId: string, name: string) => Promise<void> | void;
    deletePlaylist?: (playlistId: string) => Promise<void> | void;
    deleteFolder?: (collection: LocalGridViewCollectionDescriptor) => Promise<void> | void;
    resyncFolder?: (collection: LocalGridViewCollectionDescriptor) => Promise<void> | void;
    resyncAllFolders?: () => Promise<void> | void;
    exportPlaylist?: (playlistId: string) => Promise<void> | void;
    /** The same playlist written as XSPF, for players that read it (M3-11); absent when the host has one format only. */
    exportPlaylistXspf?: (playlistId: string) => Promise<void> | void;
    /** 删掉歌单里一条认不出来的条目（M3-09 列表灰行右侧的「删除」）。 */
    removeUnresolvedEntry?: (playlistId: string, entryPath: string) => Promise<void> | void;
    editEntity?: (entityId: string) => Promise<void> | void;
    organizeFolder?: (collection: LocalGridViewCollectionDescriptor) => Promise<void> | void;
    matchSong?: (songId: string) => Promise<void> | void;
    /** 本地文件夹 / 专辑 / 歌单的自定义封面对话框。 */
    editCover?: (collection: LocalGridViewCollectionDescriptor) => Promise<void> | void;
}

/**
 * 宿主提供的来源动作。在线集合的变更走 omni（由控制器注入），这里只有应用侧才做得到的事：
 * 本地曲库的读写、对话框、账户刷新和应用内通知。
 */
export interface LibraryMutationPort {
    local?: LibraryLocalMutationPort;
    /** 集合在上游变了（删歌、订阅）：刷新账户里的歌单列表等。 */
    onCollectionMutated?: () => Promise<void> | void;
    /** renderer 把动作结果翻译成文案后经由这里显示；控制器自己只返回判别式。 */
    statusMessage?: (message: StatusMessage) => void;
    /** 收藏的专辑变了（订阅 / 取消订阅专辑）。 */
    notifyFavoriteAlbumsChanged?: () => void;
    /** 平台确认了一个在线集合的收藏状态变了（收藏 / 取消收藏）：探索页不再列出从曲库里拿掉的集合。 */
    onCollectionSaved?: (collection: OnlineGridViewCollectionDescriptor, saved: boolean) => void;
}
