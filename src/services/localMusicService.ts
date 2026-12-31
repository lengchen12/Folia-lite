import { type LocalSong, type LocalLibrarySnapshot, type LocalLibrarySnapshotFile, type LocalLibrarySnapshotNode } from '../types';
import type { LocalSongAudioFormat } from '../types/localLibrary';
import { saveLocalSong, saveLocalSongs, deleteLocalSong as dbDeleteLocalSong, deleteLocalSongs as dbDeleteLocalSongs, getDirHandles, deleteDirHandle, getLocalSong, getLocalSongs, getLocalLibrarySnapshot, saveLocalLibrarySnapshot, deleteLocalLibrarySnapshot } from './db';
import { carryPlayStats, claimMovedSongs, fingerprintOfSong, identityKeyOfSong } from './localMusicIdentity';
import {
    carryTombstoneStats,
    deleteTombstone,
    findTombstoneByFingerprint,
    findTombstoneByKey,
    findTombstoneByPath,
    type SongTombstone,
} from './history/songTombstones';
import { appDatabase } from './appDatabase';
import { clearLocalSongMissingState, markLocalSongMissing } from './localSongAvailability';
import { getLocalPlaylists, saveLocalPlaylists } from './localPlaylistService';
import i18n from '../i18n/config';
import { setStatusMessage } from '../stores/useStatusMessageStore';
import { parseEmbeddedMetadataAsync, type EmbeddedMetadataResult } from '../utils/localMetadataWorkerClient';
import { normalizeLyricMatchText } from '../utils/lyrics/matchScore';
import { createSafeObjectUrl } from '../utils/blobGuards';
import { repairFlacMetadata } from '../utils/flacMetadataRepair';
import { detectExplicitTimedLyricFormatFromContent, resolveExplicitFileTimedLyricFormat, type ExplicitFileTimedLyricFormat } from '../utils/lyrics/formatDetection';
import { buildImportedMetadataSnapshot } from '../utils/localSongMetadata';
import { removeCachedCover } from './coverCache';
import {
    prepareLocalCoverBlob,
    stageLocalCoverAsset,
    type PreparedLocalCoverBlob,
} from './localCoverAssetService';
import { hasLocalCoverBinary } from './localCoverBinaryStore';
import { createFoliaIgnoreMatcher, isIgnoredByFoliaMatchers, type FoliaIgnoreMatcher } from '../utils/foliaIgnore';
import { getLocalLibraryAvailability } from './localLibraryAvailability';
import { useLyricSettingsStore } from '../stores/useLyricSettingsStore';
import { getLocalLyricFilePriority, isSameLocalLyricFormatOrder, normalizeLocalLyricFormatOrder, type LocalLyricFileFormat } from '../utils/lyrics/localLyricFormatOrder';
import { LyricParserFactory } from '../utils/lyrics/LyricParserFactory';
import { readLyricFile } from '../utils/lyrics/lyricFileDecoding';
import { isLocalFolderIgnored, normalizeLocalFolderPath, runLocalFolderMutation, setLocalFolderIgnored } from './localLibraryFolderIgnore';
import { isKnownAudioFile, stripAudioExtension } from './formatSupport';


type EmbeddedMetadata = EmbeddedMetadataResult;

// 9: 导入时开始留存元数据备注（ID3 comment）。旧记录没有这个字段，靠这次升级在下次扫描时补齐，
// 否则副标题会一直停在「歌手 · 专辑名」的回退分支上。
// 读标签的规则版本：改动解析规则、或需要让全库重新读一遍标签/歌词时 +1。
// 10（2026-11-21）：内嵌歌词正文曾被「摘要写回」擦掉，升一版让下一次扫描把每一行的标签、
// 内嵌歌词与同名 .lrc 全部重读一遍——行按路径复用，歌曲 id 与播放统计都不动。
// 11（2026-11-21 夜）：升到 10 那次扫描发生在正文兜底生效之前，仍有一行（张惠妹 - 听海）的标志位
// 是 true 而正文为空；再升一版，让重建元数据把这类「说有的其实没有」的行补回来。
// 12（2026-11-26）：带 APEv2 的 FLAC 读到的是 APE 里那份旧标题（Vorbis 才是真的），
// 升一版让每行按 Vorbis 重读一遍。
// 13（2026-12-03）：外挂歌词改成独立镜像字段（localSidecarLyrics*），上传/写库不再抹掉「外挂」
// 这个身份。升一版让下一轮扫描把每首歌旁边的 .lrc/.vtt… 重新读一遍写进镜像；行按路径复用，
// 歌曲 id 与播放统计都不动。没有镜像字段的旧行在补齐之前仍按 `localLyricsOrigin === 'sidecar'`
// 判外挂（见 utils/lyrics/localSongLyricInventory.ts），所以不会被误判成「从来没有外挂」。
// 14（2026-12-03）：开始采集流派（genres）。升一版让每一行重新读一次标签，否则现有曲库的
// 「流派 → 纯音乐」标记永远空着；这一次同样只碰行内字段，id 与播放统计不动。
// 15（2026-12-29）：music-metadata 13.3.0 升级后，旧版本解析失败的行（例如一组标签完整的
// FLAC 仍被记成 filename / version 14）不会命中复用条件。升一版让下一次扫描重新读取并
// 覆盖这些过期的 filename 元数据，行 id 与播放统计仍保持不变。
export const EMBEDDED_METADATA_VERSION = 15;

/**
 * 这一行说它有歌词，但正文是空的。
 *
 * 这是「摘要写回」那种事故留下的伤：标志位是 true、正文被擦成空。判据放在这里，扫描时无条件重读，
 * 不必再靠把 `EMBEDDED_METADATA_VERSION` 往上抬一版——版本号是给「解析规则变了、全库重读一次」用的，
 * 不该被当成修某几行的开关。
 */
const needsLyricPayloadRepair = (song: LocalSong): boolean => (
    (Boolean(song.hasEmbeddedLyrics) && !(song.embeddedLyricsContent ?? '').trim())
    || (Boolean(song.hasEmbeddedTranslationLyrics) && !(song.embeddedTranslationLyricsContent ?? '').trim())
    || (Boolean(song.hasLocalLyrics) && !(song.localLyricsContent ?? '').trim() && !(song.localTranslationLyricsContent ?? '').trim())
);

interface ImportPreparationMetrics {
    getFileMs: number;
    lyricReadMs: number;
    coverReadMs: number;
    parseMetadataMs: number;
    durationFallbackMs: number;
    usedDurationFallback: boolean;
}

interface FileEntryForImport {
    handle: FileSystemFileHandle;
    file: File;
    folderName: string;
    relativePath: string;
}

interface LocalLyricFileCandidate {
    relativePath: string;
    format?: ExplicitFileTimedLyricFormat;
    priority: number;
}

export interface LocalFolderScanOptions {
    /** 强制执行一遍：跳过「版本没变就不读」的快路径（「重构元数据」用）。 */
    force?: boolean;
    /** 只重扫这些监听器报来的变化路径（相对根目录）；不传或为空走全量。 */
    changedPaths?: readonly string[];
}

interface SnapshotTraversalResult {
    tree: LocalLibrarySnapshotNode;
    relevantFileCount: number;
    filesByPath: Map<string, SnapshotTraversalFile>;
}

/** 一次遍历里顺带记下的事，整棵树共用一份。 */
interface SnapshotTraversalNotes {
    /** 列不出内容的子目录、读不出来的单个文件（盘上暂时读不到）：它们已有的歌保留不动，不算被删。 */
    unreadablePaths: Set<string>;
    /** 读到的 .foliaignore 规则条数：有规则时「一个文件都没读到」可能是用户自己忽略的。 */
    ignoreRuleCount: number;
}

/**
 * 导入的文件夹这次扫不了，整次扫描已经放弃：曲库里的歌、存下的快照都没有动。
 * - unreadable：根目录列不出内容（移动硬盘没插、NAS 离线）。
 * - empty：根目录读得到，但一个文件都没读到，而曲库里这个文件夹原本有歌——多半是挂载点还在、盘不在。
 *   真要清空一个文件夹，用「移除文件夹」。
 */
export class LocalFolderUnavailableError extends Error {
    constructor(
        public readonly rootFolderName: string,
        public readonly reason: 'unreadable' | 'empty',
        options?: { cause?: unknown },
    ) {
        // message 用界面语言写：有的调用方（Bravais 的状态行、设置里的文件夹监视）会把它原样显示出来。
        super(i18n.t(reason === 'empty' ? 'localMusic.folderScanEmpty' : 'localMusic.folderUnreadable', { folder: rootFolderName }), options);
        this.name = 'LocalFolderUnavailableError';
    }
}

const isUnderAnyPath = (path: string, parents: ReadonlySet<string>): boolean => {
    for (const parent of parents) {
        if (path === parent || path.startsWith(`${parent}/`)) return true;
    }
    return false;
};

// 读不到的子目录在新快照里沿用上一次的那一支：下次读得到时，里面没变的文件不会被当成新文件重新导入。
// 上一次的快照里没有这一支（或者根本没有上一次的快照）就留着空的那一支。
const graftUnreadableSnapshotBranches = (
    tree: LocalLibrarySnapshotNode,
    previousTree: LocalLibrarySnapshotNode | undefined,
    unreadablePaths: ReadonlySet<string>,
): LocalLibrarySnapshotNode => {
    if (unreadablePaths.size === 0 || !previousTree) return tree;
    const previousByPath = new Map<string, LocalLibrarySnapshotNode>();
    const indexPrevious = (previous: LocalLibrarySnapshotNode) => {
        previousByPath.set(previous.relativePath, previous);
        previous.children.forEach(indexPrevious);
    };
    indexPrevious(previousTree);
    const graft = (current: LocalLibrarySnapshotNode): LocalLibrarySnapshotNode => {
        if (unreadablePaths.has(current.relativePath)) return previousByPath.get(current.relativePath) ?? current;
        const children = current.children.map(graft);
        if (children.every((child, index) => child === current.children[index])) return current;
        return { ...current, children, hash: hashSnapshotNode(current.relativePath, current.files, children) };
    };
    return graft(tree);
};

interface SnapshotTraversalFile {
    handle: FileSystemFileHandle;
    file: File;
}

interface ImportDiffPlan {
    changedEntries: FileEntryForImport[];
    reusedSongs: LocalSong[];
    removedSongs: LocalSong[];
    /** 读不到的目录下保留的行；这些行不是消失，不清理它们的 missing 状态。 */
    keptUnreadableSongIds: Set<string>;
    /** 这次遍历读到的 .foliaignore 规则条数。 */
    ignoreRuleCount: number;
    totalAudioFiles: number;
    relevantFileCount: number;
    lrcMap: Map<string, LocalLyricFileCandidate[]>;
    tlrcMap: Map<string, string>;
    coverMap: Map<string, string>;
    /** 本次遍历真正读到的文件：惰性解析侧车/封面时优先复用，不再按路径重新打开。 */
    traversedFilesByPath: Map<string, SnapshotTraversalFile>;
    snapshot: LocalLibrarySnapshot;
}

// In-memory storage for hot-path access. Persistent recovery uses directory handles from IndexedDB.
const fileHandleMap = new Map<string, FileSystemFileHandle>();

/** 合并/删除后内存句柄的显式收尾；这些 helper 让 service 层不必认识这张私有 map。 */
export function moveLocalSongFileHandle(from: string, to: string): void {
    const handle = fileHandleMap.get(from);
    fileHandleMap.delete(from);
    fileHandleMap.delete(to);
    if (handle) fileHandleMap.set(to, handle);
}

export function deleteLocalSongFileHandle(id: string): void {
    fileHandleMap.delete(id);
}
const localCoverAssetRequestMap = new Map<string, Promise<LocalSong>>();
// 解析过、确认没有内嵌封面的文件：歌曲 id → 当时文件的「大小:修改时间」。没封面时没有可落库的东西，
// 不记下来的话每次播放都要在出声前把文件重新解析一遍。文件被替换后大小或修改时间变了，就会重新解析。
const songsWithoutEmbeddedCover = new Map<string, string>();
const LYRIC_EXTENSIONS = /\.(lrc|vtt|ttml|qrc|yrc|krc|fia)$/i;
const TRANSLATION_LYRIC_EXTENSIONS = /\.t\.(lrc|vtt)$/i;
const IMPORT_CONCURRENCY = 6;
export const LOCAL_MUSIC_UPDATED_EVENT = 'folia-local-music-updated';
export const LOCAL_MUSIC_SCAN_PROGRESS_EVENT = 'folia-local-music-scan-progress';
const HYDRATION_BATCH_SIZE = 25;
const HYDRATION_REFRESH_EVERY = 100;
const SNAPSHOT_HASH_SEED = 2166136261;
const REIMPORT_HANDLE_MISSING_ERROR = 'Missing persisted directory handle for reimport';
const PREFERRED_FOLDER_COVER_FILES = ['cover.png', 'cover.jpg', 'cover.jpeg'];

interface LocalMusicScanProgressDetail {
    active: boolean;
    folderName: string;
    totalSongs: number;
    completedSongs: number;
}

function formatImportDuration(ms: number): string {
    if (ms < 1000) {
        return `${ms.toFixed(1)}ms`;
    }

    return `${(ms / 1000).toFixed(2)}s`;
}

// 导入/补元数据是分批写库的：一批可能几百首，逐批派发会让每个监听者把整个库重读一遍（元数据
// 工作台、歌词工作台的来源、自动扫描都在听）。合并成一次尾发：最后一次写完之后再通知一次。
const LOCAL_MUSIC_UPDATED_THROTTLE_MS = 400;
let localMusicUpdatedTimer: ReturnType<typeof setTimeout> | null = null;

export function notifyLocalMusicUpdated() {
    if (localMusicUpdatedTimer !== null) return;
    localMusicUpdatedTimer = setTimeout(() => {
        localMusicUpdatedTimer = null;
        window.dispatchEvent(new CustomEvent(LOCAL_MUSIC_UPDATED_EVENT));
    }, LOCAL_MUSIC_UPDATED_THROTTLE_MS);
}

// 歌单里指向这些 id 的行跟着删——刻意导出，测试要数它被调了几次、带的是哪几个 id。
export async function removeDeletedSongIdsFromPlaylists(songIds: string[]): Promise<void> {
    if (songIds.length === 0) {
        return;
    }

    const removingIds = new Set(songIds);
    const playlists = await getLocalPlaylists();
    let changed = false;
    const nextPlaylists = playlists.map(playlist => {
        const nextSongIds = playlist.songIds.filter(songId => !removingIds.has(songId));
        if (nextSongIds.length === playlist.songIds.length) {
            return playlist;
        }

        changed = true;
        return {
            ...playlist,
            songIds: nextSongIds,
        };
    });

    if (changed) {
        await saveLocalPlaylists(nextPlaylists);
    }
}

function notifyLocalMusicScanProgress(detail: LocalMusicScanProgressDetail) {
    window.dispatchEvent(new CustomEvent(LOCAL_MUSIC_SCAN_PROGRESS_EVENT, { detail }));
}

async function getImportDirectoryHandle(expectedRootName?: string): Promise<FileSystemDirectoryHandle | null> {
    if (expectedRootName) {
        const dirHandles = await getDirHandles();
        const persistedHandle = dirHandles[expectedRootName];

        if (!persistedHandle) {
            throw new Error(REIMPORT_HANDLE_MISSING_ERROR);
        }

        const permissionAwareHandle = persistedHandle as FileSystemDirectoryHandle & {
            queryPermission: (descriptor: { mode: 'read' | 'readwrite'; }) => Promise<PermissionState>;
            requestPermission: (descriptor: { mode: 'read' | 'readwrite'; }) => Promise<PermissionState>;
        };

        let permission = await permissionAwareHandle.queryPermission({ mode: 'read' });
        if (permission !== 'granted') {
            permission = await permissionAwareHandle.requestPermission({ mode: 'read' });
        }

        if (permission !== 'granted') {
            return null;
        }

        return persistedHandle;
    }

    const availability = getLocalLibraryAvailability();
    if (!availability.supported) throw new Error(`Local library unavailable: ${availability.reason}`);

    // @ts-ignore - showDirectoryPicker is not in all TypeScript definitions
    return await window.showDirectoryPicker();
}

async function findImportedRootForHandle(dirHandle: FileSystemDirectoryHandle): Promise<string | null> {
    const dirHandles = await getDirHandles();
    const selectedHandle = dirHandle as FileSystemDirectoryHandle & {
        isSameEntry?: (other: FileSystemHandle) => Promise<boolean>;
    };

    if (!selectedHandle.isSameEntry) {
        return null;
    }

    for (const [rootFolderName, persistedHandle] of Object.entries(dirHandles)) {
        try {
            if (await selectedHandle.isSameEntry(persistedHandle)) {
                return rootFolderName;
            }
        } catch (error) {
            console.warn(`[LocalMusic][Import] Failed to compare imported directory with "${rootFolderName}":`, error);
        }
    }

    // 句柄对不上，但库里可能有一个同名、却没有句柄的根——那正是「备份恢复之后」的样子：
    // 歌曲行还在，读盘用的句柄不在。把它认成同一个根去重扫，用户就不必面对一个 `Music (2)`，
    // 也不会得到两套指向同一批文件的歌。只有「该名字没有句柄」时才这样认，所以
    // 两个真的都叫 Music 的目录（各自有句柄）不会被合并。
    const orphanName = dirHandle.name;
    if (orphanName && !(orphanName in dirHandles)) {
        const songs = await getLocalSongs({ includeMissing: true });
        const hasOrphanRoot = songs.some(song => (
            song.folderName === orphanName
            || (typeof song.folderName === 'string' && song.folderName.startsWith(`${orphanName}/`))
        ));
        if (hasOrphanRoot) {
            console.log(`[LocalMusic][Import] Directory "${orphanName}" has no stored handle but its songs do: rescanning that root.`);
            return orphanName;
        }
    }

    return null;
}

// Generate UUID for local songs
function generateId(): string {
    return `local_${Date.now()}_${Math.random().toString(36).substr(2, 9)}`;
}

// Extract basic metadata from filename.
// Expected format: "Artist - Title.mp3", "Artist-Title.mp3", or "Title.mp3".
export function extractMetadataFromFilename(fileName: string): { title?: string; artist?: string; } {
    // 去掉扩展名
    let nameWithoutExt = stripAudioExtension(fileName);

    // 去掉开头的cue切分产生的序号 "01. ", "01 - ", or "1-01 " 
    nameWithoutExt = nameWithoutExt.replace(/^\d{1,3}(?:[-.]\d{1,3})?(?:\s*[-.]\s*|\s+)/, '');

    // 分割艺术家和标题 - 尝试 " - " (带空格)
    const parts = nameWithoutExt.split(' - ');
    if (parts.length === 2) {
        return {
            artist: parts[0].trim(),
            title: parts[1].trim()
        };
    }

    // 尝试 "-" (不带空格) - 但要确保不是单词中间的连字符
    // 我们检查最后一个"-"是否可能是分隔符
    const lastDashIndex = nameWithoutExt.lastIndexOf('-');
    if (lastDashIndex > 0 && lastDashIndex < nameWithoutExt.length - 1) {
        const potentialTitle = nameWithoutExt.substring(0, lastDashIndex).trim();
        const potentialArtist = nameWithoutExt.substring(lastDashIndex + 1).trim();

        // 如果分割后的两部分都有内容，使用这个分割
        if (potentialTitle && potentialArtist) {
            return {
                artist: potentialArtist,
                title: potentialTitle
            };
        }
    }

    return {
        title: nameWithoutExt.trim()
    };
}

// Get audio duration from file
async function getAudioDuration(file: File): Promise<number> {
    // 没有 <audio> 的环境（node 单测、SSR）不该让整首歌导入失败：时长留 0，标签照常入库。
    if (typeof Audio === 'undefined') return 0;
    const playbackInput = await repairFlacMetadata(file, true);
    return new Promise((resolve) => {
        const audio = new Audio();
        const url = createSafeObjectUrl(playbackInput);
        if (!url) {
            resolve(0);
            return;
        }

        audio.addEventListener('loadedmetadata', () => {
            const duration = audio.duration * 1000; // Convert to milliseconds
            URL.revokeObjectURL(url);
            resolve(duration);
        });

        audio.addEventListener('error', () => {
            URL.revokeObjectURL(url);
            resolve(0); // Default duration on error
        });

        audio.src = url;
    });
}

function isAudioFile(file: File): boolean {
    return isKnownAudioFile(file.name);
}

function isAudioFileName(fileName: string): boolean {
    return isKnownAudioFile(fileName);
}

function getFolderCoverPriority(fileName: string): number {
    return PREFERRED_FOLDER_COVER_FILES.indexOf(fileName.toLowerCase());
}

function getParentRelativePath(relativePath: string): string {
    const lastSlashIndex = relativePath.lastIndexOf('/');
    return lastSlashIndex === -1 ? '' : relativePath.slice(0, lastSlashIndex);
}

function getAudioBasePath(relativePath: string): string {
    return stripAudioExtension(relativePath);
}

function getSidecarLyricBasePath(relativePath: string, kind: 'lyric' | 'translationLyric'): string {
    const withoutLyricSuffix = kind === 'translationLyric'
        ? relativePath.replace(/\.t\.(lrc|vtt)$/i, '')
        : relativePath.replace(/\.(lrc|vtt|ttml|qrc|yrc|krc|fia)$/i, '');

    // Support both "track.lrc" and "track.mp3.lrc" style sidecar lyrics.
    return getAudioBasePath(withoutLyricSuffix);
}

// Sidecar lyric base paths whose winning file differs between two format orders. Only these
// tracks need their lyrics re-read after the user reorders formats.
function collectLyricBasePathsAffectedByFormatOrder(
    files: LocalLibrarySnapshotFile[],
    previousOrder: readonly LocalLyricFileFormat[],
    nextOrder: readonly LocalLyricFileFormat[],
): Set<string> {
    const pickWinners = (order: readonly LocalLyricFileFormat[]) => {
        const winners = new Map<string, { relativePath: string; priority: number; }>();
        files.forEach((file) => {
            if (file.kind !== 'lyric' && file.kind !== 'translationLyric') {
                return;
            }
            const key = `${file.kind}:${getSidecarLyricBasePath(file.relativePath, file.kind)}`;
            const priority = getLocalLyricFilePriority(file.name, order);
            const existing = winners.get(key);
            if (!existing || priority < existing.priority) {
                winners.set(key, { relativePath: file.relativePath, priority });
            }
        });
        return winners;
    };

    const previousWinners = pickWinners(previousOrder);
    const affected = new Set<string>();
    pickWinners(nextOrder).forEach((winner, key) => {
        if (previousWinners.get(key)?.relativePath !== winner.relativePath) {
            affected.add(key.slice(key.indexOf(':') + 1));
        }
    });

    // 同名候选不止一个时，「顺着顺序第一个能解析的」可能换人，即使优先级最高的那个没变。
    // 顺序变化时把这些歌也一并重读——只重读歌词，不重扫音频。
    const lyricCandidateCounts = new Map<string, number>();
    files.forEach((file) => {
        if (file.kind !== 'lyric') return;
        const basePath = getSidecarLyricBasePath(file.relativePath, 'lyric');
        lyricCandidateCounts.set(basePath, (lyricCandidateCounts.get(basePath) ?? 0) + 1);
    });
    lyricCandidateCounts.forEach((count, basePath) => {
        if (count > 1) affected.add(basePath);
    });

    return affected;
}

function getSnapshotFileKind(fileName: string): LocalLibrarySnapshotFile['kind'] {
    const lowerName = fileName.toLowerCase();
    if (TRANSLATION_LYRIC_EXTENSIONS.test(lowerName)) {
        return 'translationLyric';
    }
    if (LYRIC_EXTENSIONS.test(lowerName)) {
        return 'lyric';
    }
    if (getFolderCoverPriority(lowerName) !== -1) {
        return 'cover';
    }
    if (isAudioFileName(fileName)) {
        return 'audio';
    }
    return 'other';
}

function buildFileSignature(relativePath: string, size: number, lastModified: number): string {
    return `${relativePath}::${size}::${lastModified}`;
}

function hashString(input: string): string {
    let hash = SNAPSHOT_HASH_SEED;
    for (let index = 0; index < input.length; index += 1) {
        hash ^= input.charCodeAt(index);
        hash = Math.imul(hash, 16777619);
    }

    return (hash >>> 0).toString(16).padStart(8, '0');
}

function hashSnapshotNode(
    relativePath: string,
    files: LocalLibrarySnapshotFile[],
    children: LocalLibrarySnapshotNode[]
): string {
    const normalizedFiles = files
        .map(file => `${file.kind}:${file.relativePath}:${file.size}:${file.lastModified}`)
        .sort()
        .join('|');
    const normalizedChildren = children
        .map(child => `${child.relativePath}:${child.hash}`)
        .sort()
        .join('|');

    return hashString(`${relativePath}__${normalizedFiles}__${normalizedChildren}`);
}

async function mapWithConcurrency<T, R>(
    items: T[],
    concurrency: number,
    mapper: (item: T, index: number) => Promise<R>
): Promise<R[]> {
    if (items.length === 0) {
        return [];
    }

    const results = new Array<R>(items.length);
    let nextIndex = 0;

    const worker = async () => {
        while (true) {
            const currentIndex = nextIndex++;
            if (currentIndex >= items.length) {
                return;
            }

            results[currentIndex] = await mapper(items[currentIndex], currentIndex);
        }
    };

    const workerCount = Math.min(concurrency, items.length);
    await Promise.all(Array.from({ length: workerCount }, () => worker()));
    return results;
}

async function extractEmbeddedMetadata(file: File, includeCover = false): Promise<EmbeddedMetadata> {
    const parsed = await parseEmbeddedMetadataAsync(file, includeCover);
    if (!parsed) {
        throw new Error('Metadata worker returned null');
    }
    return parsed;
}

async function buildSnapshotTree(
    handle: FileSystemDirectoryHandle,
    currentPath: string,
    rootFolderName: string,
    inheritedIgnoreMatchers: readonly FoliaIgnoreMatcher[],
    filesByPath = new Map<string, SnapshotTraversalFile>(),
    ignoredFolderPaths: ReadonlySet<string> = new Set(),
    notes: SnapshotTraversalNotes = { unreadablePaths: new Set(), ignoreRuleCount: 0 },
): Promise<SnapshotTraversalResult> {
    const files: LocalLibrarySnapshotFile[] = [];
    const children: LocalLibrarySnapshotNode[] = [];
    let relevantFileCount = 0;

    const directoryRelativePath = currentPath === rootFolderName
        ? ''
        : currentPath.slice(rootFolderName.length + 1);
    const childEntries: Array<FileSystemHandle> = [];

    try {
        // @ts-ignore
        for await (const entry of handle.values()) {
            childEntries.push(entry);
        }
    } catch (error) {
        // 根目录都列不出来：这不是「里面的文件被删光了」，整次扫描放弃，由调用方决定怎么说。
        if (currentPath === rootFolderName) {
            throw new LocalFolderUnavailableError(rootFolderName, 'unreadable', { cause: error });
        }
        console.warn(`[LocalMusic][Import] Skip unreadable directory "${currentPath}":`, error);
        notes.unreadablePaths.add(currentPath);

        return {
            tree: {
                name: handle.name,
                relativePath: currentPath,
                hash: hashSnapshotNode(currentPath, [], []),
                files: [],
                children: []
            },
            relevantFileCount: 0,
            filesByPath,
        };
    }

    childEntries.sort((a, b) => a.name.localeCompare(b.name));
    const ignoreHandle = childEntries.find(entry => entry.kind === 'file' && entry.name === '.foliaignore');
    const localIgnoreMatcher = await loadFoliaIgnoreMatcher(
        ignoreHandle as FileSystemFileHandle | undefined,
        directoryRelativePath,
        handle.name,
    );
    const ignoreMatchers = localIgnoreMatcher.ruleCount > 0
        ? [...inheritedIgnoreMatchers, localIgnoreMatcher]
        : inheritedIgnoreMatchers;
    notes.ignoreRuleCount += localIgnoreMatcher.ruleCount;

    for (const entry of childEntries) {
        if (entry.name === '.foliaignore') {
            continue;
        }

        const entryPath = `${currentPath}/${entry.name}`;
        if (entry.kind === 'directory' && ignoredFolderPaths.has(entryPath)) {
            children.push({ name: entry.name, relativePath: entryPath, ignored: true, hash: '', files: [], children: [] });
            continue;
        }
        const importRelativePath = entryPath.startsWith(`${rootFolderName}/`)
            ? entryPath.slice(rootFolderName.length + 1)
            : entryPath;
        if (isIgnoredByFoliaMatchers(ignoreMatchers, importRelativePath, entry.kind === 'directory')) {
            continue;
        }

        if (entry.kind === 'directory') {
            const childPath = entryPath;

            try {
                const childResult = await buildSnapshotTree(
                    entry as FileSystemDirectoryHandle,
                    childPath,
                    rootFolderName,
                    ignoreMatchers,
                    filesByPath,
                    ignoredFolderPaths,
                    notes,
                );
                children.push(childResult.tree);
                relevantFileCount += childResult.relevantFileCount;
            } catch (error) {
                console.warn(`[LocalMusic][Import] Skip failed child directory "${childPath}":`, error);
                // 和列不出内容的目录一样对待：留一支空的占位，它下面已有的歌保留。
                notes.unreadablePaths.add(childPath);
                children.push({ name: entry.name, relativePath: childPath, hash: hashSnapshotNode(childPath, [], []), files: [], children: [] });
            }

            continue;
        }

        const kind = getSnapshotFileKind(entry.name);
        if (kind === 'other') {
            continue;
        }

        const fileHandle = entry as FileSystemFileHandle;

        try {
            const file = await fileHandle.getFile();
            const relativePath = `${currentPath}/${file.name}`;
            const signature = buildFileSignature(relativePath, file.size, file.lastModified);

            files.push({
                name: file.name,
                relativePath,
                kind,
                size: file.size,
                lastModified: file.lastModified,
                signature
            });
            filesByPath.set(relativePath, { handle: fileHandle, file });
            relevantFileCount += 1;
        } catch (error) {
            console.warn(`[LocalMusic][Import] Skip unreadable file "${currentPath}/${entry.name}":`, error);
            // 目录列得出来、文件却读不到（扫到一半盘掉线了）：这首歌同样保留，不算被删。
            notes.unreadablePaths.add(`${currentPath}/${entry.name}`);
        }
    }

    const tree: LocalLibrarySnapshotNode = {
        name: handle.name,
        relativePath: currentPath,
        hash: hashSnapshotNode(currentPath, files, children),
        files,
        children
    };

    return { tree, relevantFileCount, filesByPath };
}

async function loadFoliaIgnoreMatcher(
    ignoreHandle: FileSystemFileHandle | undefined,
    baseDirectory: string,
    directoryName: string,
): Promise<FoliaIgnoreMatcher> {
    if (!ignoreHandle) {
        return createFoliaIgnoreMatcher('', baseDirectory);
    }

    try {
        const ignoreFile = await ignoreHandle.getFile();
        const matcher = createFoliaIgnoreMatcher(await ignoreFile.text(), baseDirectory);
        console.log(`[LocalMusic][Import] Loaded ${matcher.ruleCount} .foliaignore rules from "${directoryName}".`);
        return matcher;
    } catch (error) {
        console.warn(`[LocalMusic][Import] Failed to read .foliaignore from "${directoryName}":`, error);
        return createFoliaIgnoreMatcher('', baseDirectory);
    }
}

/**
 * 增量快照补丁的范围：只标出监听器报来的变化路径，整棵旧树原样保留、只重读这些点。
 * 删/改名的对账、忽略规则变更等无法靠补丁确定的情况都由 `collectLocalLibraryChangePaths`
 * 拦下走全量，这里只处理「文件出现 / 内容被改 / 新目录出现」。
 */
interface IncrementalSnapshotScopeNode {
    self: boolean;
    children: Map<string, IncrementalSnapshotScopeNode>;
}

function buildIncrementalSnapshotScope(changedPaths: readonly string[]): IncrementalSnapshotScopeNode {
    const root: IncrementalSnapshotScopeNode = { self: false, children: new Map() };
    for (const changedPath of changedPaths) {
        const components = changedPath.split('/').filter(Boolean);
        if (components.length === 0 || components.some(component => (
            component === '.' || component === '..' || component.includes('\\')
        ))) {
            throw new Error(`Invalid changed path "${changedPath}".`);
        }
        let node = root;
        for (const component of components) {
            let child = node.children.get(component);
            if (!child) {
                child = { self: false, children: new Map() };
                node.children.set(component, child);
            }
            node = child;
        }
        node.self = true;
    }
    return root;
}

/**
 * Re-reads only the directories and files named by `changedPaths` and grafts them onto the
 * previous snapshot. Unchanged branches keep their previous node objects, so a single edited file
 * does not re-list or re-read the whole root.
 *
 * Anything the patch cannot resolve with certainty (an entry that disappeared, a type that flipped
 * between file and directory in an unexpected place, an unreadable handle) throws; the caller then
 * falls back to `buildSnapshotTree` for the full reconciliation.
 */
async function buildIncrementalSnapshotTree(
    dirHandle: FileSystemDirectoryHandle,
    rootFolderName: string,
    previousTree: LocalLibrarySnapshotNode,
    changedPaths: readonly string[],
    ignoredFolderPaths: ReadonlySet<string>,
    notes: SnapshotTraversalNotes,
    filesByPath: Map<string, SnapshotTraversalFile>,
): Promise<SnapshotTraversalResult> {
    if (previousTree.relativePath !== rootFolderName) {
        throw new Error(`Previous snapshot root "${previousTree.relativePath}" does not match "${rootFolderName}".`);
    }
    const scope = buildIncrementalSnapshotScope(changedPaths);
    if (scope.children.size === 0) {
        return { tree: previousTree, relevantFileCount: 0, filesByPath };
    }

    const sortByName = <T extends { name: string }>(items: T[]): T[] => (
        items.sort((left, right) => left.name.localeCompare(right.name))
    );

    const patchDirectory = async (
        handle: FileSystemDirectoryHandle,
        previousNode: LocalLibrarySnapshotNode,
        scopeNode: IncrementalSnapshotScopeNode,
        inheritedIgnoreMatchers: readonly FoliaIgnoreMatcher[],
    ): Promise<{ node: LocalLibrarySnapshotNode; relevantFileCount: number; }> => {
        const currentPath = previousNode.relativePath;
        const directoryRelativePath = currentPath === rootFolderName
            ? ''
            : currentPath.slice(rootFolderName.length + 1);

        let ignoreHandle: FileSystemFileHandle | undefined;
        try {
            ignoreHandle = await handle.getFileHandle('.foliaignore');
        } catch {
            ignoreHandle = undefined;
        }
        const localIgnoreMatcher = await loadFoliaIgnoreMatcher(ignoreHandle, directoryRelativePath, handle.name);
        const ignoreMatchers = localIgnoreMatcher.ruleCount > 0
            ? [...inheritedIgnoreMatchers, localIgnoreMatcher]
            : inheritedIgnoreMatchers;
        notes.ignoreRuleCount += localIgnoreMatcher.ruleCount;

        const files = previousNode.files.slice();
        const children = previousNode.children.slice();
        let relevantFileCount = 0;

        const findFileIndex = (name: string) => files.findIndex(file => file.name === name);
        const findChildIndex = (name: string) => children.findIndex(child => child.name === name);

        for (const [name, childScope] of scopeNode.children) {
            const entryPath = `${currentPath}/${name}`;
            const importRelativePath = entryPath.startsWith(`${rootFolderName}/`)
                ? entryPath.slice(rootFolderName.length + 1)
                : entryPath;
            if (ignoredFolderPaths.has(entryPath)) continue;

            const previousChildIndex = findChildIndex(name);
            const previousChild = previousChildIndex >= 0 ? children[previousChildIndex] : undefined;

            // 同一路径下还有变化的子路径：只进这一层目录继续补，整个目录不必重扫。
            if (childScope.children.size > 0) {
                if (isIgnoredByFoliaMatchers(ignoreMatchers, importRelativePath, true)) continue;
                if (findFileIndex(name) >= 0) {
                    throw new Error(`Changed path "${entryPath}" descends through what used to be a file.`);
                }
                let directoryHandle: FileSystemDirectoryHandle;
                try {
                    directoryHandle = await handle.getDirectoryHandle(name);
                } catch {
                    throw new Error(`Could not open changed directory "${entryPath}".`);
                }
                if (!previousChild) {
                    const scanned = await buildSnapshotTree(
                        directoryHandle,
                        entryPath,
                        rootFolderName,
                        ignoreMatchers,
                        filesByPath,
                        ignoredFolderPaths,
                        notes,
                    );
                    children.push(scanned.tree);
                    relevantFileCount += scanned.relevantFileCount;
                    sortByName(children);
                    continue;
                }
                const patched = await patchDirectory(directoryHandle, previousChild, childScope, ignoreMatchers);
                children[previousChildIndex] = patched.node;
                relevantFileCount += patched.relevantFileCount;
                sortByName(children);
                continue;
            }

            // 变化的就是这个名字本身：先当文件读，读不到文件再当目录（新建目录／整个换了内容）。
            let fileHandle: FileSystemFileHandle | null;
            try {
                fileHandle = await handle.getFileHandle(name);
            } catch {
                fileHandle = null;
            }

            if (fileHandle) {
                let file: File;
                try {
                    file = await fileHandle.getFile();
                } catch {
                    throw new Error(`Could not read changed file "${entryPath}".`);
                }
                if (isIgnoredByFoliaMatchers(ignoreMatchers, importRelativePath, false)) continue;

                const kind = getSnapshotFileKind(file.name);
                if (kind === 'other') continue;

                const relativePath = `${currentPath}/${file.name}`;
                const updatedFile: LocalLibrarySnapshotFile = {
                    name: file.name,
                    relativePath,
                    kind,
                    size: file.size,
                    lastModified: file.lastModified,
                    signature: buildFileSignature(relativePath, file.size, file.lastModified),
                };
                const existingFileIndex = files.findIndex(fileEntry => fileEntry.name === file.name);
                if (existingFileIndex >= 0) files[existingFileIndex] = updatedFile;
                else files.push(updatedFile);
                const replacedChildIndex = findChildIndex(file.name);
                if (replacedChildIndex >= 0) children.splice(replacedChildIndex, 1);
                filesByPath.set(relativePath, { handle: fileHandle, file });
                relevantFileCount += 1;
                sortByName(files);
                continue;
            }

            // 不是文件：当作目录整支重扫（新建目录，或者原来的文件被换成了目录）。
            if (isIgnoredByFoliaMatchers(ignoreMatchers, importRelativePath, true)) continue;
            let directoryHandle: FileSystemDirectoryHandle;
            try {
                directoryHandle = await handle.getDirectoryHandle(name);
            } catch {
                // 文件既读不到又不是目录：多半是删了或改名了。删除对账必须走全量，这里不猜。
                throw new Error(`Changed entry "${entryPath}" is neither a readable file nor a directory.`);
            }
            const scanned = await buildSnapshotTree(
                directoryHandle,
                entryPath,
                rootFolderName,
                ignoreMatchers,
                filesByPath,
                ignoredFolderPaths,
                notes,
            );
            const existingFileIndex = findFileIndex(name);
            if (existingFileIndex >= 0) files.splice(existingFileIndex, 1);
            if (previousChildIndex >= 0) children[previousChildIndex] = scanned.tree;
            else children.push(scanned.tree);
            relevantFileCount += scanned.relevantFileCount;
            sortByName(children);
        }

        if (
            relevantFileCount === 0
            && files.length === previousNode.files.length
            && children.length === previousNode.children.length
            && files.every((file, index) => file === previousNode.files[index])
            && children.every((child, index) => child === previousNode.children[index])
        ) {
            return { node: previousNode, relevantFileCount: 0 };
        }

        return {
            node: {
                name: previousNode.name,
                relativePath: currentPath,
                hash: hashSnapshotNode(currentPath, files, children),
                files,
                children,
            },
            relevantFileCount,
        };
    };

    const patched = await patchDirectory(dirHandle, previousTree, scope, []);
    return { tree: patched.node, relevantFileCount: patched.relevantFileCount, filesByPath };
}

function flattenSnapshotFiles(node: LocalLibrarySnapshotNode, target = new Map<string, LocalLibrarySnapshotFile>()) {
    node.files.forEach(file => {
        target.set(file.relativePath, file);
    });
    node.children.forEach(child => flattenSnapshotFiles(child, target));
    return target;
}

async function collectImportDiffPlan(
    rootFolderName: string,
    dirHandle: FileSystemDirectoryHandle,
    existingSongs: LocalSong[],
    previousSnapshot: LocalLibrarySnapshot | null,
    lyricFormatOrder: LocalLyricFileFormat[],
    force = false,
    changedPaths?: readonly string[],
): Promise<ImportDiffPlan> {
    const ignoredFolderPaths = previousSnapshot?.ignoredFolderPaths || [];
    const ignoredPathSet = new Set(ignoredFolderPaths);
    let notes: SnapshotTraversalNotes = { unreadablePaths: new Set(), ignoreRuleCount: 0 };
    let traversalResult: SnapshotTraversalResult;
    const incrementalPaths = !force && changedPaths && changedPaths.length > 0 && previousSnapshot?.tree
        ? changedPaths
        : null;
    if (incrementalPaths && previousSnapshot?.tree) {
        try {
            traversalResult = await buildIncrementalSnapshotTree(
                dirHandle,
                rootFolderName,
                previousSnapshot.tree,
                incrementalPaths,
                ignoredPathSet,
                notes,
                new Map(),
            );
            console.log(`[LocalMusic][Import] Patched ${incrementalPaths.length} changed path(s) under "${rootFolderName}" incrementally.`);
        } catch (error) {
            console.warn('[LocalMusic][Import] Incremental rescan could not be applied; falling back to a full scan:', error);
            notes = { unreadablePaths: new Set(), ignoreRuleCount: 0 };
            traversalResult = await buildSnapshotTree(dirHandle, rootFolderName, rootFolderName, [], new Map(), ignoredPathSet, notes);
        }
    } else {
        traversalResult = await buildSnapshotTree(dirHandle, rootFolderName, rootFolderName, [], new Map(), ignoredPathSet, notes);
    }
    const { unreadablePaths } = notes;
    const snapshot: LocalLibrarySnapshot = {
        rootFolderName,
        scannedAt: Date.now(),
        ignoredFolderPaths,
        lyricFormatOrder,
        tree: graftUnreadableSnapshotBranches(traversalResult.tree, previousSnapshot?.tree, unreadablePaths)
    };

    const currentFiles = flattenSnapshotFiles(snapshot.tree);
    const previousFiles = previousSnapshot ? flattenSnapshotFiles(previousSnapshot.tree) : new Map<string, LocalLibrarySnapshotFile>();
    const existingSongsByPath = new Map(existingSongs.map(song => [song.filePath, song]));
    const currentAudioPaths = new Set<string>();
    const changedAudioPaths = new Set<string>();
    const changedLyricBasePaths = new Set<string>();
    const changedCoverFolders = new Set<string>();
    // Built in the same pass over the current files, so mapping a changed sidecar or folder cover
    // back to its tracks is a lookup instead of a scan of the whole library per path.
    const audioPathsByBasePath = new Map<string, string[]>();
    const audioPathsByFolder = new Map<string, string[]>();
    const appendToGroup = (groups: Map<string, string[]>, key: string, value: string) => {
        const group = groups.get(key);
        if (group) {
            group.push(value);
        } else {
            groups.set(key, [value]);
        }
    };
    const lyricCandidates = new Map<string, LocalLyricFileCandidate[]>();
    const translationLyricCandidates = new Map<string, { relativePath: string; priority: number; }>();
    const coverCandidates = new Map<string, { relativePath: string; priority: number; }>();

    currentFiles.forEach((file) => {
        const previousFile = previousFiles.get(file.relativePath);
        const hasChanged = !previousFile || previousFile.signature !== file.signature || previousFile.kind !== file.kind;

        if (file.kind === 'audio') {
            currentAudioPaths.add(file.relativePath);
            appendToGroup(audioPathsByBasePath, getAudioBasePath(file.relativePath), file.relativePath);
            appendToGroup(audioPathsByFolder, getParentRelativePath(file.relativePath), file.relativePath);
            if (hasChanged || !existingSongsByPath.has(file.relativePath)) {
                changedAudioPaths.add(file.relativePath);
            }
            return;
        }

        if (hasChanged && (file.kind === 'lyric' || file.kind === 'translationLyric')) {
            const basePath = getSidecarLyricBasePath(file.relativePath, file.kind);
            changedLyricBasePaths.add(basePath);
        }

        if (file.kind === 'cover' && hasChanged) {
            changedCoverFolders.add(getParentRelativePath(file.relativePath));
        }
    });

    // Snapshots written before the order became configurable were scanned with the default order.
    const previousLyricFormatOrder = normalizeLocalLyricFormatOrder(previousSnapshot?.lyricFormatOrder);
    if (previousSnapshot && !isSameLocalLyricFormatOrder(previousLyricFormatOrder, lyricFormatOrder)) {
        collectLyricBasePathsAffectedByFormatOrder(Array.from(currentFiles.values()), previousLyricFormatOrder, lyricFormatOrder)
            .forEach(basePath => changedLyricBasePaths.add(basePath));
    }

    const previousAudioPaths = Array.from(previousFiles.values())
        .filter(file => file.kind === 'audio')
        .map(file => file.relativePath);

    previousAudioPaths.forEach((relativePath) => {
        if (!currentAudioPaths.has(relativePath)) {
            const removedSong = existingSongsByPath.get(relativePath);
            if (removedSong) {
                existingSongsByPath.delete(relativePath);
            }
        }
    });

    // "Track.mp3" and "Track.flac" share one sidecar, so every track with that base path is rebuilt.
    changedLyricBasePaths.forEach(basePath => {
        audioPathsByBasePath.get(basePath)?.forEach(audioPath => changedAudioPaths.add(audioPath));
    });

    previousFiles.forEach((file) => {
        if (file.kind === 'cover' && !currentFiles.has(file.relativePath)) {
            changedCoverFolders.add(getParentRelativePath(file.relativePath));
        }
    });

    changedCoverFolders.forEach(folderPath => {
        audioPathsByFolder.get(folderPath)?.forEach(audioPath => changedAudioPaths.add(audioPath));
    });

    const changedEntries: FileEntryForImport[] = [];
    // 读不到的子目录下已有的歌：原样留着（不删、不重读），等目录读得到的那次扫描再对账。
    const keptUnreadableSongs = unreadablePaths.size > 0
        ? existingSongs.filter(song => isUnderAnyPath(song.filePath, unreadablePaths))
        : [];
    const keptUnreadableSongIds = new Set(keptUnreadableSongs.map(song => song.id));
    const reusedSongs: LocalSong[] = [...keptUnreadableSongs];
    // 上一次快照里有歌、这一次一首都没读到：这个根整个读空（驱动器休眠、权限、句柄失效）不该等于
    // 「用户清空了曲库」。这种「全部都要删」的情况由 resyncFolder 的 'empty' 保险拦下；这里只对
    // 部分文件消失的扫描负责——删行前务必让行身份可继承（见 songTombstones），这样文件回来时能认领。
    const removedSongs = existingSongs.filter(song => !currentAudioPaths.has(song.filePath) && !keptUnreadableSongIds.has(song.id));
    const allRelevantFiles = Array.from(currentFiles.values()).sort((a, b) => a.relativePath.localeCompare(b.relativePath));

    for (const snapshotFile of allRelevantFiles) {
        const traversedFile = traversalResult.filesByPath.get(snapshotFile.relativePath);
        const pathSegments = snapshotFile.relativePath.split('/');
        const folderName = pathSegments.slice(0, -1).join('/');

        if (snapshotFile.kind === 'lyric' || snapshotFile.kind === 'translationLyric') {
            const baseName = getSidecarLyricBasePath(snapshotFile.relativePath, snapshotFile.kind);
            const priority = getLocalLyricFilePriority(snapshotFile.name, lyricFormatOrder);
            const format = resolveExplicitFileTimedLyricFormat(snapshotFile.name);

            if (snapshotFile.kind === 'translationLyric') {
                const existingTranslationLyric = translationLyricCandidates.get(baseName);
                if (!existingTranslationLyric || priority < existingTranslationLyric.priority) {
                    translationLyricCandidates.set(baseName, { relativePath: snapshotFile.relativePath, priority });
                }
            } else {
                const existingLyrics = lyricCandidates.get(baseName);
                const candidate: LocalLyricFileCandidate = { relativePath: snapshotFile.relativePath, priority, format };
                if (existingLyrics) {
                    existingLyrics.push(candidate);
                } else {
                    lyricCandidates.set(baseName, [candidate]);
                }
            }
            continue;
        }

        if (snapshotFile.kind === 'cover') {
            const folderKey = getParentRelativePath(snapshotFile.relativePath);
            const priority = getFolderCoverPriority(snapshotFile.name);
            const existingCover = coverCandidates.get(folderKey);

            if (!existingCover || priority < existingCover.priority) {
                coverCandidates.set(folderKey, { relativePath: snapshotFile.relativePath, priority });
            }
            continue;
        }

        if (snapshotFile.kind !== 'audio') {
            continue;
        }

        const existingSong = existingSongsByPath.get(snapshotFile.relativePath);
        // 已经整支保留的歌不再对账（子目录读到一半才出错时，它的一部分文件可能已经有句柄了）。
        if (existingSong && keptUnreadableSongIds.has(existingSong.id)) continue;

        const needsRebuild = (
            force
            || changedAudioPaths.has(snapshotFile.relativePath)
            || !existingSong
            || existingSong.embeddedMetadataVersion !== EMBEDDED_METADATA_VERSION
            || existingSong.localCoverNeedsAssetMigration
            || needsLyricPayloadRepair(existingSong)
        );
        if (needsRebuild) {
            let entryFile = traversedFile;
            if (!entryFile) {
                try {
                    entryFile = await resolveSnapshotFileForImport(dirHandle, rootFolderName, snapshotFile.relativePath);
                } catch (error) {
                    // 目录这次读不到时沿用旧快照的那一支没有句柄：保留该行不动，不当作被删。
                    if (!isUnderAnyPath(snapshotFile.relativePath, unreadablePaths)) {
                        console.warn(`[LocalMusic][Import] Missing traversed file handle for "${snapshotFile.relativePath}".`, error);
                    }
                    continue;
                }
            }
            changedEntries.push({
                handle: entryFile.handle,
                file: entryFile.file,
                folderName,
                relativePath: snapshotFile.relativePath,
            });
            continue;
        }

        if (traversedFile) {
            fileHandleMap.set(existingSong.id, traversedFile.handle);
            existingSong.fileHandle = traversedFile.handle;
        }
        existingSong.fileSize = snapshotFile.size;
        existingSong.fileLastModified = snapshotFile.lastModified;
        existingSong.fileSignature = snapshotFile.signature;
        reusedSongs.push(existingSong);
    }

    return {
        changedEntries,
        reusedSongs,
        removedSongs,
        keptUnreadableSongIds,
        ignoreRuleCount: notes.ignoreRuleCount,
        totalAudioFiles: currentAudioPaths.size,
        relevantFileCount: traversalResult.relevantFileCount,
        lrcMap: new Map(Array.from(lyricCandidates.entries()).map(([baseName, values]) => [
            baseName,
            values
                .slice()
                .sort((left, right) => left.priority - right.priority)
                .map(({ relativePath, priority, format: valueFormat }) => ({ relativePath, priority, format: valueFormat })),
        ])),
        tlrcMap: new Map(Array.from(translationLyricCandidates.entries()).map(([baseName, value]) => [baseName, value.relativePath])),
        coverMap: new Map(Array.from(coverCandidates.entries()).map(([folderKey, value]) => [folderKey, value.relativePath])),
        traversedFilesByPath: traversalResult.filesByPath,
        snapshot
    };
}

// 同名歌词文件可能不止一个（.fia / .lrc / 平台逐字格式…）：按用户定的格式顺序逐个读，
// 第一个能解析出带时间轴的行就用它；全都读不出时间轴时，退回排最前的那个做纯文本兜底。
// 只有一个候选时保持老行为——不解析，避免全库扫描为每首歌多跑一次解析器。
async function pickSidecarLyricFile(
    candidates: LocalLyricFileCandidate[],
    fileName: string,
    resolveSidecarFile: (relativePath: string) => Promise<File | null>,
): Promise<{ content: string; format?: ExplicitFileTimedLyricFormat } | null> {
    let fallback: { content: string; format?: ExplicitFileTimedLyricFormat } | null = null;

    for (const candidate of candidates) {
        const candidateFile = await resolveSidecarFile(candidate.relativePath);
        if (!candidateFile) continue;
        const candidateName = candidate.relativePath.split('/').pop() || candidate.relativePath;
        let content: string;
        try {
            content = await readLyricFile(candidateFile);
        } catch (error) {
            console.error(`[LocalMusic] Failed to read local lyric for ${fileName}`, error);
            continue;
        }

        const format = candidate.format ?? detectExplicitTimedLyricFormatFromContent(content);
        const read = { content, format };
        fallback ??= read;
        if (candidates.length === 1) return read;

        try {
            const parsed = await LyricParserFactory.parse({ type: 'local', lrcContent: content, formatHint: format });
            if (parsed && parsed.lines.some(line => line.endTime > line.startTime)) return read;
            console.warn(`[LocalMusic] Sidecar lyric "${candidateName}" has no timed lines; trying the next file.`);
        } catch (error) {
            console.warn(`[LocalMusic] Sidecar lyric "${candidateName}" did not parse; trying the next file.`, error);
        }
    }

    return fallback;
}

async function resolveSnapshotFileForImport(
    dirHandle: FileSystemDirectoryHandle,
    rootFolderName: string,
    relativePath: string,
): Promise<SnapshotTraversalFile> {
    const relativePathFromRoot = relativePath.startsWith(`${rootFolderName}/`)
        ? relativePath.slice(rootFolderName.length + 1)
        : relativePath;
    const handle = await resolveFileHandleFromDirHandle(dirHandle, relativePathFromRoot);
    return { handle, file: await handle.getFile() };
}

function createSidecarFileResolver(
    traversedFilesByPath: ReadonlyMap<string, SnapshotTraversalFile>,
    dirHandle: FileSystemDirectoryHandle,
    rootFolderName: string,
): (relativePath: string) => Promise<File | null> {
    const pendingByPath = new Map<string, Promise<File | null>>();
    return (relativePath: string): Promise<File | null> => {
        const traversed = traversedFilesByPath.get(relativePath);
        if (traversed) return Promise.resolve(traversed.file);
        let pending = pendingByPath.get(relativePath);
        if (!pending) {
            pending = resolveSnapshotFileForImport(dirHandle, rootFolderName, relativePath)
                .then(entry => entry.file)
                .catch((error: unknown) => {
                    console.warn(`[LocalMusic][Import] Failed to resolve sidecar file "${relativePath}":`, error);
                    return null;
                });
            pendingByPath.set(relativePath, pending);
        }
        return pending;
    };
}

async function buildImportedSong(
    entry: FileEntryForImport,
    lrcMap: Map<string, LocalLyricFileCandidate[]>,
    tlrcMap: Map<string, string>,
    coverMap: Map<string, string>,
    coverBlobCache: Map<string, Promise<PreparedLocalCoverBlob | undefined>>,
    resolveSidecarFile: (relativePath: string) => Promise<File | null>,
    includeEmbeddedMetadata = true,
    existingSong?: LocalSong
): Promise<{ song: LocalSong | null; metrics: ImportPreparationMetrics; }> {
    const fileHandle = entry.handle;
    const file = entry.file;
    const getFileMs = 0;

    if (!isAudioFile(file)) {
        return {
            song: null,
            metrics: {
                getFileMs,
                lyricReadMs: 0,
                coverReadMs: 0,
                parseMetadataMs: 0,
                durationFallbackMs: 0,
                usedDurationFallback: false
            }
        };
    }

    const metadata = extractMetadataFromFilename(file.name);
    const baseName = getAudioBasePath(entry.relativePath);

    let localLyricsContent: string | undefined;
    let localLyricsFormat: ExplicitFileTimedLyricFormat | undefined;
    let localLyricsOrigin: 'sidecar' | 'upload' | undefined;
    let localSidecarLyricsContent: string | undefined;
    let localSidecarLyricsFormat: ExplicitFileTimedLyricFormat | undefined;
    let localSidecarLyricsChangedAt = existingSong?.localSidecarLyricsChangedAt;
    let localTranslationLyricsContent: string | undefined;
    const lyricReadStartedAt = performance.now();
    // 外挂文件是独立事实：播放槽位最后归「上传」还是「外挂」都不能决定外挂是否存在。
    // 所以先把盘上的外挂读进镜像，再决定播放槽位（`localLyricsContent`）。
    const sidecarLyricCandidates = lrcMap.get(baseName);
    const sidecarLyricPick = sidecarLyricCandidates && sidecarLyricCandidates.length > 0
        ? await pickSidecarLyricFile(sidecarLyricCandidates, file.name, resolveSidecarFile)
        : null;
    if (sidecarLyricPick) {
        localSidecarLyricsContent = sidecarLyricPick.content;
        localSidecarLyricsFormat = sidecarLyricPick.format;
    }
    // 写库（upload）是用户显式产物：外挂后来改了也只更新镜像，永远不把逐字稿从播放槽位挤掉。
    // 只有这首歌没有 upload 时，外挂才占用播放槽位（和老行为一致）。
    const keepUploadedLyrics = existingSong?.localLyricsOrigin === 'upload';
    const keepUploadedTranslation = existingSong?.localTranslationLyricsOrigin === 'upload';

    if (keepUploadedLyrics) {
        // 曲库快照不带歌词正文（首屏省掉整表克隆），重扫要沿用上传的歌词就得按曲补读一次。
        const withPayload = existingSong && existingSong.localLyricsContent === undefined && existingSong.hasLocalLyrics
            ? await getLocalSong(existingSong.id)
            : existingSong;
        localLyricsContent = withPayload?.localLyricsContent;
        localLyricsFormat = withPayload?.localLyricsFormat;
        if (localLyricsContent !== undefined) {
            localLyricsOrigin = 'upload';
        }
        // 补读失败（行被删/读取异常）时别把外挂也一起丢掉：播放槽位回落到镜像。
        if (localLyricsContent === undefined && localSidecarLyricsContent !== undefined) {
            localLyricsContent = localSidecarLyricsContent;
            localLyricsFormat = localSidecarLyricsFormat;
            localLyricsOrigin = 'sidecar';
        }
    } else if (localSidecarLyricsContent !== undefined) {
        localLyricsContent = localSidecarLyricsContent;
        localLyricsFormat = localSidecarLyricsFormat;
        localLyricsOrigin = 'sidecar';
    }

    // 「外挂变了」只在能确认上一份镜像是什么时才算：快照行带字段（说明这一版扫描见过镜像），
    // 老记录字段是 undefined——那是第一次建立基线，不是变化。否则版本升级后的第一轮全库扫描
    // 会给每一首有外挂的歌都盖一个「刚变过」的时间戳，元数据工作台一次冒出上千条假问题。
    const previousLyricsTracked = existingSong !== undefined
        && existingSong.embeddedMetadataVersion === EMBEDDED_METADATA_VERSION;
    if (previousLyricsTracked && existingSong) {
        const previousSidecarContent = existingSong.localSidecarLyricsContent !== undefined
            ? existingSong.localSidecarLyricsContent
            : existingSong.hasLocalSidecarLyrics
                ? (await getLocalSong(existingSong.id))?.localSidecarLyricsContent
                : undefined;
        if (previousSidecarContent !== localSidecarLyricsContent) {
            localSidecarLyricsChangedAt = Date.now();
        }
    }

    if (keepUploadedTranslation) {
        const withPayload = existingSong && existingSong.localTranslationLyricsContent === undefined && existingSong.hasLocalLyrics
            ? await getLocalSong(existingSong.id)
            : existingSong;
        localTranslationLyricsContent = withPayload?.localTranslationLyricsContent;
    } else {
        const translationRelativePath = tlrcMap.get(baseName);
        if (translationRelativePath) {
            const translationFile = await resolveSidecarFile(translationRelativePath);
            if (translationFile) {
                try {
                    localTranslationLyricsContent = await readLyricFile(translationFile);
                } catch (e) {
                    console.error(`[LocalMusic] Failed to read local translation lyric for ${file.name}`, e);
                }
            }
        }
    }
    const lyricReadMs = performance.now() - lyricReadStartedAt;

    let folderCover: PreparedLocalCoverBlob | undefined;
    const coverReadStartedAt = performance.now();
    const coverRelativePath = coverMap.get(entry.folderName);
    if (coverRelativePath) {
        if (!coverBlobCache.has(entry.folderName)) {
            coverBlobCache.set(entry.folderName, (async () => {
                try {
                    const coverFile = await resolveSidecarFile(coverRelativePath);
                    if (!coverFile) return undefined;
                    return (await prepareLocalCoverBlob(coverFile)) || undefined;
                } catch (error) {
                    console.warn(`[LocalMusic] Failed to read folder cover for ${entry.folderName}:`, error);
                    return undefined;
                }
            })());
        }
        folderCover = await coverBlobCache.get(entry.folderName)!;
    }
    const coverReadMs = performance.now() - coverReadStartedAt;

    let embeddedMetadata: EmbeddedMetadata = {};
    let parseMetadataMs = 0;
    if (includeEmbeddedMetadata) {
        const parseMetadataStartedAt = performance.now();

        try {
            embeddedMetadata = await extractEmbeddedMetadata(file, false);
        } catch (e) {
            console.warn(`[LocalMusic] Failed to parse metadata for ${file.name}:`, e);
        }
        parseMetadataMs = performance.now() - parseMetadataStartedAt;
    }

    let durationFallbackMs = 0;
    let usedDurationFallback = false;
    // 文件真的变过（大小/修改时间变了）就必须重新读一遍内嵌标签：
    // 否则用户换了音频里的歌词、或者把标签清掉了，库里还一直显示入库时那一份。
    const fileSignatureChanged = Boolean(
        existingSong
        && existingSong.fileSignature
        && existingSong.fileSignature !== buildFileSignature(entry.relativePath, file.size, file.lastModified),
    );
    const readEmbeddedMetadata = includeEmbeddedMetadata || fileSignatureChanged;
    const previous = readEmbeddedMetadata ? undefined : existingSong;
    // 内嵌歌词的「上一份」也要按曲补读：快照行把正文剥掉了，只留标志位。少了这次补读，
    // 文件里的歌词标签被改过时扫描只能看到 undefined，判断不出它变没变，时间戳就永远不写。
    let previousEmbeddedLyricsContent = previous?.embeddedLyricsContent;
    if (
        previous
        && previousLyricsTracked
        && previousEmbeddedLyricsContent === undefined
        && previous.hasEmbeddedLyrics
    ) {
        previousEmbeddedLyricsContent = (await getLocalSong(previous.id))?.embeddedLyricsContent;
    }
    let duration = embeddedMetadata.duration || previous?.duration || 0;
    if (readEmbeddedMetadata && !duration) {
        usedDurationFallback = true;
        const durationFallbackStartedAt = performance.now();
        duration = await getAudioDuration(file);
        durationFallbackMs = performance.now() - durationFallbackStartedAt;
    }

    const songId = existingSong?.id || generateId();
    const importedMetadata = buildImportedMetadataSnapshot({
        fileName: file.name,
        embeddedTitle: embeddedMetadata.title,
        fallbackTitle: metadata.title,
        embeddedArtist: embeddedMetadata.artist,
        embeddedArtists: embeddedMetadata.artists,
        fallbackArtist: metadata.artist,
        embeddedAlbum: embeddedMetadata.album,
        embeddedComment: embeddedMetadata.comment,
    });
    const titleOrigin = existingSong?.titleOrigin || 'import';
    const localSong: LocalSong = {
        ...existingSong,
        id: songId,
        fileName: file.name,
        filePath: entry.relativePath,
        duration,
        fileSize: file.size,
        fileLastModified: file.lastModified,
        fileSignature: buildFileSignature(entry.relativePath, file.size, file.lastModified),
        mimeType: file.type,
        bitrate: embeddedMetadata.bitrate || previous?.bitrate || 0,
        audioFormat: embeddedMetadata.audioFormat ?? previous?.audioFormat,
        // 流派只增不减：标签里没有这一项时保留上一次扫到的值，否则一次重扫就把用户的「纯音乐」标记冲掉。
        genres: embeddedMetadata.genres ?? existingSong?.genres,
        addedAt: existingSong?.addedAt || Date.now(),
        title: titleOrigin === 'import' ? importedMetadata.title : existingSong?.title || importedMetadata.title,
        titleOrigin,
        importedMetadata,
        onlineMetadata: existingSong?.onlineMetadata,
        trackNumber: embeddedMetadata.trackNumber ?? previous?.trackNumber,
        discNumber: embeddedMetadata.discNumber ?? previous?.discNumber,
        // Only a folder cover replaces what the row already has: a re-import of a changed file used
        // to drop an embedded cover's content-addressed id, and the wall then re-read the file to
        // get the same art back (the "blank tiles, then they pop in" startup).
        ...(folderCover
            ? {
                localCoverAssetId: folderCover.assetId,
                localCoverSource: 'folder' as const,
                localCoverNeedsAssetMigration: folderCover.assetId ? undefined : true,
            }
            : existingSong?.localCoverSource === 'folder'
                // The folder's cover file is gone: the song has to fall back to whatever its own tags
                // carry, so hydration must be allowed to parse the art again.
                ? { localCoverSource: undefined }
                : existingSong?.fileSignature === buildFileSignature(entry.relativePath, file.size, file.lastModified)
                    ? {}
                    : { localCoverSource: undefined }),
        hasManualLyricSelection: existingSong?.hasManualLyricSelection ?? false,
        folderName: entry.folderName,
        hasLocalLyrics: !!localLyricsContent,
        localLyricsContent,
        localLyricsFormat: localLyricsContent ? localLyricsFormat : undefined,
        localLyricsOrigin: localLyricsContent ? localLyricsOrigin : undefined,
        hasLocalSidecarLyrics: !!localSidecarLyricsContent,
        localSidecarLyricsContent,
        localSidecarLyricsFormat: localSidecarLyricsContent ? localSidecarLyricsFormat : undefined,
        localSidecarLyricsChangedAt,
        hasLocalTranslationLyrics: !!localTranslationLyricsContent,
        localTranslationLyricsContent,
        localTranslationLyricsOrigin: localTranslationLyricsContent ? (keepUploadedTranslation ? 'upload' : 'sidecar') : undefined,
        hasEmbeddedLyrics: previous ? previous.hasEmbeddedLyrics : !!embeddedMetadata.lyrics,
        embeddedLyricsContent: previous ? previousEmbeddedLyricsContent : embeddedMetadata.lyrics,
        hasEmbeddedTranslationLyrics: previous
            ? previous.hasEmbeddedTranslationLyrics
            : !!embeddedMetadata.translationLyrics,
        embeddedTranslationLyricsContent: previous
            ? previous.embeddedTranslationLyricsContent
            : embeddedMetadata.translationLyrics,
        replayGain: embeddedMetadata.replayGain ?? previous?.replayGain,
        replayGainTrackGain: embeddedMetadata.replayGainTrackGain ?? previous?.replayGainTrackGain,
        replayGainTrackPeak: embeddedMetadata.replayGainTrackPeak ?? previous?.replayGainTrackPeak,
        replayGainAlbumGain: embeddedMetadata.replayGainAlbumGain ?? previous?.replayGainAlbumGain,
        replayGainAlbumPeak: embeddedMetadata.replayGainAlbumPeak ?? previous?.replayGainAlbumPeak,
        matchedLyrics: existingSong?.matchedLyrics,
        matchedIsPureMusic: existingSong?.matchedIsPureMusic,
        markedPureMusic: existingSong?.markedPureMusic,
        matchedLyricsSongId: existingSong?.matchedLyricsSongId,
        matchedLyricsSource: existingSong?.matchedLyricsSource,
        matchedLyricsProviderPlatform: existingSong?.matchedLyricsProviderPlatform,
        noAutoMatch: existingSong?.noAutoMatch,
        lyricsSource: existingSong?.lyricsSource,
        useOnlineCover: existingSong?.useOnlineCover,
    };

    fileHandleMap.set(songId, fileHandle);
    localSong.fileHandle = fileHandle;

    return {
        song: localSong,
        metrics: {
            getFileMs,
            lyricReadMs,
            coverReadMs,
            parseMetadataMs,
            durationFallbackMs,
            usedDurationFallback
        }
    };
}

async function hydrateSongMetadata(song: LocalSong): Promise<LocalSong> {
    const fileHandle = fileHandleMap.get(song.id) || song.fileHandle;
    if (!fileHandle) {
        return song;
    }

    try {
        const file = await fileHandle.getFile();
        const includeCover = song.localCoverSource !== 'folder';
        let embeddedMetadata: EmbeddedMetadata;
        let coverHydrationFailed = false;

        try {
            embeddedMetadata = await extractEmbeddedMetadata(file, includeCover);
        } catch (coverError) {
            if (!includeCover) throw coverError;
            coverHydrationFailed = true;
            console.warn(`[LocalMusic][Import] Cover-aware metadata parsing failed for ${song.fileName}; retrying without covers.`, coverError);
            embeddedMetadata = await extractEmbeddedMetadata(file, false);
        }

        song.duration = embeddedMetadata.duration || song.duration || 0;
        song.fileSize = file.size;
        // Kept in step with fileSize: buildLocalSourceRevision reads both, so refreshing only one
        // makes every cached playback representation look stale and re-transcode on each play.
        song.fileLastModified = file.lastModified;
        song.mimeType = file.type;
        song.bitrate = embeddedMetadata.bitrate || song.bitrate || 0;
        song.audioFormat = embeddedMetadata.audioFormat ?? song.audioFormat;
        song.genres = embeddedMetadata.genres ?? song.genres;
        const filenameMetadata = extractMetadataFromFilename(file.name);
        song.importedMetadata = buildImportedMetadataSnapshot({
            fileName: file.name,
            embeddedTitle: embeddedMetadata.title,
            fallbackTitle: filenameMetadata.title,
            embeddedArtist: embeddedMetadata.artist,
            embeddedArtists: embeddedMetadata.artists,
            fallbackArtist: filenameMetadata.artist,
            embeddedAlbum: embeddedMetadata.album,
            embeddedComment: embeddedMetadata.comment,
        });
        if (song.titleOrigin === 'import') song.title = song.importedMetadata.title;
        // 键必须跟着标签走：这一行可能先是按文件名盖了键（没有内嵌标签时的那条路径），
        // 之后才补读到标签，若不在这里重算，identityKey 会一直指向另一首歌。
        song.identityKey = identityKeyOfSong(song) ?? song.identityKey;
        song.releaseYear = embeddedMetadata.year;
        song.trackNumber = embeddedMetadata.trackNumber;
        song.discNumber = embeddedMetadata.discNumber;
        song.embeddedMetadataVersion = EMBEDDED_METADATA_VERSION;
        // 上一份内嵌歌词来自快照行（正文被剥掉时 buildImportedSong 已按曲补读过）。只有两份
        // 都真有正文且内容不同才算「变过」：从无到有是首次读到，不是替换，不该报过期。
        if (
            song.embeddedLyricsContent !== undefined
            && embeddedMetadata.lyrics !== undefined
            && song.embeddedLyricsContent !== embeddedMetadata.lyrics
        ) {
            song.embeddedLyricsChangedAt = Date.now();
        }
        song.hasEmbeddedLyrics = !!embeddedMetadata.lyrics;
        song.embeddedLyricsContent = embeddedMetadata.lyrics;
        song.hasEmbeddedTranslationLyrics = !!embeddedMetadata.translationLyrics;
        song.embeddedTranslationLyricsContent = embeddedMetadata.translationLyrics;
        song.replayGain = embeddedMetadata.replayGain;
        song.replayGainTrackGain = embeddedMetadata.replayGainTrackGain;
        song.replayGainTrackPeak = embeddedMetadata.replayGainTrackPeak;
        song.replayGainAlbumGain = embeddedMetadata.replayGainAlbumGain;
        song.replayGainAlbumPeak = embeddedMetadata.replayGainAlbumPeak;
        if (includeCover) {
            stageLocalCoverAsset(embeddedMetadata.coverAssetId, embeddedMetadata.cover);
            if (embeddedMetadata.coverAssetId) {
                song.localCoverAssetId = embeddedMetadata.coverAssetId;
                song.localCoverSource = 'embedded';
            } else if (!song.localCoverAssetId) {
                // Remember the verdict: the in-memory memo dies with the window, and a coverless file
                // would otherwise be read from disk again on every launch.
                song.localCoverSource = 'none';
            }
            song.localCoverNeedsAssetMigration = coverHydrationFailed ? true : undefined;
        }
    } catch (error) {
        console.warn(`[LocalMusic][Import] Failed to hydrate metadata for ${song.fileName}:`, error);
    }

    return song;
}

/**
 * 重新从音频文件里读一遍这一首的内嵌歌词，并写回数据库。
 *
 * 这是给「标志位说有歌词、正文却是空的」那种行用的直通修法：不走扫描计划、不看版本号，
 * 在有文件句柄的前提下当场补回来。读不到就原样返回，不写库。
 */
/**
 * 读文件真值，不写库。工作台第一步的「现有内嵌 / 现有外挂」要的就是磁盘上此刻的内容：
 * 库里那两份只是缓存，可能是很久以前扫进来的（也正因如此不能被当成「文件里是什么」）。
 * 返回 null 表示连文件句柄都拿不到，调用方回退到库里的副本。
 */
export async function readSongLyricsFromDisk(songId: string): Promise<{
    embeddedLyrics?: string;
    embeddedTranslation?: string;
    sidecarLyrics?: string;
    sidecarTranslation?: string;
} | null> {
    const { getLocalSong } = await import('./db');
    const fullSong = await getLocalSong(songId);
    if (!fullSong) return null;

    const handle = fileHandleMap.get(songId)
        || fullSong.fileHandle
        || await recoverFileHandleFromPersistedDirectory(fullSong);
    if (!handle) return null;

    const result: {
        embeddedLyrics?: string;
        embeddedTranslation?: string;
        sidecarLyrics?: string;
        sidecarTranslation?: string;
    } = {};

    try {
        const file = await handle.getFile();
        const metadata = await extractEmbeddedMetadata(file, false);
        if (metadata.lyrics) result.embeddedLyrics = metadata.lyrics;
        if (metadata.translationLyrics) result.embeddedTranslation = metadata.translationLyrics;
    } catch (error) {
        console.warn('[Lyrics] could not read the embedded lyrics from the file', error);
    }

    try {
        const rootFolderName = getRootFolderName(fullSong);
        const dirHandles = rootFolderName ? await getDirHandles() : null;
        const rootDirHandle = rootFolderName && dirHandles ? dirHandles[rootFolderName] : undefined;
        if (rootDirHandle && fullSong.filePath) {
            const relativePath = fullSong.filePath.startsWith(`${rootFolderName}/`)
                ? fullSong.filePath.slice((rootFolderName as string).length + 1)
                : fullSong.filePath;
            const basePath = relativePath.replace(/\.[^./]+$/, '');
            for (const suffix of ['.lrc', '.tlrc'] as const) {
                try {
                    const sidecarHandle = await resolveFileHandleFromDirHandle(rootDirHandle, `${basePath}${suffix}`);
                    const text = await (await sidecarHandle.getFile()).text();
                    if (suffix === '.lrc') result.sidecarLyrics = text;
                    else result.sidecarTranslation = text;
                } catch {
                    // 没有这个后缀就是没有，不属于错误。
                }
            }
        }
    } catch (error) {
        console.warn('[Lyrics] could not read the sidecar lyrics from disk', error);
    }

    return result;
}

export async function repairLocalSongLyrics(songId: string): Promise<LocalSong | null> {
    const { getLocalSong, saveLocalSong } = await import('./db');
    const fullSong = await getLocalSong(songId);
    if (!fullSong) return null;
    // 没有内存里的句柄时（比如刚重启应用、还没扫过），要按库根目录把句柄找回来：
    // 以前这里直接 return 原样，于是「重构元数据」在重启后对单曲毫无作用，也不报错。
    const fileHandle = fileHandleMap.get(songId)
        || fullSong.fileHandle
        || await recoverFileHandleFromPersistedDirectory(fullSong);
    if (!fileHandle) return fullSong;
    try {
        const file = await fileHandle.getFile();
        const embeddedMetadata = await extractEmbeddedMetadata(file, false);
        if (!embeddedMetadata.lyrics && !embeddedMetadata.translationLyrics) return fullSong;
        const repaired: LocalSong = {
            ...fullSong,
            hasEmbeddedLyrics: Boolean(embeddedMetadata.lyrics),
            embeddedLyricsContent: embeddedMetadata.lyrics,
            hasEmbeddedTranslationLyrics: Boolean(embeddedMetadata.translationLyrics),
            embeddedTranslationLyricsContent: embeddedMetadata.translationLyrics,
        };
        await saveLocalSong(repaired);
        if (import.meta.env.DEV) {
            console.info('[Lyrics] repaired the embedded lyrics from the file', {
                id: songId,
                title: repaired.title,
                chars: embeddedMetadata.lyrics?.length ?? 0,
            });
        }
        return repaired;
    } catch (error) {
        if (import.meta.env.DEV) console.warn('[Lyrics] could not repair the embedded lyrics', error);
        return fullSong;
    }
}

const removedRootGenerations = new Map<string, number>();

async function hydrateImportedSongsInBackground(rootFolderName: string, songs: LocalSong[]) {
    const rootGeneration = removedRootGenerations.get(rootFolderName);
    const hydrationStartedAt = performance.now();
    const pendingBatch: LocalSong[] = [];
    let savedCount = 0;
    let nextIndex = 0;
    let flushInFlight: Promise<void> | null = null;
    // 进度本身走 notifyLocalMusicScanProgress；日志只在每过 25% 时写一行，
    // 否则 1600 首的导入会往会话日志里灌 60 多行同样的进度。
    let loggedProgressStep = 0;

    notifyLocalMusicScanProgress({
        active: true,
        folderName: rootFolderName,
        totalSongs: songs.length,
        completedSongs: 0
    });

    const flushBatch = async (forceNotify = false) => {
        while (flushInFlight) {
            await flushInFlight;
        }
        if (pendingBatch.length === 0) {
            return;
        }

        const batch = pendingBatch.splice(0, pendingBatch.length);
        const currentFlush = (async () => {
            await runLocalFolderMutation(async () => {
                if (removedRootGenerations.get(rootFolderName) !== rootGeneration) return;
                const ignoredPaths = (await getLocalLibrarySnapshot(rootFolderName))?.ignoredFolderPaths || [];
                const visibleBatch = batch.filter(song => !isLocalFolderIgnored(song.folderName || song.filePath, ignoredPaths));
                if (visibleBatch.length > 0) await saveLocalSongs(visibleBatch);
            });
            savedCount += batch.length;
            if (forceNotify || savedCount % HYDRATION_REFRESH_EVERY === 0 || savedCount === songs.length) {
                notifyLocalMusicUpdated();
            }
            notifyLocalMusicScanProgress({
                active: true,
                folderName: rootFolderName,
                totalSongs: songs.length,
                completedSongs: savedCount
            });
            const progressStep = songs.length > 0 ? Math.floor((savedCount / songs.length) * 4) : 4;
            if (progressStep > loggedProgressStep) {
                loggedProgressStep = progressStep;
                console.log(`[LocalMusic][Import] Background metadata hydration ${Math.min(progressStep * 25, 100)}% (${savedCount}/${songs.length}) for "${rootFolderName}".`);
            }
        })();

        flushInFlight = currentFlush;
        try {
            await currentFlush;
        } finally {
            if (flushInFlight === currentFlush) {
                flushInFlight = null;
            }
        }
    };

    const worker = async () => {
        while (true) {
            const currentIndex = nextIndex++;
            if (currentIndex >= songs.length) {
                return;
            }

            const hydratedSong = await hydrateSongMetadata(songs[currentIndex]);

            pendingBatch.push(hydratedSong);

            if (pendingBatch.length >= HYDRATION_BATCH_SIZE) {
                await flushBatch();
            }
        }
    };

    try {
        const workerCount = Math.min(IMPORT_CONCURRENCY, songs.length);
        await Promise.all(Array.from({ length: workerCount }, () => worker()));
        while (pendingBatch.length > 0) {
            await flushBatch(true);
        }
        if (flushInFlight) {
            await flushInFlight;
        }
        console.log(`[LocalMusic][Import] Background metadata hydration for "${rootFolderName}" finished in ${formatImportDuration(performance.now() - hydrationStartedAt)}.`);
    } finally {
        notifyLocalMusicScanProgress({
            active: false,
            folderName: rootFolderName,
            totalSongs: songs.length,
            completedSongs: savedCount
        });
    }
}


// Import folder using File System Access API (if supported)
export async function importFolder(expectedRootName?: string, options: LocalFolderScanOptions = {}): Promise<LocalSong[]> {
    // Request access in the user gesture before waiting for other library writes.
    try {
        const dirHandle = await getImportDirectoryHandle(expectedRootName);
        if (!dirHandle) return [];
        return await runLocalFolderMutation(() => importFolderContents(dirHandle, expectedRootName, options));
    } catch (error) {
        if ((error as Error).name === 'AbortError') return [];
        throw error;
    }
}

async function importFolderContents(dirHandle: FileSystemDirectoryHandle, expectedRootName?: string, options: LocalFolderScanOptions = {}): Promise<LocalSong[]> {
    try {
        const importStartedAt = performance.now();

        let rootFolderName = expectedRootName || dirHandle.name;
        let isRescanningExistingRoot = Boolean(expectedRootName);

        // If the picked directory is already imported, rescan the existing root instead of duplicating it.
        if (!expectedRootName) {
            const existingRootName = await findImportedRootForHandle(dirHandle);
            if (existingRootName) {
                rootFolderName = existingRootName;
                isRescanningExistingRoot = true;
                console.log(`[LocalMusic][Import] Directory "${dirHandle.name}" already imported as "${rootFolderName}", rescanning existing root.`);
            }
        }

        // If it's a new import (no expectedRootName), ensure the root folder name is unique
        if (!expectedRootName && !isRescanningExistingRoot) {
            const allSongs = await getLocalSongs({ includeMissing: true });

            // Collect existing root folder names (the part before the first '/')
            const existingRootFolders = new Set(
                allSongs
                    .map(s => s.folderName)
                    .filter(Boolean)
                    .map(name => name!.split('/')[0])
            );

            const originalRootName = rootFolderName;
            let counter = 1;
            while (existingRootFolders.has(rootFolderName)) {
                counter++;
                rootFolderName = `${originalRootName} (${counter})`;
            }
        }

        const traversalStartedAt = performance.now();
        const allSongs = await getLocalSongs({ includeMissing: true });
        const existingRootSongs = allSongs.filter(song =>
            song.folderName === rootFolderName || (song.folderName && song.folderName.startsWith(`${rootFolderName}/`))
        );
        const previousSnapshot = await getLocalLibrarySnapshot(rootFolderName);
        const diffPlan = await collectImportDiffPlan(
            rootFolderName,
            dirHandle,
            existingRootSongs,
            previousSnapshot,
            useLyricSettingsStore.getState().localLyricFormatOrder,
            options.force === true,
            options.changedPaths,
        );
        console.log(`[LocalMusic][Import] Traversed ${diffPlan.relevantFileCount} relevant files in ${formatImportDuration(performance.now() - traversalStartedAt)}.`);

        // 保险：这个根下原本有歌，这次却一个相关的文件都没读到、于是已有的歌全部要删——更像是挂载点还在而盘不在
        // （空的挂载目录、没连上的网络盘），不像是用户把文件全删了。放弃这次扫描：不删歌、不存快照。
        // 文件夹里有 .foliaignore 规则时不拦：那可能是用户自己把内容都忽略掉了。
        if (
            existingRootSongs.length > 0
            && diffPlan.relevantFileCount === 0
            && diffPlan.removedSongs.length === existingRootSongs.length
            && diffPlan.ignoreRuleCount === 0
        ) {
            throw new LocalFolderUnavailableError(rootFolderName, 'empty');
        }

        // Save directory handle for persistence after a successful scan plan is built
        try {
            const { getDirHandles, saveDirHandles } = await import('./db');
            const dirHandles = await getDirHandles();
            dirHandles[rootFolderName] = dirHandle;
            await saveDirHandles(dirHandles);
            console.log(`[LocalMusic] Saved directory handle for ${rootFolderName}`);
        } catch (e) {
            console.error('[LocalMusic] Failed to save directory handle:', e);
        }

        const lyricIndexStartedAt = performance.now();
        console.log(`[LocalMusic][Import] Indexed ${diffPlan.lrcMap.size} lyric files, ${diffPlan.tlrcMap.size} translated lyric files, and ${diffPlan.coverMap.size} folder cover files in ${formatImportDuration(performance.now() - lyricIndexStartedAt)}.`);
        console.log(`[LocalMusic][Import] Snapshot diff for "${rootFolderName}": ${diffPlan.changedEntries.length} changed/new audio files, ${diffPlan.reusedSongs.length} unchanged audio files, ${diffPlan.removedSongs.length} removed audio files.`);

        // Second pass: Process audio files with limited concurrency
        const metadataStartedAt = performance.now();
        const existingSongsByPath = new Map(existingRootSongs.map(song => [song.filePath, song]));
        const coverBlobCache = new Map<string, Promise<PreparedLocalCoverBlob | undefined>>();
        const resolveSidecarFile = createSidecarFileResolver(diffPlan.traversedFilesByPath, dirHandle, rootFolderName);
        const processedSongs = await mapWithConcurrency(diffPlan.changedEntries, IMPORT_CONCURRENCY, async (entry) => {
            try {
                return await buildImportedSong(
                    entry,
                    diffPlan.lrcMap,
                    diffPlan.tlrcMap,
                    diffPlan.coverMap,
                    coverBlobCache,
                    resolveSidecarFile,
                    false,
                    existingSongsByPath.get(entry.relativePath)
                );
            } catch (error) {
                console.error(`Failed to import file ${entry.relativePath}:`, error);
                return {
                    song: null,
                    metrics: {
                        getFileMs: 0,
                        lyricReadMs: 0,
                        coverReadMs: 0,
                        parseMetadataMs: 0,
                        durationFallbackMs: 0,
                        usedDurationFallback: false
                    }
                };
            }
        });

        const songsToPersist = processedSongs
            .map(result => result.song)
            .filter((song): song is LocalSong => song !== null);
        const aggregateMetrics = processedSongs.reduce((acc, result) => {
            acc.getFileMs += result.metrics.getFileMs;
            acc.lyricReadMs += result.metrics.lyricReadMs;
            acc.coverReadMs += result.metrics.coverReadMs;
            acc.parseMetadataMs += result.metrics.parseMetadataMs;
            acc.durationFallbackMs += result.metrics.durationFallbackMs;
            acc.durationFallbackCount += result.metrics.usedDurationFallback ? 1 : 0;
            return acc;
        }, {
            getFileMs: 0,
            lyricReadMs: 0,
            coverReadMs: 0,
            parseMetadataMs: 0,
            durationFallbackMs: 0,
            durationFallbackCount: 0
        });
        console.log(`[LocalMusic][Import] Prepared ${songsToPersist.length} changed audio files with concurrency=${IMPORT_CONCURRENCY} in ${formatImportDuration(performance.now() - metadataStartedAt)}.`);
        console.log(
            `[LocalMusic][Import] Preparation breakdown: getFile=${formatImportDuration(aggregateMetrics.getFileMs)}, ` +
            `lyrics=${formatImportDuration(aggregateMetrics.lyricReadMs)}, ` +
            `folderCover=${formatImportDuration(aggregateMetrics.coverReadMs)}, ` +
            `parseBlob=${formatImportDuration(aggregateMetrics.parseMetadataMs)}, ` +
            `durationFallback=${formatImportDuration(aggregateMetrics.durationFallbackMs)} ` +
            `(${aggregateMetrics.durationFallbackCount} files).`
        );

        // Stamp the identity key, and remember the reused rows that were missing one: giving an
        // existing library its keys is a write, so those rows have to go through the same save.
        const reusedNeedingKey: LocalSong[] = [];
        for (const song of diffPlan.reusedSongs) {
            const key = identityKeyOfSong(song);
            if (!key) continue;
            if (song.identityKey !== key) {
                song.identityKey = key;
                reusedNeedingKey.push(song);
            }
        }
        for (const song of songsToPersist) {
            const key = identityKeyOfSong(song);
            if (key) song.identityKey = key;
        }

        // 一个之前被标成 `missing` 的文件重新出现并被重建（例如原位替换成更高音质，
        // 目录监听先看到删除、后看到新文件）：buildImportedSong 从旧行展开，
        // 会把旧的 `availability: 'missing'` 一起带过来。文件明明在，就得清掉；
        // 用户主动隐藏的行保持隐藏，等他取消隐藏。
        for (const song of songsToPersist) {
            if (song.availability !== 'missing' || song.hiddenByUser) continue;
            clearLocalSongMissingState(song);
        }

        // 文件回到原位：清掉上一轮留下的 `missing`（用户主动隐藏的不动，等他取消隐藏）。
        // 读不到的目录下保留的行必须跳过：它们没有重新扫描到文件，只是沿用旧行，
        // 清掉 missing 会注销「文件不见了」的证据，下一次扫描又会被重新标成当天缺失。
        const reusedNeedingAvailability: LocalSong[] = [];
        for (const song of diffPlan.reusedSongs) {
            if (song.availability !== 'missing' || song.hiddenByUser) continue;
            if (diffPlan.keptUnreadableSongIds.has(song.id)) continue;
            clearLocalSongMissingState(song);
            reusedNeedingAvailability.push(song);
        }

        // A file that only moved takes its old row over: same id, so the play history, the playlists
        // and the familiar/stranger pools keep pointing at this song instead of at a row that is gone.
        const existingSongIds = new Set(existingRootSongs.map(song => song.id));
        const arrivals = songsToPersist.filter(song => !existingSongIds.has(song.id));
        let removedSongsToDelete = diffPlan.removedSongs;
        if (arrivals.length > 0 && diffPlan.removedSongs.length > 0) {
            const claims = claimMovedSongs(
                arrivals.map(song => ({ id: song.id, identityKey: song.identityKey ?? null, fingerprint: fingerprintOfSong(song) })),
                diffPlan.removedSongs.map(song => ({ id: song.id, identityKey: song.identityKey ?? identityKeyOfSong(song), fingerprint: fingerprintOfSong(song) })),
            );
            if (claims.inherited.size > 0) {
                const arrivalsById = new Map(arrivals.map(song => [song.id, song]));
                const departuresById = new Map(diffPlan.removedSongs.map(song => [song.id, song]));
                for (const [arrivalId, departedId] of claims.inherited) {
                    const arrival = arrivalsById.get(arrivalId);
                    const departed = departuresById.get(departedId);
                    if (!arrival || !departed) continue;
                    carryPlayStats(arrival, departed);
                    arrival.id = departedId;
                    const handle = fileHandleMap.get(arrivalId);
                    fileHandleMap.delete(arrivalId);
                    if (handle) fileHandleMap.set(departedId, handle);
                }
                const byFingerprint = claims.inheritedByFingerprint.size;
                console.log(`[LocalMusic][Import] ${claims.inherited.size} moved file(s) took over the row they came from`
                    + (byFingerprint > 0 ? ` (${byFingerprint} by file size and length).` : '.'));
            }
            const stillRemoved = new Set(claims.orphanedIds);
            removedSongsToDelete = diffPlan.removedSongs.filter(song => stillRemoved.has(song.id));
        }

        // What comes back should not have to start over: a row that leaves after being listened to
        // leaves a marker behind (songTombstones.ts), and a file that walks in empty handed can take
        // that id — and with it the history, the counters and the playlist entries — back.
        const removedIds = new Set(removedSongsToDelete.map(song => song.id));
        const survivingKeys = new Set(
            existingRootSongs
                .filter(song => !removedIds.has(song.id))
                .map(song => song.identityKey ?? identityKeyOfSong(song))
                .filter((key): key is string => Boolean(key)),
        );
        // 文件这次没找到 ≠ 这首歌被删了：行、歌单成员、评分、播放历史全部留着，只把它标成
        // `missing`。拔盘、NAS 离线、目录改名、同步盘暂停都走这条路；文件回来时下一轮扫描
        // 清掉标记，同一个 id 回库。真正的删除只有用户点「从曲库移除」那一层。
        if (removedSongsToDelete.length > 0) {
            const now = Date.now();
            const missingRows = removedSongsToDelete.map(song => {
                fileHandleMap.delete(song.id);
                return markLocalSongMissing(song, { hiddenByUser: false, now });
            });
            await saveLocalSongs(missingRows);
            console.log(`[LocalMusic][Import] ${missingRows.length} song(s) are missing; rows and playlist entries are kept.`);
        }

        // A returning file claims the marker its old row left. Skipped when the library already holds
        // a row under the same identity: that other file is the song now, and this one is a copy.
        const claimedMarkers: SongTombstone[] = [];
        let reclaimed = 0;
        for (const arrival of arrivals) {
            if (existingSongIds.has(arrival.id)) continue;
            const key = arrival.identityKey;
            if (key && survivingKeys.has(key)) continue;
            // The key first; then the bytes, for a file that came back under a new tag set; then the
            // path, for a retag that changed both the key and the size. These reads do not spend the
            // marker: an import that throws before the row is written must leave it for the next scan,
            // or a returning file gets a brand-new arrival date and the evidence is gone.
            const marker = (key ? await findTombstoneByKey(key) : null)
                ?? await findTombstoneByFingerprint(fingerprintOfSong(arrival))
                ?? await findTombstoneByPath(arrival.filePath);
            if (!marker) continue;
            carryTombstoneStats(arrival, marker);
            const temporaryId = arrival.id;
            arrival.id = marker.id;
            const handle = fileHandleMap.get(temporaryId);
            fileHandleMap.delete(temporaryId);
            if (handle) fileHandleMap.set(marker.id, handle);
            claimedMarkers.push(marker);
            reclaimed += 1;
        }
        if (reclaimed > 0) {
            console.log(`[LocalMusic][Import] ${reclaimed} returning file(s) took their old row back.`);
        }

        const importedSongs = [...diffPlan.reusedSongs];
        let adoptedPresentIds = new Set<string>();
        try {
            const persistStartedAt = performance.now();
            const reusedToWrite = [...reusedNeedingKey, ...reusedNeedingAvailability];
            const songsToWrite = reusedToWrite.length > 0
                ? [...songsToPersist, ...reusedToWrite]
                : songsToPersist;
            await saveLocalSongs(songsToWrite);
            await saveLocalLibrarySnapshot(diffPlan.snapshot);
            // The rows are on disk now, so the markers that lent them their history can go. A marker
            // is only spent once the row is safe: a failed write leaves it for the next scan.
            for (const marker of claimedMarkers) {
                await deleteTombstone(marker.id);
            }
            console.log(`[LocalMusic][Import] Persisted ${songsToPersist.length} changed songs in ${formatImportDuration(performance.now() - persistStartedAt)}.`);
            importedSongs.push(...songsToPersist);

            // 库里已经有一个 present 文件与一条 missing 旧行恰好一一对应同一份文件指纹时，
            // 新扫描/增量扫描不会再给出 arrivals + removed 的成对信号（例如目录改名被拆成两次扫描），
            // 旧行会永远留在待匹配里。保存成功后按全库做一次严格一对一指纹认领：
            // 旧行沿用原 id/历史，新行吸收合并；多候选或不可读保留的行都不猜。
            try {
                const { adoptUniqueFingerprintMissingRows } = await import('./library/songDockets');
                const adoption = await adoptUniqueFingerprintMissingRows(diffPlan.keptUnreadableSongIds);
                if (adoption.adopted.length > 0) {
                    adoptedPresentIds = new Set(adoption.adopted.map(item => item.presentId));
                    for (const item of adoption.adopted) {
                        const merged = await getLocalSong(item.missingId);
                        const presentIndex = importedSongs.findIndex(song => song.id === item.presentId);
                        if (!merged) continue;
                        if (presentIndex >= 0) importedSongs[presentIndex] = merged;
                    }
                    console.log(`[LocalMusic][Import] ${adoption.adopted.length} missing row(s) adopted a unique present file by fingerprint.`);
                }
            } catch (adoptionError) {
                console.warn('[LocalMusic][Import] Automatic fingerprint adoption failed; missing rows were left for manual matching.', adoptionError);
            }
        } catch (saveError) {
            console.error('Failed to save imported songs:', saveError);
            songsToPersist.forEach(song => fileHandleMap.delete(song.id));
            throw saveError;
        }

        console.log(`[LocalMusic][Import] Finished importing "${rootFolderName}" with ${importedSongs.length}/${diffPlan.totalAudioFiles} available songs in ${formatImportDuration(performance.now() - importStartedAt)}.`);
        notifyLocalMusicUpdated();
        // 自动认领会把 present 行合并到一个 missing 旧 id 下；若仍把原 present 行交给后台补全，
        // 分批保存会把刚合并掉的 present 行重新写回来。
        const hydrationSongs = adoptedPresentIds.size > 0
            ? songsToPersist.filter(song => !adoptedPresentIds.has(song.id))
            : songsToPersist;
        void hydrateImportedSongsInBackground(rootFolderName, hydrationSongs).catch(error => {
            console.error(`[LocalMusic][Import] Background metadata hydration failed for "${rootFolderName}":`, error);
        });

        return importedSongs;
    } catch (error) {
        if ((error as Error).name === 'AbortError') {
            // User cancelled the picker
            return [];
        }
        throw error;
    }
}

// Helper function to normalize title for comparison
function normalizeTitle(title: string): string {
    return normalizeLyricMatchText(title).replace(/\s+/g, '');
}


/**
 * 「从曲库移除」之后要清的引用：歌单成员、播放历史、以及旧版本留下的可认领墓碑。
 * 这是 B 层（用户明确不要这首歌）与 A 层（隐藏 / 文件暂时不在）的分界：
 * A 层只标 `missing`，什么引用都不动；B 层删行，这里把指向它的东西一并清掉，
 * 再导入是全新歌曲、新 id、新 addedAt。
 */
async function purgeSongReferences(songIds: readonly string[]): Promise<void> {
    if (songIds.length === 0) return;
    const ids = [...songIds];
    await removeDeletedSongIdsFromPlaylists(ids);
    try {
        await appDatabase.play_events.where('songId').anyOf(ids).delete();
        await appDatabase.play_daily.where('songId').anyOf(ids).delete();
        // 喜爱度与库归属也按歌曲 id 存行：移除后这些 id 不会再用（重导是新 id），留着就是死行。
        await appDatabase.song_affinity.bulkDelete(ids);
        await appDatabase.local_library_assignments.bulkDelete(ids);
    } catch (error) {
        console.warn('[LocalMusic] Failed to clear play history for removed songs', error);
    }
    // 旧版本「删行时写墓碑」留下的标记也一并清掉，否则重新导入会被认领回旧 id。
    await Promise.all(ids.map(id => deleteTombstone(id).catch(() => undefined)));
}

/**
 * 隐藏：这首歌不再出现在曲库里，但行、id、歌单成员、评分、播放历史、歌词与标签缓存全部保留。
 * 文件回来也不会自动显示（`hiddenByUser` 会拦住扫描的自动恢复），要用户自己取消隐藏。
 */
export async function hideSongsByIds(songIds: readonly string[]): Promise<number> {
    const uniqueSongIds = Array.from(new Set(songIds));
    if (uniqueSongIds.length === 0) return 0;
    const allSongs = await getLocalSongs({ includeMissing: true });
    const songById = new Map(allSongs.map(song => [song.id, song]));
    const now = Date.now();
    const rows: LocalSong[] = [];
    for (const id of uniqueSongIds) {
        const song = songById.get(id);
        if (!song || song.availability === 'missing' || song.mergedIntoId) continue;
        fileHandleMap.delete(id);
        rows.push(markLocalSongMissing(song, { hiddenByUser: true, now }));
    }
    if (rows.length === 0) return 0;
    await saveLocalSongs(rows);
    notifyLocalMusicUpdated();
    console.log(`[LocalMusic] Hid ${rows.length} song(s); rows and playlist entries are kept.`);
    return rows.length;
}

/** 取消隐藏：把用户主动隐藏的行放回可见；扫描发现缺席的行要等文件回来。 */
export async function listHiddenSongIds(): Promise<string[]> {
    const allSongs = await getLocalSongs({ includeMissing: true });
    return allSongs.filter(song => song.hiddenByUser && !song.mergedIntoId).map(song => song.id);
}

/**
 * 「取消隐藏」前的在场检查。不弹权限框：批量恢复不该突然要授权。
 * 句柄里的文件确认抛 NotFound/TypeMismatch 才算不在；句柄丢了、权限还没恢复、根目录不在，
 * 都当作「说不准」返回 true，让下一轮扫描去判。
 */
async function isLocalSongFileStillThere(song: LocalSong): Promise<boolean> {
    const tryRead = async (handle: FileSystemFileHandle): Promise<boolean> => {
        try {
            await handle.getFile();
            return true;
        } catch (error) {
            const name = (error as { name?: string } | null)?.name;
            return name !== 'NotFoundError' && name !== 'TypeMismatchError';
        }
    };

    const inMemory = fileHandleMap.get(song.id);
    if (inMemory) return await tryRead(inMemory);
    if (song.fileHandle) {
        fileHandleMap.set(song.id, song.fileHandle);
        return await tryRead(song.fileHandle);
    }

    const rootFolderName = getRootFolderName(song);
    if (!rootFolderName || !song.filePath) return true;
    const dirHandles = await getDirHandles();
    const rootDirHandle = dirHandles[rootFolderName] as PermissionAwareDirectoryHandle | undefined;
    if (!rootDirHandle) return true;
    const permission = (await rootDirHandle.queryPermission?.({ mode: 'read' })) ?? 'prompt';
    if (permission !== 'granted') return true;
    const relativePathFromRoot = song.filePath.startsWith(`${rootFolderName}/`)
        ? song.filePath.slice(rootFolderName.length + 1)
        : song.filePath;
    try {
        const handle = await resolveFileHandleFromDirHandle(rootDirHandle, relativePathFromRoot);
        return await tryRead(handle);
    } catch {
        return true;
    }
}

/** `restored` 是放回可见的；`missing` 是隐藏标记已清、但文件确实不在、仍标 missing 的。 */
export interface UnhideSongsResult {
    restored: number;
    missing: number;
}

/**
 * Puts hidden songs back into the visible library. Only rows the listener hid are touched: a row
 * marked missing by the scanner stays missing until its file comes back.
 */
export async function unhideSongsByIds(songIds: readonly string[]): Promise<UnhideSongsResult> {
    const uniqueSongIds = Array.from(new Set(songIds));
    if (uniqueSongIds.length === 0) return { restored: 0, missing: 0 };
    const allSongs = await getLocalSongs({ includeMissing: true });
    const songById = new Map(allSongs.map(song => [song.id, song]));
    const rows: LocalSong[] = [];
    let missing = 0;
    for (const id of uniqueSongIds) {
        const song = songById.get(id);
        if (!song || !song.hiddenByUser || song.mergedIntoId) continue;
        // 文件还没回来：可以取消隐藏（用户的意思要执行），但行仍标 missing，等扫描接回。
        // `markLocalSongMissing` 返回新行，不写回就等于把「不见了的歌」当成可见行存进去。
        // 这行本来就带着 missingDetectedAt 时，直接沿用它，不能先清空再标记成今天。
        let restored: LocalSong;
        if (!(await isLocalSongFileStillThere(song))) {
            const { hiddenByUser: _hiddenByUser, ...unhidden } = song;
            restored = markLocalSongMissing(unhidden, { hiddenByUser: false, now: Date.now() });
            missing += 1;
        } else {
            restored = { ...song };
            clearLocalSongMissingState(restored);
        }
        rows.push(restored);
    }
    if (rows.length === 0) return { restored: 0, missing: 0 };
    await saveLocalSongs(rows);
    notifyLocalMusicUpdated();
    const restored = rows.length - missing;
    console.log(`[LocalMusic] Unhid ${restored} song(s); ${missing} still missing on disk.`);
    return { restored, missing };
}

// Delete local song
export async function deleteLocalSong(id: string): Promise<void> {
    // Remove fileHandle from memory
    fileHandleMap.delete(id);
    await Promise.all([
        dbDeleteLocalSong(id),
        removeCachedCover(`cover_local_${id}`),
    ]);
    await purgeSongReferences([id]);
}

function getRootFolderName(song: LocalSong): string | null {
    const pathLike = song.filePath || song.folderName;
    if (!pathLike) return null;

    const [rootFolderName] = pathLike.split('/');
    return rootFolderName || null;
}

async function resolveFileHandleFromDirHandle(
    dirHandle: FileSystemDirectoryHandle,
    relativePathFromRoot: string
): Promise<FileSystemFileHandle> {
    const pathSegments = relativePathFromRoot.split('/').filter(Boolean);
    if (pathSegments.length === 0) {
        throw new Error('Cannot resolve a file handle from an empty path.');
    }

    const fileName = pathSegments[pathSegments.length - 1];
    const directorySegments = pathSegments.slice(0, -1);

    let currentDir = dirHandle;
    for (const segment of directorySegments) {
        currentDir = await currentDir.getDirectoryHandle(segment);
    }

    return await currentDir.getFileHandle(fileName);
}

async function recoverFileHandleFromPersistedDirectory(song: LocalSong): Promise<FileSystemFileHandle | null> {
    const rootFolderName = getRootFolderName(song);
    if (!rootFolderName || !song.filePath) {
        return null;
    }

    const dirHandles = await getDirHandles();
    const rootDirHandle = dirHandles[rootFolderName];
    if (!rootDirHandle) {
        return null;
    }

    const permissionAwareHandle = rootDirHandle as FileSystemDirectoryHandle & {
        queryPermission: (descriptor: { mode: 'read' | 'readwrite'; }) => Promise<PermissionState>;
    };
    const permission = await permissionAwareHandle.queryPermission({ mode: 'read' });
    if (permission !== 'granted') {
        return null;
    }

    const relativePathFromRoot = song.filePath.startsWith(`${rootFolderName}/`)
        ? song.filePath.slice(rootFolderName.length + 1)
        : song.filePath;

    try {
        const recoveredHandle = await resolveFileHandleFromDirHandle(rootDirHandle, relativePathFromRoot);
        fileHandleMap.set(song.id, recoveredHandle);
        song.fileHandle = recoveredHandle;
        await saveLocalSong(song);
        return recoveredHandle;
    } catch (error) {
        console.warn(`[LocalMusic] Failed to recover file handle for ${song.filePath}:`, error);
        return null;
    }
}

async function getAccessibleFileHandle(song: LocalSong): Promise<FileSystemFileHandle | null> {
    let fileHandle = fileHandleMap.get(song.id);

    if (!fileHandle && song.fileHandle) {
        fileHandle = song.fileHandle;
        fileHandleMap.set(song.id, fileHandle);
    }

    if (fileHandle) {
        const permission = await queryFileHandleReadPermission(fileHandle);
        if (permission === 'granted' || permission === 'unsupported') {
            return fileHandle;
        }
        // A persisted FileSystemFileHandle can keep its serialized shape after a restart while its
        // permission has fallen back to `prompt`. Do not return it here (getFile() would throw in a
        // non-interactive job); fall through to the root directory handle, which the caller may have
        // just re-granted after a user click.
        fileHandleMap.delete(song.id);
    }

    return await recoverFileHandleFromPersistedDirectory(song);
}

type PermissionAwareFileHandle = FileSystemFileHandle & {
    queryPermission?: (descriptor: { mode: 'read' }) => Promise<PermissionState>;
};

async function queryFileHandleReadPermission(
    fileHandle: FileSystemFileHandle,
): Promise<PermissionState | 'unsupported'> {
    const permissionAware = fileHandle as PermissionAwareFileHandle;
    if (typeof permissionAware.queryPermission !== 'function') return 'unsupported';
    try {
        return await permissionAware.queryPermission({ mode: 'read' });
    } catch {
        return 'prompt';
    }
}

async function cleanupDirHandleIfUnused(rootFolderName: string): Promise<void> {
    if ((await getLocalLibrarySnapshot(rootFolderName))?.ignoredFolderPaths?.length) return;
    const allSongs = await getLocalSongs({ includeMissing: true });
    const stillUsed = allSongs.some(song => {
        const songRoot = getRootFolderName(song);
        return songRoot === rootFolderName;
    });

    if (!stillUsed) {
        await deleteDirHandle(rootFolderName);
        await deleteLocalLibrarySnapshot(rootFolderName);
        console.log(`[LocalMusic] Removed persisted directory handle for ${rootFolderName}`);
    }
}

// Get audio blob from local song using fileHandle
// Returns blob URL if fileHandle exists, null otherwise
export async function getAudioFromLocalSong(song: LocalSong): Promise<string | null> {
    const fileHandle = await getAccessibleFileHandle(song);

    if (fileHandle) {
        try {
            const file = await fileHandle.getFile();
            return await getAudioFromFile(file);
        } catch (error) {
            console.error('[LocalMusic] Failed to get file from handle:', error);
            // File may have been moved or the stored handle may have become stale.
            fileHandleMap.delete(song.id);
        }
    }

    const recoveredHandle = await recoverFileHandleFromPersistedDirectory(song);
    if (recoveredHandle) {
        try {
            const file = await recoveredHandle.getFile();
            return await getAudioFromFile(file);
        } catch (error) {
            console.error('[LocalMusic] Failed to get file from recovered directory handle:', error);
            fileHandleMap.delete(song.id);
        }
    }

    // No accessible handle available - permission may need to be restored or the file moved.
    console.warn(`[LocalMusic] No accessible handle for song ${song.id}. Permission restore or re-import is required.`);
    return null;
}

/** Resolves the current File for playback recovery without changing the song or minting a URL. */
export async function getFileFromLocalSong(song: LocalSong): Promise<File | null> {
    const fileHandle = await getAccessibleFileHandle(song);
    if (fileHandle) {
        try {
            return await fileHandle.getFile();
        } catch (error) {
            console.warn(`[LocalMusic] Failed to read local recovery input for ${song.id}:`, error);
            fileHandleMap.delete(song.id);
        }
    }

    const recoveredHandle = await recoverFileHandleFromPersistedDirectory(song);
    if (!recoveredHandle) return null;
    try {
        return await recoveredHandle.getFile();
    } catch (error) {
        console.warn(`[LocalMusic] Failed to read recovered local input for ${song.id}:`, error);
        fileHandleMap.delete(song.id);
        return null;
    }
}

/**
 * The local file's raw bytes, for callers that need the audio itself rather than a URL to it.
 *
 * Automix separation is the caller: it must not mint a blob URL only to read it once and then have to
 * revoke it, and a local file never enters the online media cache, so its bytes are reachable only
 * from its own handle. Mirrors getAudioFromLocalSong's resolution (accessible handle, else a recover)
 * but returns the ArrayBuffer. Null when no handle can be reached - permission not restored, or moved.
 */
export async function getLocalSongArrayBuffer(song: LocalSong): Promise<ArrayBuffer | null> {
    const fileHandle = await getAccessibleFileHandle(song);
    if (!fileHandle) {
        console.warn(`[LocalMusic] No accessible handle for song ${song.id} (automix bytes)`);
        return null;
    }
    try {
        return await (await fileHandle.getFile()).arrayBuffer();
    } catch (error) {
        console.error('[LocalMusic] Failed to read local bytes:', error);
        fileHandleMap.delete(song.id);
        return null;
    }
}

type PermissionAwareDirectoryHandle = FileSystemDirectoryHandle & {
    queryPermission?: (descriptor: { mode: 'read' }) => Promise<PermissionState>;
    requestPermission?: (descriptor: { mode: 'read' }) => Promise<PermissionState>;
};

/**
 * The file behind a song that is no longer in this session's handle map.
 *
 * Same walk as recoverFileHandleFromPersistedDirectory, except that a handle whose permission has
 * lapsed is asked for it instead of being given up on. That prompt only works inside a user gesture,
 * which is why the only caller is the params tab opening (a click).
 */
async function readFileFromPersistedDirectory(song: LocalSong): Promise<File | null> {
    const rootFolderName = getRootFolderName(song);
    if (!rootFolderName || !song.filePath) return null;

    const dirHandles = await getDirHandles();
    const rootDirHandle = dirHandles[rootFolderName] as PermissionAwareDirectoryHandle | undefined;
    if (!rootDirHandle) return null;

    const permission = (await rootDirHandle.queryPermission?.({ mode: 'read' })) ?? 'prompt';
    if (permission !== 'granted') {
        const granted = await rootDirHandle.requestPermission?.({ mode: 'read' });
        if (granted !== 'granted') return null;
    }

    const relativePathFromRoot = song.filePath.startsWith(`${rootFolderName}/`)
        ? song.filePath.slice(rootFolderName.length + 1)
        : song.filePath;

    try {
        const handle = await resolveFileHandleFromDirHandle(rootDirHandle, relativePathFromRoot);
        fileHandleMap.set(song.id, handle);
        return await handle.getFile();
    } catch (error) {
        console.warn(`[LocalMusic] Failed to open ${song.filePath} for audio params:`, error);
        return null;
    }
}

/**
 * Ask for read permission on the persisted library roots.
 *
 * Must run from a user gesture (e.g. clicking "analyze BPM/key"). The normal read path
 * (`getAccessibleFileHandle`) never prompts because it also runs during unattended jobs; after a
 * restart the persisted handles can sit at `prompt`, which made every analysis read return null
 * with no visible reason.
 */
export async function requestLocalLibraryReadAccess(): Promise<boolean> {
    const dirHandles = await getDirHandles();
    let allGranted = true;
    for (const handle of Object.values(dirHandles)) {
        const permissionAware = handle as PermissionAwareDirectoryHandle;
        try {
            let permission = (await permissionAware.queryPermission?.({ mode: 'read' })) ?? 'granted';
            if (permission !== 'granted') {
                permission = (await permissionAware.requestPermission?.({ mode: 'read' })) ?? permission;
            }
            if (permission !== 'granted') allGranted = false;
        } catch {
            allGranted = false;
        }
    }
    return allGranted;
}

/**
 * Sample rate, bit depth, channel count and losslessness only live in the file header, and songs
 * imported before we stored them have none. Reads the header once, writes it onto the record and
 * announces the change; returns null when the file cannot be reached (moved, or permission refused).
 */
export async function ensureLocalSongAudioFormat(
    songId: string,
    options: { requestPermission?: boolean } = {},
): Promise<LocalSongAudioFormat | null> {
    const song = await getLocalSong(songId);
    if (!song) return null;

    const stored = song.audioFormat;
    if (stored) return stored;

    const file = (await getFileFromLocalSong(song))
        ?? (options.requestPermission ? await readFileFromPersistedDirectory(song) : null);
    if (!file) return null;

    try {
        const metadata = await extractEmbeddedMetadata(file, false);
        const audioFormat = metadata.audioFormat;
        if (!audioFormat) return null;
        await saveLocalSong({ ...song, audioFormat });
        notifyLocalMusicUpdated();
        return audioFormat;
    } catch (error) {
        console.warn(`[LocalMusic] Could not read audio params for ${song.filePath}:`, error);
        return null;
    }
}

// Extracts and persists one song's embedded cover after an explicit playback-time request.
async function extractAndPersistSongCover(
    song: LocalSong,
    fileHandle: FileSystemFileHandle,
): Promise<LocalSong> {
    const file = await fileHandle.getFile();
    const fileRevision = `${file.size}:${file.lastModified}`;
    if (songsWithoutEmbeddedCover.get(song.id) === fileRevision) return song;
    const metadata = await extractEmbeddedMetadata(file, true);
    if (!metadata.cover || !metadata.coverAssetId) {
        songsWithoutEmbeddedCover.set(song.id, fileRevision);
        if (
            song.localCoverSource !== 'none'
            || song.fileSize !== file.size
            || song.fileLastModified !== file.lastModified
        ) {
            // Store the revision with the verdict, so the next launch can tell "still coverless" from
            // "this file changed and might have gained art" without opening the audio again.
            song.localCoverSource = 'none';
            song.fileSize = file.size;
            song.fileLastModified = file.lastModified;
            await saveLocalSong(song);
        }
        return song;
    }
    songsWithoutEmbeddedCover.delete(song.id);
    stageLocalCoverAsset(metadata.coverAssetId, metadata.cover);

    const updatedSong: LocalSong = {
        ...song,
        localCoverAssetId: metadata.coverAssetId,
        localCoverSource: 'embedded',
        fileHandle,
    };
    Object.assign(song, updatedSong);
    await saveLocalSong(updatedSong);
    return updatedSong;
}

export async function ensureLocalSongCoverAsset(song: LocalSong): Promise<LocalSong> {
    if (song.localCoverAssetId && await hasLocalCoverBinary(song.localCoverAssetId)) return song;
    if (song.localCoverSource === 'folder') return song;
    if (song.localCoverSource === 'none') {
        // Cheap stat first: only a file whose revision moved is worth opening again.
        const handle = await getAccessibleFileHandle(song);
        if (!handle) return song;
        const file = await handle.getFile();
        const revision = `${file.size}:${file.lastModified}`;
        if (
            songsWithoutEmbeddedCover.get(song.id) === revision
            || revision === `${song.fileSize}:${song.fileLastModified}`
        ) {
            return song;
        }
    }

    if (!localCoverAssetRequestMap.has(song.id)) {
        localCoverAssetRequestMap.set(song.id, (async () => {
            const fileHandle = await getAccessibleFileHandle(song);
            if (!fileHandle) {
                return song;
            }

            try {
                return await extractAndPersistSongCover(song, fileHandle);
            } catch (error) {
                console.warn(`[LocalMusic] Failed to ensure embedded cover for ${song.fileName}:`, error);
                fileHandleMap.delete(song.id);

                try {
                    const recoveredHandle = await recoverFileHandleFromPersistedDirectory(song);
                    if (!recoveredHandle) {
                        return song;
                    }

                    return await extractAndPersistSongCover(song, recoveredHandle);
                } catch (recoveryError) {
                    console.warn(`[LocalMusic] Failed to recover embedded cover for ${song.fileName}:`, recoveryError);
                    return song;
                }
            } finally {
                localCoverAssetRequestMap.delete(song.id);
            }
        })());
    }

    return await localCoverAssetRequestMap.get(song.id)!;
}

// Get audio blob from File object (for file input imports)
export async function getAudioFromFile(file: File): Promise<string> {
    const url = createSafeObjectUrl(await repairFlacMetadata(file, true));
    if (!url) throw new TypeError('Local audio source must be a File or Blob');
    return url;
}

// Delete songs by their specific IDs
export async function deleteSongsByIds(songIds: string[]): Promise<void> {
    const uniqueSongIds = Array.from(new Set(songIds));
    if (uniqueSongIds.length === 0) return;
    const allSongs = await getLocalSongs({ includeMissing: true });
    const deletedIdSet = new Set(uniqueSongIds);
    const affectedRoots = new Set(
        allSongs
            .filter(song => deletedIdSet.has(song.id))
            .map(getRootFolderName)
            .filter((root): root is string => Boolean(root)),
    );
    uniqueSongIds.forEach(id => {
        fileHandleMap.delete(id);
        localCoverAssetRequestMap.delete(id);
        songsWithoutEmbeddedCover.delete(id);
    });
    await Promise.all([
        dbDeleteLocalSongs(uniqueSongIds),
        ...uniqueSongIds.map(id => removeCachedCover(`cover_local_${id}`)),
    ]);
    await purgeSongReferences(uniqueSongIds);
    await Promise.all(Array.from(affectedRoots).map(cleanupDirHandleIfUnused));
    notifyLocalMusicUpdated();
    console.log(`[LocalMusic] Deleted ${uniqueSongIds.length} songs by ID`);
}

// Removes an imported root from the app, including empty roots, without deleting disk files.
export function removeImportedRoot(rootFolderName: string): Promise<void> {
    return runLocalFolderMutation(() => removeImportedRootContents(rootFolderName));
}

async function removeImportedRootContents(rootFolderName: string): Promise<void> {
    const normalizedRoot = normalizeLocalFolderPath(rootFolderName).split('/')[0];
    if (!normalizedRoot) return;
    removedRootGenerations.set(normalizedRoot, (removedRootGenerations.get(normalizedRoot) || 0) + 1);

    const allSongs = await getLocalSongs({ includeMissing: true });
    const songIds = allSongs
        .filter(song => getRootFolderName(song) === normalizedRoot)
        .map(song => song.id);

    if (songIds.length > 0) {
        await deleteSongsByIds(songIds);
    }
    await Promise.all([
        deleteDirHandle(normalizedRoot),
        deleteLocalLibrarySnapshot(normalizedRoot),
    ]);
    notifyLocalMusicUpdated();
}

export interface LocalFolderRescanOptions extends LocalFolderScanOptions {
    /**
     * 文件夹这次读不到（LocalFolderUnavailableError）时要不要在界面上说一声。默认说：手动重扫的人得知道为什么没反应。
     * 自动扫描传 false，它只把原因记在自己的状态里。不管说不说，错都照样抛给调用方。
     */
    announceUnavailable?: boolean;
}

// 手动重扫的入口有好几个（歌单页、目录树、首页、歌词设置），各自对失败的处理不一样，有的只记日志。
// 「文件夹现在读不到」在这里统一说，免得每个入口各写一遍。
const announceUnavailableFolders = (errors: readonly LocalFolderUnavailableError[]): void => {
    if (errors.length === 0) return;
    const folder = errors.map(error => error.rootFolderName).join(', ');
    const key = errors.some(error => error.reason === 'unreadable') ? 'localMusic.folderUnreadable' : 'localMusic.folderScanEmpty';
    setStatusMessage({ type: 'error', text: i18n.t(key, { folder }), note: i18n.t('localMusic.folderUnavailableNote') });
};

// Resync folder: refresh an imported folder in place using the persisted root handle
export async function resyncFolder(folderName: string, options: LocalFolderRescanOptions = {}): Promise<LocalSong[] | null> {
    // Only root imports have persisted directory handles. Derived child folders
    // should resync through their imported root folder handle.
    const rootFolderName = folderName.split('/')[0] || folderName;
    let importedSongs: LocalSong[];
    try {
        importedSongs = await importFolder(rootFolderName, options);
    } catch (error) {
        if (error instanceof LocalFolderUnavailableError && options.announceUnavailable !== false) announceUnavailableFolders([error]);
        throw error;
    }

    // If user cancelled (empty array), return null to indicate cancellation
    if (importedSongs.length === 0) {
        return null;
    }

    return importedSongs;
}

function getLocalSongRootFolderName(song: LocalSong): string | null {
    const sourcePath = song.folderName || song.filePath;
    const rootFolderName = sourcePath.split('/')[0]?.trim();
    return rootFolderName || null;
}

// Resyncs all imported local roots once, even when the song list contains nested folders.
export async function resyncAllFolders(options: LocalFolderRescanOptions = {}): Promise<LocalSong[] | null> {
    const allSongs = await getLocalSongs({ includeMissing: true });
    const handles = await getDirHandles();
    const rootFolderNames = Array.from(new Set(
        [...Object.keys(handles), ...allSongs
            .map(getLocalSongRootFolderName)
            .filter((rootFolderName): rootFolderName is string => Boolean(rootFolderName))]
    ));

    if (rootFolderNames.length === 0) {
        return null;
    }

    // 一个文件夹扫不了不耽误别的：其余的照常扫完，最后再把读不到的那几个报出来，并把第一个错抛给调用方。
    const importedSongs: LocalSong[] = [];
    const unavailable: LocalFolderUnavailableError[] = [];
    const otherErrors: unknown[] = [];
    for (const rootFolderName of rootFolderNames) {
        try {
            const rootSongs = await importFolder(rootFolderName, options);
            importedSongs.push(...rootSongs);
        } catch (error) {
            if (error instanceof LocalFolderUnavailableError) {
                unavailable.push(error);
            } else {
                otherErrors.push(error);
            }
        }
    }
    if (options.announceUnavailable !== false) announceUnavailableFolders(unavailable);
    if (otherErrors.length > 0) throw otherErrors[0];
    if (unavailable.length > 0) throw unavailable[0];

    return importedSongs;
}

/**
 * 「重构元数据」：把所有已导入的根目录按新规则重读一遍——标签、内嵌歌词、同名 .lrc / .tlrc、
 * 播放时长与内嵌封面。行的身份不重建：扫描按相对路径复用已有记录（`existingSongsByPath`），
 * 写回走的是同一行 id，所以播放历史（`play_events` / `play_daily` / `local_music` 的统计列）
 * 全都留在原处，不会出现「同一首歌变成两条记录、历史被劈成两半」。
 * 返回重读后的歌曲列表；没有导入任何目录时返回 null。
 */
export async function rebuildLocalLibraryMetadata(): Promise<LocalSong[] | null> {
    // 用户按的「重构元数据」就是要重读一遍，所以这里强制跳过「版本没变就不读」的快路径；
    // 自动扫描（启动、定时）仍然走版本门，不会每次开应用都全库重读标签。
    const refreshed = await resyncAllFolders({ force: true });
    if (refreshed) notifyLocalMusicUpdated();
    return refreshed;
}

// Clear the app's ignore flag and rescan immediately; disk ignore rules still apply.
export async function clearFolderIgnore(folderName: string): Promise<void> {
    const rootFolderName = normalizeLocalFolderPath(folderName).split('/')[0];
    const dirHandle = await getImportDirectoryHandle(rootFolderName);
    if (!dirHandle) return;
    return runLocalFolderMutation(async () => {
        await setLocalFolderIgnored(folderName, false);
        try {
            await importFolderContents(dirHandle, rootFolderName);
        } catch (error) {
            // 忽略标记已经取消；文件夹现在读不到，里面的歌等下一次扫得到的时候再进来。
            if (error instanceof LocalFolderUnavailableError) announceUnavailableFolders([error]);
            throw error;
        }
    });
}

// Delete all songs from a specific folder (and its nested children)
export function deleteFolderSongs(folderName: string): Promise<void> {
    return runLocalFolderMutation(() => deleteFolderContents(folderName));
}

async function deleteFolderContents(folderName: string): Promise<void> {
    folderName = normalizeLocalFolderPath(folderName);
    if (!folderName.includes('/')) return removeImportedRootContents(folderName);
    await setLocalFolderIgnored(folderName, true);
    // Get all local songs
    const allSongs = await getLocalSongs({ includeMissing: true });

    // Filter songs that belong to this folder OR are nested under it
    const songsToDelete = allSongs.filter(song =>
        song.folderName === folderName || (song.folderName && song.folderName.startsWith(`${folderName}/`))
    );

    const songIdsToDelete = songsToDelete.map(song => song.id);
    songIdsToDelete.forEach(id => {
        fileHandleMap.delete(id);
        localCoverAssetRequestMap.delete(id);
        songsWithoutEmbeddedCover.delete(id);
    });
    await Promise.all([
        dbDeleteLocalSongs(songIdsToDelete),
        ...songIdsToDelete.map(id => removeCachedCover(`cover_local_${id}`)),
    ]);
    await purgeSongReferences(songIdsToDelete);

    notifyLocalMusicUpdated();
    console.log(`[LocalMusic] Deleted ${songsToDelete.length} songs from folder tree: ${folderName}`);
}
