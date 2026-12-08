import type { BlockSlot } from '../../wall/blockTemplates';

// src/components/app/lattice/lotTables.ts
// The explore wall's lot, as data: 16 columns by 10 rows of units, which is 8 columns by 5 rows
// of slots. A slot is 2 by 2 units — a poster is one, two or four slots, never more — so every
// seat's edges fall on slot edges, and a lot is a whole number of slots.
//
//   heading (2 rows by 3 slots)  |  the right side (5 by 5 slots)
//   -----------------------------|
//   below the heading (3 by 3)   |
//
// The heading carries the section's name and, at its bottom right, two slots by two (four units by
// four): the day's review on 今日推荐 and a note on how the playlist is drawn on every other one.
// Which entry takes which seat: lotSeats.ts. Where a lot stands: exploreLayout.ts.

export const LOT_COLS = 16;
export const LOT_ROWS = 10;
/** The lot in slots: what the seats are cut on. */
export const LOT_SLOT_COLS = LOT_COLS / 2;
export const LOT_SLOT_ROWS = LOT_ROWS / 2;
export const SLOT_COLS = 2;
export const SLOT_ROWS = 2;

/**
 * The entries one lot carries: the lot's thirty-four slots shared out at a bit under three slots a
 * poster, which is what keeps the wall's cards big. Packing a lot tighter than this leaves the
 * packer no room for the two-by-two seats and the wall turns into a grid of small cards — that is
 * what a capacity near the slot count looks like. A section longer than this is dealt over more
 * lots; a shorter one repeats itself up to it (useDiscoverWall.fillSongs).
 */
// Every slot of a block: the two fields around the heading (three by three and five by five).
export const LOT_SLOTS = 34;
export const LOT_CAPACITY = 12;

/** A poster's largest shape, in slots: two by two. */
export const MAX_SEAT_SLOT_COLS = 2;
export const MAX_SEAT_SLOT_ROWS = 2;

/** The heading: two rows of three slots, from the lot's top left. */
export const HEADING: BlockSlot = { x: 0, y: 0, cols: 3 * SLOT_COLS, rows: 2 * SLOT_ROWS };

/**
 * The text slot: the heading's second row of slots, its last two — four units by four, at the
 * heading's bottom right. The text sits on the card's bottom edge.
 */
export const HEADING_TEXT: BlockSlot = {
    x: 0,
    y: SLOT_ROWS,
    cols: HEADING.cols,
    rows: HEADING.rows - SLOT_ROWS,
};

/** The two fields the posters stand on, in slots: below the heading, and the whole right side. */
export const BELOW_HEADING: BlockSlot = { x: 0, y: 2, cols: 3, rows: 3 };
export const RIGHT_SIDE: BlockSlot = { x: 3, y: 0, cols: 5, rows: 5 };

/** The fields, in the order their seats are cut in. */
export const FIELD_SLOTS: readonly BlockSlot[] = [BELOW_HEADING, RIGHT_SIDE];
