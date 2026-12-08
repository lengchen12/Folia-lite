import { useCallback, useEffect, useMemo, type FC } from 'react';
import { useTranslation } from 'react-i18next';
import type { LocalSong, SongResult } from '../../../types';
import type { LibraryLocalCatalogSnapshot } from '../../core/home/home.contract';
import { buildLocalQueue, LIST_ROW_COVER_SIZE } from '../../../services/playbackAdapters';
import { playSongNow, appendToPlayQueue } from '../../../player/playerCommands';
import type { LocalGridViewCollectionDescriptor } from '../../core/collection/collection.contract';
import { getSongCoverUrl } from '../../../services/songFacts/labels';
import { searchLocalLibrary, tokenizeSearchQuery } from '../../search/searchLocalLibrary';
import type { SearchCatalog } from '../../search/searchLocalLibrary';
import { useBravaisLayerRegistration } from './useBravaisLayerRegistration';
import { useBravaisPlaybackMarks } from './useBravaisPlaybackMarks';
import { collectQueuedKeys, findNowPlayingKey } from './bravaisProjection';
import { describeBravaisTrack } from './describeBravaisTrack';
import { appendSearchFillers, isSearchFillerKey, projectSearchResults } from './bravaisSearchProjection';
import { useProgressiveReveal } from './useProgressiveReveal';
import type { BravaisLayer } from './bravaisLayer';
import type { BravaisHomeSearch } from './bravaisHomeModels';
import { bravaisSearchState, setBravaisSearchResults, setBravaisSearchView, useStateBravaisSearch } from './bravaisSearchStore';
import { closeBravaisSearchState } from './bravaisSearchRoute';
import { useLyricsSearchMatches } from './useLyricsSearchMatches';
import { canOpenPlaylistPickerFor, openAddSongsToPlaylist } from '../../../stores/useAddToPlaylistStore';
import { usePlaybackStore } from '../../../stores/usePlaybackStore';
import { requestSeekOnLoad, seekPlaybackNow } from '../../../player/playerSeekCommands';

// src/library/suites/bravais/BravaisSearch.tsx
// 搜索的墙（M2-08 B）：搜索是 home 的一个状态，不是 suite 契约里的第四个 surface——它占的是首页层的槽位
// （'home'），首页层在搜索态让位（BravaisHomeDirectory 的 layerRegistration=false），退出搜索就交还。
// 结果由 searchLocalLibrary 现算，只在「提交过的查询 / 范围 / 排序 / 曲库」变化时重算，逐键打字不触发。
// 墙的形状走探索形状（四个 section 各有标题磁贴），块形状没有 section 概念。

type BravaisSearchProps = {
    localSongs: LocalSong[];
    catalog: LibraryLocalCatalogSnapshot;
    isInteractive: boolean;
    /** 首页缝里的那个搜索框（标题、占位、提交回调）：搜索层自己带一份，不借 home 的。 */
    search: BravaisHomeSearch;
    /** 打开一层本地集合（专辑 / 艺术家页）：与首页磁贴走同一个宿主入口。 */
    onOpenGridView: (collection: LocalGridViewCollectionDescriptor) => void;
};

const NO_KEYS: ReadonlySet<string> = new Set();

const BravaisSearch: FC<BravaisSearchProps> = ({ localSongs, catalog, isInteractive, search, onOpenGridView }) => {
    const { t } = useTranslation();
    const submitted = useStateBravaisSearch(state => state.submitted);

    const searchCatalog = useMemo<SearchCatalog>(() => ({
        entities: catalog.entities,
        assignments: catalog.assignments,
    }), [catalog]);

    // 歌词这一半（M3-07）：开关关着就什么都不跑，开着才有一次 worker 扫描。
    const lyricsScan = useLyricsSearchMatches(submitted);

    const results = useMemo(() => {
        if (!submitted) return null;
        return searchLocalLibrary({
            songs: localSongs,
            catalog: searchCatalog,
            query: submitted.query,
            mode: submitted.mode,
            sort: submitted.sort,
            lyricsMatches: lyricsScan.matches ?? undefined,
        });
    }, [submitted, localSongs, searchCatalog, lyricsScan.matches]);

    // 列表（C 刀）与墙读同一份结果。
    useEffect(() => { setBravaisSearchResults(results); }, [results]);

    const toResult = useCallback(
        (song: LocalSong): SongResult => buildLocalQueue([song], undefined, catalog, LIST_ROW_COVER_SIZE)[0],
        [catalog],
    );

    const songsById = useMemo(() => {
        const map = new Map<string, LocalSong>();
        for (const song of localSongs) map.set(song.id, song);
        return map;
    }, [localSongs]);

    const labels = useMemo(() => ({
        best: t('libraryBravais.searchBest'),
        tracks: t('libraryBravais.searchTracks'),
        albums: t('libraryBravais.searchAlbums'),
        artists: t('libraryBravais.searchArtists'),
        trackCount: (count: number) => t('libraryBravais.trackCount', { count }),
        album: t('libraryBravais.kind.album'),
        artist: t('libraryBravais.kind.artist'),
        lyricsHit: t('libraryBravais.searchLyricsHit'),
    }), [t]);

    // 命中行高亮用的词：与查询一致（tokenizeSearchQuery 已经 NFKC + 小写）。
    const lyricTokens = useMemo(
        () => tokenizeSearchQuery(submitted?.query ?? ''),
        [submitted?.query],
    );

    const projection = useMemo(() => (results
        ? projectSearchResults({
            results,
            songsById,
            labels,
            toResult,
            describeTrack: describeBravaisTrack,
            lyricTokens,
        })
        : null), [results, songsById, labels, toResult, lyricTokens]);

    // 补卡只是为了让墙站满，命中数仍然按 projection 算，别让占位卡混进「N 个结果」。
    const found = useMemo(() => projection?.items ?? [], [projection]);
    // 结果墙分批上屏（先一屏、随后补齐）：一次推 59 张上墙要 130–170ms，拆开之后第一帧只承担首屏。
    // 结果条数变化也算换批，换查询 / 换范围 / 换排序同理。
    const revealKey = `${submitted?.query ?? ''}|${submitted?.mode ?? ''}|${submitted?.sort ?? ''}|${submitted?.lyrics ? 1 : 0}|${found.length}`;
    const revealed = useProgressiveReveal(found, revealKey);
    const items = useMemo(
        () => (revealed.length === found.length ? appendSearchFillers(found) : [...revealed]),
        [revealed, found],
    );
    const { playbackKey, queuedPlaybackKeys } = useBravaisPlaybackMarks();
    const nowPlayingKey = useMemo(() => findNowPlayingKey(items, playbackKey), [items, playbackKey]);
    const queuedKeys = useMemo(
        () => (queuedPlaybackKeys.size ? collectQueuedKeys(items, queuedPlaybackKeys) : NO_KEYS),
        [items, queuedPlaybackKeys],
    );

    const trackIndexOf = useCallback((key: string) => (
        results ? results.tracks.findIndex(track => track.key === key) : -1
    ), [results]);
    const albumOf = useCallback((key: string) => (results ? results.albums.find(album => album.key === key) ?? null : null), [results]);
    const artistOf = useCallback((key: string) => (results ? results.artists.find(artist => artist.key === key) ?? null : null), [results]);

    const playbackRoute = usePlaybackStore(state => state.playbackRoute);

    // 单曲点击：它成为当前曲，其余结果按墙上的顺序接在后面（播放全部 = 同样的队列，从第一首开始）。
    // 歌词搜索点开的歌落到命中行（M3-07 L3）：HiFi 路线有 pendingSeek 直接发，
    // Web 路线先记下位置，等 <audio> 的 loadedmetadata 再落（见 playerSeekCommands）。
    const playIndex = useCallback((index: number) => {
        if (!results || index < 0 || index >= results.tracks.length) return;
        const ordered = [results.tracks[index], ...results.tracks.slice(0, index), ...results.tracks.slice(index + 1)];
        const queue = buildLocalQueue(ordered.map(track => track.song), undefined, catalog);
        playSongNow(queue[0], queue);
        const hitLine = ordered[0].lyricsHit?.lines[0]?.startTime;
        if (typeof hitLine === 'number' && hitLine > 0) {
            if (playbackRoute === 'hifi') seekPlaybackNow(hitLine);
            else requestSeekOnLoad(hitLine);
        }
    }, [results, catalog, playbackRoute]);

    const onPlayItem = useCallback((key: string) => { playIndex(trackIndexOf(key)); }, [playIndex, trackIndexOf]);

    // 列表行上的五角星（添加到歌单）：搜索到的单曲同样能进应用歌单选择器。
    const songOfKey = useCallback((key: string) => {
        const index = trackIndexOf(key);
        const localSong = index >= 0 ? results?.tracks[index]?.song : undefined;
        return localSong ? toResult(localSong) : undefined;
    }, [results, toResult, trackIndexOf]);
    const canSaveItemToPlaylist = useCallback((key: string) => {
        const song = songOfKey(key);
        return song !== undefined && canOpenPlaylistPickerFor(song);
    }, [songOfKey]);
    const onSaveItemToPlaylist = useCallback((key: string) => {
        const song = songOfKey(key);
        if (song && canOpenPlaylistPickerFor(song)) openAddSongsToPlaylist([song]);
    }, [songOfKey]);

    const onEnqueueItem = useCallback((key: string) => {
        const index = trackIndexOf(key);
        if (!results || index < 0) return;
        appendToPlayQueue(buildLocalQueue([results.tracks[index].song], undefined, catalog));
    }, [results, trackIndexOf, catalog]);

    // 打开专辑 / 艺术家：交给 core 的集合导航（与墙上的磁贴同一条路）。
    /** 一行本地集合的描述：搜索结果的专辑 / 艺术家桶和首页磁贴是同一套字段。 */
    const toLocalCollection = useCallback((
        kind: 'album' | 'artist',
        bucket: { entityId: string | null; name: string; songIds: string[]; coverSongId: string | null; year: number | null },
        description: string,
    ): LocalGridViewCollectionDescriptor => {
        const coverSong = bucket.coverSongId ? songsById.get(bucket.coverSongId) : undefined;
        return {
            source: 'local',
            type: kind,
            id: bucket.entityId ?? `${kind}:${bucket.name}`,
            ...(bucket.entityId ? { entityId: bucket.entityId } : {}),
            name: bucket.name,
            description,
            songIds: bucket.songIds,
            trackCount: bucket.songIds.length,
            ...(coverSong ? { coverUrl: getSongCoverUrl(toResult(coverSong)) } : {}),
            ...(bucket.year ? { albumYear: bucket.year } : {}),
        };
    }, [songsById, toResult]);

    const onOpenAlbum = useCallback((key: string) => {
        const album = albumOf(key);
        if (!album) return;
        // 没有实体（按专辑名派生的桶）时没有那一层可进：退回去把它当队列起播。
        if (!album.entityId) {
            const songs = album.songIds.map(id => songsById.get(id)).filter((song): song is LocalSong => Boolean(song));
            const queue = buildLocalQueue(songs, undefined, catalog);
            if (queue.length) playSongNow(queue[0], queue);
            return;
        }
        onOpenGridView(toLocalCollection('album', album, album.artistNames.join(', ')));
    }, [albumOf, onOpenGridView, toLocalCollection, songsById, catalog]);

    const onOpenArtist = useCallback((key: string) => {
        const artist = artistOf(key);
        if (!artist) return;
        if (!artist.entityId) {
            const songs = artist.songIds.map(id => songsById.get(id)).filter((song): song is LocalSong => Boolean(song));
            const queue = buildLocalQueue(songs, undefined, catalog);
            if (queue.length) playSongNow(queue[0], queue);
            return;
        }
        onOpenGridView(toLocalCollection('artist', artist, t('libraryBravais.trackCount', { count: artist.songIds.length })));
    }, [artistOf, onOpenGridView, toLocalCollection, songsById, catalog, t]);

    const onOpenItem = useCallback((key: string) => {
        if (isSearchFillerKey(key)) return;
        if (key.startsWith('album:')) onOpenAlbum(key);
        else if (key.startsWith('artist:')) onOpenArtist(key);
        else onPlayItem(key);
    }, [onOpenAlbum, onOpenArtist, onPlayItem]);

    const seamSearch = useMemo<BravaisHomeSearch>(
        () => ({ ...search, initialQuery: submitted?.query ?? '' }),
        [search, submitted],
    );

    const seam = useMemo(() => ({
        title: submitted?.query ?? '',
        crumb: t('libraryBravais.crumbSearch'),
        meta: results ? t('libraryBravais.searchMeta', { count: results.matchedTotal }) : '',
        status: results && found.length === 0
            ? (results.truncated ? t('libraryBravais.searchTruncated') : t('libraryBravais.searchEmpty'))
            : undefined,
        search: seamSearch,
    }), [submitted, results, found.length, t, seamSearch]);

    const layer = useMemo<BravaisLayer>(() => ({
        key: 'search',
        sessionKey: `search:${submitted?.query ?? ''}:${submitted?.mode ?? ''}:${submitted?.sort ?? ''}`,
        surface: 'search',
        mode: 'finite',
        items,
        seam,
        isInteractive,
        focusedEntryKey: null,
        nowPlayingKey,
        queuedKeys,
        onOpenItem,
        onPlayItem,
        onEnqueueItem,
        canSaveItemToPlaylist,
        onSaveItemToPlaylist,
        onFocusEntry: undefined,
        // Esc 阶梯（M2-08 C）：结果还在列表里时先收回墙；墙再按 Esc 才退出搜索。
        // 墙的键盘模型只认得「搜索」这一级（bravaisKeyboardModel），列表 → 墙只有这里知道。
        onBack: () => {
            if (bravaisSearchState().view === 'list') {
                setBravaisSearchView('wall');
                return;
            }
            // 最后一级：退出搜索 = 地址退回搜索前的页面（宿主做）；宿主没接时只收套件状态。
            search.onExit?.();
            closeBravaisSearchState();
        },
        wall: {
            filterKey: 'search',
            loading: false,
            // 一条都没搜到：让墙上写出原因（空墙的说明只在层里没有条目时出现）
            ...(found.length === 0 ? { hint: { title: t('libraryBravais.searchEmpty') } } : {}),
        },
        // 分区标题（最佳匹配 / 单曲 / 专辑 / 艺术家）留给列表模式：探索形状把「一个 section 一块地」原样搬上来，
        // 结果只有一两条时那块地会摊成一张巨大的磁贴（专辑/艺术家常常只有一条）。墙上先按有限墙平铺，
        // 顺序就是 最佳匹配 → 单曲 → 专辑 → 艺术家。
    }), [submitted, items, seam, isInteractive, nowPlayingKey, queuedKeys, onOpenItem, onPlayItem, onEnqueueItem, canSaveItemToPlaylist, onSaveItemToPlaylist, search, found.length, t]);

    // 没提交过查询时不占槽位：搜的是「回车之后」的墙，点开搜索框时首页墙还在原处。
    useBravaisLayerRegistration('home', layer, submitted !== null);

    return null;
};

export default BravaisSearch;
