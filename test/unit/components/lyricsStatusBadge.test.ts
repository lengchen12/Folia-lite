import { describe, expect, it } from 'vitest';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import LyricsStatusBadge from '../../../src/components/ui/LyricsStatusBadge';

// src/components/ui/LyricsStatusBadge
//
// 四态：形状说粒度、深浅说来源；没有歌词是灰的。
// 断言的是 data 属性（CSS/外观可以改，语义不能丢）。

const render = (props: {
    granularity: 'line' | 'word' | null;
    provenance: 'app' | 'external' | null;
}): string => renderToStaticMarkup(createElement(LyricsStatusBadge, props));

describe('lyrics status badge', () => {
    it('draws three lines for a line-level copy', () => {
        const html = render({ granularity: 'line', provenance: 'app' });
        expect(html).toContain('data-lyrics-badge="line"');
        expect(html).toContain('data-lyrics-provenance="app"');
        expect(html).not.toContain('data-lyrics-word-block');
    });

    it('adds the in-line block when the copy is word-timed', () => {
        const html = render({ granularity: 'word', provenance: 'external' });
        expect(html).toContain('data-lyrics-badge="word"');
        expect(html).toContain('data-lyrics-provenance="external"');
        expect(html).toContain('data-lyrics-word-block="true"');
    });

    it('tints the two provenances differently', () => {
        const app = render({ granularity: 'line', provenance: 'app' });
        const external = render({ granularity: 'line', provenance: 'external' });
        expect(app).toContain('#2f8f57');
        expect(external).toContain('#79c08d');
    });

    it('falls back to a grey mark when the song has no lyrics', () => {
        const html = render({ granularity: null, provenance: null });
        expect(html).toContain('data-lyrics-badge="none"');
        expect(html).toContain('data-lyrics-provenance="none"');
    });
});
