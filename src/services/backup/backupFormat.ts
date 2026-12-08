import type { LocalLibraryAssignment, LocalLibraryEntity, LocalSong } from '../../types';
import type { PlayDaily, PlayEvent } from '../../types/localHistory';
import type { LocalPlaylist } from '../../types';
import type { YearReviewRecord } from '../../types/yearReview';

// 备份包的格式（M3-03）。五个文件，各自一个顶层键，读完就能判断是不是我们的包。
//
// 为什么不是一个文件塞全部：manifest 要能单独读——导入前先看版本与时间，不看内容就知道
// 这份包该不该收；其余几份各自对应一张表的形状，改一张表不必动另外几份。
//
// 版本 2 加了 `history.json`（播放明细与按天计数）与 manifest 的 `checksum`。1 仍然能读。

/** 包格式版本。加字段不用升；改字段含义或删字段必须升，导入端按版本决定收不收。 */
export const BACKUP_SCHEMA_VERSION = 3;
/** 还能读的最旧格式。更旧的包字段含义已经对不上，直接拒绝而不是猜。 */
export const BACKUP_MIN_SCHEMA_VERSION = 1;

export interface BackupManifest {
    schemaVersion: number;
    appVersion: string;
    exportedAt: number;
    /**
     * 内容指纹：对 `settings`/`library`/`playlists`/`history` 四份 JSON 的字节按固定顺序做
     * FNV-1a 32 位散列。不是密码学签名，只回答一个问题——「这个包在磁盘上是不是被截断或
     * 改坏过」。没有它，一个解压成功但内容缺半截的包会被当成完整包导入并报成功。
     */
    checksum?: string;
}

/** 设置：localStorage 里的键值原样带走，导入时原样写回（不认识的键也留着，下一版可能认识）。 */
export interface BackupSettings {
    values: Record<string, string>;
}

/** 曲库：歌曲行 + 实体表 + 归属表 + artifact 元数据。封面字节不进包（太大，且能重新生成）。 */
export interface BackupLibrary {
    songs: LocalSong[];
    entities: LocalLibraryEntity[];
    assignments: LocalLibraryAssignment[];
}

export interface BackupPlaylists {
    playlists: LocalPlaylist[];
}

/** 播放历史：明细（3 年）+ 按天计数（永久）。没有它，换台机器就是「从没听过这些歌」。 */
export interface BackupHistory {
    events: PlayEvent[];
    daily: PlayDaily[];
}

/** 年度盘点：生成过的记录是用户产物，换机器后要能原样翻回去。 */
export interface BackupReviews {
    reviews: YearReviewRecord[];
}

export const BACKUP_FILE_NAMES = {
    manifest: 'manifest.json',
    settings: 'settings.json',
    library: 'library.json',
    playlists: 'playlists.json',
    history: 'history.json',
    reviews: 'reviews.json',
} as const;

/** 参与指纹计算的文件，顺序固定——两边都按这个顺序拼字节。 */
export const BACKUP_CHECKSUM_FILES = [
    BACKUP_FILE_NAMES.settings,
    BACKUP_FILE_NAMES.library,
    BACKUP_FILE_NAMES.playlists,
    BACKUP_FILE_NAMES.history,
    BACKUP_FILE_NAMES.reviews,
] as const;

export const isBackupManifest = (value: unknown): value is BackupManifest => {
    if (typeof value !== 'object' || value === null) return false;
    const candidate = value as Partial<BackupManifest>;
    return typeof candidate.schemaVersion === 'number'
        && typeof candidate.appVersion === 'string'
        && typeof candidate.exportedAt === 'number';
};

/** 版本判定：只收同版本或仍在支持范围内的旧包；更新的包要给明确拒绝文案，而不是「部分导入」。 */
export const describeVersionMismatch = (schemaVersion: number): string | null => {
    if (schemaVersion === BACKUP_SCHEMA_VERSION) return null;
    if (schemaVersion > BACKUP_SCHEMA_VERSION) {
        return `This backup was made by a newer Folia (format ${schemaVersion}, this build reads ${BACKUP_SCHEMA_VERSION}).`;
    }
    if (schemaVersion < BACKUP_MIN_SCHEMA_VERSION) {
        return `This backup uses an older format (${schemaVersion}) that this build no longer reads.`;
    }
    return null;
};

/**
 * FNV-1a 32 位，跨文件按 `BACKUP_CHECKSUM_FILES` 的顺序连算。
 * 缺哪个文件就跳过哪个——「文件不存在」本身会被导入端当成空内容，指纹只要两边算法一致即可。
 */
export const backupChecksum = (files: Record<string, Uint8Array | undefined>): string => {
    let hash = 0x811c9dc5;
    for (const name of BACKUP_CHECKSUM_FILES) {
        const bytes = files[name];
        if (!bytes) continue;
        for (let index = 0; index < bytes.length; index += 1) {
            hash ^= bytes[index];
            hash = Math.imul(hash, 0x01000193) >>> 0;
        }
    }
    return hash.toString(16).padStart(8, '0');
};
