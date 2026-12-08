// @vitest-environment jsdom
import React, { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { RatingHeart } from '../../../src/components/ui/RatingHeart';

// test/unit/components/ratingHeart.test.ts
// The mark has to be readable at 17 px and has to say which number it is carrying; both of those
// are DOM facts, so they are asserted here rather than eyeballed. Written with createElement so the
// file stays .ts like the rest of test/unit.

describe('RatingHeart', () => {
    let container: HTMLDivElement;
    let root: Root;

    beforeEach(() => {
        container = document.createElement('div');
        document.body.appendChild(container);
        root = createRoot(container);
    });

    afterEach(() => {
        act(() => root.unmount());
        container.remove();
    });

    const render = (element: React.ReactElement): void => {
        act(() => root.render(element));
    };

    it('draws an open heart with no number when the song is unrated', () => {
        render(React.createElement(RatingHeart, { rating: null }));
        const svg = container.querySelector('svg');
        expect(svg).not.toBeNull();
        expect(svg?.getAttribute('data-rating')).toBe('none');
        expect(svg?.querySelector('text')).toBeNull();
        expect(svg?.getAttribute('fill')).toBe('none');
        expect(svg?.getAttribute('stroke')).toBe('currentColor');
    });

    it('carves the count out of a filled heart', () => {
        render(React.createElement(RatingHeart, { rating: 3 }));
        const svg = container.querySelector('svg');
        expect(svg?.getAttribute('data-rating')).toBe('3');
        expect(svg?.getAttribute('data-rating-digit')).toBe('3');
        // The digit lives inside a mask: white heart keeps the fill, black text punches the hole.
        const mask = svg?.querySelector('mask');
        expect(mask).not.toBeNull();
        expect(mask?.querySelector('path')?.getAttribute('fill')).toBe('#fff');
        expect(mask?.querySelector('text')?.textContent).toBe('3');
        expect(mask?.querySelector('text')?.getAttribute('fill')).toBe('#000');
        // The visible body is the masked rect, so the heart paints in the button's own colour.
        const body = svg?.querySelector('rect');
        expect(body?.getAttribute('fill')).toBe('currentColor');
        expect(body?.getAttribute('mask')).toContain(mask?.getAttribute('id') as string);
    });

    it('gives every instance its own mask id', () => {
        render(
            React.createElement(
                'div',
                null,
                React.createElement(RatingHeart, { rating: 1 }),
                React.createElement(RatingHeart, { rating: 5 }),
            ),
        );
        const ids = Array.from(container.querySelectorAll('mask')).map(mask => mask.getAttribute('id'));
        expect(ids).toHaveLength(2);
        expect(new Set(ids).size).toBe(2);
    });
});
