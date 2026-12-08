// src/player/playerSeekCommands.ts
// 播放位置的一次性请求通道（M3-07）：搜索里点一首「歌词命中」的歌，播完要落到那一行。
//
// 两个时机：
// - `seekPlaybackNow`：播放已经就位（HiFi 路线有自己的 pendingSeek，直接发就行）。
// - `requestSeekOnLoad`：歌刚被点开、<audio> 还没 loadedmetadata。此时写 currentTime 会被丢掉，
//   所以先记下目标，交给 App 的 onLoadedMetadata 在加载完成时消费一次（5 秒内有效，防止落到下一首上）。
// 这个模块不 import React，也不碰播放状态：App 在挂载时把真正的 seek 函数注册进来。

type SeekFn = (seconds: number) => void;

let seekNow: SeekFn | null = null;
let pendingOnLoad: { seconds: number; expiresAt: number } | null = null;

const PENDING_TTL_MS = 5000;

/** App 注册真正的 seek（与进度条拖动走同一条路）。返回卸载用的清理函数。 */
export const setPlayerSeek = (fn: SeekFn): (() => void) => {
    seekNow = fn;
    return () => {
        if (seekNow === fn) seekNow = null;
    };
};

/** 立刻跳转；没有注册者时返回 false（调用方决定要不要退回 requestSeekOnLoad）。 */
export const seekPlaybackNow = (seconds: number): boolean => {
    if (!seekNow) return false;
    seekNow(seconds);
    return true;
};

/** 等下一次 loadedmetadata 再跳转。后一次请求覆盖前一次。 */
export const requestSeekOnLoad = (seconds: number): void => {
    if (!Number.isFinite(seconds) || seconds <= 0) return;
    pendingOnLoad = { seconds, expiresAt: Date.now() + PENDING_TTL_MS };
};

/** 取走待跳转位置；过期或没有时返回 null。只消费一次。 */
export const takeSeekOnLoad = (): number | null => {
    if (!pendingOnLoad) return null;
    if (Date.now() > pendingOnLoad.expiresAt) {
        pendingOnLoad = null;
        return null;
    }
    const { seconds } = pendingOnLoad;
    pendingOnLoad = null;
    return seconds;
};
