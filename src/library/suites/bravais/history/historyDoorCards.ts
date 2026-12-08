import type { LocalSong } from '../../../../types';
import type { LibraryHomeCard } from '../../../core/home/homeModel.contract';
import type { HistoryBoardSnapshot } from '../../../../services/history/historyBoard';

// src/library/suites/bravais/history/historyDoorCards.ts
// 历史看板右手边那面墙：十四张以内的卡，全部是「能点开成自己那一页」的专辑 / 艺人卡。
//
// 四种来源（顺序即墙上的顺序）：
//  1. 最常听歌曲 TOP 10 / 20 / 30 —— 三张虚拟专辑，马赛克封面，点开是专辑海报；
//  2. 某一天播完至少五首的那几天 —— 每天一张虚拟专辑，标题就是日期；
//  3. 最常播放的专辑 —— 最多三张，就是专辑视图里那种卡（带专辑实体，点开是这张专辑）；
//  4. 最常播放的艺人 —— 最多三张，就是艺人视图里那种卡（带艺人实体，点开是这位艺人）。
//
// 所有顺序只认快照（窗口口径），不在这里另算一遍终身计数：两套口径并排放在页面上必然对不上。

export type HistoryDoorInput = {
    /** 还没读完库时是 null：这时门卡区留空，不要先闪一版别的口径。 */
    snapshot: HistoryBoardSnapshot | null;
    songsById: ReadonlyMap<string, LocalSong>;
    t: (key: string, options?: Record<string, unknown>) => string;
    /** 卡片预览封面：由调用方注入（解析封面资源要看运行环境），缺席时卡片不带封面。 */
    coverUrlFor?: (songs: readonly LocalSong[]) => string | undefined;
};

type DoorKind = 'album' | 'artist';

type Door = {
    id: string;
    name: string;
    description?: string;
    kind: DoorKind;
    songs: LocalSong[];
    /** 实体卡（专辑 / 艺人）带曲库实体 id：点开走这个实体自己的那一页。 */
    entityId?: string;
    coverUrl?: string;
};

/** TOP 三张卡的档位。 */
const TOP_TIERS = [10, 20, 30] as const;

/** 快照里的一串歌曲 id → 屏幕上的歌（映射不到的直接跳过：歌被删了、换了库、或者 id 只在旧事件里）。 */
const songsForIds = (ids: readonly string[], songsById: ReadonlyMap<string, LocalSong>): LocalSong[] => {
    const songs: LocalSong[] = [];
    for (const id of ids) {
        const song = songsById.get(id);
        if (song) songs.push(song);
    }
    return songs;
};

/** 天号 → `2026-11-20`。按 UTC 读字段（天号的日历基准就是 UTC+4 点），与热力图同一套。 */
const dayLabelOf = (day: number): string => {
    const date = new Date(day * 86_400_000 + 4 * 3_600_000);
    const year = date.getUTCFullYear();
    const month = String(date.getUTCMonth() + 1).padStart(2, '0');
    const dateOfMonth = String(date.getUTCDate()).padStart(2, '0');
    return `${year}-${month}-${dateOfMonth}`;
};

export const buildHistoryDoors = ({ snapshot, songsById, t, coverUrlFor }: HistoryDoorInput): Door[] => {
    if (!snapshot) return [];
    const doors: Door[] = [];
    const facts = (count: number) => t('historyBoard.doorFacts', { count });

    // 1. 最常听歌曲：10 / 20 / 30 三档。不足档位的就不出（20 张榜不足二十首时，那张卡和上一张是同一批歌）。
    for (const tier of TOP_TIERS) {
        const songs = songsForIds(snapshot.topSongs.slice(0, tier).map(item => item.id), songsById);
        if (songs.length === 0) continue;
        if (tier > TOP_TIERS[0] && songs.length < tier) continue;
        doors.push({
            id: `history-top${tier}`,
            name: t('historyBoard.doorTop', { count: tier }),
            description: facts(songs.length),
            kind: 'album',
            songs,
            coverUrl: coverUrlFor?.(songs),
        });
    }

    // 2. 某一天：播完至少五首的那几天（快照已经排好序、封了五张）。
    for (const entry of snapshot.dayPlaybacks) {
        const songs = songsForIds(entry.songIds, songsById);
        if (songs.length === 0) continue;
        doors.push({
            id: `history-day-${entry.day}`,
            name: t('historyBoard.dayAlbum', { date: dayLabelOf(entry.day) }),
            description: facts(songs.length),
            kind: 'album',
            songs,
            coverUrl: coverUrlFor?.(songs),
        });
    }

    // 3. 最常播放的专辑：就是专辑视图里的那种卡，只是曲目按榜单排好。
    for (const card of snapshot.topAlbumCards) {
        const songs = songsForIds(card.songIds, songsById);
        if (songs.length === 0) continue;
        doors.push({
            id: `history-album-${card.id}`,
            name: card.name,
            description: facts(songs.length),
            kind: 'album',
            entityId: card.id,
            songs,
            coverUrl: coverUrlFor?.(songs),
        });
    }

    // 4. 最常播放的艺人：艺人视图里的那种卡。
    for (const card of snapshot.topArtistCards) {
        const songs = songsForIds(card.songIds, songsById);
        if (songs.length === 0) continue;
        doors.push({
            id: `history-artist-${card.id}`,
            name: card.name,
            description: facts(songs.length),
            kind: 'artist',
            entityId: card.id,
            songs,
            coverUrl: coverUrlFor?.(songs),
        });
    }

    return doors;
};

/**
 * 门卡 → 首页卡片：`raw` 是一组歌，打开走既有路径（与「全部歌曲」同一支）。
 *
 * `type` 决定点开落在哪一页：`album` 走专辑海报 + 拼贴封面，`artist` 走艺人页；
 * 实体卡再带上 `entityId`，于是那一页认得出自己是谁（封面、介绍、全部曲目都由实体自己给）。
 */
export const buildHistoryDoorCards = (input: HistoryDoorInput): LibraryHomeCard[] => buildHistoryDoors(input)
    .filter(door => door.songs.length > 0)
    .map(door => {
        const raw = {
            id: door.id,
            name: door.name,
            type: door.kind,
            coverUrl: door.coverUrl,
            description: door.description,
            trackCount: door.songs.length,
            songs: door.songs,
            isVirtual: true,
            ...(door.entityId ? { entityId: door.entityId } : {}),
        };
        return {
            id: door.id,
            name: door.name,
            description: door.description,
            trackCount: door.songs.length,
            type: door.kind,
            coverUrl: door.coverUrl,
            isVirtual: true,
            trackIds: door.songs.map(song => song.id),
            raw,
        };
    });
