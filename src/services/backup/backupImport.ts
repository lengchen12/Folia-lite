import { unzipSync, strFromU8 } from 'fflate';
import { appDatabase } from '../appDatabase';
import { createPlaylistId, getLocalPlaylists, saveLocalPlaylists } from '../localPlaylistService';
import type { LocalLibraryAssignment, LocalLibraryEntity, LocalPlaylist, LocalSong } from '../../types';
import type { PlayDaily, PlayEvent } from '../../types/localHistory';
import type { YearReviewRecord } from '../../types/yearReview';
import {
    BACKUP_FILE_NAMES,
    backupChecksum,
    describeVersionMismatch,
    isBackupManifest,
    type BackupHistory,
    type BackupLibrary,
    type BackupPlaylists,
    type BackupReviews,
    type BackupSettings,
} from './backupFormat';
import { setStoredString } from '../../stores/storagePrimitives';

// 导入（M3-03）：默认合并，不覆盖。
//
// 四条边界：
// ① 版本不同直接拒绝，不给「部分导入」——半个曲库比没有更糟；
// ② 曲库、库归属、歌单三样都「只补缺」：同 id 的行一律跳过。覆盖本机那份等于把用户在这个
//    设备上整理过的结果换成一个陌生设备上的旧结果；
// ③ 收藏歌单全应用只有一份，包里那份并进本机这份，而不是再造一份（两份收藏会让「红心」
//    写哪一份取决于读取顺序）；
// ④ 文件夹句柄不可序列化，包里没有句柄，所以导入后 `needsRebind` 为真、`rebindRoots` 给出
//    包里出现过的根目录名，调用方据此逐个请用户重选目录（重选后走的是「重扫同一个根」，
//    不会建出 `Music (2)`）。

export interface BackupImportSummary {
    songsAdded: number;
    songsSkipped: number;
    entitiesAdded: number;
    entitiesSkipped: number;
    assignmentsAdded: number;
    assignmentsSkipped: number;
    playlistsAdded: number;
    playlistsRenamed: number;
    favoriteSongsMerged: number;
    historyEventsAdded: number;
    historyDailyAdded: number;
    reviewsAdded: number;
    reviewsSkipped: number;
    settingsApplied: number;
    needsRebind: boolean;
    /** 包里出现过的曲库根目录名（`folderName` 的第一段），按字母序去重。 */
    rebindRoots: string[];
}

export type BackupImportResult =
    | { ok: true; summary: BackupImportSummary }
    | { ok: false; reason: 'unreadable' | 'not-a-backup' | 'version' | 'checksum'; message: string };

const parseJson = (raw: Uint8Array | undefined, name: string): unknown => {
    if (!raw) return null;
    try {
        return JSON.parse(strFromU8(raw)) as unknown;
    } catch (error) {
        console.error(`[Backup] ${name} is not valid JSON:`, error);
        return null;
    }
};

/** 重名加后缀：`名字 (2)`、`名字 (3)`…直到不撞。 */
const uniqueName = (name: string, taken: Set<string>): string => {
    if (!taken.has(name)) return name;
    for (let index = 2; index < 1000; index += 1) {
        const candidate = `${name} (${index})`;
        if (!taken.has(candidate)) return candidate;
    }
    return `${name} (copy)`;
};

const rootFolderOf = (song: LocalSong): string | null => {
    const folder = typeof song.folderName === 'string' ? song.folderName : '';
    const [root] = folder.split('/');
    return root ? root : null;
};

export const importBackupArchive = async (bytes: Uint8Array): Promise<BackupImportResult> => {
    let files: Record<string, Uint8Array>;
    try {
        files = unzipSync(bytes);
    } catch (error) {
        console.error('[Backup] the archive could not be opened:', error);
        return { ok: false, reason: 'unreadable', message: 'This file is not a zip archive.' };
    }

    const manifest = parseJson(files[BACKUP_FILE_NAMES.manifest], BACKUP_FILE_NAMES.manifest);
    if (!isBackupManifest(manifest)) {
        return { ok: false, reason: 'not-a-backup', message: 'This zip does not contain a Folia manifest.' };
    }
    const mismatch = describeVersionMismatch(manifest.schemaVersion);
    if (mismatch) {
        return { ok: false, reason: 'version', message: mismatch };
    }

    // 指纹：格式 2 起的包都带。对不上就是包在磁盘上坏了或被改过——继续导入会得到半个曲库、
    // 半份歌单，而界面会报「导入成功」。宁可让用户重导一次。
    if (manifest.checksum) {
        const actual = backupChecksum(files);
        if (actual !== manifest.checksum) {
            console.error('[Backup] checksum mismatch:', { expected: manifest.checksum, actual });
            return {
                ok: false,
                reason: 'checksum',
                message: 'This backup is damaged: its contents do not match the checksum it was written with.',
            };
        }
    }

    const settings = parseJson(files[BACKUP_FILE_NAMES.settings], BACKUP_FILE_NAMES.settings) as BackupSettings | null;
    const library = parseJson(files[BACKUP_FILE_NAMES.library], BACKUP_FILE_NAMES.library) as BackupLibrary | null;
    const playlistFile = parseJson(files[BACKUP_FILE_NAMES.playlists], BACKUP_FILE_NAMES.playlists) as BackupPlaylists | null;
    const history = parseJson(files[BACKUP_FILE_NAMES.history], BACKUP_FILE_NAMES.history) as BackupHistory | null;
    const reviewFile = parseJson(files[BACKUP_FILE_NAMES.reviews], BACKUP_FILE_NAMES.reviews) as BackupReviews | null;

    const summary: BackupImportSummary = {
        songsAdded: 0,
        songsSkipped: 0,
        entitiesAdded: 0,
        entitiesSkipped: 0,
        assignmentsAdded: 0,
        assignmentsSkipped: 0,
        playlistsAdded: 0,
        playlistsRenamed: 0,
        favoriteSongsMerged: 0,
        historyEventsAdded: 0,
        historyDailyAdded: 0,
        reviewsAdded: 0,
        reviewsSkipped: 0,
        settingsApplied: 0,
        needsRebind: true,
        rebindRoots: [],
    };

    // 曲库：只补缺，不覆盖已有行——已有的行带着本机的封面 id 与扫描结果，覆盖等于把它们弄坏。
    if (library) {
        const existing = new Set((await appDatabase.local_music.toArray()).map((song: LocalSong) => song.id));
        const additions = library.songs.filter((song: LocalSong) => !existing.has(song.id));
        summary.songsSkipped = library.songs.length - additions.length;
        summary.songsAdded = additions.length;
        if (additions.length > 0) await appDatabase.local_music.bulkPut(additions);

        const roots = new Set<string>();
        for (const song of library.songs) {
            const root = rootFolderOf(song);
            if (root) roots.add(root);
        }
        summary.rebindRoots = Array.from(roots).sort((left, right) => left.localeCompare(right));

        // 库归属同样只补缺：覆盖会把用户已经挪过、删过的归属又塞回来。
        const existingEntityIds = new Set(
            (await appDatabase.local_library_entities.toCollection().primaryKeys()).map(String),
        );
        const entityAdditions = library.entities.filter(
            (entity: LocalLibraryEntity) => !existingEntityIds.has(entity.id),
        );
        summary.entitiesSkipped = library.entities.length - entityAdditions.length;
        summary.entitiesAdded = entityAdditions.length;
        if (entityAdditions.length > 0) await appDatabase.local_library_entities.bulkPut(entityAdditions);

        const existingAssignmentIds = new Set(
            (await appDatabase.local_library_assignments.toCollection().primaryKeys()).map(String),
        );
        const assignmentAdditions = library.assignments.filter(
            (assignment: LocalLibraryAssignment) => !existingAssignmentIds.has(assignment.songId),
        );
        summary.assignmentsSkipped = library.assignments.length - assignmentAdditions.length;
        summary.assignmentsAdded = assignmentAdditions.length;
        if (assignmentAdditions.length > 0) {
            await appDatabase.local_library_assignments.bulkPut(assignmentAdditions);
        }
    }

    // 歌单：同 id 跳过（重排新 id），重名加后缀；收藏歌单全应用只留一份，包里那份并进来。
    if (playlistFile) {
        const current = await getLocalPlaylists();
        const takenIds = new Set(current.map(playlist => playlist.id));
        const takenNames = new Set(current.map(playlist => playlist.name));
        const merged: LocalPlaylist[] = [...current];
        let playlistsChanged = false;

        for (const playlist of playlistFile.playlists) {
            const incomingSongIds = Array.isArray(playlist.songIds) ? playlist.songIds : [];

            if (playlist.kind === 'favorite' || playlist.isFavorite) {
                const index = merged.findIndex(entry => entry.kind === 'favorite');
                if (index < 0) {
                    merged.push({
                        ...playlist,
                        id: takenIds.has(playlist.id) ? createPlaylistId() : playlist.id,
                        name: uniqueName(playlist.name || 'Liked Songs', takenNames),
                        kind: 'favorite',
                        isFavorite: true,
                        songIds: Array.from(new Set(incomingSongIds)),
                    });
                    summary.playlistsAdded += 1;
                    playlistsChanged = true;
                    continue;
                }

                const favorite = merged[index];
                const nextIds = Array.from(new Set([...favorite.songIds, ...incomingSongIds]));
                summary.favoriteSongsMerged += nextIds.length - favorite.songIds.length;
                merged[index] = { ...favorite, songIds: nextIds, updatedAt: Date.now() };
                playlistsChanged = true;
                continue;
            }

            const idTaken = takenIds.has(playlist.id);
            const nameTaken = takenNames.has(playlist.name);
            const nextId = idTaken ? createPlaylistId() : playlist.id;
            const nextName = nameTaken ? uniqueName(playlist.name, takenNames) : playlist.name;
            if (nameTaken) summary.playlistsRenamed += 1;
            takenIds.add(nextId);
            takenNames.add(nextName);
            merged.push({ ...playlist, id: nextId, name: nextName });
            summary.playlistsAdded += 1;
            playlistsChanged = true;
        }

        if (playlistsChanged) {
            await saveLocalPlaylists(merged);
        }
    }

    // 播放历史：只补缺。同一行在本机已经存在就跳过——本机那一行是这个设备上真实听过的记录，
    // 用包里的旧值覆盖它，等于把「昨天听了几次」改回导出那天。
    if (history) {
        const existingEventIds = new Set(
            (await appDatabase.play_events.toCollection().primaryKeys()).map(String),
        );
        const eventAdditions = history.events.filter((event: PlayEvent) => !existingEventIds.has(event.id));
        summary.historyEventsAdded = eventAdditions.length;
        if (eventAdditions.length > 0) await appDatabase.play_events.bulkPut(eventAdditions);

        const existingDailyIds = new Set(
            (await appDatabase.play_daily.toCollection().primaryKeys()).map(String),
        );
        const dailyAdditions = history.daily.filter((day: PlayDaily) => !existingDailyIds.has(day.id));
        summary.historyDailyAdded = dailyAdditions.length;
        if (dailyAdditions.length > 0) await appDatabase.play_daily.bulkPut(dailyAdditions);
    }

    // 年度盘点：只补缺。同一年已经有一份就跳过——冻结的记录属于用户已经看过的那份。
    if (reviewFile) {
        const existingIds = new Set(
            (await appDatabase.year_reviews.toCollection().primaryKeys()).map(String),
        );
        const additions = reviewFile.reviews.filter((review: YearReviewRecord) => !existingIds.has(review.id));
        summary.reviewsSkipped = reviewFile.reviews.length - additions.length;
        summary.reviewsAdded = additions.length;
        if (additions.length > 0) await appDatabase.year_reviews.bulkPut(additions);
    }

    if (settings) {
        try {
            for (const [key, value] of Object.entries(settings.values)) {
                setStoredString(key, value);
                summary.settingsApplied += 1;
            }
        } catch (error) {
            console.error('[Backup] some settings could not be written:', error);
        }
    }

    return { ok: true, summary };
};
