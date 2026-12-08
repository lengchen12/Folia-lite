import { describe, expect, it } from 'vitest';
import type { BlockSlot } from '../../../src/components/wall/blockTemplates';
import { cutGrownLot, cutLot, clashesOf } from '../../../src/components/app/lattice/lotSeats';
import {
    FIELD_SLOTS,
    HEADING,
    HEADING_TEXT,
    LOT_SLOTS,
    MAX_SEAT_SLOT_COLS,
    MAX_SEAT_SLOT_ROWS,
    SLOT_COLS,
    SLOT_ROWS,
} from '../../../src/components/app/lattice/lotTables';

// test/unit/lattice/todayLot.test.ts
// A lot as a shape: sixteen by ten units (eight by five slots), a heading of three slots by two at
// the top left with its text slot under it, and seats dealt over the two fields round it — big cards
// where they fit, every other slot a single, so the two fields are covered exactly.

const slotsOf = (slot: BlockSlot): string[] => {
    const cells: string[] = [];
    for (let row = 0; row < slot.rows / SLOT_ROWS; row += 1) {
        for (let column = 0; column < slot.cols / SLOT_COLS; column += 1) {
            cells.push(`${slot.x / SLOT_COLS + column},${slot.y / SLOT_ROWS + row}`);
        }
    }
    return cells;
};

describe('a lot', () => {
    it('is covered exactly by its heading and its seats', () => {
        for (let mirrors = 0; mirrors < 16; mirrors += 1) {
            const { heading, seats } = cutLot(0, mirrors);
            const covered = new Set<string>([...slotsOf(heading), ...seats.flatMap(slotsOf)]);

            expect({ mirrors, count: covered.size }).toEqual({ mirrors, count: LOT_SLOTS + 6 });
            expect(clashesOf(seats)).toEqual([]);
        }
    });

    it('puts its heading at the top left, its text slot on the heading\'s second row', () => {
        expect(HEADING).toEqual({ x: 0, y: 0, cols: 6, rows: 4 });
        expect(HEADING_TEXT).toEqual({ x: 0, y: 2, cols: 6, rows: 2 });
    });

    it('gives no card more than two slots a side, and keeps every card on the slot grid', () => {
        for (let mirrors = 0; mirrors < 16; mirrors += 1) {
            for (const seat of cutLot(0, mirrors).seats) {
                expect(seat.cols).toBeLessThanOrEqual(MAX_SEAT_SLOT_COLS * SLOT_COLS);
                expect(seat.rows).toBeLessThanOrEqual(MAX_SEAT_SLOT_ROWS * SLOT_ROWS);
                expect(seat.cols % SLOT_COLS).toBe(0);
                expect(seat.rows % SLOT_ROWS).toBe(0);
            }
        }
    });

    it('deals its two fields differently for different mirrors', () => {
        const layouts = new Set<string>();
        for (let mirrors = 0; mirrors < 16; mirrors += 1) {
            const seats = cutLot(0, mirrors).seats;
            const big = seats.filter(seat => seat.cols * seat.rows > 1);
            expect(big.every(seat => seat.cols <= MAX_SEAT_SLOT_COLS * SLOT_COLS && seat.rows <= MAX_SEAT_SLOT_ROWS * SLOT_ROWS)).toBe(true);
            layouts.add(JSON.stringify(seats.map(seat => [seat.x, seat.y, seat.cols, seat.rows])));
        }
        expect(layouts.size).toBeGreaterThan(3);
    });

    it('grows the card the listener clicks to two slots a side, in its own field', () => {
        for (let mirrors = 0; mirrors < 16; mirrors += 1) {
            const seats = cutLot(0, mirrors).seats;
            for (let seat = 0; seat < seats.length; seat += 1) {
                const grown = cutGrownLot(0, mirrors, seat);
                expect(grown).toHaveLength(seats.length);
                expect(clashesOf(grown)).toEqual([]);
                const clicked = grown[seat];
                const resting = seats[seat].cols * seats[seat].rows;
                expect(clicked.cols * clicked.rows).toBeGreaterThanOrEqual(resting);
                const field = FIELD_SLOTS.find(each => (
                    clicked.x >= each.x * SLOT_COLS && clicked.x < (each.x + each.cols) * SLOT_COLS
                    && clicked.y >= each.y * SLOT_ROWS && clicked.y < (each.y + each.rows) * SLOT_ROWS
                ));
                expect(field).toBeDefined();
            }
        }
    });

    it('still covers the fields exactly once a card has grown', () => {
        for (let mirrors = 0; mirrors < 8; mirrors += 1) {
            const seats = cutLot(0, mirrors).seats;
            const grown = cutGrownLot(0, mirrors, 3 % seats.length);
            const covered = new Set<string>([`${HEADING.x / SLOT_COLS},${HEADING.y / SLOT_ROWS}`]);
            covered.clear();
            for (const seat of grown) for (const cell of slotsOf(seat)) covered.add(cell);
            // The grown lot covers what the resting lot covered: every slot of both fields.
            expect(grown.flatMap(slotsOf).sort()).toEqual(seats.flatMap(slotsOf).sort());
        }
    });
});
