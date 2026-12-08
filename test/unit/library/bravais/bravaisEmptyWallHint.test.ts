import { describe, expect, it } from 'vitest';
import type { TFunction } from 'i18next';
import { computeBravaisFrame, wallHintSpan } from '@/library/suites/bravais/bravaisFrame';
import { localWallHint } from '@/library/suites/bravais/bravaisEmptyWallHint';

// test/unit/library/bravais/bravaisEmptyWallHint.test.ts
// 首页空墙上的说明：什么时候给、写哪一条（空本地曲库，提不提导入文件夹），
// 以及它在屏幕上占的横向区间（缝两侧较宽的那一边，缝不在屏上时整个视口）。

/** 假的 t：键名加上插值参数，看得出用了哪条文案、交了什么。 */
const t = ((key: string, options?: Record<string, unknown>) => (
    options ? `${key} ${JSON.stringify(options)}` : key
)) as unknown as TFunction;

describe('localWallHint', () => {
    it('points at the folder import only when the seam menu has it', () => {
        expect(localWallHint(true, t)).toEqual({
            title: 'libraryBravaisHome.wallHint.localTitle',
            body: 'libraryBravaisHome.wallHint.localBody {"action":"localMusic.importFolder"}',
        });
        expect(localWallHint(false, t)).toEqual({ title: 'libraryBravaisHome.wallHint.localTitle', body: undefined });
    });
});

describe('wallHintSpan', () => {
    const view = { width: 1200, height: 800, scale: 0.5 };
    const frameAt = (centerX: number, anchorX: number | null, openWidth = 300, hidden = false) => computeBravaisFrame({
        center: { x: centerX, y: 0 }, view, anchorX, openWidth, contentWidth: 300, hidden,
    });

    it('takes the wider side of the seam, the right one on a tie', () => {
        // 缝在正中（600 ± 150）：两边一样宽，取右边。
        expect(wallHintSpan(frameAt(0, 0), view.width)).toEqual({ left: 750, width: 450 });
        // 墙往右拖了 200 世界 px（屏幕 100）：缝挪到 700，左边更宽。
        expect(wallHintSpan(frameAt(-200, 0), view.width)).toEqual({ left: 0, width: 550 });
    });

    it('uses the whole viewport when no seam is on screen', () => {
        expect(wallHintSpan(frameAt(0, null), view.width)).toEqual({ left: 0, width: 1200 });
        expect(wallHintSpan(frameAt(3000, 0), view.width)).toEqual({ left: 0, width: 1200 });
        expect(wallHintSpan(frameAt(0, 0, 0, true), view.width)).toEqual({ left: 0, width: 1200 });
    });
});
