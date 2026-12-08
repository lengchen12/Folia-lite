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
    return (hash >>> 0) % 16;
};

/**
 * A field covered by cards: the big ones dropped where they fit, every other slot a one-by-one. A
 * card given as `pinned` is laid first and the rest of the field dealt around it.
 */
const packField = (field: SlotRect, seed: number, pinned?: SlotRect): SlotRect[] => {
    const taken = new Uint8Array(field.cols * field.rows);
    const seats: SlotRect[] = [];
    const fits = (x: number, y: number, cols: number, rows: number): boolean => {
        if (x < field.x || y < field.y || x + cols > field.x + field.cols || y + rows > field.y + field.rows) return false;
        for (let row = 0; row < rows; row += 1) {
            for (let column = 0; column < cols; column += 1) {
                if (taken[(y - field.y + row) * field.cols + (x - field.x + column)]) return false;
            }
        }
        return true;
    };
    const claim = (rect: SlotRect): void => {
        for (let row = 0; row < rect.rows; row += 1) {
            for (let column = 0; column < rect.cols; column += 1) {
                taken[(rect.y - field.y + row) * field.cols + (rect.x - field.x + column)] = 1;
            }
        }
        seats.push(rect);
    };

    if (pinned) {
        if (!fits(pinned.x, pinned.y, pinned.cols, pinned.rows)) return [];
        claim(pinned);
    }

    // The big cards are placed first, each at a free anchor drawn at random, so where they land is
    // down to the seed rather than to the order the slots happen to be walked in. Whatever slots
    // they leave behind become one-by-one cards, so the field is still covered exactly.
    let draws = 0;
    const roll = (): number => jitter(seed + (draws += 1) * 0x2545f491);
    const freeAnchors = (cols: number, rows: number): { x: number; y: number }[] => {
        const anchors: { x: number; y: number }[] = [];
        for (let y = field.y; y + rows <= field.y + field.rows; y += 1) {
            for (let x = field.x; x + cols <= field.x + field.cols; x += 1) {
                if (fits(x, y, cols, rows)) anchors.push({ x, y });
            }
        }
        return anchors;
    };

    // Two blocks go down first, the two-by-two wherever it lands; the rest are drawn at random.
    const wanted = 2 + Math.floor(roll() * 4);
    for (let placed = 0; placed < wanted; placed += 1) {
        const preferred = placed < 2 ? SHAPES[0] : SHAPES[Math.floor(roll() * SHAPES.length)];
        const order = [preferred, ...SHAPES.filter(shape => shape !== preferred)];
        for (const shape of order) {
            const anchors = freeAnchors(shape.cols, shape.rows);
            if (anchors.length === 0) continue;
            const anchor = anchors[Math.floor(roll() * anchors.length)];
            claim({ x: anchor.x, y: anchor.y, cols: shape.cols, rows: shape.rows });
            break;
        }
    }

    for (let y = field.y; y < field.y + field.rows; y += 1) {
        for (let x = field.x; x < field.x + field.cols; x += 1) {
            if (taken[(y - field.y) * field.cols + (x - field.x)]) continue;
            claim({ x, y, cols: 1, rows: 1 });
        }
    }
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
export const seatsOf = (mirrors: LotMirrors): Seat[] => FIELD_SLOTS
    .flatMap((field, region) => packField(field, 1 + mirrors * 131 + region * 977)
        .map(slot => ({ region, slot: mirrorSlot(region, slot, mirrors) })))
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
