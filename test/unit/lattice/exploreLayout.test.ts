import { describe, expect, it } from 'vitest';
import type { BlockSlot } from '../../../src/components/wall/blockTemplates';
import {
    buildStrip,
    createExploreLayout,
    lotIndexAt,
} from '../../../src/components/app/lattice/exploreLayout';
import type { WallSection } from '../../../src/components/app/lattice/wallLayout';
import type { WallEntryKind } from '../../../src/components/app/lattice/latticeModel';
import { cutGrownLot, cutLot, mirrorsOf, MIRROR_COUNT } from '../../../src/components/app/lattice/lotSeats';
import { LOT_CAPACITY, LOT_COLS, LOT_ROWS } from '../../../src/components/app/lattice/lotTables';

// test/unit/lattice/exploreLayout.test.ts
// The explore wall's layout, without the browser: that every lot is covered exactly, as it
// stands and with each of its tiles grown; that a strip holds every entry once; which lot stands
// at which place of the plane; that a section added at the end moves nothing before it; and that
// the copy of a tile the wall goes to is the nearest one.

const metrics = { cellSize: 128, gap: 8 };
const PITCH = 136;
const LOT_PITCH_X = LOT_COLS * PITCH + 64;
const LOT_PITCH_Y = LOT_ROWS * PITCH + 64;
const MIRRORS = Array.from({ length: MIRROR_COUNT }, (_, mirrors) => mirrors);
const COUNTS = Array.from({ length: LOT_CAPACITY }, (_, index) => index + 1);

// What is wrong with these slots taken alone: reaching outside the lot, or lapping over each other.
const clashesOf = (slots: BlockSlot[]): string[] => {
    const faults: string[] = [];
    const cover = new Int8Array(LOT_COLS * LOT_ROWS);
    for (const slot of slots) {
        if (slot.x < 0 || slot.y < 0 || slot.x + slot.cols > LOT_COLS || slot.y + slot.rows > LOT_ROWS) {
            faults.push(`outside: ${JSON.stringify(slot)}`);
            continue;
        }
        for (let y = slot.y; y < slot.y + slot.rows; y += 1) {
            for (let x = slot.x; x < slot.x + slot.cols; x += 1) cover[y * LOT_COLS + x] += 1;
        }
    }
    cover.forEach((times, cell) => {
        if (times > 1) faults.push(`${times} times: (${cell % LOT_COLS}, ${Math.floor(cell / LOT_COLS)})`);
    });
    return faults;
};
const cellsOf = (slot: BlockSlot) => slot.cols * slot.rows;

let nextIndex = 0;
// A section of `count` entries of these kinds, taken in turn; its entries follow those of the sections made before it.
const section = (key: string, count: number, kinds: WallEntryKind[] = ['song']): WallSection => ({
    key,
    heading: `Heading ${key}`,
    entries: Array.from({ length: count }, (_, position) => ({ index: nextIndex++, kind: kinds[position % kinds.length] })),
});
const page = (...counts: number[]): WallSection[] => {
    nextIndex = 0;
    return counts.map((count, index) => section(`s${index}`, count));
};
// The bounds of the lot at a place, and what the layout draws there.
const lotBounds = (column: number, row: number) => ({
    left: column * LOT_PITCH_X,
    right: column * LOT_PITCH_X + LOT_COLS * PITCH - metrics.gap,
    top: row * LOT_PITCH_Y,
    bottom: row * LOT_PITCH_Y + LOT_ROWS * PITCH - metrics.gap,
});

describe('a lot', () => {
    it('is covered exactly by its heading and its seats when every slot has a seat', () => {
        for (const mirrors of MIRRORS) {
            const { heading, seats } = cutLot(LOT_CAPACITY, mirrors);
            expect(seats).toHaveLength(LOT_CAPACITY);
            // A full lot holds fewer posters than it has slots: the room is what the clicked
            // poster grows into, so the tail of a field may stay empty (see cutGrownLot).
            expect(clashesOf([heading, ...seats])).toEqual([]);
        }
    });

    it('never leaves a seat outside the lot or over another one, for every number of entries', () => {
        for (const count of COUNTS) {
            for (const mirrors of MIRRORS) {
                const { heading, seats } = cutLot(count, mirrors);
                expect(seats).toHaveLength(count);
                expect(clashesOf([heading, ...seats])).toEqual([]);
                // One, two or four slots a poster — never a row of three.
                for (const seat of seats) expect(cellsOf(seat), JSON.stringify(seat)).toBeLessThanOrEqual(16);
            }
        }
    });

    it('keeps its tiles apart while one of them is grown, and inside the lot', () => {
        for (const count of [2, 3, 5, 8, 13, 20, LOT_CAPACITY]) {
            for (const mirrors of MIRRORS) {
                const { heading } = cutLot(count, mirrors);
                for (let seat = 0; seat < count; seat += 1) {
                    const grown = cutGrownLot(0, mirrors, seat);
                    expect(grown).toHaveLength(cutLot(0, mirrors).seats.length);
                    expect(clashesOf([heading, ...grown])).toEqual([]);
                }
            }
        }
    });

    it('of one entry fills the block with that entry', () => {
        const { seats } = cutLot(0, 0);

        expect(clashesOf(seats)).toEqual([]);
        // The seats come largest first, so the biggest poster is the one the entry takes.
        expect(seats[0].cols * seats[0].rows).toBe(Math.max(...seats.map(seat => seat.cols * seat.rows)));
        // It is already the largest, so growing it moves nothing.
        expect(cutGrownLot(0, 0, 0)).toEqual(seats);
    });

    it('gives the grown tile the largest seat of its own field, never a smaller one', () => {
        for (const count of COUNTS.filter(entries => entries >= 2)) {
            for (const mirrors of MIRRORS) {
                const { seats } = cutLot(count, mirrors);
                for (let seat = 0; seat < count; seat += 1) {
                    const grown = cutGrownLot(0, mirrors, seat);
                    const [before, after] = [seats[seat], grown[seat]];
                    expect(after.cols % 2).toBe(0);
                    expect(after.rows % 2).toBe(0);
                    expect(after.cols * after.rows).toBeGreaterThanOrEqual(before.cols * before.rows);
                    expect(after.cols * after.rows).toBeLessThanOrEqual(16);
                }
            }
        }
        // The rule is pure: asked again, the same seats.
        expect(cutGrownLot(13, 5, 4)).toEqual(cutGrownLot(13, 5, 4));
    });

    it('has its seats largest first, then top to bottom, then left to right', () => {
        for (const count of COUNTS) {
            for (const mirrors of MIRRORS) {
                const { seats } = cutLot(count, mirrors);
                for (let index = 1; index < seats.length; index += 1) {
                    const [before, seat] = [seats[index - 1], seats[index]];
                    const order = cellsOf(before) - cellsOf(seat) || seat.y - before.y || seat.x - before.x;
                    expect(order).toBeGreaterThan(0);
                }
            }
        }
    });

    it('is mirrored by its section and its number in the section, the same every time', () => {
        expect(mirrorsOf('new-releases', 0)).toBe(mirrorsOf('new-releases', 0));
        const seen = new Set(Array.from({ length: 64 }, (_, index) => mirrorsOf(`section-${index}`, index % 3)));
        expect(seen.size).toBeGreaterThan(8);
        for (const mirrors of seen) expect(mirrors >= 0 && mirrors < MIRROR_COUNT).toBe(true);
    });
});

describe('the strip', () => {
    it('deals the head of every section, and only that', () => {
        const sections = page(1, 2, 3, 7, 13, 14, 27, 40);
        const lots = buildStrip(sections);

        expect(lots).toHaveLength(sections.length);
        lots.forEach((lot, index) => {
            const allowed = new Set(sections[index].entries.map(entry => entry.index));
            // Nothing of another section leaks in, the block is filled to its last seat, and a
            // short section repeats its own songs rather than leaving a hole.
            expect(lot.tiles.every(tile => allowed.has(tile))).toBe(true);
            expect(new Set(lot.tiles).size)
                .toBe(Math.min(allowed.size, lot.seats.length));
            expect(lot.tiles.length).toBe(lot.seats.length);
        });
    });

    it('gives every section one lot, dealt from its head, and fills that lot', () => {
        const lots = buildStrip(page(14, 27, 40, 13));

        expect(lots.map(lot => lot.section)).toEqual([0, 1, 2, 3]);
        expect(lots.every(lot => lot.parts === 1)).toBe(true);
        // A block holds as many entries as it has seats: the head of a long section, all of a short.
        expect(lots.every(lot => lot.tiles.length === lot.seats.length)).toBe(true);
        expect(lots.every(lot => lot.tiles.every(tile => tile >= 0))).toBe(true);
        expect(Math.min(...lots[0].tiles)).toBe(0);
        expect(Math.max(...lots[0].tiles)).toBeLessThan(14);
    });

    it('always gets a two-by-two, a wide and a tall card, and never a hole', () => {
        for (const mirrors of MIRRORS) {
            const { heading, seats } = cutLot(0, mirrors);
            const count = (cols: number, rows: number) => seats.filter(seat => seat.cols === cols * 2 && seat.rows === rows * 2).length;
            expect(count(2, 2)).toBeGreaterThanOrEqual(1);
            expect(count(2, 1)).toBeGreaterThanOrEqual(1);
            expect(count(1, 2)).toBeGreaterThanOrEqual(1);
            expect(count(2, 1) + count(1, 2)).toBeGreaterThanOrEqual(3);
            // Every slot of the lot is taken: no gap, no overlap, the heading included.
            expect(seats.reduce((slots, seat) => slots + (seat.cols / 2) * (seat.rows / 2), 0)).toBe(34);
            expect(clashesOf([heading, ...seats])).toEqual([]);
        }
    });

    it('does not put the big cards in the same places every deal', () => {
        const bigSeats = new Set(MIRRORS.map(mirrors => JSON.stringify(
            cutLot(0, mirrors).seats
                .filter(seat => seat.cols > 2 || seat.rows > 2)
                .map(seat => [seat.x, seat.y, seat.cols, seat.rows]),
        )));
        expect(bigSeats.size).toBeGreaterThan(4);
    });

    it('deals a section\'s entries over its seats, neighbours never alike', () => {
        nextIndex = 0;
        const [lot] = buildStrip([section('mixed', 6, ['song', 'artist', 'mix', 'album', 'playlist', 'album'])]);

        // Every entry of the section is on the lot once, the block is full, and two seats side by
        // side never show the same entry.
        expect(new Set(lot.tiles)).toEqual(new Set([0, 1, 2, 3, 4, 5]));
        expect(lot.tiles).toHaveLength(lot.seats.length);
        for (let seat = 1; seat < lot.tiles.length; seat += 1) {
            expect(lot.tiles[seat]).not.toBe(lot.tiles[seat - 1]);
        }
        expect(cellsOf(lot.seats[0])).toBe(Math.max(...lot.seats.map(cellsOf)));
    });
    it('gives each section of the wall a lot of its own', () => {
        const lots = buildStrip(page(6, 6, 6, 6, 6));

        expect(lots.map(lot => lot.section)).toEqual([0, 1, 2, 3, 4]);
        expect(new Set(lots.map(lot => lot.mirrors)).size).toBe(lots.length);
        expect(new Set(lots.map(lot => JSON.stringify(lot.seats))).size).toBe(lots.length);
    });
    it('leaves out a section without entries', () => {
        nextIndex = 0;
        const sections = [section('a', 3), section('none', 0), section('b', 4)];
        const layout = createExploreLayout(sections, metrics);

        expect(layout.sections.map(entry => entry.key)).toEqual(['a', 'b']);
        expect(layout.sectionAt({ x: 10, y: LOT_PITCH_Y + 10 })).toBe(1);
    });
});

describe('the plane', () => {
    it('holds at the place (column, row) the lot the rule says', () => {
        for (const lotCount of [1, 2, 5, 9]) {
            const sections = page(...Array.from({ length: lotCount }, (_, index) => 3 + index));
            const strip = buildStrip(sections);
            const layout = createExploreLayout(sections, metrics);
            const stride = lotCount >= 7 ? 3 : lotCount >= 4 ? 2 : 1;

            expect(strip).toHaveLength(lotCount);
            for (let column = -4; column <= 4; column += 1) {
                for (let row = -11; row <= 11; row += 1) {
                    const expected = (((row + column * stride) % lotCount) + lotCount) % lotCount;
                    expect(lotIndexAt(column, row, lotCount)).toBe(expected);

                    const { posters, headings } = layout.near(lotBounds(column, row), 0);
                    expect(posters.map(poster => poster.queueIndex)).toEqual(strip[expected].tiles);
                    expect(headings).toHaveLength(1);
                    expect(headings[0].section).toBe(strip[expected].section);
                    expect(layout.sectionAt({ x: column * LOT_PITCH_X + 300, y: row * LOT_PITCH_Y + 300 })).toBe(strip[expected].section);
                }
            }
        }
    });

    it('draws a lot the same wherever it stands', () => {
        const sections = page(5, 8, 13, 4, 6);
        const layout = createExploreLayout(sections, metrics);
        const drawn = (column: number, row: number) => layout.near(lotBounds(column, row), 2)
            .posters
            .map(poster => poster.queueIndex)
            .sort((first, second) => first - second);

        // The place (1, 0) and the place (0, 2) both hold lot 2 of five.
        expect(drawn(1, 0)).toEqual(drawn(0, 2));
    });

    it('keeps a street between neighbouring lots and the usual gap inside one', () => {
        const layout = createExploreLayout(page(13, 13, 13, 13), metrics);
        const { posters, headings } = layout.near({ left: 0, right: 2 * LOT_PITCH_X, top: 0, bottom: 2 * LOT_PITCH_Y }, 0);
        const tiles = [...headings, ...posters];

        for (let first = 0; first < tiles.length; first += 1) {
            for (let second = first + 1; second < tiles.length; second += 1) {
                const [a, b] = [tiles[first], tiles[second]];
                const apart = Math.max(a.x - (b.x + b.width), b.x - (a.x + a.width), a.y - (b.y + b.height), b.y - (a.y + a.height));
                expect(apart).toBeGreaterThanOrEqual(metrics.gap);
            }
        }
        // The lot at (0, 0) ends 72 px before the one at (1, 0) begins: the gap and half a unit.
        const right = Math.max(...layout.near(lotBounds(0, 0), 0).posters.map(poster => poster.x + poster.width));
        expect(LOT_PITCH_X - right).toBe(metrics.gap + metrics.cellSize / 2);
    });

    it('changes nothing of the lots before a section added at the end, in the first run of column 0', () => {
        const before = page(5, 14, 3, 9, 13, 7);
        const after = [...before, section('late', 11)];
        const [was, is] = [createExploreLayout(before, metrics), createExploreLayout(after, metrics)];
        const entriesOf = (layout: typeof was, row: number) => layout.near(lotBounds(0, row), 2)
            .posters
            .map(poster => poster.queueIndex)
            .sort((first, second) => first - second);

        expect(buildStrip(before)).toHaveLength(6);
        for (let row = 0; row < 6; row += 1) expect(entriesOf(is, row)).toEqual(entriesOf(was, row));

        // One more section moves the lots on the plane, so the same column now stands elsewhere.
        const fewer = page(5, 3, 9, 13, 7);
        const more = [...fewer, section('late', 2)];
        expect(buildStrip(fewer)).toHaveLength(5);
        expect(buildStrip(more)).toHaveLength(6);
    });

    it('draws no more than the cap, however wide the bounds', () => {
        const layout = createExploreLayout(page(13, 13, 13), metrics);
        const { posters, headings } = layout.near({ left: -40_000, right: 40_000, top: -40_000, bottom: 40_000 }, 500);

        expect(posters.length + headings.length).toBe(400);
        expect(new Set([...posters, ...headings].map(tile => tile.instanceId)).size).toBe(400);
    });

    it('has nothing to draw, and nowhere to go, without entries', () => {
        const layout = createExploreLayout([], metrics);

        expect(layout.near({ left: 0, right: 3000, top: 0, bottom: 2000 }, 500)).toEqual({ posters: [], headings: [] });
        expect(layout.nearest(0, { x: 0, y: 0 })).toBeNull();
        expect(layout.sectionAt({ x: 10, y: 10 })).toBeNull();
        expect(layout.sectionStart(0, { x: 0, y: 0 })).toBeNull();
    });
});

describe('the nearest copy', () => {
    it('of a tile is a copy of that tile, standing in a lot', () => {
        for (const counts of [[4], [3, 5], [5, 14, 3, 9], [5, 14, 3, 9, 13, 7, 2, 40]]) {
            const sections = page(...counts);
            const strip = buildStrip(sections);
            const layout = createExploreLayout(sections, metrics);
            const present = strip.flatMap(lot => lot.tiles);

            for (const point of [{ x: 0, y: 0 }, { x: 31_000, y: -18_500 }, { x: -7_777, y: 64_321 }]) {
                for (const queueIndex of [present[0], present[Math.floor(present.length / 2)]]) {
                    const near = layout.nearest(queueIndex, point)!;
                    expect(near.queueIndex).toBe(queueIndex);
                    const column = Math.round(point.x / LOT_PITCH_X);
                    const row = Math.round(point.y / LOT_PITCH_Y);
                    expect(lotIndexAt(column, row, strip.length)).toBeGreaterThanOrEqual(0);
                }
            }
        }
    });

    it('of a section start is the nearest of all its copies, and is where its heading stands', () => {
        const sections = page(5, 14, 3, 9, 13, 7);
        const strip = buildStrip(sections);
        const layout = createExploreLayout(sections, metrics);

        for (const point of [{ x: 0, y: 0 }, { x: -9_000, y: 4_000 }, { x: 50_500, y: 70_300 }]) {
            sections.forEach((_, index) => {
                const start = layout.sectionStart(index, point)!;
                const firstLot = strip.findIndex(lot => lot.section === index);
                const [column, row] = [start.x / LOT_PITCH_X, start.y / LOT_PITCH_Y];

                expect(lotIndexAt(column, row, strip.length)).toBe(firstLot);
                const [heading] = layout.near(lotBounds(column, row), 0).headings;
                expect({ x: heading.x, y: heading.y, part: heading.part }).toEqual({ x: start.x, y: start.y, part: 0 });
                const distance = (start.x - point.x) ** 2 + (start.y - point.y) ** 2;
                for (let otherColumn = column - 12; otherColumn <= column + 12; otherColumn += 1) {
                    for (let otherRow = row - 9; otherRow <= row + 9; otherRow += 1) {
                        if (lotIndexAt(otherColumn, otherRow, strip.length) !== firstLot) continue;
                        expect(distance).toBeLessThanOrEqual((otherColumn * LOT_PITCH_X - point.x) ** 2 + (otherRow * LOT_PITCH_Y - point.y) ** 2);
                    }
                }
            });
        }
        expect(layout.sectionStart(sections.length, { x: 0, y: 0 })).toBeNull();
    });
});

describe('a grown tile on the wall', () => {
    const sections = page(5, 13, 2, 8);
    const layout = createExploreLayout(sections, metrics);

    it('moves the tiles of its own lot and names no other', () => {
        const lot = layout.near(lotBounds(2, -3), 0);
        for (const active of lot.posters) {
            const grown = layout.grown(active);

            expect([...grown.keys()].sort()).toEqual(lot.posters.map(poster => poster.instanceId).sort());
            const bounds = lotBounds(2, -3);
            const rects = [...grown.values(), lot.headings[0]];
            for (const rect of rects) {
                expect(rect.x).toBeGreaterThanOrEqual(bounds.left);
                expect(rect.y).toBeGreaterThanOrEqual(bounds.top);
                expect(rect.x + rect.width).toBeLessThanOrEqual(bounds.right);
                expect(rect.y + rect.height).toBeLessThanOrEqual(bounds.bottom);
            }
            for (let first = 0; first < rects.length; first += 1) {
                for (let second = first + 1; second < rects.length; second += 1) {
                    const [a, b] = [rects[first], rects[second]];
                    expect(a.x < b.x + b.width && b.x < a.x + a.width && a.y < b.y + b.height && b.y < a.y + a.height).toBe(false);
                }
            }
            // Every grown tile is a whole number of slots, the heading included.
            for (const rect of [...grown.values(), lot.headings[0]]) {
                expect((rect.width + metrics.gap) / PITCH % 2).toBe(0);
                expect((rect.height + metrics.gap) / PITCH % 2).toBe(0);
            }
        }
    });

    it('offers the posters of its lot and of the lots around it for a step, and no heading', () => {
        const [from] = layout.near(lotBounds(0, 0), 0).posters;
        const candidates = layout.stepCandidates(from);
        const expected: string[] = [];
        for (let row = -1; row <= 1; row += 1) {
            for (let column = -1; column <= 1; column += 1) expected.push(...layout.near(lotBounds(column, row), 0).posters.map(poster => poster.instanceId));
        }

        expect(candidates.map(candidate => candidate.instanceId).sort()).toEqual(expected.sort());
        expect(candidates.some(candidate => candidate.instanceId.startsWith('heading'))).toBe(false);
    });
});
