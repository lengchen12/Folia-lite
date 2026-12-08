import { describe, expect, it } from 'vitest';
import {
    DEFAULT_LIBRARY_WALL_SEAM_DIRECTION,
    LIBRARY_WALL_SEAM_DIRECTIONS,
    isLibraryWallSeamDirection,
    normalizeLibraryWallSeamDirection,
    resolveLibraryWallSeamHorizontal,
} from '@/utils/libraryWallSeamDirection';

// test/unit/utils/libraryWallSeamDirection.test.ts
// bravais 信息条方向的取值规则：两支撑（竖向 / 横向）、默认竖向、非法值回默认；
// 早期的 auto / auto-reverse 已移除，存量取值在归一化时折回竖向。

describe('libraryWallSeamDirection', () => {
    it('lists vertical / horizontal, defaults to vertical and normalizes anything else to it', () => {
        expect(LIBRARY_WALL_SEAM_DIRECTIONS).toEqual(['vertical', 'horizontal']);
        expect(DEFAULT_LIBRARY_WALL_SEAM_DIRECTION).toBe('vertical');
        expect(LIBRARY_WALL_SEAM_DIRECTIONS.every(isLibraryWallSeamDirection)).toBe(true);
        expect(normalizeLibraryWallSeamDirection('horizontal')).toBe('horizontal');
        for (const value of [undefined, null, '', 'Horizontal', 'sideways', 1, true]) {
            expect(normalizeLibraryWallSeamDirection(value)).toBe('vertical');
        }
    });

    it('folds the retired automatic values into vertical', () => {
        expect(normalizeLibraryWallSeamDirection('auto')).toBe('vertical');
        expect(normalizeLibraryWallSeamDirection('auto-reverse')).toBe('vertical');
        expect(isLibraryWallSeamDirection('auto')).toBe(false);
        expect(isLibraryWallSeamDirection('auto-reverse')).toBe(false);
    });

    it('opens rows only when the direction says horizontal', () => {
        expect(resolveLibraryWallSeamHorizontal('horizontal')).toBe(true);
        expect(resolveLibraryWallSeamHorizontal('vertical')).toBe(false);
    });
});
