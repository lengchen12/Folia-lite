// @vitest-environment jsdom
import { describe, expect, it } from 'vitest';
import { cardPositionBounds, clampCardPoint, normalizeNowPlayingCardPosition, relativeCardPosition, resolveCardPoint } from '../../../src/utils/nowPlayingCardPosition';

// Positions remain usable after window changes: the stored value is a fraction of the drag range,
// so a smaller window or a wider card still puts the card where the user left it.
const viewport = { width: 1200, height: 800, cardWidth: 300, cardHeight: 64 };
describe('now playing card positions', () => {
    it('preserves the original left margin and bottom-bar alignment by default', () => {
        expect(resolveCardPoint(null, viewport, 32)).toEqual({ x: 24, y: 704 });
        expect(resolveCardPoint(null, viewport, 120)).toEqual({ x: 24, y: 616 });
    });
    it('clamps dragged cards inside all four viewport edges', () => {
        expect(clampCardPoint({ x: -1000, y: -1000 }, viewport)).toEqual({ x: 24, y: 24 });
        expect(clampCardPoint({ x: 5000, y: 5000 }, viewport)).toEqual({ x: 876, y: 712 });
    });
    it('preserves relative placement when resized and when the card changes width', () => {
        const saved = relativeCardPosition({ x: 876, y: 712 }, viewport);
        expect(saved).toEqual({ x: 1, y: 1 });
        expect(resolveCardPoint(saved, { width: 400, height: 500, cardWidth: 350, cardHeight: 80 }, 32))
            .toEqual({ x: 26, y: 396 });
    });
    it('keeps a single valid placement when the window has no remaining drag range', () => {
        const tiny = { width: 250, height: 64, cardWidth: 240, cardHeight: 64 };
        expect(cardPositionBounds(tiny)).toEqual({ left: 5, top: 0, right: 5, bottom: 0 });
        expect(relativeCardPosition({ x: 100, y: 100 }, tiny)).toEqual({ x: 0, y: 0 });
    });
    it.each([null, undefined, {}, { x: NaN, y: 1 }, { x: 1, y: Infinity }, { x: '1', y: 0 }])('rejects corrupt stored position %j', value => {
        expect(normalizeNowPlayingCardPosition(value)).toBeNull();
    });
});
