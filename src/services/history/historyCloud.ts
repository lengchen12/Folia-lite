import type { LocalSong } from '../../types';
import type { HistoryRankedItem } from './historyBoard';

// src/services/history/historyCloud.ts
// 「您常听这些」那张卡的三份榜单：歌曲 / 艺人 / 专辑，各自取前十个，带播放次数与一张封面。
//
// 口径与门卡一致：排序一律取窗口内的播放次数（`HistoryRankedItem.plays`），
// 艺人、专辑按名字归并（一首歌只算给第一位艺人），封面取该名字下第一首有封面的歌。

export type HistoryCloudEntry = {
    id: string;
    label: string;
    plays: number;
    coverUrl?: string;
};

export type HistoryTopCloud = {
    songs: readonly HistoryCloudEntry[];
    artists: readonly HistoryCloudEntry[];
    albums: readonly HistoryCloudEntry[];
};

/** 一张卡上只放十个词、十张缩略图。 */
export const HISTORY_CLOUD_LIMIT = 10;

const EMPTY_CLOUD: HistoryTopCloud = { songs: [], artists: [], albums: [] };

export const emptyHistoryTopCloud = (): HistoryTopCloud => EMPTY_CLOUD;

/** 一首歌归到哪位艺人名下：取第一位（多艺人合唱时后面那些不上榜，和门卡同口径）。 */
const artistNameOf = (song: LocalSong | undefined) => (
    song?.importedMetadata.artistNames.at(0)?.trim() ?? ''
);

const albumNameOf = (song: LocalSong | undefined) => (song?.importedMetadata.albumName?.trim() ?? '');

type Bucket = { id: string; label: string; plays: number; coverUrl?: string };

const accumulate = (
    buckets: Map<string, Bucket>,
    key: string,
    plays: number,
    coverUrl: string | undefined,
) => {
    if (!key) return;
    const bucket = buckets.get(key);
    if (bucket) {
        bucket.plays += plays;
        if (!bucket.coverUrl && coverUrl) bucket.coverUrl = coverUrl;
        return;
    }
    buckets.set(key, { id: key, label: key, plays, coverUrl });
};

const toRanked = (buckets: Map<string, Bucket>, limit: number): HistoryCloudEntry[] => (
    [...buckets.values()]
        .sort((a, b) => (b.plays - a.plays) || a.label.localeCompare(b.label))
        .slice(0, limit)
);

export type HistoryTopCloudInput = {
    /** 窗口内按播放次数降序的单曲榜（`historyBoard` 的 `topSongs`）。 */
    ranked: readonly HistoryRankedItem[];
    songsById: ReadonlyMap<string, LocalSong>;
    /** 封面解析器；调用方传 `getPreferredLocalSongCoverUrl`，测试里可以直接给表。 */
    coverFor?: (song: LocalSong) => string | undefined;
    limit?: number;
};

export const buildHistoryTopCloud = ({
    ranked,
    songsById,
    coverFor,
    limit = HISTORY_CLOUD_LIMIT,
}: HistoryTopCloudInput): HistoryTopCloud => {
    if (ranked.length === 0) return EMPTY_CLOUD;

    const songs: Bucket[] = [];
    const artists = new Map<string, Bucket>();
    const albums = new Map<string, Bucket>();

    for (const item of ranked) {
        const song = songsById.get(item.id);
        const coverUrl = song && coverFor ? coverFor(song) : undefined;
        const title = song?.title.trim() || item.id;
        // 单曲不去重（榜里已经是一首一条），但要挡住空播放次数与同名条目。
        if (item.plays > 0 && songs.length < limit) {
            songs.push({ id: item.id, label: title, plays: item.plays, coverUrl });
        }
        accumulate(artists, artistNameOf(song), item.plays, coverUrl);
        accumulate(albums, albumNameOf(song), item.plays, coverUrl);
    }

    return {
        songs,
        artists: toRanked(artists, limit),
        albums: toRanked(albums, limit),
    };
};
