// @vitest-environment jsdom
import React, { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { LibraryHomePlaylistImportReport } from '@/library/core/home/homeModel.contract';

// test/unit/components/shared/playlistImportReportDialog.test.ts
// 刀④ 的导入结果面板（M3-09）：四行统计、未解析/候选行、每行的三颗按钮、底部的「全部接受」与
// 「取消导入」。壳（ThemedDialog）换成普通 div，i18n 直接回 key，这样断言只盯本组件的结构与回调。

vi.mock('react-i18next', () => ({
    useTranslation: () => ({
        t: (key: string, options?: { count?: number }) => (
            options && typeof options.count === 'number' ? `${key}:${options.count}` : key
        ),
    }),
}));

vi.mock('@/components/shared/ThemedDialog', async () => {
    const ReactModule = await import('react');
    const Shell: React.FC<{ isOpen: boolean; children?: React.ReactNode; footer?: React.ReactNode }> = ({
        isOpen,
        children,
        footer,
    }) => (isOpen ? ReactModule.createElement('div', { 'data-testid': 'themed-dialog-shell' }, children, footer) : null);
    return { default: Shell };
});

import PlaylistImportReportDialog from '@/components/shared/PlaylistImportReportDialog';

let root: Root | null = null;
let host: HTMLDivElement;

const report = (): LibraryHomePlaylistImportReport => ({
    playlistId: 'playlist-1',
    playlistName: 'Road Trip',
    matched: 30,
    candidates: 2,
    unmatched: 1,
    duplicates: 3,
    rows: [
        {
            path: 'Nowhere/Track.mp3',
            label: 'Artist - Twin · Track.mp3',
            candidates: [
                { songId: 'twin-a', kind: 'metadata', label: 'Twin · Artist A' },
                { songId: 'twin-b', kind: 'fuzzy-single', label: 'Twin · Artist B' },
            ],
        },
        { path: 'Nowhere/Missing.mp3', label: 'Missing.mp3', candidates: [] },
    ],
});

const createHandlers = () => ({
    onClose: vi.fn(),
    onAcceptCandidate: vi.fn(async () => {}),
    onRemoveRow: vi.fn(async () => {}),
    onAcceptAll: vi.fn(async () => {}),
    onCancelImport: vi.fn(async () => {}),
});

const render = async (
    options: { isOpen?: boolean; report?: LibraryHomePlaylistImportReport | null; handlers?: ReturnType<typeof createHandlers> } = {},
) => {
    const handlers = options.handlers ?? createHandlers();
    await act(async () => {
        root = createRoot(host);
        root.render(React.createElement(PlaylistImportReportDialog, {
            isOpen: options.isOpen ?? true,
            report: options.report === undefined ? report() : options.report,
            ...handlers,
        }));
    });
    return handlers;
};

const click = async (element: Element) => {
    await act(async () => {
        (element as HTMLElement).click();
    });
    await act(async () => {});
};

const testId = (id: string) => Array.from(host.querySelectorAll(`[data-testid="${id}"]`));

beforeEach(() => {
    host = document.createElement('div');
    document.body.appendChild(host);
});

afterEach(() => {
    act(() => root?.unmount());
    root = null;
    host.remove();
});

describe('PlaylistImportReportDialog', () => {
    it('draws the four stat groups in order', async () => {
        await render();

        const stats = testId('playlist-import-report-stat');
        expect(stats.map(stat => stat.getAttribute('data-stat-id'))).toEqual([
            'matched',
            'candidates',
            'unmatched',
            'duplicates',
        ]);
        expect(stats[0]?.textContent).toBe('localMusic.playlistImportReportMatched:30');
        expect(stats[1]?.textContent).toBe('localMusic.playlistImportReportCandidates:2');
        expect(stats[2]?.textContent).toBe('localMusic.playlistImportReportUnmatched:1');
        expect(stats[3]?.textContent).toBe('localMusic.playlistImportReportDuplicates:3');
    });

    it('lists one pending row per unresolved entry with its candidate buttons', async () => {
        await render();

        const rows = testId('playlist-import-report-row');
        expect(rows.map(row => row.getAttribute('data-row-path'))).toEqual(['Nowhere/Track.mp3', 'Nowhere/Missing.mp3']);
        expect(rows[0]?.textContent).toContain('Artist - Twin · Track.mp3');
        const candidates = testId('playlist-import-report-candidate');
        expect(candidates.map(candidate => candidate.getAttribute('data-candidate-song-id'))).toEqual(['twin-a', 'twin-b']);
        expect(candidates.map(candidate => candidate.getAttribute('data-candidate-kind'))).toEqual(['metadata', 'fuzzy-single']);
    });

    it('keeps the file picker disabled on every row', async () => {
        await render();

        const selectFile = testId('playlist-import-report-select-file');
        expect(selectFile).toHaveLength(2);
        expect(selectFile.every(button => (button as HTMLButtonElement).disabled)).toBe(true);
        expect(selectFile[0]?.getAttribute('title')).toBe('localMusic.playlistUnresolvedSelectFileUnavailable');
    });

    it('accepts a candidate by clicking its name and hides the row afterwards', async () => {
        const handlers = await render();
        await click(testId('playlist-import-report-candidate')[0]!);

        expect(handlers.onAcceptCandidate).toHaveBeenCalledWith('Nowhere/Track.mp3', 'twin-a');
        expect(testId('playlist-import-report-row').map(row => row.getAttribute('data-row-path'))).toEqual(['Nowhere/Missing.mp3']);
    });

    it('removes a row through the host and ignores a row without touching the playlist', async () => {
        const handlers = await render();
        await click(testId('playlist-import-report-ignore')[1]!);
        expect(handlers.onRemoveRow).not.toHaveBeenCalled();
        expect(testId('playlist-import-report-row')).toHaveLength(1);

        await click(testId('playlist-import-report-remove')[0]!);
        expect(handlers.onRemoveRow).toHaveBeenCalledWith('Nowhere/Track.mp3');
        expect(testId('playlist-import-report-row')).toHaveLength(0);
    });

    it('accepts only the exact-layer candidates on 全部接受 and closes', async () => {
        const handlers = await render();
        await click(testId('playlist-import-report-accept-all')[0]!);

        expect(handlers.onAcceptAll).toHaveBeenCalledWith([{ path: 'Nowhere/Track.mp3', songId: 'twin-a' }]);
        expect(handlers.onClose).toHaveBeenCalledTimes(1);
    });

    it('cancels the import by deleting the playlist it just created', async () => {
        const handlers = await render();
        await click(testId('playlist-import-report-cancel-import')[0]!);

        expect(handlers.onCancelImport).toHaveBeenCalledTimes(1);
        expect(handlers.onClose).toHaveBeenCalledTimes(1);
    });

    it('shows the empty state once nothing is pending', async () => {
        await render({ report: { ...report(), rows: [] } });

        expect(testId('playlist-import-report-row')).toHaveLength(0);
        expect(testId('playlist-import-report-empty')).toHaveLength(1);
    });

    it('renders nothing while closed', async () => {
        await render({ isOpen: false });

        expect(host.querySelector('[data-testid="themed-dialog-shell"]')).toBeNull();
    });
});
