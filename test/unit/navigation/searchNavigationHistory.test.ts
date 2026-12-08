// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.hoisted(() => {
    // jsdom 环境的 localStorage 占位没有 getItem，i18n 初始化会直接抛。
    const entries = new Map<string, string>();
    Object.defineProperty(globalThis, 'localStorage', {
        value: {
            getItem: (key: string) => (entries.has(key) ? entries.get(key)! : null),
            setItem: (key: string, value: string) => { entries.set(key, String(value)); },
            removeItem: (key: string) => { entries.delete(key); },
            clear: () => { entries.clear(); },
            key: (index: number) => Array.from(entries.keys())[index] ?? null,
            get length() { return entries.size; },
        },
        configurable: true,
        writable: true,
    });
});

import React, { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { useAppNavigation, type NavigationHistoryState } from '@/hooks/useAppNavigation';
import { useAppViewStore } from '@/stores/useAppViewStore';

// test/unit/navigation/searchNavigationHistory.test.ts
// 搜索态的地址栏契约（M2-08 D 刀）：地址是唯一真相。刷新要能解析 `#search/...` 并停在这个搜索态；
// 同一次查询重复提交只 replace（否则后退要点好几下），退出搜索要退回到提交前那一页。

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

type Navigation = ReturnType<typeof useAppNavigation>;

let navigation: Navigation;
const Harness = () => {
    navigation = useAppNavigation();
    return null;
};

let container: HTMLDivElement;
let reactRoot: Root;

const historyState = () => window.history.state as NavigationHistoryState;
/** history.back 的 popstate 是异步的：等它落地。 */
const settle = () => act(async () => {
    for (let i = 0; i < 5; i += 1) await new Promise(resolve => setTimeout(resolve, 0));
});
const run = (fn: () => void) => act(() => { fn(); });

beforeEach(() => {
    localStorage.clear();
    window.history.replaceState(null, '', '#home');
    useAppViewStore.setState({ view: 'home' });
});

const mount = () => {
    container = document.createElement('div');
    reactRoot = createRoot(container);
    act(() => reactRoot.render(React.createElement(Harness)));
};

afterEach(async () => {
    vi.restoreAllMocks();
    act(() => reactRoot.unmount());
    await settle();
});

describe('restoring a search route on load', () => {
    it('parses the hash, lands on home and leaves the address alone', () => {
        window.history.replaceState(null, '', '#search/touhou?mode=track&sort=title&view=list');
        mount();

        expect(navigation.currentView).toBe('home');
        expect(navigation.searchRoute).toEqual({
            query: 'touhou',
            mode: 'track',
            sort: 'title',
            view: 'list',
        });
        // 启动的 replaceState 不能把搜索地址抹成空路径，否则刷新即丢查询。
        expect(window.location.hash).toBe('#search/touhou?mode=track&sort=title&view=list');
    });

    it('reads a plain page address as no search at all', () => {
        window.history.replaceState(null, '', '#home');
        mount();

        expect(navigation.searchRoute).toBeNull();
    });
});

describe('committing a search into history', () => {
    it('pushes on the first submit so back returns to where the search started', async () => {
        window.history.replaceState(null, '', '#home');
        mount();
        const startIndex = historyState().appHistoryIndex;

        run(() => navigation.navigateToSearch({ query: 'kaguya' }));

        expect(window.location.hash).toBe('#search/kaguya?mode=all&sort=default&view=wall');
        expect(historyState().view).toBe('home');
        expect(historyState().appHistoryIndex).toBe(startIndex + 1);
        expect(navigation.searchRoute?.query).toBe('kaguya');

        run(() => navigation.exitSearch());
        await settle();
        // 回到提交前那一条：首页的地址不带 hash（启动时的 replaceState 就是这么写的）。
        expect(window.location.hash).not.toContain('#search');
        expect(historyState().view).toBe('home');
        expect(navigation.searchRoute).toBeNull();
    });

    it('replaces when the same query is submitted again', () => {
        window.history.replaceState(null, '', '#home');
        mount();
        run(() => navigation.navigateToSearch({ query: 'kaguya' }));
        const searchIndex = historyState().appHistoryIndex;

        run(() => navigation.navigateToSearch({ query: 'kaguya' }));

        expect(historyState().appHistoryIndex).toBe(searchIndex);
        expect(window.location.hash).toBe('#search/kaguya?mode=all&sort=default&view=wall');
    });

    it('keeps the collection that was open when the search started', async () => {
        window.history.replaceState(null, '', '#home');
        mount();
        run(() => navigation.navigateToCollection({
            source: 'local',
            type: 'playlist',
            id: 'liked',
            name: 'Liked',
        } as never, 'home'));
        const depth = window.history.state?.collection?.stack?.length ?? 0;
        expect(depth).toBe(1);

        run(() => navigation.navigateToSearch({ query: 'kaguya' }));
        expect(window.history.state?.collection?.stack?.length).toBe(1);

        run(() => navigation.exitSearch());
        await settle();
        expect(window.history.state?.collection?.stack?.length).toBe(1);
    });
});
