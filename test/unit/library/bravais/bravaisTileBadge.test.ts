// @vitest-environment jsdom
import { act, createElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { BravaisTileBadge } from '@/library/suites/bravais/BravaisTileMarks';
import type { BravaisItem } from '@/library/suites/bravais/bravaisLayer';

// test/unit/library/bravais/bravaisTileBadge.test.ts
// 磁贴左上角的标签：文字就是条目自己的徽标（歌曲卡是发行年份，集合卡是「歌单 · 12」这类），
// 正在播放的那张另外挂 is-current。

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let container: HTMLDivElement;
let root: Root;

const track = (badge: string): BravaisItem => ({ key: `track:${badge}`, kind: 'track', title: 'Song', subtitle: 'Artist', badge });
const playlist: BravaisItem = { key: 'card:p', kind: 'playlist', title: 'Mix', subtitle: '', badge: '歌单 · 12' };

const render = (items: readonly { item: BravaisItem; current: boolean }[]) => {
    act(() => root.render(createElement('div', null, items.map(({ item, current }) => createElement(BravaisTileBadge, { key: item.key, item, current })))));
};
const textsOf = (selector: string) => Array.from(container.querySelectorAll(selector)).map(node => node.textContent);

beforeEach(() => {
    container = document.createElement('div');
    document.body.appendChild(container);
    root = createRoot(container);
});

afterEach(() => {
    act(() => root.unmount());
    container.remove();
});

describe('BravaisTileBadge', () => {
    it('writes the item badge as given, year or kind label', () => {
        render([
            { item: track('1998'), current: false },
            { item: track(''), current: false },
            { item: playlist, current: false },
        ]);
        expect(textsOf('.lattice-poster-badge')).toEqual(['1998', '', '歌单 · 12']);
    });

    it('moves is-current to the new playing song', () => {
        render([{ item: track('1998'), current: true }, { item: track('2007'), current: false }]);
        expect(textsOf('.lattice-poster-badge.is-current')).toEqual(['1998']);

        render([{ item: track('1998'), current: false }, { item: track('2007'), current: true }]);
        expect(textsOf('.lattice-poster-badge.is-current')).toEqual(['2007']);
    });
});
