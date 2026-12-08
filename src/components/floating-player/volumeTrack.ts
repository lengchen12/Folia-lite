// src/components/floating-player/volumeTrack.ts
// 胶囊音量条的几何与读数。抽成纯函数是因为它唯一会出错的地方都在边界上：指针跑到轨道左边界
// 之外（负比例）、拖到右半边外面（大于 1）、元素还没布局（宽度 0，除以它得到 NaN）。

export interface VolumeTrackRect {
    left: number;
    width: number;
}

/** 键盘一次走多少：5%。Home / End 到两端由调用方映射成 0 / 1。 */
export const VOLUME_KEY_STEP = 0.05;

/**
 * 指针的 clientX 落在轨道上的比例，钳在 0..1。
 * 宽度为 0 或者读到非有限值时返回 fallback —— 音量不接受 NaN。
 */
export const volumeRatioFromPointer = (rect: VolumeTrackRect, clientX: number, fallback = 0): number => {
    if (!Number.isFinite(rect.width) || rect.width <= 0 || !Number.isFinite(clientX)) {
        return fallback;
    }
    const ratio = (clientX - rect.left) / rect.width;
    return Number.isFinite(ratio) ? Math.min(1, Math.max(0, ratio)) : fallback;
};

/** 显示的百分比：整数，0..100。 */
export const formatVolumePercent = (ratio: number): string => (
    `${Math.round(Math.min(1, Math.max(0, ratio)) * 100)}%`
);
