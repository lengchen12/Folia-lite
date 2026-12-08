// src/services/localFolderRoots.ts
//
// 每个导入的文件夹，如果用户愿意告诉我们它在磁盘上的位置，就记下来。
//
// 为什么需要：曲库里的 filePath 是**相对路径**（`歌曲/柏松/a.flac`，第一段常常就是根文件夹名），
// 而 mpv 要自己读盘就得有绝对路径。文件夹是通过 showDirectoryPicker()（File System Access 的
// 目录句柄）导入的，那个句柄**问不出磁盘路径**——这是浏览器的安全设计。所以根路径只能由用户
// 显式给一次，这里就是存它的地方。
//
// 没记根路径的文件夹一切照旧：播放走字节桥（渲染端供流 → 主进程 → mpv），只是 seek 要整首重传。

import { getStoredJson, setStoredJson } from '../stores/storagePrimitives';
import type { LocalSong } from '../types';

/** localStorage 键：{ [文件夹名]: 'D:\\Music' }。只是一份偏好，丢了不影响播放。 */
const STORAGE_KEY = 'folia_local_folder_roots';

const MAX_PATH_LENGTH = 4096;

type RootMap = Record<string, string>;

const isAbsolutePath = (value: string): boolean => (
    /^[A-Za-z]:[\\/]/.test(value) || value.startsWith('/') || value.startsWith('\\\\')
);

const splitPath = (value: string): string[] => value.split(/[\\/]+/).filter(Boolean);

const readAll = (): RootMap => {
    const parsed = getStoredJson<unknown>(STORAGE_KEY, null);
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return {};
    const roots: RootMap = {};
    for (const [name, path] of Object.entries(parsed as Record<string, unknown>)) {
        if (typeof name === 'string' && typeof path === 'string' && isAbsolutePath(path)) roots[name] = path;
    }
    return roots;
};

/** 记下某个文件夹的磁盘根路径；传空字符串表示忘掉。 */
export const rememberFolderRoot = (folderName: string, rootPath: string): void => {
    if (!folderName) return;
    const roots = readAll();
    const trimmed = rootPath.trim();
    if (!trimmed) {
        Reflect.deleteProperty(roots, folderName);
    } else {
        if (trimmed.length > MAX_PATH_LENGTH || !isAbsolutePath(trimmed)) return;
        roots[folderName] = trimmed;
    }
    // 存不下就算了：少一个快路径，播放不受影响。
    setStoredJson(STORAGE_KEY, roots);
};

/** 这个文件夹记下的根路径，没有时 null。 */
export const folderRootFor = (folderName: string | null | undefined): string | null => {
    if (!folderName) return null;
    return readAll()[folderName] ?? null;
};

/**
 * 拼出这首歌的绝对路径，拼不出时 null。
 *
 * 曲库里的 `filePath` 是相对曲库根的，而且第一段常常就是根文件夹名（`歌曲/柏松/x.flac`），
 * 而 `folderName` 是更细的 `歌曲/柏松`。所以按「最长前缀」认根：取登记表里能作为这段路径前缀的
 * 最长名字，去掉它之后剩下的才是相对路径。
 */
export const absolutePathFor = (song: Pick<LocalSong, 'filePath' | 'folderName'> | null | undefined): string | null => {
    const stored = song?.filePath;
    if (typeof stored !== 'string' || stored.length === 0 || stored.length > MAX_PATH_LENGTH) return null;
    if (isAbsolutePath(stored)) return stored;

    const segments = splitPath(stored);
    if (segments.length === 0 || segments.includes('..')) return null;

    const roots = readAll();
    let matchName: string | null = null;
    let matchSegments: string[] = [];
    for (const name of Object.keys(roots)) {
        const nameSegments = splitPath(name);
        if (nameSegments.length === 0 || nameSegments.length > segments.length) continue;
        const matches = nameSegments.every((segment, index) => segments[index] === segment);
        if (!matches) continue;
        if (nameSegments.length > matchSegments.length) {
            matchName = name;
            matchSegments = nameSegments;
        }
    }

    if (!matchName) return null;
    const relative = segments.slice(matchSegments.length);
    if (relative.length === 0) return null;

    const root = roots[matchName];
    const separator = root.includes('\\') ? '\\' : '/';
    const trimmedRoot = root.replace(/[\\/]+$/, '');
    return `${trimmedRoot}${separator}${relative.join(separator)}`;
};
