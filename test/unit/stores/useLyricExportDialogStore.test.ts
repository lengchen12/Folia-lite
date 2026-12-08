// @vitest-environment jsdom
import React, { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
    closeLyricExportDialog,
    openLyricExportDialog,
    resetLyricExportDialogForTests,
    useLyricExportDialogOpen,
} from '@/stores/useLyricExportDialogStore';

// test/unit/stores/useLyricExportDialogStore.test.ts
// 批量导出歌词那个窗口的开关（2026-11-19：它原来是命令面板的一个 surface，面板一关窗口就没了；
// 现在三个入口——面板命令、面板里的歌词文件窗口、存储页——都抬同一个窗口，所以状态搬到了这里）。
// 锁三件事：重复举手只通知一次（三个入口都会调 open）、关掉之后能再开、重置之后状态是真的关了。
// 窗口本身怎么画由 test/ui 的导出用例覆盖，这里只挂一个读状态的小组件。

// 与 hifi 那几个渲染 hook 的用例同一套：告诉 React 这里是 act 环境，否则每次 act 都会打一行警告。
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let host: HTMLDivElement;
let root: Root;
const seen: boolean[] = [];

const Probe = () => {
    const open = useLyricExportDialogOpen();
    seen.push(open);
    return React.createElement('span', { 'data-open': String(open) });
};

beforeEach(() => {
    resetLyricExportDialogForTests();
    seen.length = 0;
    host = document.createElement('div');
    document.body.append(host);
    root = createRoot(host);
    act(() => root.render(React.createElement(Probe)));
});

afterEach(() => {
    act(() => root.unmount());
    host.remove();
    resetLyricExportDialogForTests();
});

const renders = () => seen.length;
const isOpen = () => host.querySelector('span')?.getAttribute('data-open') === 'true';

describe('the lyric export dialog switch', () => {
    it('starts closed', () => {
        expect(seen).toEqual([false]);
        expect(isOpen()).toBe(false);
    });

    it('opens and tells the one reader that reads it', () => {
        act(() => openLyricExportDialog());
        expect(isOpen()).toBe(true);
        expect(renders()).toBe(2);
    });

    it('does not re-render the reader when a second entry raises the same window', () => {
        act(() => openLyricExportDialog());
        const before = renders();
        act(() => openLyricExportDialog());
        act(() => openLyricExportDialog());
        // 三个入口都调 open；窗口已经在，就不该再惊动订阅者。
        expect(isOpen()).toBe(true);
        expect(renders()).toBe(before);
    });

    it('closes, and stays quiet when it is already closed', () => {
        act(() => openLyricExportDialog());
        act(() => closeLyricExportDialog());
        expect(isOpen()).toBe(false);
        const before = renders();
        act(() => closeLyricExportDialog());
        expect(renders()).toBe(before);
    });

    it('can be opened again after closing', () => {
        act(() => openLyricExportDialog());
        act(() => closeLyricExportDialog());
        act(() => openLyricExportDialog());
        expect(isOpen()).toBe(true);
    });

    it('puts the switch back through the reset handle', () => {
        act(() => openLyricExportDialog());
        act(() => resetLyricExportDialogForTests());
        expect(isOpen()).toBe(false);
        // 重置不是把监听器清空：再开一次仍然通知得到。
        act(() => openLyricExportDialog());
        expect(isOpen()).toBe(true);
    });
});
