// src/services/hifi/hifiLocalPath.ts
//
// 渲染端的配套：从一首本地歌算出「能不能让 mpv 自己去读这个文件」。
//
// 形状与主进程的 electron/hifi/localPathSource.cjs 对齐（kind: 'local-path'），
// 但现在**不接线**：hifiRouteFor / beginHifiTrack 仍走字节桥。等另一条改动合并后，
// 在 load 之前试一次这里，返回 null 就照旧用 bloby 源。
//
// 为什么值得留这条备用路：字节桥的 seek 要让 mpv 从头重读整首（渲染端 → 主进程 → mpv），
// 而 file:// 交给 mpv 之后是它自己的 fseek，毫秒级。

import type { LocalSong } from '../../types';

/** 与主进程一致：绝对路径、非空、长度合理。 */
const MAX_PATH_LENGTH = 4096;

export type LocalPathSource = {
    readonly kind: 'local-path';
    readonly filePath: string;
};

/**
 * 从本地歌的 filePath 得到路径源。
 *
 * 只收绝对路径：曲库里的 filePath 是否绝对取决于扫描方式，这里不做猜测，
 * 相对路径直接返回 null，让调用方回落字节桥（那是必然能用的）。
 */
export const localPathSourceFor = (song: Pick<LocalSong, 'filePath'> | null | undefined): LocalPathSource | null => {
    const filePath = song?.filePath;
    if (typeof filePath !== 'string') return null;
    if (filePath.length === 0 || filePath.length > MAX_PATH_LENGTH) return null;

    // Windows 盘符（C:\…）或 POSIX 绝对路径（/…）或 UNC（\\server\…）
    const isAbsolute = /^[A-Za-z]:[\\/]/.test(filePath) || filePath.startsWith('/') || filePath.startsWith('\\\\');
    if (!isAbsolute) return null;

    return { kind: 'local-path', filePath };
};
