import { createRequire } from 'node:module';
import { describe, expect, it, vi } from 'vitest';

// Verify native cursor geometry and renderer requests independently of an Electron window.
const require = createRequire(import.meta.url);
const { isCursorInsideUnlockHotspot, createUnlockHoverRequests } = require('../../../electron/mainWindowClickThrough.cjs');

describe('main window click-through unlock', () => {
    it('reflects the inset hotspot for left controls in scaled and moved viewports', () => {
        const options = { bounds: { x: 100, y: 50, width: 1200 }, hotspot: { width: 172, height: 40, rightInset: 176, topInset: 4 }, viewportWidth: 930, side: 'left' };
        expect(isCursorInsideUnlockHotspot({ ...options, cursor: { x: 340, y: 70 } })).toBe(true);
        expect(isCursorInsideUnlockHotspot({ ...options, cursor: { x: 1200, y: 70 } })).toBe(false);
        expect(isCursorInsideUnlockHotspot({ ...options, scale: 1.5, viewportOrigin: 370, viewportWidth: 600, cursor: { x: 730, y: 80 } })).toBe(true);
        const requests = createUnlockHoverRequests({ setHover: vi.fn() });
        expect(requests.getSide()).toBe('right');
        requests.handle(false, 930, undefined, options.bounds, 1, 'left');
        expect(requests.getSide()).toBe('left');
    });

    it('uses the page width when DevTools narrows the window', () => {
        const options = {
            bounds: { x: 100, y: 50, width: 1200 },
            hotspot: { width: 172, height: 40, rightInset: 176, topInset: 4 },
            viewportWidth: 930,
            scale: 1,
        };
        expect(isCursorInsideUnlockHotspot({ ...options, cursor: { x: 810, y: 70 } })).toBe(true);
        expect(isCursorInsideUnlockHotspot({ ...options, cursor: { x: 1080, y: 70 } })).toBe(false);
        expect(isCursorInsideUnlockHotspot({ ...options, viewportWidth: 1200, cursor: { x: 1080, y: 70 } })).toBe(true);
        expect(isCursorInsideUnlockHotspot({ ...options, viewportWidth: 600, scale: 1.5, cursor: { x: 670, y: 80 } })).toBe(true);
        // A left-docked inspector shifts the page origin while its right edge stays fixed.
        expect(isCursorInsideUnlockHotspot({ ...options, viewportOrigin: 370, cursor: { x: 1080, y: 70 } })).toBe(true);
    });

    it('forwards renderer hover state and ignores unknown sides', () => {
        const setHover = vi.fn(() => false);
        const requests = createUnlockHoverRequests({ setHover });
        expect(requests.handle(false, 930)).toBe(false);
        expect(setHover).toHaveBeenCalledWith(false);
        setHover.mockReturnValue(true);
        expect(requests.handle(true, 930, undefined, undefined, 1, 'left')).toBe(true);
        expect(requests.getSide()).toBe('left');
        requests.handle(true, 930, undefined, undefined, 1, 'bogus');
        expect(requests.getSide()).toBe('left');
        expect(setHover).toHaveBeenLastCalledWith(true);
    });
});
