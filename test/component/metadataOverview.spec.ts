import { expect, test } from './fixtures';
import type { Page } from '@playwright/test';

// test/component/metadataOverview.spec.ts
// 元数据工作台总览的音质列：真实浏览器下量九列网格在 1120px 面板内是否溢出/换行。
// 组件探针见 dev/probes/metadataOverview.probe.tsx。

type Box = { left: number; right: number; top: number; bottom: number; width: number; height: number };

const readLayout = async (page: Page) => page.evaluate(() => {
    const measure = (el: Element): Box => {
        const rect = el.getBoundingClientRect();
        return { left: rect.left, right: rect.right, top: rect.top, bottom: rect.bottom, width: rect.width, height: rect.height };
    };
    const header = document.querySelector('[data-metadata-header]')!;
    const rows = Array.from(document.querySelectorAll('[data-metadata-row]'));
    const root = document.querySelector('[data-probe-overview]')!;
    return {
        root: measure(root),
        rootClientWidth: root.clientWidth,
        rootScrollWidth: root.scrollWidth,
        header: measure(header),
        headerCells: Array.from(header.children).map(measure),
        rows: rows.map(row => ({
            row: measure(row),
            scrollWidth: row.scrollWidth,
            clientWidth: row.clientWidth,
            quality: row.children[2]?.getAttribute('data-metadata-quality') ?? null,
            cells: Array.from(row.children).map(measure),
        })),
    };
});

const expectSingleLineGrid = (result: Awaited<ReturnType<typeof readLayout>>, checkCenters = true) => {
    expect(result.rootScrollWidth).toBeLessThanOrEqual(result.rootClientWidth + 1);
    expect(result.headerCells).toHaveLength(9);
    const headerCenter = (result.header.top + result.header.bottom) / 2;
    for (const cell of result.headerCells) {
        expect(cell.left).toBeGreaterThanOrEqual(result.header.left - 0.5);
        expect(cell.right).toBeLessThanOrEqual(result.header.right + 0.5);
        if (checkCenters) {
            expect(Math.abs((cell.top + cell.bottom) / 2 - headerCenter)).toBeLessThanOrEqual(2);
        }
    }
    expect(result.rows).toHaveLength(7);
    for (const row of result.rows) {
        expect(row.clientWidth).toBeGreaterThan(0);
        expect(row.scrollWidth).toBeLessThanOrEqual(row.clientWidth + 1);
        expect(row.cells).toHaveLength(9);
        const center = (row.row.top + row.row.bottom) / 2;
        for (const cell of row.cells) {
            expect(cell.left).toBeGreaterThanOrEqual(row.row.left - 0.5);
            expect(cell.right).toBeLessThanOrEqual(row.row.right + 0.5);
            if (checkCenters) {
                expect(Math.abs((cell.top + cell.bottom) / 2 - center)).toBeLessThanOrEqual(2);
            }
        }
    }
};

test('1120px 面板宽度下 9 列同排且不横向溢出，音质列紧跟标题列', async ({ mount, page }) => {
    await mount('metadataOverview', { width: 1120, theme: 'dark' });
    const result = await readLayout(page);
    expect(result.root.width).toBe(1120);
    expectSingleLineGrid(result);
    expect(result.rows.map(row => row.quality)).toEqual([
        'cd-plus-plus', 'cd-plus', 'cd', 'lossy-plus', 'lossy', 'lossy-minus', 'unknown',
    ]);
    expect(result.rows[6].row).toBeTruthy();
});

test('窄面板 720px 与浅色主题下仍不横向溢出', async ({ mount, page }) => {
    await mount('metadataOverview', { width: 720, theme: 'light' });
    const result = await readLayout(page);
    expect(result.root.width).toBe(720);
    expectSingleLineGrid(result, false);
});
