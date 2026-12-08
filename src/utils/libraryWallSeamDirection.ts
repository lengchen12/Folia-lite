// src/utils/libraryWallSeamDirection.ts
// bravais 信息条的方向偏好（纯数据，叶子层）：竖向（从块与块之间的竖缝裂开）、横向（从块行之间的横缝裂开）。
// store、设置分区、命令面板与 stage 共用这一份。
//
// 早期还有「自动 / 自动（反向）」两支：按视口宽高比（高 ≥ 宽 × 1.1 算竖屏）决定取向。它们在桌面窗口里
// 等价于「横着用竖缝、竖着用横条」，而窗口一拖动就可能整条缝换方向，和用户的预期相反，已移除。
// 存量配置里的 'auto' / 'auto-reverse' 在 normalize 里折回 vertical。

export type LibraryWallSeamDirection = 'vertical' | 'horizontal';

/** 设置分区与命令面板列出的顺序。 */
export const LIBRARY_WALL_SEAM_DIRECTIONS: readonly LibraryWallSeamDirection[] = Object.freeze(['vertical', 'horizontal'] as const);

export const DEFAULT_LIBRARY_WALL_SEAM_DIRECTION: LibraryWallSeamDirection = 'vertical';

export const isLibraryWallSeamDirection = (value: unknown): value is LibraryWallSeamDirection => (
    value === 'vertical' || value === 'horizontal'
);

/**
 * 存储或导入的取值：认识的原样返回；存量的 'auto' / 'auto-reverse' 折回 vertical（桌面横向窗口下
 * auto 本来就等于 vertical）；其余回默认。
 */
export const normalizeLibraryWallSeamDirection = (value: unknown): LibraryWallSeamDirection => {
    if (isLibraryWallSeamDirection(value)) return value;
    if (value === 'auto' || value === 'auto-reverse') return 'vertical';
    return DEFAULT_LIBRARY_WALL_SEAM_DIRECTION;
};

/** 各取值的界面名与说明（设置分区、命令面板 picker、导入确认框共用）。 */
export const LIBRARY_WALL_SEAM_DIRECTION_TEXT: Readonly<Record<LibraryWallSeamDirection, { label: string; description: string }>> = Object.freeze({
    vertical: { label: 'options.bravaisSeamDirectionVertical', description: 'options.bravaisSeamDirectionVerticalDesc' },
    horizontal: { label: 'options.bravaisSeamDirectionHorizontal', description: 'options.bravaisSeamDirectionHorizontalDesc' },
});

/** 此刻信息条该不该横着开。 */
export const resolveLibraryWallSeamHorizontal = (direction: LibraryWallSeamDirection): boolean => direction === 'horizontal';
