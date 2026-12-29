// AMLL 候选落地：写入曲库（走现有草稿/接受路径）与保存原始 TTML 侧车。
// 只读/写歌词相关数据：不改音频、不改标签；侧车只允许写音频同目录同名基线的 `.ttml`。
import type { LocalSong } from '../../types';
import type { LyricsDraft } from './lyricsDraftModel';
import type { LyricsDraftInput } from './lyricsDraft';
import { parseFoliaLyricDocument } from '../../utils/lyrics/foliaLyricDocument';
import { stripAudioExtension } from '../formatSupport';

export type AmllWriteFailureCode =
    | 'not-local'
    | 'empty'
    | 'unreadable'
    | 'missing-handle'
    | 'overwrite-needed'
    | 'unsupported-format'
    | 'write-failed';

export type WriteAmllLyricsToLibraryResult =
    | { ok: true; code: 'ok'; songId: string }
    | { ok: false; code: AmllWriteFailureCode; songId?: string; message?: string };

export interface AmllLibraryWriteInput {
    songId: string;
    fia: string;
    /** 曲目已有本地/内嵌/侧车歌词时，必须由调用方在用户确认后显式传 true。 */
    overwriteExisting?: boolean;
}

export interface AmllLibraryWriteDeps {
    getLocalSong?: (id: string) => Promise<LocalSong | undefined>;
    getLyricsDraft?: (songId: string) => Promise<LyricsDraft | null>;
    saveLyricsDraft?: (input: LyricsDraftInput) => Promise<LyricsDraft | null>;
    deleteLyricsDraft?: (songId: string) => Promise<void>;
    acceptLyricsDraft?: (draft: LyricsDraft) => Promise<boolean>;
}

const errorMessage = (error: unknown): string | undefined => (
    error instanceof Error && error.message ? error.message : undefined
);

const hasExistingLyrics = (song: LocalSong): boolean => {
    const record = song as LocalSong & {
        localLyricsContent?: string;
        embeddedLyricsContent?: string;
        localSidecarLyricsContent?: string;
    };
    return record.hasLocalLyrics
        || (typeof record.localLyricsContent === 'string' && record.localLyricsContent.trim().length > 0)
        || record.hasEmbeddedLyrics
        || (typeof record.embeddedLyricsContent === 'string' && record.embeddedLyricsContent.trim().length > 0)
        || record.hasLocalSidecarLyrics
        || (typeof record.localSidecarLyricsContent === 'string' && record.localSidecarLyricsContent.trim().length > 0);
};

const resolveLibraryDeps = async (deps: AmllLibraryWriteDeps | undefined) => ({
    getLocalSong: deps?.getLocalSong ?? (await import('../db')).getLocalSong,
    getLyricsDraft: deps?.getLyricsDraft ?? (await import('../lyrics/lyricsDraft')).getLyricsDraft,
    saveLyricsDraft: deps?.saveLyricsDraft ?? (await import('../lyrics/lyricsDraft')).saveLyricsDraft,
    deleteLyricsDraft: deps?.deleteLyricsDraft ?? (await import('../lyrics/lyricsDraft')).deleteLyricsDraft,
    acceptLyricsDraft: deps?.acceptLyricsDraft ?? (await import('../lyrics/lyricsDraftActions')).acceptLyricsDraft,
});

const restoreDraft = async (
    songId: string,
    previous: LyricsDraft,
    deps: { saveLyricsDraft: (input: LyricsDraftInput) => Promise<LyricsDraft | null> },
): Promise<void> => {
    try {
        await deps.saveLyricsDraft({
            songId,
            kind: previous.kind,
            fia: previous.fia,
            lines: previous.lines,
            chars: previous.chars,
            refined: previous.refined,
            ...(previous.params ? { params: previous.params } : {}),
            ...(previous.source ? { source: previous.source } : {}),
            ...(previous.restored && previous.restored.length > 0 ? { restored: previous.restored } : {}),
        });
    } catch {
        // 还原旧草稿失败不该掩盖写入失败的结果。
    }
};

/**
 * 把 `.fia` 经草稿/接受路径写入曲库，成功后曲库刷新事件由 `acceptLyricsDraft` 派发。
 * 失败时清掉本次草稿（能还原就还原原有草稿），避免留下孤儿草稿。
 */
export const writeAmllLyricsToLibrary = async (
    input: AmllLibraryWriteInput,
    deps?: AmllLibraryWriteDeps,
): Promise<WriteAmllLyricsToLibraryResult> => {
    const { songId } = input;
    const resolved = await resolveLibraryDeps(deps);
    let song: LocalSong | undefined;
    try {
        song = await resolved.getLocalSong(songId);
    } catch (error) {
        return { ok: false, code: 'unreadable', songId, message: errorMessage(error) };
    }
    if (!song) return { ok: false, code: 'not-local', songId };
    const fia = typeof input.fia === 'string' ? input.fia.trim() : '';
    if (!fia) return { ok: false, code: 'empty', songId };
    const parsed = parseFoliaLyricDocument(fia);
    if (!parsed || parsed.lines.length === 0) {
        return { ok: false, code: 'unreadable', songId };
    }
    if (!input.overwriteExisting && hasExistingLyrics(song)) {
        return { ok: false, code: 'overwrite-needed', songId };
    }

    let previous: LyricsDraft | null;
    try {
        previous = await resolved.getLyricsDraft(songId);
    } catch {
        previous = null;
    }
    const lines = parsed.lines.length;
    const chars = parsed.lines.reduce(
        (total, line) => total + (typeof line.fullText === 'string' ? line.fullText.trim().length : 0),
        0,
    );
    let saved: LyricsDraft | null;
    try {
        saved = await resolved.saveLyricsDraft({
            songId,
            kind: 'import',
            fia,
            lines,
            chars,
            refined: false,
        });
    } catch (error) {
        return { ok: false, code: 'write-failed', songId, message: errorMessage(error) };
    }
    if (!saved) {
        return { ok: false, code: 'write-failed', songId, message: 'draft-rejected' };
    }

    let accepted: boolean;
    try {
        accepted = await resolved.acceptLyricsDraft(saved);
    } catch (error) {
        await resolved.deleteLyricsDraft(songId).catch(() => undefined);
        if (previous) await restoreDraft(songId, previous, resolved);
        return { ok: false, code: 'write-failed', songId, message: errorMessage(error) };
    }
    if (!accepted) {
        // 曲目已不在曲库：清掉本次草稿，不留孤儿（旧草稿也随曲目一同失效）。
        await resolved.deleteLyricsDraft(songId).catch(() => undefined);
        return { ok: false, code: 'not-local', songId };
    }
    return { ok: true, code: 'ok', songId };
};

export interface LyricSidecarTarget {
    rootFolderName: string;
    relativePath: string;
    targetPath: string;
    fileName: string;
    directorySegments: string[];
}

export type AmllSidecarTarget = LyricSidecarTarget;
export type LyricSidecarExtension = 'fia' | 'lrc' | 'vtt' | 'ttml';
export const LYRIC_SIDECAR_EXTENSIONS: readonly LyricSidecarExtension[] = ['fia', 'lrc', 'vtt', 'ttml'];

export const isLyricSidecarExtension = (value: unknown): value is LyricSidecarExtension => (
    typeof value === 'string' && (LYRIC_SIDECAR_EXTENSIONS as readonly string[]).includes(value)
);

/** 由音轨相对路径推导 `<audio basename>.<ext>` 侧车路径（相对曲库根目录）。 */
export const deriveLyricSidecarTarget = (
    song: Pick<LocalSong, 'filePath' | 'folderName'>,
    extension: LyricSidecarExtension,
): LyricSidecarTarget | null => {
    if (!isLyricSidecarExtension(extension)) return null;
    const pathLike = typeof song.filePath === 'string' && song.filePath.trim()
        ? song.filePath
        : (typeof song.folderName === 'string' ? song.folderName : '');
    if (!pathLike) return null;
    const parts = pathLike.replace(/\\/g, '/').split('/').filter(Boolean);
    if (parts.length < 2) return null;
    const [rootFolderName, ...rest] = parts;
    const relativeAudioPath = rest.join('/');
    if (!relativeAudioPath) return null;
    const withoutLyricExt = relativeAudioPath.replace(/\.(lrc|vtt|ttml|qrc|yrc|krc|fia)$/i, '');
    const base = stripAudioExtension(withoutLyricExt);
    if (!base) return null;
    const relativePath = `${base}.${extension}`;
    const segments = relativePath.split('/').filter(Boolean);
    if (segments.length === 0) return null;
    return {
        rootFolderName,
        relativePath,
        targetPath: `${rootFolderName}/${relativePath}`,
        fileName: segments[segments.length - 1],
        directorySegments: segments.slice(0, -1),
    };
};

/** 保留 AMLL `.ttml` 侧车的旧入口名。 */
export const deriveAmllSidecarTarget = (
    song: Pick<LocalSong, 'filePath' | 'folderName'>,
): LyricSidecarTarget | null => deriveLyricSidecarTarget(song, 'ttml');

export type SaveAmllSidecarResult =
    | {
        ok: true;
        code: 'ok';
        songId: string;
        targetPath: string;
        rootFolderName: string;
        created: boolean;
        resynced: boolean;
    }
    | {
        ok: false;
        code: AmllWriteFailureCode;
        songId?: string;
        targetPath?: string;
        message?: string;
    };

export type WriteLyricSidecarResult = SaveAmllSidecarResult;

export interface WriteLyricSidecarInput {
    songId: string;
    ext: LyricSidecarExtension;
    content: string;
    /** 目标侧车已存在时必须显式传 true（用户确认覆盖后）。 */
    overwrite?: boolean;
}

export interface ProbeLyricSidecarInput {
    songId: string;
    ext: LyricSidecarExtension;
}

export type ProbeLyricSidecarResult =
    | {
        ok: true;
        code: 'ok';
        songId: string;
        ext: LyricSidecarExtension;
        targetPath: string;
        relativePath: string;
        fileName: string;
        rootFolderName: string;
        exists: boolean;
    }
    | {
        ok: false;
        code: AmllWriteFailureCode;
        songId?: string;
        targetPath?: string;
        message?: string;
    };

export interface SaveAmllSidecarInput {
    songId: string;
    raw: string;
    /** 目标 `.ttml` 已存在时必须显式传 true（用户确认覆盖后）。 */
    overwrite?: boolean;
}

export interface AmllSidecarDeps {
    getLocalSong?: (id: string) => Promise<LocalSong | undefined>;
    getDirHandles?: () => Promise<Record<string, FileSystemDirectoryHandle>>;
    resyncFolder?: (folderName: string, options?: { announceUnavailable?: boolean }) => Promise<unknown>;
    /** 批量写入时同一根目录只申请一次权限。 */
    permissionCache?: WeakSet<FileSystemDirectoryHandle>;
}

export type LyricSidecarDeps = AmllSidecarDeps;

const resolveSidecarDeps = async (deps: LyricSidecarDeps | undefined) => ({
    getLocalSong: deps?.getLocalSong ?? (await import('../db')).getLocalSong,
    getDirHandles: deps?.getDirHandles ?? (await import('../db')).getDirHandles,
    resyncFolder: deps?.resyncFolder ?? (await import('../localMusicService')).resyncFolder,
    permissionCache: deps?.permissionCache,
});

const errorName = (error: unknown): string | undefined => (
    typeof error === 'object' && error !== null && typeof (error as { name?: unknown }).name === 'string'
        ? (error as { name: string }).name
        : undefined
);

const isNotFoundError = (error: unknown): boolean => {
    const name = errorName(error);
    return name === 'NotFoundError' || name === 'TypeMismatchError';
};

const isPermissionError = (error: unknown): boolean => {
    const name = errorName(error);
    return name === 'NotAllowedError' || name === 'SecurityError';
};

interface PermissionAwareDirectoryHandle extends FileSystemDirectoryHandle {
    queryPermission?: (descriptor: { mode: 'read' | 'readwrite' }) => Promise<PermissionState>;
    requestPermission?: (descriptor: { mode: 'read' | 'readwrite' }) => Promise<PermissionState>;
}

const ensureWritePermission = async (
    root: FileSystemDirectoryHandle,
    permissionCache?: WeakSet<FileSystemDirectoryHandle>,
): Promise<boolean> => {
    if (permissionCache?.has(root)) return true;
    const handle = root as PermissionAwareDirectoryHandle;
    if (typeof handle.queryPermission !== 'function') return true;
    try {
        if ((await handle.queryPermission({ mode: 'readwrite' })) === 'granted') {
            permissionCache?.add(root);
            return true;
        }
        if (typeof handle.requestPermission === 'function'
            && (await handle.requestPermission({ mode: 'readwrite' })) === 'granted') {
            permissionCache?.add(root);
            return true;
        }
        return false;
    } catch {
        return false;
    }
};

type OpenedSidecarDirectory =
    | { ok: true; directory: FileSystemDirectoryHandle }
    | { ok: false; code: AmllWriteFailureCode; targetPath: string; message?: string };

const openSidecarDirectory = async (
    target: LyricSidecarTarget,
    resolved: {
        getDirHandles: () => Promise<Record<string, FileSystemDirectoryHandle>>;
        permissionCache?: WeakSet<FileSystemDirectoryHandle>;
    },
): Promise<OpenedSidecarDirectory> => {
    let handles: Record<string, FileSystemDirectoryHandle | undefined>;
    try {
        handles = await resolved.getDirHandles();
    } catch (error) {
        return { ok: false, code: 'missing-handle', targetPath: target.targetPath, message: errorMessage(error) };
    }
    const root = handles[target.rootFolderName];
    if (!root) {
        return { ok: false, code: 'missing-handle', targetPath: target.targetPath };
    }
    if (!(await ensureWritePermission(root, resolved.permissionCache))) {
        return { ok: false, code: 'missing-handle', targetPath: target.targetPath, message: 'permission-denied' };
    }

    let directory = root;
    for (const segment of target.directorySegments) {
        try {
            directory = await directory.getDirectoryHandle(segment);
        } catch (error) {
            if (isNotFoundError(error)) {
                return { ok: false, code: 'missing-handle', targetPath: target.targetPath, message: errorMessage(error) };
            }
            return {
                ok: false,
                code: isPermissionError(error) ? 'missing-handle' : 'write-failed',
                targetPath: target.targetPath,
                message: errorMessage(error),
            };
        }
    }
    return { ok: true, directory };
};

const checkSidecarExists = async (
    directory: FileSystemDirectoryHandle,
    target: LyricSidecarTarget,
): Promise<{ ok: true; exists: boolean } | { ok: false; code: AmllWriteFailureCode; message?: string }> => {
    try {
        await directory.getFileHandle(target.fileName);
        return { ok: true, exists: true };
    } catch (error) {
        if (isNotFoundError(error)) return { ok: true, exists: false };
        return {
            ok: false,
            code: isPermissionError(error) ? 'missing-handle' : 'write-failed',
            message: errorMessage(error),
        };
    }
};

/**
 * 只检查目标侧车是否存在（用于导出前的覆盖确认），不创建、不写文件。
 * 会按需申请曲库根目录的读写权限。
 */
export const probeLocalLyricSidecar = async (
    input: ProbeLyricSidecarInput,
    deps?: LyricSidecarDeps,
): Promise<ProbeLyricSidecarResult> => {
    const songId = input.songId;
    const resolved = await resolveSidecarDeps(deps);
    let song: LocalSong | undefined;
    try {
        song = await resolved.getLocalSong(songId);
    } catch (error) {
        return { ok: false, code: 'unreadable', songId, message: errorMessage(error) };
    }
    if (!song) return { ok: false, code: 'not-local', songId };
    if (!isLyricSidecarExtension(input.ext)) {
        return { ok: false, code: 'unsupported-format', songId };
    }
    const target = deriveLyricSidecarTarget(song, input.ext);
    if (!target) return { ok: false, code: 'missing-handle', songId };

    const opened = await openSidecarDirectory(target, resolved);
    if (!opened.ok) {
        return { ok: false, code: opened.code, songId, targetPath: opened.targetPath, message: opened.message };
    }
    const existed = await checkSidecarExists(opened.directory, target);
    if (!existed.ok) {
        return { ok: false, code: existed.code, songId, targetPath: target.targetPath, message: existed.message };
    }
    return {
        ok: true,
        code: 'ok',
        songId,
        ext: input.ext,
        targetPath: target.targetPath,
        relativePath: target.relativePath,
        fileName: target.fileName,
        rootFolderName: target.rootFolderName,
        exists: existed.exists,
    };
};

/**
 * 写一份歌词侧车（fia/lrc/vtt/ttml，文本由调用方给定）到音频同目录同名基线。
 * 目标已存在且未传 `overwrite: true` 时返回 `overwrite-needed`，不写任何东西；成功后重扫所在根目录。
 */
export const writeLocalLyricSidecar = async (
    input: WriteLyricSidecarInput,
    deps?: LyricSidecarDeps,
): Promise<WriteLyricSidecarResult> => {
    const songId = input.songId;
    const resolved = await resolveSidecarDeps(deps);
    let song: LocalSong | undefined;
    try {
        song = await resolved.getLocalSong(songId);
    } catch (error) {
        return { ok: false, code: 'unreadable', songId, message: errorMessage(error) };
    }
    if (!song) return { ok: false, code: 'not-local', songId };
    const content = typeof input.content === 'string' ? input.content : '';
    if (!content.trim()) return { ok: false, code: 'empty', songId };
    if (!isLyricSidecarExtension(input.ext)) {
        return { ok: false, code: 'unsupported-format', songId };
    }
    const target = deriveLyricSidecarTarget(song, input.ext);
    if (!target) return { ok: false, code: 'missing-handle', songId };

    const opened = await openSidecarDirectory(target, resolved);
    if (!opened.ok) {
        return { ok: false, code: opened.code, songId, targetPath: opened.targetPath, message: opened.message };
    }
    const existed = await checkSidecarExists(opened.directory, target);
    if (!existed.ok) {
        return { ok: false, code: existed.code, songId, targetPath: target.targetPath, message: existed.message };
    }
    if (existed.exists && !input.overwrite) {
        return { ok: false, code: 'overwrite-needed', songId, targetPath: target.targetPath };
    }

    let writable: FileSystemWritableFileStream;
    try {
        const fileHandle = await opened.directory.getFileHandle(target.fileName, { create: true });
        writable = await fileHandle.createWritable();
    } catch (error) {
        return {
            ok: false,
            code: isPermissionError(error) ? 'missing-handle' : 'write-failed',
            songId,
            targetPath: target.targetPath,
            message: errorMessage(error),
        };
    }
    try {
        await writable.write(content);
        await writable.close();
    } catch (error) {
        try {
            await writable.abort();
        } catch {
            // 写入已经失败，再 abort 失败不改变结果。
        }
        return {
            ok: false,
            code: isPermissionError(error) ? 'missing-handle' : 'write-failed',
            songId,
            targetPath: target.targetPath,
            message: errorMessage(error),
        };
    }

    let resynced: boolean;
    try {
        await resolved.resyncFolder(target.rootFolderName, { announceUnavailable: false });
        resynced = true;
    } catch {
        resynced = false;
    }
    return {
        ok: true,
        code: 'ok',
        songId,
        targetPath: target.targetPath,
        rootFolderName: target.rootFolderName,
        created: !existed.exists,
        resynced,
    };
};

/**
 * 保存 AMLL 原文为音频同目录同名基线的 `.ttml` 侧车，成功后触发文件夹重扫刷新曲库。
 * 目标已存在且未传 `overwrite: true` 时返回 `overwrite-needed`，不写任何东西。
 */
export const saveAmllRawLyricsSidecar = async (
    input: SaveAmllSidecarInput,
    deps?: AmllSidecarDeps,
): Promise<SaveAmllSidecarResult> => writeLocalLyricSidecar({
    songId: input.songId,
    ext: 'ttml',
    content: input.raw,
    ...(input.overwrite ? { overwrite: true } : {}),
}, deps);
