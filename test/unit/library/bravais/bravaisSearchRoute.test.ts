import { beforeEach, describe, expect, it } from 'vitest';
import {
    applyBravaisSearchRoute,
    closeBravaisSearchState,
    composeBravaisSearchRoute,
} from '@/library/suites/bravais/bravaisSearchRoute';
import { bravaisSearchState, setBravaisSearchLyrics, setBravaisSearchMode } from '@/library/suites/bravais/bravaisSearchStore';
import { useBravaisHomeUiStore } from '@/library/suites/bravais/bravaisHomeUiStore';
import { useBravaisSeamStore } from '@/library/suites/bravais/bravaisSeamLevel';

// test/unit/library/bravais/bravaisSearchRoute.test.ts
// 地址 → 首页搜索态的唯一写入口（M2-08 D 刀）。刷新时宿主解析出 `#search/...` 之后，
// 就是靠这一支把词、范围、排序、视图一起落回 store，墙才会重算出结果。

beforeEach(() => {
    closeBravaisSearchState();
    setBravaisSearchMode('all');
    useBravaisHomeUiStore.setState({ searchOpen: false });
    useBravaisSeamStore.setState({ level: 'full', restoreLevel: 'full' });
});

describe('applying a route from the address', () => {
    it('writes the query and the whole vocabulary, then opens the seam', () => {
        applyBravaisSearchRoute({ query: 'touhou', mode: 'track', sort: 'title', view: 'list' });

        const state = bravaisSearchState();
        expect(state.submitted).toEqual({ query: 'touhou', mode: 'track', sort: 'title', lyrics: false });
        expect(state.mode).toBe('track');
        expect(state.sort).toBe('title');
        expect(state.view).toBe('list');
        expect(state.draft).toBe('touhou');
        expect(useBravaisHomeUiStore.getState().searchOpen).toBe(true);
    });

    it('restores a folded seam so the search box has somewhere to live', () => {
        useBravaisSeamStore.setState({ level: 'hidden', restoreLevel: 'full' });

        applyBravaisSearchRoute({ query: 'kaguya', mode: 'all', sort: 'default', view: 'wall' });

        expect(useBravaisSeamStore.getState().level).toBe('full');
    });

    it('is idempotent: the same address applied twice changes nothing', () => {
        const route = { query: 'kaguya', mode: 'album' as const, sort: 'default' as const, view: 'wall' as const };
        applyBravaisSearchRoute(route);
        const first = bravaisSearchState().submitted;
        applyBravaisSearchRoute(route);

        expect(bravaisSearchState().submitted).toEqual(first);
    });
});

describe('the lyrics switch across the address', () => {
    it('restores the switch from the address', () => {
        applyBravaisSearchRoute({ query: 'kaguya', mode: 'track', sort: 'default', view: 'wall', lyrics: true });

        expect(bravaisSearchState().lyrics).toBe(true);
        expect(bravaisSearchState().submitted?.lyrics).toBe(true);
    });

    it('writes the switch as off, not as silence, once it is turned off', () => {
        applyBravaisSearchRoute({ query: 'kaguya', mode: 'all', sort: 'default', view: 'wall', lyrics: true });
        setBravaisSearchLyrics(false);

        expect(composeBravaisSearchRoute('kaguya')?.lyrics).toBe(false);
    });

    it('composes the switch back into the address', () => {
        applyBravaisSearchRoute({ query: 'kaguya', mode: 'all', sort: 'default', view: 'wall', lyrics: true });

        expect(composeBravaisSearchRoute('kaguya')?.lyrics).toBe(true);
    });
});

describe('composing a route from the seam', () => {
    it('carries the live mode and sort, not an older submitted pair', () => {
        applyBravaisSearchRoute({ query: 'touhou', mode: 'track', sort: 'default', view: 'wall' });
        setBravaisSearchMode('artist');

        expect(composeBravaisSearchRoute(' kaguya ')).toEqual({
            query: 'kaguya',
            mode: 'artist',
            sort: 'default',
            view: 'wall',
            lyrics: false,
        });
    });

    it('has nothing to compose for an empty query', () => {
        expect(composeBravaisSearchRoute('   ')).toBeNull();
    });
});

describe('closing the search state', () => {
    it('drops the results and closes the seam box', () => {
        applyBravaisSearchRoute({ query: 'touhou', mode: 'all', sort: 'default', view: 'wall' });

        closeBravaisSearchState();

        expect(bravaisSearchState().submitted).toBeNull();
        expect(useBravaisHomeUiStore.getState().searchOpen).toBe(false);
    });
});
