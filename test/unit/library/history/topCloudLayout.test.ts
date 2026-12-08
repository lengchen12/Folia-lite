import { describe, expect, it } from 'vitest';
import { layoutCloud } from '@/library/suites/bravais/history/TopCloudCard';
import type { HistoryCloudEntry } from '@/services/history/historyCloud';

const entry = (id: string, label: string, plays: number): HistoryCloudEntry => ({ id, label, plays });

const many: readonly HistoryCloudEntry[] = [
    entry('a', '刀剑如梦', 40),
    entry('b', '阿刁', 33),
    entry('c', '葡萄成熟时', 29),
    entry('d', '南方姑娘', 26),
    entry('e', '神话情话', 22),
    entry('f', '听海', 18),
    entry('g', '黑色毛衣', 15),
    entry('h', '成都', 12),
    entry('i', '理想', 9),
    entry('j', '稻香', 6),
];

const CANVAS_WIDTH = 1000;
const CANVAS_HEIGHT = 420;

describe('layoutCloud', () => {
    it('places every entry inside the canvas', () => {
        const placed = layoutCloud(many);
        expect(placed).toHaveLength(many.length);
        for (const word of placed) {
            expect(word.left).toBeGreaterThan(0);
            expect(word.left).toBeLessThan(100);
            expect(word.top).toBeGreaterThan(0);
            expect(word.top).toBeLessThan(100);
        }
    });

    it('keeps the words from overlapping each other', () => {
        const placed = layoutCloud(many).map(word => ({
            x: (word.left / 100) * CANVAS_WIDTH,
            y: (word.top / 100) * CANVAS_HEIGHT,
            width: word.width,
            height: word.size * 1.16,
        }));
        for (let i = 0; i < placed.length; i += 1) {
            for (let j = i + 1; j < placed.length; j += 1) {
                const a = placed[i];
                const b = placed[j];
                const apartX = Math.abs(a.x - b.x) >= (a.width + b.width) / 2;
                const apartY = Math.abs(a.y - b.y) >= (a.height + b.height) / 2;
                expect(apartX || apartY).toBe(true);
            }
        }
    });

    it('makes the first word clearly bigger than the last one', () => {
        const placed = layoutCloud(many);
        const first = placed[0];
        const last = placed[placed.length - 1];
        expect(first.top1).toBe(true);
        expect(placed.filter(word => word.top1)).toHaveLength(1);
        expect(first.size).toBeGreaterThan(last.size * 1.5);
    });

    it('shrinks the type instead of letting long titles collide', () => {
        const long: readonly HistoryCloudEntry[] = many.map(item => (
            { ...item, label: `${item.label}${item.label}${item.label}` }
        ));
        const placed = layoutCloud(long);
        const single = layoutCloud([long[0]]);
        expect(placed).toHaveLength(long.length);
        expect(placed[0].size).toBeLessThan(single[0].size * 0.9);
    });

    it('has nothing to place for an empty list', () => {
        expect(layoutCloud([])).toEqual([]);
    });
});
