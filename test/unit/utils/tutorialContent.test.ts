import { describe, expect, it } from 'vitest';
import { firstHeading, inlineOf, parseMarkdown } from '../../../src/utils/help/markdown';
import {
    TUTORIAL_CHAPTERS,
    TUTORIAL_IMAGES,
    tutorialChapterById,
    tutorialChapterForHref,
} from '../../../src/utils/help/tutorialContent';

describe('tutorial content', () => {
    it('has the ten articles in reading order, each with its own heading', () => {
        expect(TUTORIAL_CHAPTERS.map(chapter => chapter.id)).toEqual([
            'start', 'library', 'playback', 'lyrics', 'search', 'settings', 'advanced', 'hifi',
            'metadata', 'audio', 'year-review',
        ]);
        for (const chapter of TUTORIAL_CHAPTERS) {
            expect(chapter.title).toBe(firstHeading(chapter.body));
            expect(chapter.title.length).toBeGreaterThan(1);
            expect(chapter.summary.length).toBeGreaterThan(5);
            expect(chapter.body.length).toBeGreaterThan(500);
        }
    });

    it('resolves every in-article link that names a file to a chapter', () => {
        const unresolved: string[] = [];
        for (const chapter of TUTORIAL_CHAPTERS) {
            for (const block of parseMarkdown(chapter.body)) {
                const texts: string[] = [];
                if (block.kind === 'paragraph' || block.kind === 'quote') texts.push(block.text);
                if (block.kind === 'list') texts.push(...block.items.map(item => item.text));
                if (block.kind === 'table') texts.push(...block.header, ...block.rows.flat());
                for (const line of texts) {
                    for (const span of inlineOf(line)) {
                        if (span.kind !== 'link') continue;
                        if (/^https?:\/\//i.test(span.href)) continue;
                        if (!tutorialChapterForHref(span.href)) unresolved.push(`${chapter.id}: ${span.href}`);
                    }
                }
            }
        }
        expect(unresolved).toEqual([]);
    });

    it('resolves the image the hifi article uses to a bundled asset', () => {
        const hifi = tutorialChapterById('hifi');
        expect(hifi).not.toBeNull();
        const images = parseMarkdown(hifi!.body).filter(block => block.kind === 'image');
        expect(images.length).toBe(1);
        const image = images[0];
        if (image.kind !== 'image') throw new Error('unreachable');
        expect(TUTORIAL_IMAGES[image.src]).toBeTruthy();
    });

    it('reads a chapter by id and returns null for nothing', () => {
        expect(tutorialChapterById('start')?.file).toBe('01-start.md');
        expect(tutorialChapterById(null)).toBeNull();
    });
});
