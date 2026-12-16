import React from 'react';
import { describe, expect, it } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
import MarkdownArticle from '../../../src/components/modal/settings/help/MarkdownArticle';
import { TUTORIAL_CHAPTERS } from '../../../src/utils/help/tutorialContent';

// The articles are real files, so this renders them all: the point is that no article reaches a
// block the renderer cannot draw, and that the one image resolves to a bundled asset URL.

const textOf = (id: string): string => {
    const chapter = TUTORIAL_CHAPTERS.find(entry => entry.id === id);
    if (!chapter) throw new Error(`missing chapter ${id}`);
    return chapter.body;
};

const render = (source: string): string => renderToStaticMarkup(
    React.createElement(MarkdownArticle, { source, onNavigate: () => {} }),
);

describe('MarkdownArticle', () => {
    it('renders every article without falling over', () => {
        for (const chapter of TUTORIAL_CHAPTERS) {
            const html = render(chapter.body);
            expect(html.length).toBeGreaterThan(500);
            expect(html).toContain('<article');
        }
    });

    it('draws the shapes the articles use: headings, a table, a list and a link button', () => {
        const html = render(textOf('settings'));
        expect(html).toContain('<h2');
        expect(html).toContain('<table');
        expect(html).toContain('<ul');
        expect(html).toContain('<button type="button"');
    });

    it('resolves the hifi article image to an asset URL instead of the repository path', () => {
        const html = render(textOf('hifi'));
        expect(html).toContain('<img');
        expect(html).not.toContain('src="images/hifi-badges.webp"');
        expect(html).toContain('<figcaption');
    });
});
