import type { LocalSong } from '../../../types';
import type { WallSection } from '../../../components/app/lattice/wallLayout';
import type { SearchResults, SearchTrackResult } from '../../search/searchLocalLibrary';
import type { SongResult } from '../../../types';
import type { BravaisItem } from './bravaisLayer';
import { formatYearBadge } from './bravaisProjection';
import type { TrackDescription } from './bravaisProjection';
import { formatCollectionBadge, resolveBravaisTileForm, resolveCollectionTrackCount } from './bravaisTileForm';
import { formatDuration } from './bravaisProjection';
import { splitLyricHighlight } from '../../search/lyricHighlight';

// src/library/suites/bravais/bravaisSearchProjection.ts
// 搜索结果 → 墙上的磁贴条目 + section（M2-08 B）。纯函数：条目、section、标题磁贴都在这里排好，
// BravaisSearch 只负责算结果、注册层、接播放。
// section 用的是探索墙的形状（explore，见 bravaisWallShape 的 createExploreShape）：只有它给每个 section 一块
// 「地」和一张标题磁贴；块形状（BRAVAIS_BLOCK_SHAPE）没有 section 概念，四个 section 排不出来。
// 「最佳匹配」不是另算一遍的混排，而是把最高分的几首单曲提到最前面：同一条目只出现一次，墙上不重复。

/** 墙上 section 的标题文案。 */
export type BravaisSearchLabels = {
    best: string;
    tracks: string;
    albums: string;
    artists: string;
    /** 「N 首」。 */
    trackCount: (count: number) => string;
    /** 专辑 / 艺术家徽标上的种类名（「专辑」「艺术家」）。 */
    album: string;
    artist: string;
    /** 歌词命中的磁贴徽标（M3-07）；老调用点不给也没有关系。 */
    lyricsHit?: string;
};

export type BravaisSearchProjectionInput = {
    results: SearchResults;
    /** 结果里引用的歌（专辑 / 艺术家的封面那首也要能查到）。 */
    songsById: ReadonlyMap<string, LocalSong>;
    labels: BravaisSearchLabels;
    /** LocalSong → SongResult（播放、封面、时长都走它）。 */
    toResult: (song: LocalSong) => SongResult;
    describeTrack: (track: SongResult) => TrackDescription;
    /** 命中词（tokenizeSearchQuery 的输出），用来给列表行里的命中行分段高亮；不给就整行不亮。 */
    lyricTokens?: readonly string[];
};

export type BravaisSearchProjection = {
    items: BravaisItem[];
    sections: WallSection[];
    /** 与 sections 一一对应的标题磁贴（BravaisLayerShape.headings）。 */
    headings: BravaisItem[];
};

/** 最佳匹配里最多提几首（再多就喧宾夺主，单曲 section 里还有）。 */
const BEST_TRACK_COUNT = 3;

const SEARCH_SECTION_KEYS = { best: 'search:best', tracks: 'search:tracks', albums: 'search:albums', artists: 'search:artists' } as const;

const headingItem = (key: string, title: string): BravaisItem => ({ key, kind: 'feed', title, subtitle: '', badge: '' });

/**
 * 结果少于半屏时，后面补几张「没有内容的卡」：它们只有一张程序化封面，点了什么也不做。
 *
 * 为什么不让墙自己留白：有限墙的排法是按条目数算的，一两条结果会被排到很远的一侧，
 * 剩下大半面墙是空的，看起来像坏了。补齐到 SEARCH_FILLER_TARGET 之后，墙至少是满的。
 */
export const SEARCH_FILLER_TARGET = 30;

export const appendSearchFillers = (items: readonly BravaisItem[]): BravaisItem[] => {
    if (items.length === 0 || items.length >= SEARCH_FILLER_TARGET) return [...items];
    const fillers: BravaisItem[] = [];
    for (let i = 0; i < SEARCH_FILLER_TARGET - items.length; i += 1) {
        fillers.push({
            // 稳定 key：同一个查询每次补的都是同一批卡，不会因为重排把封面换掉
            key: `filler:${i}`,
            // feed + direct 落在「满版海报」那种样子上，和歌曲卡一样，但没有内容可画
            kind: 'feed',
            direct: true,
            title: '',
            subtitle: '',
            badge: '',
        });
    }
    return [...items, ...fillers];
};

export const isSearchFillerKey = (key: string): boolean => key.startsWith('filler:');

export const projectSearchResults = ({
    results,
    songsById,
    labels,
    toResult,
    describeTrack,
    lyricTokens,
}: BravaisSearchProjectionInput): BravaisSearchProjection => {
    const items: BravaisItem[] = [];
    const sections: WallSection[] = [];
    const headings: BravaisItem[] = [];

    const pushSection = (key: string, title: string, entries: Array<{ index: number; kind: WallSection['entries'][number]['kind'] }>) => {
        if (entries.length === 0) return;
        sections.push({ key, heading: title, entries });
        headings.push(headingItem(`heading:${key}`, title));
    };

    const trackItem = (track: SearchTrackResult, _index: number, _total: number): BravaisItem | null => {
        const description = describeTrack(toResult(track.song));
        if (!description.playbackKey) return null;
        // 命中行只画第一行：列表行高固定 44px，两行会把标题挤出去（墙上有「歌词命中」徽标补足）。
        const firstHit = track.lyricsHit?.lines[0];
        const lyricsLines = firstHit
            ? [{ segments: splitLyricHighlight(firstHit.text, lyricTokens ?? []) }]
            : undefined;
        return {
            key: track.key,
            kind: 'track',
            title: track.song.title,
            subtitle: description.artists.join(', ') || description.album,
            coverUrl: description.coverUrl,
            // 歌词命中优先于年份：这一趟搜索就是为它来的，年份它自己还会在别处出现。
            badge: track.lyricsHit ? labels.lyricsHit ?? '' : formatYearBadge(description.year),
            playbackKey: description.playbackKey,
            album: description.album || undefined,
            artists: description.artists,
            durationLabel: formatDuration(description.durationMs),
            unavailable: description.unavailable || undefined,
            ...(lyricsLines ? { lyricsLines } : {}),
        };
    };

    const trackCount = results.tracks.length;
    const bestCount = results.mode === 'all' ? Math.min(BEST_TRACK_COUNT, trackCount) : 0;

    if (bestCount > 0) {
        const entries: Array<{ index: number; kind: 'song' }> = [];
        for (let index = 0; index < bestCount; index += 1) {
            const item = trackItem(results.tracks[index], index, trackCount);
            if (!item) continue;
            entries.push({ index: items.length, kind: 'song' });
            items.push(item);
        }
        pushSection(SEARCH_SECTION_KEYS.best, labels.best, entries);
    }

    if (results.tracks.length > bestCount) {
        const entries: Array<{ index: number; kind: 'song' }> = [];
        for (let index = bestCount; index < results.tracks.length; index += 1) {
            const item = trackItem(results.tracks[index], index, trackCount);
            if (!item) continue;
            entries.push({ index: items.length, kind: 'song' });
            items.push(item);
        }
        pushSection(SEARCH_SECTION_KEYS.tracks, labels.tracks, entries);
    }

    if (results.albums.length > 0) {
        const entries: Array<{ index: number; kind: 'album' }> = [];
        for (const album of results.albums) {
            const coverSong = album.coverSongId ? songsById.get(album.coverSongId) : undefined;
            const collectionCount = resolveCollectionTrackCount(resolveBravaisTileForm({ kind: 'album' }), album.songIds.length);
            const item: BravaisItem = {
                key: album.key,
                kind: 'album',
                title: album.name,
                subtitle: album.artistNames.join(', '),
                coverUrl: coverSong ? describeTrack(toResult(coverSong)).coverUrl : undefined,
                badge: formatCollectionBadge(labels.album, collectionCount),
            };
            if (collectionCount !== undefined) item.trackCountLabel = labels.trackCount(collectionCount);
            entries.push({ index: items.length, kind: 'album' });
            items.push(item);
        }
        pushSection(SEARCH_SECTION_KEYS.albums, labels.albums, entries);
    }

    if (results.artists.length > 0) {
        const entries: Array<{ index: number; kind: 'artist' }> = [];
        for (const artist of results.artists) {
            const coverSong = artist.coverSongId ? songsById.get(artist.coverSongId) : undefined;
            entries.push({ index: items.length, kind: 'artist' });
            items.push({
                key: artist.key,
                kind: 'artist',
                title: artist.name,
                subtitle: artist.aliases.filter(alias => alias !== artist.name).join(', '),
                coverUrl: coverSong ? describeTrack(toResult(coverSong)).coverUrl : undefined,
                badge: formatCollectionBadge(labels.artist, resolveCollectionTrackCount('portrait', artist.songIds.length)),
            });
        }
        pushSection(SEARCH_SECTION_KEYS.artists, labels.artists, entries);
    }

    return { items, sections, headings };
};

/** 搜索结果里的歌 id 集合（含专辑 / 艺术家拿来画封面的那首）。 */
export const searchResultSongIds = (results: SearchResults): Set<string> => {
    const ids = new Set<string>();
    for (const track of results.tracks) ids.add(track.song.id);
    for (const album of results.albums) if (album.coverSongId) ids.add(album.coverSongId);
    for (const artist of results.artists) if (artist.coverSongId) ids.add(artist.coverSongId);
    return ids;
};
