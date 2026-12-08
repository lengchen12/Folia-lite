import type { TFunction } from 'i18next';
import type { LocalSong, SongResult } from '../../types';
import type { LocalGridViewCollectionDescriptor } from '../core/collection/collection.contract';
import type { LibraryMutationPort } from '../core/shared/ports.contract';
import { deleteFolderSongs, resyncAllFolders, resyncFolder } from '../../services/localMusicService';
import {
    addSongsToLocalPlaylist,
    createLocalPlaylist,
    deleteLocalPlaylist,
    removeSongsFromLocalPlaylist,
    removeUnresolvedPlaylistEntry,
    unfavoriteLocalSongs,
    updateLocalPlaylist,
} from '../../services/localPlaylistService';
import { downloadLocalPlaylistM3u8, downloadLocalPlaylistXspf } from '../../services/localPlaylistFileService';
import { isLocalPlaybackSong } from '../../utils/appPlaybackGuards';
import { ratingOfShelf } from '../../services/ratingNames';
import type { HomeSurfaceProps } from '../../components/app/home/homeSurfaceTypes';
import { localCollectionCoverKey } from '../core/collection/cover/localCollectionCover';
import { localCollectionCovers } from '../core/collection/cover/localCollectionCovers.service';

// src/library/app/createLibraryMutationPort.ts
// 把首页 surface 上的来源动作装配成 Library Core 的变更端口：本地曲库的读写、
// 宿主挂载的三个对话框（实体编辑、整理、集合封面）与应用内通知。实现原样搬自 GridViewOverlayHost 的 sourceActions，
// 行为不变；在线集合的变更不在这里（控制器经由 omni 完成）。

type MutationSurface = Pick<
    HomeSurfaceProps,
    | 'onRefreshLocalSongs'
    | 'onRefreshUser'
    | 'onStatusMessage'
    | 'localPlaylists'
    | 'localSongs'
>;

export type LibraryMutationPortDialogs = {
    editEntity: (entityId: string) => void;
    editCover: (collection: LocalGridViewCollectionDescriptor) => void;
};

/**
 * 选择器给的是播放用的歌（SongResult），歌单里存的是曲库记录（LocalSong）：按 localRef.songId 找回来。
 * 有一首找不到就不写库——与 useLocalLibrary 的 resolvePickedSongs 同一条规则，不猜、不跳过。
 */
const resolvePickedSongs = (localSongs: readonly LocalSong[], songs: readonly SongResult[]): LocalSong[] => {
    const songsById = new Map(localSongs.map(song => [song.id, song]));
    const records: LocalSong[] = [];
    for (const song of songs) {
        const record = isLocalPlaybackSong(song) ? songsById.get(song.localRef.songId) : undefined;
        if (!record) throw new Error('Picked songs are not all in the library');
        records.push(record);
    }
    return records;
};

export const createLibraryMutationPort = ({
    surface,
    t,
    dialogs,
}: {
    surface: MutationSurface;
    t: TFunction;
    dialogs: LibraryMutationPortDialogs;
}): LibraryMutationPort => ({
    local: {
        refresh: surface.onRefreshLocalSongs,
        editEntity: async (entityId) => dialogs.editEntity(entityId),
        editCover: async (collection) => dialogs.editCover(collection),
        // 离线版没有在线资料库可匹配：这里不再开对话框（纯音乐标记另在播放器里）。
        matchSong: async () => undefined,
        resyncFolder: async (collection) => {
            const importedSongs = await resyncFolder(collection.name);
            if (importedSongs !== null) {
                await surface.onRefreshLocalSongs();
            }
        },
        resyncAllFolders: async () => {
            const importedSongs = await resyncAllFolders();
            if (importedSongs !== null) {
                await surface.onRefreshLocalSongs();
            }
        },
        deleteFolder: async (collection) => {
            await deleteFolderSongs(collection.name);
            surface.onRefreshLocalSongs();
        },
        renamePlaylist: async (playlistId, name) => {
            await updateLocalPlaylist(playlistId, playlist => ({
                ...playlist,
                name: name.trim(),
            }));
            surface.onRefreshLocalSongs();
        },
        deletePlaylist: async (playlistId) => {
            await deleteLocalPlaylist(playlistId);
            // 歌单 id 不会再出现：它的自定义封面一并删掉（失败只记一行，歌单已经删了）。
            const coverKey = localCollectionCoverKey({ type: 'playlist', id: playlistId, playlistId });
            if (coverKey) {
                void localCollectionCovers.clear(coverKey).catch(error => (
                    console.warn('[LocalCollectionCover] Failed to remove the cover of a deleted playlist:', error)
                ));
            }
            surface.onRefreshLocalSongs();
        },
        exportPlaylist: async (playlistId) => {
            const playlist = surface.localPlaylists.find(item => item.id === playlistId);
            if (!playlist) return;
            downloadLocalPlaylistM3u8(playlist, surface.localSongs);
            surface.onStatusMessage?.({
                type: 'success',
                text: t('localMusic.playlistExportSuccess', { name: playlist.name }),
            });
        },
        exportPlaylistXspf: async (playlistId) => {
            const playlist = surface.localPlaylists.find(item => item.id === playlistId);
            if (!playlist) return;
            downloadLocalPlaylistXspf(playlist, surface.localSongs);
            surface.onStatusMessage?.({
                type: 'success',
                text: t('localMusic.playlistExportSuccess', { name: playlist.name }),
            });
        },
        unfavoriteSongs: async songIds => {
            await unfavoriteLocalSongs(songIds);
            await surface.onRefreshLocalSongs();
        },
        removePlaylistSongs: async (playlistId, songIds) => {
            await removeSongsFromLocalPlaylist(playlistId, songIds);
        },
        removeUnresolvedEntry: async (playlistId, entryPath) => {
            await removeUnresolvedPlaylistEntry(playlistId, entryPath);
            // 灰行是宿主从歌单描述上带进集合层的：刷一次曲库才能把删掉的那行从界面上撤掉。
            await surface.onRefreshLocalSongs();
        },
        // 「加入歌单 / 新建歌单」写的是应用内的本地歌单：候选列首页已加载的那份（歌单刷新后端口会重建），
        // 写库走 localPlaylistService，写完照旧刷新曲库——歌单本身也是曲库的一部分。
        // 评分歌单（五个心货架）不是「收歌的地方」：一首歌站在哪一档就是它的评级，
        // 整张专辑/整个文件夹地往心货架上灌，等于把几百首歌的评级一次改成同一个值——这不是这个菜单该干的事。
        // 所以这里只列用户自己建的歌单；评级留到单曲那颗心上做。
        availablePlaylists: surface.localPlaylists
            .filter(playlist => ratingOfShelf(playlist) === null)
            .map(playlist => ({ id: playlist.id, name: playlist.name })),
        addToPlaylist: async (playlistId, songs) => {
            const target = surface.localPlaylists.find(playlist => playlist.id === String(playlistId));
            if (target && ratingOfShelf(target) !== null) {
                throw new Error('Rating shelves are not batch targets');
            }
            await addSongsToLocalPlaylist(String(playlistId), resolvePickedSongs(surface.localSongs, songs));
            await surface.onRefreshLocalSongs();
        },
        createPlaylist: async (name, songs) => {
            const trimmed = name.trim();
            if (!trimmed) throw new Error('Playlist name is empty');
            await createLocalPlaylist(trimmed, resolvePickedSongs(surface.localSongs, songs));
            await surface.onRefreshLocalSongs();
        },
    },
    onCollectionMutated: surface.onRefreshUser,
    statusMessage: surface.onStatusMessage,
    notifyFavoriteAlbumsChanged: () => {
        window.dispatchEvent(new CustomEvent('folia-favorite-albums-changed'));
    },
    // 探索页已删：保存收藏不再通知任何人。
    onCollectionSaved: () => undefined,
});
