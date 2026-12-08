import { describe, expect, it } from 'vitest';
import { createExploreLayout } from '@/components/app/lattice/exploreLayout';
import { LOT_COLS, LOT_ROWS } from '@/components/app/lattice/lotTables';
import type { WallSection } from '@/components/app/lattice/wallLayout';
import { getBlockSize } from '@/components/wall/wallSlots';
import { BRAVAIS_METRICS } from '@/library/suites/bravais/bravaisConstants';
import { createBravaisDisplay, diffDisplays, resolveSlotFace, resolveSlotItem } from '@/library/suites/bravais/bravaisDisplay';
import { findDisplayItemSlot } from '@/library/suites/bravais/bravaisItemSlots';
import type { BravaisItem, BravaisLayer } from '@/library/suites/bravais/bravaisLayer';
import {
    BRAVAIS_BLOCK_SHAPE,
    EXPLORE_BLOCK_SIZE,
    collectShapeSlots,
    createExploreShape,
    isGrownExploreShape,
    moveStartSlotKey,
    nearestShapeBoundaryX,
    resolveLayerShape,
    resolveShiftStart,
    shapeSlotFromKey,
    splitGrownSlots,
} from '@/library/suites/bravais/bravaisWallShape';

const pitch = BRAVAIS_METRICS.cellSize + BRAVAIS_METRICS.gap;
/** 一块地加半格的街（列行数与 exploreLayout 的 pitch 一致）。 */
const LOT_SIZE = { width: LOT_COLS * pitch + BRAVAIS_METRICS.cellSize / 2, height: LOT_ROWS * pitch + BRAVAIS_METRICS.cellSize / 2 };
/** 两块之间那条街的宽度：块距减去一块的宽，再加上块与块本来就有的缝。 */
const seamOffsetOf = (blockSpan: number) => (blockSpan - getBlockSize(BRAVAIS_METRICS).width + BRAVAIS_METRICS.gap) / 2;
const AREA = (slot: { width: number; height: number }) => slot.width * slot.height;
const rects = (slots: readonly { x: number; y: number; width: number; height: number }[]) => slots
    .map(slot => `${slot.x},${slot.y},${slot.width},${slot.height}`)
    .sort();
const kinds = ['album', 'playlist', 'song', 'artist', 'song'] as const;
let next = 0;
const section = (key: string, count: number): WallSection => ({
    key,
    heading: key.toUpperCase(),
    entries: Array.from({ length: count }, (_, index) => ({ index: next++, kind: kinds[index % kinds.length] })),
});
next = 0;
const SECTIONS: WallSection[] = [section('a', 5), section('b', 13), section('c', 2), section('d', 20)];
const ENTRY_COUNT = next;
const headings = (sections: readonly WallSection[]): BravaisItem[] => sections.map((section, index) => ({
    key: `heading:${section.key}`,
    kind: 'playlist',
    title: section.key.toUpperCase(),
    subtitle: '',
    badge: `${String(index + 1).padStart(2, '0')} / ${String(sections.length).padStart(2, '0')}`,
}));

const item = (index: number): BravaisItem => ({ key: `e${index}`, kind: 'track', title: `${index}`, subtitle: '', badge: '' });
const exploreLayer = (): BravaisLayer => ({
    key: 'home:explore',
    sessionKey: 'home',
    surface: 'home',
    mode: 'infinite',
    items: Array.from({ length: ENTRY_COUNT }, (_, index) => item(index)),
    seam: { title: '', crumb: '', meta: '' },
    isInteractive: true,
    focusedEntryKey: null,
    nowPlayingKey: null,
    queuedKeys: new Set(),
    shape: { kind: 'explore', sections: SECTIONS, headings: headings(SECTIONS) },
});

describe('bravais explore shape', () => {
    it('spaces blocks a lot plus a half-cell street apart, as the grid explore wall does', () => {
        expect(EXPLORE_BLOCK_SIZE).toEqual(LOT_SIZE);
        expect(BRAVAIS_BLOCK_SHAPE.blockSize).toEqual(getBlockSize(BRAVAIS_METRICS));
    });

    it('lays each block out as the grid explore layout lays out its lot, shifted by the origin', () => {
        const origin = { column: 3, row: -2 };
        const shape = createExploreShape(SECTIONS, origin);
        const layout = createExploreLayout(SECTIONS, BRAVAIS_METRICS);
        for (const [column, row] of [[0, 0], [1, 0], [0, 1], [-1, 2], [2, -3]]) {
            const bounds = { left: column * EXPLORE_BLOCK_SIZE.width, top: row * EXPLORE_BLOCK_SIZE.height };
            const { posters, headings } = layout.near({
                left: bounds.left,
                right: bounds.left + EXPLORE_BLOCK_SIZE.width - 65,
                top: bounds.top,
                bottom: bounds.top + EXPLORE_BLOCK_SIZE.height - 65,
            }, 0);
            const slots = shape.blockSlots(column + origin.column, row + origin.row);
            const dx = origin.column * EXPLORE_BLOCK_SIZE.width;
            const dy = origin.row * EXPLORE_BLOCK_SIZE.height;
            // 座位 i 是 slot i，标题是最后一个。
            expect(slots).toHaveLength(posters.length + 1);
            for (const poster of posters) {
                const slot = slots[poster.cellSlot];
                expect({ x: slot.x - dx, y: slot.y - dy, width: slot.width, height: slot.height })
                    .toEqual({ x: poster.x, y: poster.y, width: poster.width, height: poster.height });
                expect(shape.entryAt?.(slot)).toBe(poster.queueIndex);
                expect(shape.headingAt(slot)).toBeNull();
            }
            const heading = slots[slots.length - 1];
            expect({ x: heading.x - dx, y: heading.y - dy, width: heading.width }).toEqual({ x: headings[0].x, y: headings[0].y, width: headings[0].width });
            expect(shape.headingAt(heading)).toBe(headings[0].section);
            expect(shape.entryAt?.(heading)).toBeNull();
        }
    });

    it('puts the first section on the origin block and finds any entry near a point', () => {
        const shape = createExploreShape(SECTIONS, { column: 2, row: 1 });
        expect(shape.headingAt(shape.blockSlots(2, 1).at(-1)!)).toBe(0);
        // nearestEntry 找的是「这一项离给定点最近的那份拷贝」，只在可达的列里找；点离得太远
        // （比如墙外的 5000, -3000）就没有可达的拷贝，会返回 null。所以按每一项自己的位置当近点。
        // 一块地只卖得掉 seats 那么多座位，而且每次加载的镜像盐值会改座位数（exploreLayout 的
        // 「一次加载一局」），长区块的尾巴本来就不上墙——所以先扫出真正上墙的项，再逐项验，
        // 不能赌某几个下标一定有座位。
        const homes = new Map<number, { centerX: number; centerY: number }>();
        for (let column = -8; column <= 14; column += 1) {
            for (let row = -8; row <= 14; row += 1) {
                for (const slot of shape.blockSlots(column, row)) {
                    const index = shape.entryAt?.(slot);
                    if (typeof index === 'number' && !homes.has(index)) {
                        homes.set(index, { centerX: slot.centerX, centerY: slot.centerY });
                    }
                }
            }
        }
        expect(homes.size).toBeGreaterThan(0);
        for (const index of [0, 7, 19]) expect(homes.has(index)).toBe(true);
        for (const [index, home] of homes) {
            const slot = shape.nearestEntry?.(index, { x: home.centerX + 40, y: home.centerY + 40 });
            expect(slot && shape.entryAt?.(slot)).toBe(index);
        }
        expect(shape.slotAt(2, 1, 99)).toBeNull();
    });

    it('grows a seat inside its lot and keeps the heading where it is', () => {
        const shape = createExploreShape(SECTIONS, { column: 0, row: 0 });
        const resting = shape.blockSlots(0, 0);
        const seats = resting.slice(0, -1);
        // 展开不是「画一张更大的卡」：把它和同一块地上最大的那张对调，一块地的卡片数不变。
        // 所以挑一张不是最大的座位，它展开后应该拿到最大的那个矩形。
        const smallest = seats.reduce((best, slot, index) => (AREA(slot) < AREA(seats[best]) ? index : best), 0);
        const grown = shape.grownBlock(0, 0, smallest)!;
        expect(grown).toHaveLength(resting.length);
        expect(AREA(grown[smallest])).toBeGreaterThan(AREA(resting[smallest]));
        // 同一批矩形，只是换了座位：不重叠、不越界、一张不多一张不少。
        expect(rects(grown)).toEqual(rects(resting));
        expect(grown.at(-1)).toEqual(resting.at(-1));
        expect(shape.grownBlock(0, 0, resting.length - 1)).toBeNull();
        // 长大的座位与其余座位都还在这块地里（不伸进街）。
        const lot = { right: LOT_COLS * pitch - BRAVAIS_METRICS.gap, bottom: LOT_ROWS * pitch - BRAVAIS_METRICS.gap };
        for (const slot of grown) {
            expect(slot.x).toBeGreaterThanOrEqual(0);
            expect(slot.y).toBeGreaterThanOrEqual(0);
            expect(slot.x + slot.width).toBeLessThanOrEqual(lot.right);
            expect(slot.y + slot.height).toBeLessThanOrEqual(lot.bottom);
        }
    });

    it('resolves a layer shape: blocks without explore sections, one object per sections and origin', () => {
        expect(resolveLayerShape(undefined, '1,1,0')).toBe(BRAVAIS_BLOCK_SHAPE);
        expect(resolveLayerShape({ kind: 'explore', sections: [], headings: [] }, null)).toBe(BRAVAIS_BLOCK_SHAPE);
        const shape = { kind: 'explore' as const, sections: SECTIONS, headings: [] };
        const first = resolveLayerShape(shape, '4,-1,3');
        expect(first.kind).toBe('explore');
        expect(resolveLayerShape(shape, '4,-1,0')).toBe(first);
        expect(resolveLayerShape(shape, '5,-1,0')).not.toBe(first);
        expect(first.headingAt(first.blockSlots(4, -1).at(-1)!)).toBe(0);
    });

    it('moves a start slot to the block under its centre on the other shape', () => {
        const explore = createExploreShape(SECTIONS, { column: 0, row: 0 });
        const from = BRAVAIS_BLOCK_SHAPE.slotAt(3, 2, 5)!;
        const moved = moveStartSlotKey(from.key, BRAVAIS_BLOCK_SHAPE, explore);
        expect(moved).toBe(`${Math.floor(from.centerX / EXPLORE_BLOCK_SIZE.width)},${Math.floor(from.centerY / EXPLORE_BLOCK_SIZE.height)},0`);
        const back = moveStartSlotKey(moved, explore, BRAVAIS_BLOCK_SHAPE)!;
        const slot = shapeSlotFromKey(BRAVAIS_BLOCK_SHAPE, back)!;
        const start = shapeSlotFromKey(explore, moved)!;
        expect(Math.floor(start.centerX / getBlockSize(BRAVAIS_METRICS).width)).toBe(slot.column);
        expect(moveStartSlotKey('1,1,1', explore, explore)).toBe('1,1,1');
    });

    it('opens the seam in the middle of the street between two lots', () => {
        const explore = createExploreShape(SECTIONS, { column: 0, row: 0 });
        expect(nearestShapeBoundaryX(explore, 2 * EXPLORE_BLOCK_SIZE.width + 100))
            .toBe(2 * EXPLORE_BLOCK_SIZE.width - seamOffsetOf(EXPLORE_BLOCK_SIZE.width));
        expect(nearestShapeBoundaryX(BRAVAIS_BLOCK_SHAPE, 2 * getBlockSize(BRAVAIS_METRICS).width + 100))
            .toBe(2 * getBlockSize(BRAVAIS_METRICS).width - seamOffsetOf(getBlockSize(BRAVAIS_METRICS).width));
    });

    it('re-lays in place only when sections were added after the ones shown, on the same origin', () => {
        const opening = SECTIONS.slice(0, 2);
        const before = createExploreShape(opening, { column: 1, row: 0 });
        const after = createExploreShape(SECTIONS, { column: 1, row: 0 });
        expect(isGrownExploreShape(before, after)).toBe(true);
        expect(isGrownExploreShape(after, before)).toBe(false);
        expect(isGrownExploreShape(before, createExploreShape(SECTIONS, { column: 0, row: 0 }))).toBe(false);
        expect(isGrownExploreShape(createExploreShape([SECTIONS[1], SECTIONS[0]], { column: 1, row: 0 }), after)).toBe(false);
        expect(isGrownExploreShape(BRAVAIS_BLOCK_SHAPE, after)).toBe(false);
        // 原点那一列的前几块地不变：磁贴的挂载身份一样，矩形也一样。
        for (const row of [0, 1]) {
            expect(after.blockKey(1, row)).toBe(before.blockKey(1, row));
            expect(after.blockSlots(1, row)).toEqual(before.blockSlots(1, row));
        }
        expect(BRAVAIS_BLOCK_SHAPE.blockKey(1, 0)).not.toBe(after.blockKey(1, 0));
    });

    it('moves a start key off the previous wall once, and takes a remembered one as it is', () => {
        const explore = { kind: 'explore' as const, sections: SECTIONS, headings: [] };
        // 记忆已经搬到这一层的形状上：照用，不再按旧形状搬一次（以前这一步会把起点搬到别的块）。
        const fromExplore = createExploreShape(SECTIONS, { column: 0, row: 0 });
        const lot = fromExplore.blockSlots(0, 0);
        // 标题占的是最后一个序号，不是座位；地以外的序号干脆没有矩形。
        expect(fromExplore.entryAt!({ column: 0, row: 0, slotIndex: lot.length - 1 })).toBeNull();
        expect(shapeSlotFromKey(fromExplore, '0,0,999')).toBeNull();
        expect(resolveShiftStart({ remembered: '0,0,11' }, fromExplore, undefined)).toEqual({
            key: '0,0,11',
            slot: shapeSlotFromKey(BRAVAIS_BLOCK_SHAPE, '0,0,11'),
        });
        expect(resolveShiftStart({ remembered: '1,0,0' }, BRAVAIS_BLOCK_SHAPE, explore).key).toBe('1,0,0');
        // 旧墙上的 slot：搬到新形状上，翻牌从它在旧墙上的位置开始。
        const moved = resolveShiftStart({ onPrevious: '2,1,3' }, BRAVAIS_BLOCK_SHAPE, explore);
        expect(moved.key).toBe(moveStartSlotKey('2,1,3', BRAVAIS_BLOCK_SHAPE, resolveLayerShape(explore, null)));
        expect(moved.slot).toEqual(shapeSlotFromKey(BRAVAIS_BLOCK_SHAPE, '2,1,3'));
        expect(resolveShiftStart({ onPrevious: null }, BRAVAIS_BLOCK_SHAPE, explore)).toEqual({ key: null, slot: null });
    });

    it('splits a grown re-lay into blocks that remount and kept tiles that flip when their item changed', () => {
        const opening = SECTIONS.slice(0, 2);
        const layerWith = (sections: WallSection[], items: readonly BravaisItem[]): BravaisLayer => ({
            ...exploreLayer(),
            items,
            shape: { kind: 'explore', sections, headings: headings(sections) },
        });
        const items = exploreLayer().items;
        const before = createBravaisDisplay(layerWith(opening, items), '1,0,0');
        const slots = collectShapeSlots(before.shape, {
            left: 0, top: 0, right: EXPLORE_BLOCK_SIZE.width * 3 - 1, bottom: EXPLORE_BLOCK_SIZE.height * 2 - 1,
        });
        const same = createBravaisDisplay(layerWith(SECTIONS, items), '1,0,0');
        const { kept, remounted } = splitGrownSlots(before.shape, same.shape, slots);
        expect(kept.length).toBeGreaterThan(0);
        expect(remounted.length).toBeGreaterThan(0);
        expect(new Set(kept.map(slot => slot.column))).toEqual(new Set([1]));
        expect(kept.every(slot => before.shape.blockKey(slot.column, slot.row) === same.shape.blockKey(slot.column, slot.row))).toBe(true);
        // 条目没变：留在原地的磁贴都不翻。
        expect(diffDisplays(before, same, kept).filter(change => change.from !== change.to)).toEqual([]);
        // 同一序号换了别的条目：只有那一张要翻。
        const target = kept.find(slot => resolveSlotItem(before, slot))!;
        const index = before.shape.entryAt!(target)!;
        const changed = createBravaisDisplay(layerWith(SECTIONS, items.map((entry, at) => (at === index ? item(1000) : entry))), '1,0,0');
        const flips = diffDisplays(before, changed, kept).filter(change => change.from !== change.to);
        expect(flips.length).toBeGreaterThan(0);
        expect(flips.every(change => resolveSlotItem(changed, change.slot)?.key === 'e1000')).toBe(true);
    });

    it('collects the slots of a view by the shape blocks', () => {
        const explore = createExploreShape(SECTIONS, { column: 0, row: 0 });
        const slots = collectShapeSlots(explore, { left: 0, top: 0, right: EXPLORE_BLOCK_SIZE.width * 2 - 1, bottom: EXPLORE_BLOCK_SIZE.height - 1 });
        expect(new Set(slots.map(slot => slot.column))).toEqual(new Set([0, 1]));
        expect(collectShapeSlots(explore, { left: 0, top: 0, right: 5000, bottom: 5000 }, 3)).toHaveLength(3);
    });
});

describe('bravais explore display', () => {
    it('shows entries by seat and headings as heading tiles that are not items', () => {
        const display = createBravaisDisplay(exploreLayer(), '0,0,0');
        expect(display.shape.kind).toBe('explore');
        expect(display.reservedPerBlock).toBe(0);
        const slots = display.shape.blockSlots(0, 0);
        const heading = slots.at(-1)!;
        expect(resolveSlotItem(display, heading)).toBeNull();
        expect(resolveSlotFace(display, heading)).toMatchObject({ kind: 'heading', item: { title: 'A', badge: '01 / 04' } });
        expect(resolveSlotItem(display, slots[0])?.key).toBe(`e${display.shape.entryAt!(slots[0])}`);
        const found = findDisplayItemSlot(display, 'e20', { x: 0, y: 0 });
        expect(found && resolveSlotItem(display, found)?.key).toBe('e20');
    });

    it('moves a start key off a heading or past the lot to the first seat of its block', () => {
        const display = createBravaisDisplay(exploreLayer(), '0,0,2');
        expect(display.startSlotKey).toBe('0,0,2');
        const headingIndex = display.shape.blockSlots(0, 0).length - 1;
        expect(createBravaisDisplay(exploreLayer(), `0,0,${headingIndex}`).startSlotKey).toBe('0,0,0');
        // 地以外的序号（块形状记下的键）也退回同一块的第一张。
        expect(createBravaisDisplay(exploreLayer(), `0,0,${headingIndex + 1}`).startSlotKey).toBe('0,0,0');
    });

});
