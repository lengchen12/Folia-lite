// @vitest-environment jsdom
import React, { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import BravaisUnresolvedRows from '@/library/suites/bravais/BravaisUnresolvedRows';
import type { BravaisListUnresolved } from '@/library/suites/bravais/bravaisSeamModels';

// test/unit/library/bravais/bravaisUnresolvedRows.test.ts
// 歌单里认不出来的条目（M3-09）：列表末尾的灰行。两行文本、每行两颗按钮；
// 「选择文件」还没有系统文件选择器接口，画成禁用并挂上原因；「删除」按原始路径回调。

let root: Root | null = null;
let host: HTMLDivElement;

const render = async (element: React.ReactElement) => {
    await act(async () => {
        root = createRoot(host);
        root.render(element);
    });
};

const model = (onRemove = vi.fn()): BravaisListUnresolved => ({
    rows: [
        { path: 'C:\\Music\\a.flac', label: 'Artist A - First · a.flac' },
        { path: 'D:\\Music\\b.mp3', label: 'b.mp3', hint: '2 个候选' },
    ],
    notFoundLabel: '未找到',
    removeLabel: '删除',
    selectFileLabel: '选择文件',
    selectFileUnavailableLabel: '没有系统文件选择器接口',
    onRemove,
});

beforeEach(() => {
    host = document.createElement('div');
    document.body.appendChild(host);
});

afterEach(() => {
    act(() => root?.unmount());
    root = null;
    host.remove();
});

describe('unresolved playlist rows in the list panel', () => {
    it('draws one grey row per unresolved entry with the not-found prefix', async () => {
        await render(React.createElement(BravaisUnresolvedRows, { model: model() }));
        const container = host.querySelector('[data-playlist-unresolved]');
        expect(container?.getAttribute('data-playlist-unresolved')).toBe('2');
        const rows = host.querySelectorAll('[data-playlist-unresolved-row]');
        expect(rows).toHaveLength(2);
        expect(rows[0]?.getAttribute('data-playlist-unresolved-row')).toBe('C:\\Music\\a.flac');
        expect(rows[0]?.textContent).toContain('— · 未找到 · Artist A - First · a.flac');
        expect(rows[1]?.textContent).toContain('2 个候选');
    });

    it('keeps the file picker disabled and removes a row by its original path', async () => {
        const onRemove = vi.fn();
        await render(React.createElement(BravaisUnresolvedRows, { model: model(onRemove) }));
        const buttons = Array.from(host.querySelectorAll('button'));
        const select = buttons.filter(button => button.textContent === '选择文件');
        expect(select).toHaveLength(2);
        expect(select.every(button => button.disabled)).toBe(true);
        expect(select[0]?.getAttribute('title')).toBe('没有系统文件选择器接口');
        const remove = buttons.filter(button => button.textContent === '删除');
        act(() => remove[1]!.click());
        expect(onRemove).toHaveBeenCalledWith('D:\\Music\\b.mp3');
    });
});
