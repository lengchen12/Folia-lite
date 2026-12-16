// src/services/discover/discoverSnapshot.ts
//
// A3：探索墙首屏快照。上次把探索页算出来的区块落进既有缓存通道（`api_cache`，键
// `discover_wall_v1_<playlist>`），下次启动先读它把墙画出来（标 stale），真库读完后背景替换。
// 歌单、nonce（「换一批」）或日期变了即视为过期并删掉：快照里的区块是那天、那一次 seed 画出来的。
//
// 区块里的歌是摘要行（`getLocalSongs()` 本来就不带歌词正文），快照不额外放大存储。

import type { DiscoverSection, SmartPlaylistId } from '../../types/localDiscover';
import { putCacheEntry, readCacheEntry, removeCacheEntry } from '../repositories/cacheRepository';
import { dayKeyOf } from './seededDraw';

const SNAPSHOT_KEY_PREFIX = 'discover_wall_v1_';

export type DiscoverSnapshot = {
    version: 1;
    playlist: SmartPlaylistId;
    nonce: number;
    /** 画这张墙的那一天（`dayKeyOf(now)`），换日即弃。 */
    day: string;
    savedAt: number;
    sections: DiscoverSection[];
};

const snapshotKey = (playlist: SmartPlaylistId): string => `${SNAPSHOT_KEY_PREFIX}${playlist}`;

export const saveDiscoverSnapshot = async (
    snapshot: Omit<DiscoverSnapshot, 'version' | 'savedAt'>,
): Promise<void> => {
    const entry: DiscoverSnapshot = {
        version: 1,
        savedAt: Date.now(),
        ...snapshot,
    };
    await putCacheEntry(snapshotKey(snapshot.playlist), entry);
};

export const readDiscoverSnapshot = async (
    playlist: SmartPlaylistId,
    { nonce, now = Date.now() }: { nonce: number; now?: number },
): Promise<DiscoverSnapshot | null> => {
    let cached: unknown;
    try {
        cached = await readCacheEntry<unknown>(snapshotKey(playlist));
    } catch {
        return null;
    }
    if (!cached) return null;
    const snapshot = cached as Partial<DiscoverSnapshot>;
    const valid = snapshot.version === 1
        && snapshot.playlist === playlist
        && snapshot.nonce === nonce
        && snapshot.day === dayKeyOf(now)
        && Array.isArray(snapshot.sections);
    if (!valid) {
        await removeCacheEntry(snapshotKey(playlist)).catch(() => undefined);
        return null;
    }
    return snapshot as DiscoverSnapshot;
};
