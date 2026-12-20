import { useMemo, useRef } from 'react';
import type { SongResult } from '../../../../types';
import type { CollectionResource, CollectionResourceSnapshot } from '../../shared/resource.contract';
import type { LibraryCapability } from '../../shared/capability.contract';
import type { LibraryPlaybackPort } from '../../shared/ports.contract';
import { resolveReloadCapability, resolveScopeCapability } from '../collectionCapabilities';
import type { CollectionView } from '../useCollectionView';

// src/library/core/collection/mutations/useCollectionActions.ts
// 集合的语义动作：播放 / 入队 / 收进速记簿某首或当前范围、重新拉取、续传。回调保持稳定，执行时读最新的视图——
// 点击那一刻界面上的范围就是播放的范围，不会引用过期的列表。

export type CollectionActions = {
    capabilities: {
        scope: LibraryCapability;
        reload: LibraryCapability;
    };
    /** 播放这首，队列是视图的 trackClickQueue：默认整个集合，设置「点歌只播放筛选结果」开着时是当前范围。 */
    playTrack: (track: SongResult) => void;
    /** 以整个集合的可播放曲目为队列播放这首（曲目侧栏的语义，忽略筛选）。 */
    playTrackInFullList: (track: SongResult) => void;
    enqueueTrack: (track: SongResult) => void;
    playScope: () => void;
    enqueueScope: () => void;
    /** 这首能不能「收藏到歌单」（宿主给了选择器、来源也允许）。 */
    canSaveTrackToPlaylist: (track: SongResult) => boolean;
    /** 打开应用的歌单选择器放这一首（含「我喜欢」）。 */
    saveTrackToPlaylist: (track: SongResult) => void;
    reload: () => void;
    resumeSync: () => void;
};

export const useCollectionActions = ({
    resource,
    snapshot,
    view,
    port,
    collectionType,
}: {
    resource: CollectionResource | null;
    snapshot: CollectionResourceSnapshot | null;
    view: CollectionView;
    port: LibraryPlaybackPort;
    collectionType?: string;
}): CollectionActions => {
    const latest = useRef({ resource, view, port });
    latest.current = { resource, view, port };

    const status = snapshot?.status ?? 'idle';
    const scope = useMemo(
        () => resolveScopeCapability({ scopeCount: view.contextTracks.length, status }),
        [status, view.contextTracks.length],
    );
    const reload = useMemo(
        () => resolveReloadCapability({ kind: resource?.kind ?? 'static', status, collectionType }),
        [collectionType, resource?.kind, status],
    );

    const callbacks = useMemo(() => ({
        playTrack: (track: SongResult) => latest.current.port.playTrack(track, latest.current.view.trackClickQueue),
        playTrackInFullList: (track: SongResult) => latest.current.port.playTrack(track, latest.current.view.playableTracks),
        enqueueTrack: (track: SongResult) => latest.current.port.enqueueTrack(track),
        playScope: () => {
            const tracks = latest.current.view.contextTracks;
            if (tracks.length > 0) latest.current.port.playAll(tracks);
        },
        enqueueScope: () => {
            const tracks = latest.current.view.contextTracks;
            if (tracks.length > 0) latest.current.port.enqueueAll(tracks);
        },
        canSaveTrackToPlaylist: (track: SongResult) => {
            const current = latest.current.port;
            return Boolean(current.pickPlaylistFor && current.canPickPlaylistFor?.(track));
        },
        saveTrackToPlaylist: (track: SongResult) => {
            const current = latest.current.port;
            if (current.canPickPlaylistFor?.(track)) current.pickPlaylistFor?.([track]);
        },
        reload: () => latest.current.resource?.reload(),
        resumeSync: () => latest.current.resource?.resumeSync(),
    }), []);

    return useMemo(() => ({ ...callbacks, capabilities: { scope, reload } }), [callbacks, reload, scope]);
};
