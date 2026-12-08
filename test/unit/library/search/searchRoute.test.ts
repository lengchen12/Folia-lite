import { describe, expect, it } from 'vitest';
import {
    SEARCH_ROUTE_PREFIX,
    buildSearchHash,
    parseSearchHash,
    resolveSearchRoute,
    type SearchRoute,
} from '../../../../src/library/search/searchRoute';

// test/unit/library/search/searchRoute.test.ts
// 搜索态的地址形态（M2-08 D）：写出来的地址必须能原样读回来；手改坏了的地址要落回默认值，
// 而不是让首页进不去或者把上次的范围留在墙上。这里只碰纯函数。

const route: SearchRoute = { query: '夜航星', mode: 'album', sort: 'title', view: 'list' };
const defaults: SearchRoute = { query: '', mode: 'all', sort: 'default', view: 'wall' };
const withQuery = (query: string): SearchRoute => ({ ...defaults, query });

describe('buildSearchHash', () => {
    it('把词编码进路径、范围写进查询串', () => {
        expect(buildSearchHash(route)).toBe(
            `${SEARCH_ROUTE_PREFIX}${encodeURIComponent('夜航星')}?mode=album&sort=title&view=list`,
        );
    });

    it('词里的斜杠与问号不会打断路径', () => {
        const hash = buildSearchHash(withQuery('AC/DC?'));
        expect(hash.startsWith(SEARCH_ROUTE_PREFIX)).toBe(true);
        expect(hash.slice(SEARCH_ROUTE_PREFIX.length).split('?')[0]).toBe(encodeURIComponent('AC/DC?'));
    });
});

describe('parseSearchHash', () => {
    it('往返：写出来的地址读回来是同一份', () => {
        expect(parseSearchHash(buildSearchHash(route))).toEqual(route);
        expect(parseSearchHash(buildSearchHash(withQuery('a&b=c')))).toEqual(withQuery('a&b=c'));
    });

    it('不是搜索地址时为 null', () => {
        for (const hash of ['', '#home', '#player', '#lattice', '#collection/local']) {
            expect(parseSearchHash(hash)).toBeNull();
        }
    });

    it('词为空（或只有空白）时为 null', () => {
        expect(parseSearchHash('#search/')).toBeNull();
        expect(parseSearchHash('#search/%20%20')).toBeNull();
    });

    it('坏掉的百分号编码当作没有搜索态', () => {
        expect(parseSearchHash('#search/%E0%A4%A?mode=all')).toBeNull();
    });

    it('缺失或非法的范围字段落回默认值', () => {
        expect(parseSearchHash('#search/%E5%A4%9C')).toEqual({ ...defaults, query: '夜' });
        expect(parseSearchHash('#search/x?mode=bogus&sort=bogus&view=bogus')).toEqual(withQuery('x'));
        // 词前后的空白不算词的一部分（从地址栏复制粘贴容易带上）。
        expect(parseSearchHash('#search/%20x%20?view=list')).toEqual({ ...withQuery('x'), view: 'list' });
    });
});

describe('resolveSearchRoute', () => {
    it('只给词时沿用上一次的范围', () => {
        expect(resolveSearchRoute({ query: ' x ' }, route)).toEqual({ ...route, query: 'x' });
    });

    it('给了范围就不被上一次的覆盖', () => {
        expect(resolveSearchRoute({ query: 'x', mode: 'track', sort: 'addedAt', view: 'wall' }, route)).toEqual({
            query: 'x',
            mode: 'track',
            sort: 'addedAt',
            view: 'wall',
        });
    });

    it('没有上一次时落默认值', () => {
        expect(resolveSearchRoute({ query: 'x' })).toEqual(withQuery('x'));
        expect(resolveSearchRoute({ query: 'x' }, null)).toEqual(withQuery('x'));
    });

    it('空词（或只有空白）时为 null：不压一条搜不了东西的记录', () => {
        expect(resolveSearchRoute({ query: '' }, route)).toBeNull();
        expect(resolveSearchRoute({ query: '   ' }, route)).toBeNull();
    });
});

describe('the lyrics flag (M3-07)', () => {
    it('only writes lyrics= into the address when the switch is on', () => {
        expect(buildSearchHash({ ...route, lyrics: true })).toContain('lyrics=1');
        expect(buildSearchHash(route)).not.toContain('lyrics=');
        expect(buildSearchHash({ ...route, lyrics: false })).not.toContain('lyrics=');
    });

    it('reads lyrics=1 back, and leaves the key out when it is absent', () => {
        const withLyrics = parseSearchHash(buildSearchHash({ ...route, lyrics: true }));
        expect(withLyrics?.lyrics).toBe(true);
        const without = parseSearchHash(buildSearchHash(route));
        expect(without).toEqual(route);
        expect(without && 'lyrics' in without).toBe(false);
    });

    it('resolveSearchRoute keeps the switch from the input, then from the fallback', () => {
        expect(resolveSearchRoute({ query: 'kaguya', lyrics: true })?.lyrics).toBe(true);
        expect(resolveSearchRoute({ query: 'kaguya' }, { ...defaults, lyrics: true })?.lyrics).toBe(true);
        expect(resolveSearchRoute({ query: 'kaguya' })?.lyrics).toBeUndefined();
        // 显式关掉的开关不被 fallback 里的 true 复活（缝里关「也搜歌词」走的就是这条路）。
        expect(resolveSearchRoute({ query: 'kaguya', lyrics: false }, { ...defaults, lyrics: true })?.lyrics).toBe(false);
    });
});
