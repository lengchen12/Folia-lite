import Dexie, { type Table, type Transaction } from 'dexie';
import type { LocalPlaylist, LocalSong } from '../types';
import type { LocalLibraryAssignment, LocalLibraryEntity } from '../types/localLibrary';
import type { LocalArtifact } from '../types/localArtifact';
import type { LocalCoverAsset } from '../types/localCover';
import type { PlayDaily, PlayEvent, SongTombstone } from '../types/localHistory';
import type { SongAffinity } from '../types/taste';
import type { ArtistPhoto, ArtistProfile } from '../types/artistInfo';
import type { YearReviewRecord } from '../types/yearReview';
import { migrateLegacyLocalSongRecords } from './localLibraryV8Migration';
import { getLocalSongAlbumContextKey } from '../utils/localLibraryNames';
import { stripSongPayloads } from './localSongSummary';

// src/services/appDatabase.ts
// Owns the complete typed Dexie schema for local songs, entities, and content-addressed cover assets.

export const APP_DATABASE_NAME = 'KineticPlayerDB';
export const APP_DATABASE_VERSION_CHANGE_EVENT = 'folia-database-version-change';
export const LOCAL_LIBRARY_BOOTSTRAP_MARKER_KEY = 'local_library_entities_bootstrap_v1';
export const LOCAL_LIBRARY_ARTIST_SPLIT_MARKER_KEY = 'local_library_artist_delimiter_split_v1';

export interface StoredCacheEntry<T = unknown> {
  key: string;
  data: T;
  timestamp: number;
}

export interface ThemeRegistryRecord {
  fingerprint: string;
  [key: string]: unknown;
}

export class AppDatabase extends Dexie {
  session!: Table<unknown, string>;
  api_cache!: Table<StoredCacheEntry, string>;
  user_cache!: Table<StoredCacheEntry, string>;
  media_cache!: Table<StoredCacheEntry, string>;
  metadata_cache!: Table<StoredCacheEntry, string>;
  local_music!: Table<LocalSong, string>;
  /** 与 local_music 同步维护的「剥掉歌词正文」副本：首屏只读这张表，正文按曲读 local_music。 */
  local_music_summaries!: Table<LocalSong, string>;
  local_playlists!: Table<LocalPlaylist, string>;
  play_events!: Table<PlayEvent, string>;
  play_daily!: Table<PlayDaily, string>;
  local_music_tombstones!: Table<SongTombstone, string>;
  theme_registry!: Table<ThemeRegistryRecord, string>;
  local_library_entities!: Table<LocalLibraryEntity, string>;
  local_library_assignments!: Table<LocalLibraryAssignment, string>;
  local_cover_assets!: Table<LocalCoverAsset, string>;
  local_artifacts!: Table<LocalArtifact, string>;
  song_affinity!: Table<SongAffinity, string>;
  artist_profiles!: Table<ArtistProfile, string>;
  artist_photos!: Table<ArtistPhoto, string>;
  year_reviews!: Table<YearReviewRecord, string>;

  /** local_music 每被写一次（含 bulk 与 modify）就 +1：会话级摘要缓存据此判断是否作废。 */
  localMusicRevision = 0;

  constructor(name = APP_DATABASE_NAME) {
    super(name);

    this.version(0.6).stores({
      session: '',
      api_cache: 'key',
      user_cache: 'key',
      media_cache: 'key',
      metadata_cache: 'key',
      local_music: 'id',
      theme_registry: 'fingerprint',
    });

    this.version(0.7).stores({
      session: '',
      api_cache: 'key',
      user_cache: 'key',
      media_cache: 'key',
      metadata_cache: 'key',
      local_music: 'id',
      theme_registry: 'fingerprint',
      local_library_entities: 'id, kind, *normalizedAliases, mergedInto, needsReview, createdAt',
      local_library_assignments: 'songId, *artistEntityIds, albumEntityId, artistOrigin, albumOrigin',
    });

    this.version(0.8).stores({
      session: '',
      api_cache: 'key',
      user_cache: 'key',
      media_cache: 'key',
      metadata_cache: 'key',
      local_music: 'id',
      theme_registry: 'fingerprint',
      local_library_entities: 'id, kind, *normalizedAliases, mergedInto, needsReview, createdAt',
      local_library_assignments: 'songId, *artistEntityIds, albumEntityId, artistOrigin, albumOrigin',
    }).upgrade(async transaction => {
      const legacySongs = await transaction.table<LocalSong, string>('local_music').toArray();
      const migrated = migrateLegacyLocalSongRecords(legacySongs as Array<LocalSong & Record<string, unknown>>);
      await Promise.all([
        transaction.table('local_music').bulkPut(migrated.songs),
        transaction.table('local_library_entities').clear().then(() => (
          transaction.table('local_library_entities').bulkPut(migrated.entities)
        )),
        transaction.table('local_library_assignments').clear().then(() => (
          transaction.table('local_library_assignments').bulkPut(migrated.assignments)
        )),
      ]);
    });

    this.version(0.9).stores({
      session: '',
      api_cache: 'key',
      user_cache: 'key',
      media_cache: 'key',
      metadata_cache: 'key',
      local_music: 'id, localCoverAssetId',
      theme_registry: 'fingerprint',
      local_library_entities: 'id, kind, *normalizedAliases, mergedInto, needsReview, createdAt',
      local_library_assignments: 'songId, *artistEntityIds, albumEntityId, artistOrigin, albumOrigin',
      local_cover_assets: 'id',
    });

    // 1.0 generalises the cover-only table into one artifact table. Covers keep
    // their existing rows (same id, same bytes); lyric timelines and stems will
    // add rows with their own kind, so one sweep can find every file no song
    // points at any more.
    this.version(1.0).stores({
      session: '',
      api_cache: 'key',
      user_cache: 'key',
      media_cache: 'key',
      metadata_cache: 'key',
      local_music: 'id, localCoverAssetId, localLyricsAssetId, localStemsAssetId',
      theme_registry: 'fingerprint',
      local_library_entities: 'id, kind, *normalizedAliases, mergedInto, needsReview, createdAt',
      local_library_assignments: 'songId, *artistEntityIds, albumEntityId, artistOrigin, albumOrigin',
      local_cover_assets: 'id',
      local_artifacts: 'id, kind',
    }).upgrade(async transaction => {
      const covers = await transaction.table<LocalCoverAsset, string>('local_cover_assets').toArray();
      if (covers.length === 0) return;
      const artifacts: LocalArtifact[] = covers.map(cover => ({
        id: cover.id,
        kind: 'cover',
        mimeType: cover.mimeType,
        size: cover.size,
        createdAt: cover.createdAt,
      }));
      await transaction.table<LocalArtifact, string>('local_artifacts').bulkPut(artifacts);
    });

    // albumContextKey: the import-time folder + album key, so assigning an imported batch finds same-folder
    // albums by index instead of reading every song. Existing records get it once here; writes keep it current.
    // 1.1 keeps the local_artifacts / lyric / stem tables introduced in 1.0.
    this.version(1.1).stores({
      session: '',
      api_cache: 'key',
      user_cache: 'key',
      media_cache: 'key',
      metadata_cache: 'key',
      local_music: 'id, localCoverAssetId, localLyricsAssetId, localStemsAssetId, albumContextKey',
      theme_registry: 'fingerprint',
      local_library_entities: 'id, kind, *normalizedAliases, mergedInto, needsReview, createdAt',
      local_library_assignments: 'songId, *artistEntityIds, albumEntityId, artistOrigin, albumOrigin',
      local_cover_assets: 'id',
      local_artifacts: 'id, kind',
    }).upgrade(transaction => transaction.table<LocalSong, string>('local_music').toCollection().modify(song => {
      // A malformed record must not fail the upgrade (the database would not open); it simply gets no key
      // and is still grouped by its album name, only without the same-folder hint.
      let albumContextKey: string | undefined;
      try {
        albumContextKey = getLocalSongAlbumContextKey(song);
      } catch {
        albumContextKey = undefined;
      }
      if (albumContextKey) song.albumContextKey = albumContextKey;
      else delete song.albumContextKey;
    }));

    // 1.2 gives playlists a table of their own. They used to live in `api_cache` under one key, which
    // meant "clear the cache" deleted them along with the covers, and a failed cache write lost them
    // silently. Same rows, same ids; `kind` says whether the row is user-made or the liked-songs view.
    // The move itself is not a Dexie upgrade: `ensureLocalPlaylistsMigrated` reads the old key and
    // writes the table, so a database that is merely opened never gets a half-migrated playlist set.
    this.version(1.2).stores({
      session: '',
      api_cache: 'key',
      user_cache: 'key',
      media_cache: 'key',
      metadata_cache: 'key',
      local_music: 'id, localCoverAssetId, localLyricsAssetId, localStemsAssetId, albumContextKey',
      local_playlists: 'id, kind, updatedAt',
      theme_registry: 'fingerprint',
      local_library_entities: 'id, kind, *normalizedAliases, mergedInto, needsReview, createdAt',
      local_library_assignments: 'songId, *artistEntityIds, albumEntityId, artistOrigin, albumOrigin',
      local_cover_assets: 'id',
      local_artifacts: 'id, kind',
    });

    // 1.3 is the play history (M3-02a). `play_events` is one listen per row and is kept three
    // years; `play_daily` is the day-level roll-up and is kept forever, so a year of detail being
    // swept away does not take the year's counts with it. The six counters on `local_music` are
    // sums of the day rows, which is why they are also indexes: ranking reads them instead of
    // scanning the detail.
    //
    // The upgrade itself writes no history. A record from before this table only knew how many
    // times a song was listened to on which day, so `backfillPlayHistory` (historyBackfill.ts)
    // turns it into day rows and leaves `play_events` empty: a day count is not a listen, and
    // inventing one would put a false hour in every picture the detail is used for.
    this.version(1.3).stores({
      session: '',
      api_cache: 'key',
      user_cache: 'key',
      media_cache: 'key',
      metadata_cache: 'key',
      local_music: 'id, localCoverAssetId, localLyricsAssetId, localStemsAssetId, albumContextKey, playCount, lastPlayedAt',
      local_playlists: 'id, kind, updatedAt',
      play_events: 'id, songId, startedAt, day, endReason, [songId+startedAt]',
      play_daily: 'id, day, songId, [day+songId]',
      theme_registry: 'fingerprint',
      local_library_entities: 'id, kind, *normalizedAliases, mergedInto, needsReview, createdAt',
      local_library_assignments: 'songId, *artistEntityIds, albumEntityId, artistOrigin, albumOrigin',
      local_cover_assets: 'id',
      local_artifacts: 'id, kind',
    });

    // 1.4: markers for rows the library no longer holds. A file that comes back after a scan or
    // two — or one that comes back attached to another root — claims its old id from here, so its
    // history, its playlist entries and its counters continue instead of starting over.
    // Indexed by identity key because that is the only thing a return can match on, and by
    // deletion time because pruning is a range delete.
    this.version(1.4).stores({
      session: '',
      api_cache: 'key',
      user_cache: 'key',
      media_cache: 'key',
      metadata_cache: 'key',
      local_music: 'id, localCoverAssetId, localLyricsAssetId, localStemsAssetId, albumContextKey, playCount, lastPlayedAt',
      local_playlists: 'id, kind, updatedAt',
      play_events: 'id, songId, startedAt, day, endReason, [songId+startedAt]',
      play_daily: 'id, day, songId, [day+songId]',
      local_music_tombstones: 'id, identityKey, deletedAt',
      theme_registry: 'fingerprint',
      local_library_entities: 'id, kind, *normalizedAliases, mergedInto, needsReview, createdAt',
      local_library_assignments: 'songId, *artistEntityIds, albumEntityId, artistOrigin, albumOrigin',
      local_cover_assets: 'id',
      local_artifacts: 'id, kind',
    });

    // 1.5 is the taste engine's table (M3-13). One row per song: the two scores and the
    // bookkeeping the caps need. S1/S2 only write here - nothing reads it yet, so the listening
    // experience is exactly what it was before this table existed.
    this.version(1.5).stores({
      session: '',
      api_cache: 'key',
      user_cache: 'key',
      media_cache: 'key',
      metadata_cache: 'key',
      local_music: 'id, localCoverAssetId, localLyricsAssetId, localStemsAssetId, albumContextKey, playCount, lastPlayedAt',
      local_playlists: 'id, kind, updatedAt',
      play_events: 'id, songId, startedAt, day, endReason, [songId+startedAt]',
      play_daily: 'id, day, songId, [day+songId]',
      local_music_tombstones: 'id, identityKey, deletedAt',
      theme_registry: 'fingerprint',
      local_library_entities: 'id, kind, *normalizedAliases, mergedInto, needsReview, createdAt',
      local_library_assignments: 'songId, *artistEntityIds, albumEntityId, artistOrigin, albumOrigin',
      local_cover_assets: 'id',
      local_artifacts: 'id, kind',
      song_affinity: 'songId, recent, history, updatedDay, mutedUntil',
    });

    // 1.6：歌手自己的内容。一行简介（artist_profiles，主键就是歌手实体 id）加若干张照片
    // （artist_photos，一对多）。照片文件在 data/artist-images/<entityId>/ 下，行里只记相对路径
    // 与尺寸——和封面那套「平铺内容寻址 blob」分开，因为这里要的是用户能直接打开的原图。
    this.version(1.6).stores({
      session: '',
      api_cache: 'key',
      user_cache: 'key',
      media_cache: 'key',
      metadata_cache: 'key',
      local_music: 'id, localCoverAssetId, localLyricsAssetId, localStemsAssetId, albumContextKey, playCount, lastPlayedAt',
      local_playlists: 'id, kind, updatedAt',
      play_events: 'id, songId, startedAt, day, endReason, [songId+startedAt]',
      play_daily: 'id, day, songId, [day+songId]',
      local_music_tombstones: 'id, identityKey, deletedAt',
      theme_registry: 'fingerprint',
      local_library_entities: 'id, kind, *normalizedAliases, mergedInto, needsReview, createdAt',
      local_library_assignments: 'songId, *artistEntityIds, albumEntityId, artistOrigin, albumOrigin',
      local_cover_assets: 'id',
      local_artifacts: 'id, kind',
      song_affinity: 'songId, recent, history, updatedDay, mutedUntil',
      artist_profiles: 'id, updatedAt',
      artist_photos: 'id, entityId, createdAt, [entityId+createdAt]',
    });

    // 1.7：年度总结。一行 = 一年一张冻结的照片（页面、数字、文案都抄在里面），
    // 不是「按需重算的视图」。只留最近三年 + 当前年，清理在 services/yearReview 里做。
    this.version(1.7).stores({
      session: '',
      api_cache: 'key',
      user_cache: 'key',
      media_cache: 'key',
      metadata_cache: 'key',
      local_music: 'id, localCoverAssetId, localLyricsAssetId, localStemsAssetId, albumContextKey, playCount, lastPlayedAt',
      local_playlists: 'id, kind, updatedAt',
      play_events: 'id, songId, startedAt, day, endReason, [songId+startedAt]',
      play_daily: 'id, day, songId, [day+songId]',
      local_music_tombstones: 'id, identityKey, deletedAt',
      theme_registry: 'fingerprint',
      local_library_entities: 'id, kind, *normalizedAliases, mergedInto, needsReview, createdAt',
      local_library_assignments: 'songId, *artistEntityIds, albumEntityId, artistOrigin, albumOrigin',
      local_cover_assets: 'id',
      local_artifacts: 'id, kind',
      song_affinity: 'songId, recent, history, updatedDay, mutedUntil',
      artist_profiles: 'id, updatedAt',
      artist_photos: 'id, entityId, createdAt, [entityId+createdAt]',
      year_reviews: 'id, year, generatedAt',
    });

    // 1.8：首屏列表只读摘要表。local_music 的歌词正文是重载荷，整表读会把每首歌的正文都克隆进内存；
    // 摘要表在同一个写事务里由下面的钩子维护（显式包事务的写点与直接写 local_music 的都一样）。
    this.version(1.8).stores({
      session: '',
      api_cache: 'key',
      user_cache: 'key',
      media_cache: 'key',
      metadata_cache: 'key',
      local_music: 'id, localCoverAssetId, localLyricsAssetId, localStemsAssetId, albumContextKey, playCount, lastPlayedAt',
      local_music_summaries: 'id',
      local_playlists: 'id, kind, updatedAt',
      play_events: 'id, songId, startedAt, day, endReason, [songId+startedAt]',
      play_daily: 'id, day, songId, [day+songId]',
      local_music_tombstones: 'id, identityKey, deletedAt',
      theme_registry: 'fingerprint',
      local_library_entities: 'id, kind, *normalizedAliases, mergedInto, needsReview, createdAt',
      local_library_assignments: 'songId, *artistEntityIds, albumEntityId, artistOrigin, albumOrigin',
      local_cover_assets: 'id',
      local_artifacts: 'id, kind',
      song_affinity: 'songId, recent, history, updatedDay, mutedUntil',
      artist_profiles: 'id, updatedAt',
      artist_photos: 'id, entityId, createdAt, [entityId+createdAt]',
      year_reviews: 'id, year, generatedAt',
    }).upgrade(async transaction => {
      const songs = await transaction.table<LocalSong, string>('local_music').toArray();
      if (songs.length === 0) return;
      await transaction.table<LocalSong, string>('local_music_summaries').bulkPut(songs.map(stripSongPayloads));
    });

    // 摘要必须在写 local_music 的同一个事务里更新，否则正文与摘要会有一刻不一致。钩子里往另一张表写，
    // 要求那张表在当前事务的 store 范围内；这里把摘要表自动加进每个写 local_music 的读写事务，
    // 这样任何一处直接写 local_music 的代码（含测试）都不必记得多包一层事务。
    const SUMMARY_TABLE = 'local_music_summaries';
    const LIVE_SONG_TABLE = 'local_music';
    this.use({
      stack: 'dbcore',
      name: 'local-song-summaries-scope',
      create: downlevel => ({
        ...downlevel,
        transaction: (stores, mode, options) => {
          const hasSummaryTable = downlevel.schema.tables.some(table => table.name === SUMMARY_TABLE);
          const needsSummary = mode === 'readwrite'
            && hasSummaryTable
            && stores.includes(LIVE_SONG_TABLE)
            && !stores.includes(SUMMARY_TABLE);
          return downlevel.transaction(needsSummary ? [...stores, SUMMARY_TABLE] : stores, mode, options);
        },
      }),
    });

    const summaryTableIn = (transaction: Transaction): Table<LocalSong, string> | null => {
      const storeNames = transaction.idbtrans.objectStoreNames;
      if (!Array.from(storeNames).includes(SUMMARY_TABLE)) return null;
      return transaction.table<LocalSong, string>(SUMMARY_TABLE);
    };

    const writeSongSummary = (transaction: Transaction, song: LocalSong): void => {
      const summaries = summaryTableIn(transaction);
      if (!summaries) return;
      this.localMusicRevision += 1;
      void summaries.put(stripSongPayloads(song)).catch(() => undefined);
    };

    this.local_music.hook('creating', (_primKey, obj, transaction) => {
      writeSongSummary(transaction, obj);
    });

    this.local_music.hook('updating', (modifications, _primKey, obj, transaction) => {
      writeSongSummary(transaction, applySongModifications(obj, modifications));
    });

    this.local_music.hook('deleting', (primKey, _obj, transaction) => {
      const summaries = summaryTableIn(transaction);
      if (!summaries) return;
      this.localMusicRevision += 1;
      void summaries.delete(primKey).catch(() => undefined);
    });

    this.on('versionchange', event => {
      this.close();
      if (typeof window !== 'undefined') {
        window.dispatchEvent(new CustomEvent(APP_DATABASE_VERSION_CHANGE_EVENT, {
          detail: { oldVersion: event.oldVersion, newVersion: event.newVersion },
        }));
        window.setTimeout(() => window.location.reload(), 0);
      }
    });
  }
}

// Dexie 的 updating 钩子给的是「改动」而不是更新后的整行：嵌套对象用点号 keyPath，值为 undefined 表示删键。
// 只在经过的中间对象上做浅拷贝，现有行不会被改到。
const applySongModifications = (song: LocalSong, modifications: object): LocalSong => {
  const merged: Record<string, unknown> = { ...song };
  for (const [keyPath, value] of Object.entries(modifications)) {
    const keys = keyPath.split('.');
    let target = merged;
    for (let index = 0; index < keys.length - 1; index += 1) {
      const key = keys[index];
      const source = target[key];
      const next: Record<string, unknown> = source && typeof source === 'object' ? { ...(source as Record<string, unknown>) } : {};
      target[key] = next;
      target = next;
    }
    const leaf = keys[keys.length - 1];
    if (value === undefined) Reflect.deleteProperty(target, leaf);
    else target[leaf] = value;
  }
  return merged as unknown as LocalSong;
};

export const appDatabase = new AppDatabase();
