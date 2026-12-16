// @vitest-environment jsdom
import React, { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { useStartupPageLanding } from '../../../src/hooks/useStartupPageLanding';
import {
    requestHomeSection,
    setHomeSectionHandler,
    takePendingHomeSection,
    type HomeSectionRow,
} from '../../../src/library/app/homeSectionRequest';
import { useAppViewStore } from '../../../src/stores/useAppViewStore';
import { useStartupPageStore, type StartupPage } from '../../../src/stores/useStartupPageStore';

// test/unit/hooks/useStartupPageLanding.test.tsx
// 首次启动的行落点：落在首页的启动页按「文件夹/专辑/歌手/歌单/历史」请求首页切对应行；
// 探索/队列由导航直接进墙，这里不发请求；首页不在前台时不发；每次挂载只发一次。

const { markStartupOnce } = vi.hoisted(() => ({ markStartupOnce: vi.fn() }));
vi.mock('../../../src/services/debug/startupTrace', () => ({ markStartupOnce }));

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
let root: Root | null = null;

const mount = (strict = false) => {
    function Probe() {
        useStartupPageLanding();
        return null;
    }
    const element = strict ? React.createElement(React.StrictMode, null, React.createElement(Probe)) : React.createElement(Probe);
    root = createRoot(document.createElement('div'));
    act(() => root!.render(element));
};

beforeEach(() => {
    takePendingHomeSection();
    setHomeSectionHandler(null);
    markStartupOnce.mockClear();
    useAppViewStore.setState({ view: 'home' });
    useStartupPageStore.setState({ startupPage: 'folders' });
});

afterEach(() => {
    act(() => root?.unmount());
    root = null;
    takePendingHomeSection();
    setHomeSectionHandler(null);
});

const cases: Array<[StartupPage, HomeSectionRow]> = [
    ['folders', 0],
    ['albums', 1],
    ['artists', 2],
    ['playlists', 3],
    ['history', 4],
];

describe('useStartupPageLanding', () => {
    it.each(cases)('asks the home wall for row %s when startup page is %s', (startupPage, row) => {
        useStartupPageStore.setState({ startupPage });
        mount();
        expect(takePendingHomeSection()).toBe(row);
        expect(markStartupOnce).toHaveBeenCalledWith('landingRequested');
    });

    it('does not ask for the explore and queue startup pages (they open the wall directly)', () => {
        for (const startupPage of ['explore', 'queue'] as const) {
            useStartupPageStore.setState({ startupPage });
            mount();
            expect(takePendingHomeSection()).toBeNull();
            act(() => root?.unmount());
            root = null;
        }
        expect(markStartupOnce).not.toHaveBeenCalled();
    });

    it('does not ask when the app did not land on home', () => {
        for (const view of ['player', 'lattice'] as const) {
            useAppViewStore.setState({ view });
            mount();
            expect(takePendingHomeSection()).toBeNull();
            act(() => root?.unmount());
            root = null;
        }
        expect(markStartupOnce).not.toHaveBeenCalled();
    });

    it('delivers directly when a home handler is already registered', () => {
        const handler = vi.fn();
        setHomeSectionHandler(handler);
        useStartupPageStore.setState({ startupPage: 'playlists' });
        mount();
        expect(handler).toHaveBeenCalledTimes(1);
        expect(handler).toHaveBeenCalledWith(3);
        expect(takePendingHomeSection()).toBeNull();
    });

    it('asks only once on mount, even under StrictMode', () => {
        const handler = vi.fn();
        setHomeSectionHandler(handler);
        useStartupPageStore.setState({ startupPage: 'history' });
        mount(true);
        expect(handler).toHaveBeenCalledTimes(1);
        expect(handler).toHaveBeenCalledWith(4);
    });

    it('does not re-request when the startup page changes after mount', () => {
        const handler = vi.fn();
        setHomeSectionHandler(handler);
        useStartupPageStore.setState({ startupPage: 'folders' });
        mount();
        expect(handler).toHaveBeenCalledTimes(1);
        act(() => useStartupPageStore.setState({ startupPage: 'albums' }));
        expect(handler).toHaveBeenCalledTimes(1);
    });

    it('keeps the pending request until the home wall picks it up', () => {
        useStartupPageStore.setState({ startupPage: 'albums' });
        mount();
        expect(takePendingHomeSection()).toBe(1);
        expect(takePendingHomeSection()).toBeNull();
        requestHomeSection(2);
        expect(takePendingHomeSection()).toBe(2);
    });
});
