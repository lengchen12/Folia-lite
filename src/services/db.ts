import type { LocalLibrarySnapshot, LocalSong } from '../types';
import type { MigrationResult } from '../utils/lyrics/renderHints';
import { appDatabase } from './appDatabase';
import { markStartupOnce } from './debug/startupTrace';
import type { SessionData } from './dbTypes';
import {
  assignImportedSongs,
  deleteSongAssignment,
  deleteSongAssignments,
  ensureLocalLibraryInitialized,
} from './localLibraryCatalogService';
import {
  clearBrowserCacheByCategory,
  clearCacheTables,
  getBrowserCacheUsageByCategory,
  getCacheKeysByPrefix,
  putCacheEntry,
  readCacheEntriesByKey,
  readCacheEntriesByPrefix,
  readCacheEntry,
  removeCacheEntries,
  removeCacheEntriesByPrefix,
  removeCacheEntry,
  type CacheCategory,
  type CacheTableName,
} from './repositories/cacheRepository';
import {
  readLocalSong,
  readLocalSongSummaries,
  readLocalSongs,
} from './repositories/localSongRepository';
import { clearSessionValues, putSessionValue, readSession } from './repositories/sessionRepository';
import { readThemeRegistryEntries, writeThemeRegistryEntries } from './repositories/themeRegistryRepository';
import { clearCoverAssets, getCoverAssetUsage } from './binaryAssetStore';
import { clearLocalCoverBinaries } from './localCoverBinaryStore';
import {
  cancelLocalCoverAssetMigration,
  resetLocalCoverAssetRuntime,
} from './localCoverAssetService';

// src/services/db.ts
// Keeps the historical storage API stable while delegating every IndexedDB operation to Dexie repositories.

export type { CacheData, SessionData } from './dbTypes';
export { getCacheKeysByPrefix, removeCacheEntries, removeCacheEntriesByPrefix };

const hasElectronAudioCacheBridge = () => (
  typeof window !== 'undefined' &&
  Boolean(window.electron?.getAudioCacheUsage && window.electron?.clearAudioCache)
);

const hasElectronAudioCacheStatsBridge = () => (
  typeof window !== 'undefined' && Boolean(window.electron?.getAudioCacheStats)
);

export const saveSessionData = async (key: keyof SessionData, value: unknown): Promise<void> => {
  try {
    await putSessionValue(key, value);
  } catch (error) {
    console.error('[DB] Failed to save to DB', error);
  }
};

export const getSessionData = async (): Promise<SessionData> => {
  try {
    return await readSession();
  } catch (error) {
    console.error('[DB] Failed to read DB', error);
    return {};
  }
};

export const clearSession = async (): Promise<void> => {
  try {
    await clearSessionValues();
  } catch (error) {
    console.error('[DB] Failed to clear DB', error);
  }
};

export const saveToCache = async (
  key: string,
  data: unknown,
  options?: { requireSuccess: boolean },
): Promise<void> => {
  try {
    await putCacheEntry(key, data);
  } catch (error) {
    if (options?.requireSuccess) throw error;
    console.error('[DB] Cache save failed', error);
  }
};

export const getFromCache = async <T>(key: string): Promise<T | null> => {
  try {
    return await readCacheEntry<T>(key);
  } catch {
    return null;
  }
};

export const getCacheEntriesByPrefix = async <T>(prefix: string): Promise<Array<{ key: string; data: T; timestamp: number }>> => {
  try {
    return await readCacheEntriesByPrefix<T>(prefix);
  } catch (error) {
    console.error('[DB] Cache prefix scan failed', error);
    return [];
  }
};

export const getCacheEntriesByKey = async <T>(
  predicate: (key: string) => boolean,
  tableNames?: CacheTableName[],
): Promise<Array<{ key: string; data: T; timestamp: number }>> => {
  try {
    return await readCacheEntriesByKey<T>(predicate, tableNames);
  } catch (error) {
    console.error('[DB] Cache key scan failed', error);
    return [];
  }
};

export const getFromCacheWithMigration = async <T>(
  key: string,
  migrate: (data: T) => MigrationResult<T>,
  options?: { forUpdate: boolean },
): Promise<T | null> => {
  // A read-modify-write must distinguish a missing record from a failed read.
  // Its own write includes the migration, so a background write would race it.
  const cached = options?.forUpdate ? await readCacheEntry<T>(key) : await getFromCache<T>(key);
  if (!cached) return null;
  const migration = migrate(cached);
  if (migration.changed && !options?.forUpdate) {
    void saveToCache(key, migration.value).catch((error: unknown) => {
      console.warn(`[DB] Failed to write back migrated cache entry: ${key}`, error);
    });
  }
  return migration.value;
};

export const removeFromCache = async (key: string): Promise<void> => {
  try {
    await removeCacheEntry(key);
  } catch (error) {
    console.error('[DB] Cache remove failed', error);
  }
};

export const getThemeRegistryEntries = readThemeRegistryEntries;
export const upsertThemeRegistryEntries = writeThemeRegistryEntries;

export const clearCache = async (preserveKeys: string[] = []): Promise<void> => {
  try {
    await clearCacheTables(preserveKeys);
    if (hasElectronAudioCacheBridge() && !preserveKeys.some(key => key.startsWith('audio_'))) {
      await window.electron?.clearAudioCache();
    }
    if (!preserveKeys.some(key => key.startsWith('cover_'))) await clearCoverAssets();
  } catch (error) {
    console.error('[DB] Clear cache failed', error);
  }
};

export const getCacheUsageByCategory = async (): Promise<{
  playlist: number;
  lyrics: number;
  cover: number;
  media: number;
  analysis: number;
  volumeBalance: number;
  mediaCount: number;
}> => {
  try {
    const usage = await getBrowserCacheUsageByCategory();
    if (hasElectronAudioCacheStatsBridge()) {
      const stats = await window.electron?.getAudioCacheStats();
      usage.media += stats?.size ?? 0;
      usage.mediaCount += stats?.count ?? 0;
    } else if (hasElectronAudioCacheBridge()) {
      usage.media += (await window.electron?.getAudioCacheUsage()) ?? 0;
    }
    usage.cover += await getCoverAssetUsage();
    return usage;
  } catch {
    return { playlist: 0, lyrics: 0, cover: 0, media: 0, analysis: 0, volumeBalance: 0, mediaCount: 0 };
  }
};

export const clearCacheByCategory = async (category: CacheCategory): Promise<void> => {
  try {
    await clearBrowserCacheByCategory(category);
    if (category === 'media' && hasElectronAudioCacheBridge()) {
      await window.electron?.clearAudioCache();
    }
    if (category === 'cover') await clearCoverAssets();
  } catch (error) {
    console.error('[DB] Failed to clear cache by category', error);
  }
};

export const saveLocalSong = async (song: LocalSong): Promise<void> => {
  await ensureLocalLibraryInitialized();
  await assignImportedSongs([song]);
};

export const saveLocalSongs = async (songs: LocalSong[]): Promise<void> => {
  await ensureLocalLibraryInitialized();
  await assignImportedSongs(songs);
};

// 启动期曲库初始化只值得真跑一次：它要整表读 local_music 与 local_library_assignments 的主键。
// 失败的 Promise 不缓存，下一次调用会重试。
let localLibraryInitOnce: Promise<void> | null = null;
// 并发读曲库共用同一次读：启动期 useLocalLibrary 与会话恢复都会在首帧后马上要一遍。
let localSongsInFlight: Promise<LocalLibraryRead> | null = null;
// 会话级摘要缓存：曲库行只在 local_music 变化时才要重读（localMusicRevision 每次写入 +1）。
let localSongsCache: { revision: number; songs: LocalSong[] } | null = null;

const ensureLocalLibraryInitializedOnce = (): Promise<void> => {
  if (!localLibraryInitOnce) {
    localLibraryInitOnce = ensureLocalLibraryInitialized().catch((error: unknown) => {
      localLibraryInitOnce = null;
      throw error;
    });
  }
  return localLibraryInitOnce;
};

/** 让下一次读曲库重新做初始化（清库、恢复备份这类会整批写 local_music 的路径用）。 */
export const invalidateLocalLibraryInitialization = (): void => {
  localLibraryInitOnce = null;
  localSongsInFlight = null;
  localSongsCache = null;
};

export type LocalLibraryRead = {
  songs: LocalSong[];
  /**
   * False when the read itself failed (database closed, quota error, a broken row). The list is
   * empty in that case, which is indistinguishable from an empty library unless the caller looks
   * here — and a caller that writes back what it derives from the list must look here.
   */
  ok: boolean;
};

export const readLocalLibrary = async (): Promise<LocalLibraryRead> => {
  if (localSongsCache && localSongsCache.revision === appDatabase.localMusicRevision) {
    return { songs: structuredClone(localSongsCache.songs), ok: true };
  }
  if (!localSongsInFlight) {
    localSongsInFlight = (async () => {
      markStartupOnce('libraryReadStart');
      // 归属补全失败不该让整份曲库读不出来：它只是把缺归属的行补上，行本身还在。修不成也照读，
      // 下次读会重试（`ensureLocalLibraryInitializedOnce` 在失败时已经把一次性标记清掉了）。
      try {
        await ensureLocalLibraryInitializedOnce();
      } catch (error) {
        console.error('[DB] Failed to repair the library assignments', error);
      }
      const revisionBefore = appDatabase.localMusicRevision;
      try {
        const songs = await readLocalSongSummaries();
        markStartupOnce('libraryReadEnd');
        if (appDatabase.localMusicRevision === revisionBefore) {
          localSongsCache = { revision: revisionBefore, songs };
        }
        return { songs: structuredClone(songs), ok: true };
      } catch (error) {
        markStartupOnce('libraryReadEnd', 'failed');
        console.error('[DB] Failed to get local songs', error);
        return { songs: [], ok: false };
      }
    })();
    void localSongsInFlight.finally(() => {
      localSongsInFlight = null;
    });
  }
  return localSongsInFlight;
};

export type GetLocalSongsOptions = {
    /**
     * 默认只返回「文件在场」的歌；扫描、歌单修补、备份这些要把 `missing` 行也看一遍的
     * 调用方显式传 true。
     */
    includeMissing?: boolean;
};

export const getLocalSongs = async (options: GetLocalSongsOptions = {}): Promise<LocalSong[]> => {
    const { songs } = await readLocalLibrary();
    return options.includeMissing ? songs : songs.filter(song => song.availability !== 'missing' && !song.mergedIntoId);
};

/**
 * 读全表、带歌词正文。只有「要逐首看歌词内容」的扫描类调用方能用（语言清点、歌词回填），
 * 首屏、列表、播放这些热路径一律走 `getLocalSongs()` 的摘要行——正文按曲读，别整表克隆。
 * 读失败时按空表返回，调用方从「清点出 0 首」看不出是库空还是读挂了，所以这里打日志。
 */
export const getLocalSongsWithLyrics = async (): Promise<LocalSong[]> => {
    try {
        const songs = await readLocalSongs();
        return songs.filter(song => song.availability !== 'missing' && !song.mergedIntoId);
    } catch (error) {
        console.error('[DB] Failed to read local songs with lyrics', error);
        return [];
    }
};

/**
 * 按 id 读一首本地歌曲的最新记录。
 * 不走 ensureLocalLibraryInitialized：那一步要把 local_music 和 assignments 的主键整表读一遍，
 * 而这里只服务切歌、匹配写回这类「只关心一首」的热路径。读失败或记录不存在时返回 undefined。
 */
export const getLocalSong = async (id: string): Promise<LocalSong | undefined> => {
  try {
    return await readLocalSong(id);
  } catch (error) {
    console.error('[DB] Failed to get local song', error);
    return undefined;
  }
};

export const deleteLocalSong = async (id: string): Promise<void> => {
  try {
    await deleteSongAssignment(id);
  } catch (error) {
    console.error('[DB] Failed to delete local song', error);
  }
};

export const deleteLocalSongs = async (ids: string[]): Promise<void> => {
  try {
    await deleteSongAssignments(ids);
  } catch (error) {
    console.error('[DB] Failed to delete local songs', error);
  }
};

export const clearAllData = async (): Promise<void> => {
  try {
    if (hasElectronAudioCacheBridge()) await window.electron?.clearAudioCache();
    await clearCoverAssets();
    await cancelLocalCoverAssetMigration();
    await clearLocalCoverBinaries();
    resetLocalCoverAssetRuntime();
    await appDatabase.delete();
    await appDatabase.open();
    // 库被删了又重建：初始化缓存与在途读都要作废，下一次 getLocalSongs 重新走一遍。
    invalidateLocalLibraryInitialization();
  } catch (error) {
    console.error('[DB] Failed to clear all data', error);
  }
};

/**
 * 只清缓存：音频缓存、封面二进制、四张缓存表。
 *
 * 与 `clearAllData` 的差别是「不删库」——`local_music`（曲库索引与终身播放计数）、
 * `local_playlists`、`play_events`/`play_daily`、库归属与 artifacts 元数据都留着，
 * 所以清完之后歌单还在、历史还在，只是封面与解码结果要重新生成一遍。
 * 这一支是存储页那颗安全按钮走的；会删用户数据的那一支叫 `resetAppData`。
 */
export const clearCacheOnly = async (): Promise<void> => {
  try {
    if (hasElectronAudioCacheBridge()) await window.electron?.clearAudioCache();
    await clearCoverAssets();
    await cancelLocalCoverAssetMigration();
    await clearLocalCoverBinaries();
    resetLocalCoverAssetRuntime();
    await clearCacheTables();
  } catch (error) {
    console.error('[DB] Failed to clear the caches', error);
  }
};

/**
 * 重置应用数据：曲库索引、歌单、播放历史、库归属全部丢弃，库重建为空。
 * 音乐文件本身不动（本应用从不写用户的音乐目录）。
 */
export const resetAppData = async (): Promise<void> => {
  await clearAllData();
};

export const saveDirHandles = async (handles: Record<string, FileSystemDirectoryHandle>): Promise<void> => {
  await saveToCache('local_dir_handles', handles);
};

export const getDirHandles = async (): Promise<Record<string, FileSystemDirectoryHandle>> => (
  (await getFromCache<Record<string, FileSystemDirectoryHandle>>('local_dir_handles')) || {}
);

export const deleteDirHandle = async (rootFolderName: string): Promise<void> => {
  const handles = await getDirHandles();
  if (!(rootFolderName in handles)) return;
  delete handles[rootFolderName];
  await saveDirHandles(handles);
};

const getLocalSnapshotCacheKey = (rootFolderName: string) => `local_snapshot_${rootFolderName}`;

export const saveLocalLibrarySnapshot = async (snapshot: LocalLibrarySnapshot): Promise<void> => {
  await saveToCache(getLocalSnapshotCacheKey(snapshot.rootFolderName), snapshot);
};

export const getLocalLibrarySnapshot = async (rootFolderName: string): Promise<LocalLibrarySnapshot | null> => (
  await getFromCache<LocalLibrarySnapshot>(getLocalSnapshotCacheKey(rootFolderName))
);

export const deleteLocalLibrarySnapshot = async (rootFolderName: string): Promise<void> => {
  await removeFromCache(getLocalSnapshotCacheKey(rootFolderName));
};
