import { zipSync, strToU8 } from 'fflate';
import { appDatabase } from '../appDatabase';
import { getLocalPlaylists } from '../localPlaylistService';
import { listStoredKeys, readStoredString } from '../../stores/storagePrimitives';
import {
    BACKUP_FILE_NAMES,
    BACKUP_SCHEMA_VERSION,
    backupChecksum,
    type BackupHistory,
    type BackupLibrary,
    type BackupManifest,
    type BackupPlaylists,
    type BackupReviews,
    type BackupSettings,
} from './backupFormat';

// 导出（M3-03）：把五份内容压成一个 zip 交回去，写入磁盘由调用方做。
//
// 边界：只导出元数据，不导出封面字节与音频缓存——它们能从音乐文件重新生成，带上只会让包变成几百 MB。
// 因此「导入后封面要重扫」是设计的一部分，不是缺陷。
//
// 播放历史要带走：换台机器后「最常听」「熟悉队列」「听觉档案」全靠它，不带走等于这些功能归零。
// 明细表本身只留 3 年（`playTracker` 每天剪一次），所以包不会无限长。

/** 设置只带应用自己的键，别把 Chromium/第三方写的东西也拖走。 */
const SETTINGS_PREFIXES = ['web:', 'folia_'];

const readSettings = (): BackupSettings => {
    const values: Record<string, string> = {};
    for (const key of listStoredKeys()) {
        if (!SETTINGS_PREFIXES.some(prefix => key.startsWith(prefix))) continue;
        const value = readStoredString(key);
        if (value !== null) values[key] = value;
    }
    return { values };
};

const readAppVersion = (): string => {
    const bridge = (window as unknown as { electron?: { appVersion?: string } }).electron;
    return bridge?.appVersion ?? 'dev';
};

export interface BackupArchive {
    blob: Blob;
    fileName: string;
    manifest: BackupManifest;
    counts: { songs: number; playlists: number; settings: number; plays: number; reviews: number };
}

/** 当前时间的 `YYYYMMDD-HHmm`，文件名里用它，不依赖本地化。 */
const stampOf = (at: Date): string => {
    const pad = (value: number) => String(value).padStart(2, '0');
    return `${at.getFullYear()}${pad(at.getMonth() + 1)}${pad(at.getDate())}-${pad(at.getHours())}${pad(at.getMinutes())}`;
};

export const buildBackupArchive = async (now: Date = new Date()): Promise<BackupArchive> => {
    const [songs, playlists, entities, assignments, events, daily, reviews] = await Promise.all([
        // 直接读表而不是 `getLocalSongs()`：导出要的是存下来的行，不需要显示用的补全，
        // 少一层补全就少一处「某首歌字段不全就整包失败」。
        appDatabase.local_music.toArray(),
        getLocalPlaylists(),
        appDatabase.local_library_entities.toArray(),
        appDatabase.local_library_assignments.toArray(),
        appDatabase.play_events.toArray(),
        appDatabase.play_daily.toArray(),
        appDatabase.year_reviews.toArray(),
    ]);

    const settings = readSettings();
    const library: BackupLibrary = { songs, entities, assignments };
    const playlistFile: BackupPlaylists = { playlists };
    const history: BackupHistory = { events, daily };
    const reviewFile: BackupReviews = { reviews };

    const payloads: Record<string, Uint8Array> = {
        [BACKUP_FILE_NAMES.settings]: strToU8(JSON.stringify(settings, null, 2)),
        [BACKUP_FILE_NAMES.library]: strToU8(JSON.stringify(library)),
        [BACKUP_FILE_NAMES.playlists]: strToU8(JSON.stringify(playlistFile, null, 2)),
        [BACKUP_FILE_NAMES.history]: strToU8(JSON.stringify(history)),
        [BACKUP_FILE_NAMES.reviews]: strToU8(JSON.stringify(reviewFile)),
    };

    const manifest: BackupManifest = {
        schemaVersion: BACKUP_SCHEMA_VERSION,
        appVersion: readAppVersion(),
        exportedAt: now.getTime(),
        checksum: backupChecksum(payloads),
    };

    const zipped = zipSync({
        [BACKUP_FILE_NAMES.manifest]: strToU8(JSON.stringify(manifest, null, 2)),
        ...payloads,
    }, { level: 6 });

    return {
        blob: new Blob([zipped], { type: 'application/zip' }),
        fileName: `folia-backup-${stampOf(now)}.zip`,
        manifest,
        counts: {
            songs: songs.length,
            playlists: playlists.length,
            settings: Object.keys(settings.values).length,
            plays: events.length,
            reviews: reviews.length,
        },
    };
};
