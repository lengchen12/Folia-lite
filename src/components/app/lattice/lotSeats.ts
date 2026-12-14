import type { BlockSlot } from '../../wall/blockTemplates';
import { FIELD_SLOTS, HEADING, MAX_SEAT_SLOT_COLS, MAX_SEAT_SLOT_ROWS, SLOT_COLS, SLOT_ROWS } from './lotTables';

// The seats of an explore lot, as the wall draws them.
//
// The slots of a lot are fixed: eight by five, less the heading's three by two, so thirty-four slots
// in two fields (three by three below the heading, five by five to its right). A lot is dealt like
// this: walk the field's slots in a shuffled order, drop a two-by-two, a two-by-one or a one-by-two
// card wherever one still fits, and give every remaining slot to a one-by-one card. The field is
// covered exactly, so a block is never half empty, and which card is big is down to the seed.
//
// Growing a card works the same way from the other end: the card the listener clicks is pinned as a
// two-by-two, its field is dealt again around it (the cards it pushed give way, their leftover slots
// becoming one-by-one cards), and the other field is dealt as usual. The count of cards in a lot
// never changes while the listener looks at it.

export type LotMirrors = number;

type SlotRect = { x: number; y: number; cols: number; rows: number };
export type Seat = { region: number; slot: SlotRect };

/** The shapes a card may take, largest first: two slots a side is the most one may be. */
const SHAPES: readonly { cols: number; rows: number }[] = [
    { cols: 2, rows: 2 },
    { cols: 2, rows: 1 },
    { cols: 1, rows: 2 },
];

/** A number in [0, 1) from a seed: the same seed always deals the same lot. */
const jitter = (seed: number): number => {
    let hash = Math.imul(seed ^ 0x9e3779b9, 0x85ebca6b);
    hash ^= hash >>> 13;
    hash = Math.imul(hash, 0xc2b2ae35);
    hash ^= hash >>> 16;
    return (hash >>> 0) / 0x1_0000_0000;
};

/** How many mirrored deals a lot may be drawn from. Every lot of a page takes a different one. */
export const MIRROR_COUNT = 32;

/** The mirrors a section's lot is drawn with: a bit a field, two more its flip. */
export const mirrorsOf = (sectionKey: string, part: number, salt = ''): LotMirrors => {
    let hash = 0x811c9dc5;
    const text = `${sectionKey}#${part}#${salt}`;
    for (let index = 0; index < text.length; index += 1) {
        hash ^= text.charCodeAt(index);
        hash = Math.imul(hash, 0x01000193);
    }
    hash ^= hash >>> 15;
    hash = Math.imul(hash, 0x2545f491);
    hash ^= hash >>> 13;
    return (hash >>> 0) % MIRROR_COUNT;
};

/** The number in [0, 1) a deal draws: exposed so the strip can shuffle a section's entries too. */
export const dealJitter = jitter;

/**
 * The shapes a lot is dealt with: two or three two-by-two squares, then four to six cards that are
 * two slots by one or one by two, at least one of each kind. Every lot gets a two-by-two, both
 * wide and tall cards, and at least three of the wide-and-tall kind between them; the rest of the
 * slots are singles, so a lot is never left with a hole.
 */
const planShapes = (roll: () => number): { cols: number; rows: number }[] => {
    const plan: { cols: number; rows: number }[] = [];
    const squares = 2 + Math.floor(roll() * 2);
    for (let index = 0; index < squares; index += 1) plan.push(SHAPES[0]);
    const pairs = 4 + Math.floor(roll() * 3);
    const wides = 1 + Math.floor(roll() * (pairs - 1));
    const tails: { cols: number; rows: number }[] = [];
    for (let index = 0; index < wides; index += 1) tails.push({ cols: 2, rows: 1 });
    for (let index = 0; index < pairs - wides; index += 1) tails.push({ cols: 1, rows: 2 });
    for (let index = tails.length - 1; index > 0; index -= 1) {
        const swap = Math.floor(roll() * (index + 1));
        [tails[index], tails[swap]] = [tails[swap], tails[index]];
    }
    plan.push(...tails);
    return plan;
};

/**
 * A lot's two fields covered by cards: the big ones dropped where they fit at a random free anchor,
 * every other slot a one-by-one. Where the big cards stand is down to the seed, never to the order
 * the slots are walked in, and the field is covered exactly, so nothing is left open.
 */
const packLot = (seed: number): Seat[] => {
    const free = FIELD_SLOTS.map(field => new Uint8Array(field.cols * field.rows));
    const seats: Seat[] = [];
    let draws = 0;
    const roll = (): number => jitter(seed + (draws += 1) * 0x2545f491);

    const fits = (region: number, x: number, y: number, cols: number, rows: number): boolean => {
        const field = FIELD_SLOTS[region];
        if (x < field.x || y < field.y || x + cols > field.x + field.cols || y + rows > field.y + field.rows) return false;
        for (let row = 0; row < rows; row += 1) {
            for (let column = 0; column < cols; column += 1) {
                if (free[region][(y - field.y + row) * field.cols + (x - field.x + column)]) return false;
            }
        }
        return true;
    };
    const claim = (region: number, rect: SlotRect): void => {
        const field = FIELD_SLOTS[region];
        for (let row = 0; row < rect.rows; row += 1) {
            for (let column = 0; column < rect.cols; column += 1) {
                free[region][(rect.y - field.y + row) * field.cols + (rect.x - field.x + column)] = 1;
            }
        }
        seats.push({ region, slot: rect });
    };
    const anchorsOf = (region: number, cols: number, rows: number): { region: number; x: number; y: number }[] => {
        const field = FIELD_SLOTS[region];
        const anchors: { region: number; x: number; y: number }[] = [];
        for (let y = field.y; y + rows <= field.y + field.rows; y += 1) {
            for (let x = field.x; x + cols <= field.x + field.cols; x += 1) {
                if (fits(region, x, y, cols, rows)) anchors.push({ region, x, y });
            }
        }
        return anchors;
    };
    const place = (cols: number, rows: number): boolean => {
        const anchors = [...anchorsOf(0, cols, rows), ...anchorsOf(1, cols, rows)];
        if (anchors.length === 0) return false;
        const anchor = anchors[Math.floor(roll() * anchors.length)];
        claim(anchor.region, { x: anchor.x, y: anchor.y, cols, rows });
        return true;
    };

    for (const shape of planShapes(roll)) {
        if (place(shape.cols, shape.rows)) continue;
        // A big card with no room left falls back to a smaller one; the slot still gets a card.
        const smaller = SHAPES.find(other => (
            other.cols <= shape.cols && other.rows <= shape.rows
            && !(other.cols === shape.cols && other.rows === shape.rows)
        ));
        if (smaller) place(smaller.cols, smaller.rows);
    }

    // Every slot the big cards left behind becomes a one-by-one card: the lot is covered exactly.
    FIELD_SLOTS.forEach((field, region) => {
        for (let y = field.y; y < field.y + field.rows; y += 1) {
            for (let x = field.x; x < field.x + field.cols; x += 1) {
                if (free[region][(y - field.y) * field.cols + (x - field.x)]) continue;
                claim(region, { x, y, cols: 1, rows: 1 });
            }
        }
    });
    return seats;
};

/** `slot` mirrored inside its field as the lot's mirrors ask. */
const mirrorSlot = (region: number, slot: SlotRect, mirrors: number): SlotRect => {
    const field = FIELD_SLOTS[region];
    const mirror = (mirrors >> (region * 2)) & 3;
    return {
        x: field.x + (mirror & 1 ? field.cols - (slot.x - field.x) - slot.cols : slot.x - field.x),
        y: field.y + (mirror & 2 ? field.rows - (slot.y - field.y) - slot.rows : slot.y - field.y),
        cols: slot.cols,
        rows: slot.rows,
    };
};

const toUnits = (slot: SlotRect): BlockSlot => ({
    x: slot.x * SLOT_COLS,
    y: slot.y * SLOT_ROWS,
    cols: slot.cols * SLOT_COLS,
    rows: slot.rows * SLOT_ROWS,
});

const area = (rect: SlotRect): number => rect.cols * rect.rows;

// The order of a lot's seats: largest first, then top to bottom, then left to right.
const bySeatOrder = (first: SlotRect, second: SlotRect) => (
    area(second) - area(first) || first.y - second.y || first.x - second.x
);

/** A lot's seats, mirrored and in their order. */
export const seatsOf = (mirrors: LotMirrors): Seat[] => packLot(1 + mirrors * 131)
    .map(({ region, slot }) => ({ region, slot: mirrorSlot(region, slot, mirrors) }))
    .sort((first, second) => bySeatOrder(first.slot, second.slot));

/**
 * The heading and the seats of a lot. The i-th entry of a lot takes the i-th seat, and a lot has as
 * many entries as it has seats; `count` only trims a lot a caller wants shorter.
 */
export const cutLot = (count: number, mirrors: LotMirrors): { heading: BlockSlot; seats: BlockSlot[] } => {
    const seats = seatsOf(mirrors).map(({ slot }) => toUnits(slot));
    return { heading: HEADING, seats: count > 0 && count < seats.length ? seats.slice(0, count) : seats };
};

/**
 * Where the entries of a lot stand while the card on `grownSeat` is the one the eye is on: that card
 * takes two slots a side, its field is dealt again around it, and the cards it pushes make room — a
 * card left with one slot is a single. The lot keeps its card count, so nothing goes missing.
 */
export const cutGrownLot = (count: number, mirrors: LotMirrors, grownSeat: number): BlockSlot[] => {
    const seats = seatsOf(mirrors);
    if (grownSeat < 0 || grownSeat >= seats.length) return seats.map(({ slot }) => toUnits(slot));
    const region = seats[grownSeat].region;
    // The biggest card of the same field comes to the card the listener is on: one swap, so the lot
    // still covers its fields exactly and no card is ever counted twice.
    let biggest = grownSeat;
    for (let index = 0; index < seats.length; index += 1) {
        if (seats[index].region !== region) continue;
        if (area(seats[index].slot) > area(seats[biggest].slot)) biggest = index;
    }
    const slots = seats.map(({ slot }) => slot);
    const held = slots[grownSeat];
    slots[grownSeat] = slots[biggest];
    slots[biggest] = held;
    const units = slots.map(toUnits);
    return count > 0 && count < units.length ? units.slice(0, count) : units;
};

/** Every fault a lot's seats may have: outside the lot, lapped over another, not on the slot grid. */
export const clashesOf = (slots: readonly BlockSlot[]): string[] => {
    const faults: string[] = [];
    const width = SLOT_COLS * FIELD_SLOTS.reduce((most, field) => Math.max(most, field.x + field.cols), 0);
    const height = SLOT_ROWS * FIELD_SLOTS.reduce((most, field) => Math.max(most, field.y + field.rows), 0);
    const cover = new Int8Array(width * height);
    for (const slot of slots) {
        if (slot.x < 0 || slot.y < 0 || slot.x + slot.cols > width || slot.y + slot.rows > height) {
            faults.push(`out of the lot: ${slot.x},${slot.y} ${slot.cols}x${slot.rows}`);
            continue;
        }
        if (slot.cols > MAX_SEAT_SLOT_COLS * SLOT_COLS || slot.rows > MAX_SEAT_SLOT_ROWS * SLOT_ROWS) {
            faults.push(`too big: ${slot.cols}x${slot.rows}`);
        }
        for (let row = 0; row < slot.rows; row += 1) {
            for (let column = 0; column < slot.cols; column += 1) {
                const cell = (slot.y + row) * width + slot.x + column;
                if (cover[cell]) faults.push(`lapped at ${slot.x + column},${slot.y + row}`);
                cover[cell] = 1;
            }
        }
    }
    return faults;
};
