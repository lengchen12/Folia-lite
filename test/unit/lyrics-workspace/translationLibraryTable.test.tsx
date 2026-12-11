// @vitest-environment jsdom
import React, { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import TranslationLibraryList from '@/components/lyrics-workspace/TranslationLibraryList';

// test/unit/lyrics-workspace/translationLibraryTable.test.tsx
// 第一步的选歌表：真表格、每页 15 行、已翻译的置底、按「外文歌曲可能性」倒序，
// 不再有「看计算」那种展开、也不再复述一遍阈值说明；批量翻译整条链已移除（2026-12-11 第 5 条），
// 所以既没有勾选列也没有表头上的批量入口。
// 扫描与歌单一律 mock，不碰 IndexedDB。

const { scanMock, selectMock, setSectionMock } = vi.hoisted(() => ({
    scanMock: vi.fn(),
    selectMock: vi.fn(),
    setSectionMock: vi.fn(),
}));

const entry = (index: number, options: { translated?: boolean; share?: number } = {}) => ({
    songId: `song-${index}`,
    title: `Song ${index}`,
    artist: `Artist ${index}`,
    foreignShare: options.share ?? (index + 1) / 100,
    hasTranslation: options.translated ?? false,
    need: { needed: true, threshold: 0.2 },
});

vi.mock('react-i18next', async () => {
    const actual = (await vi.importActual('react-i18next')) as Record<string, unknown>;
    return {
        ...actual,
        useTranslation: () => ({
            t: (key: string, params?: Record<string, unknown>) => (params ? `${key} ${JSON.stringify(params)}` : key),
            i18n: { language: 'zh-CN' },
        }),
    };
});

vi.mock('@/services/lyrics/lyricsLanguage', () => ({
    MAX_FOREIGN_THRESHOLD: 1,
    MIN_FOREIGN_THRESHOLD: 0,
    clampForeignThreshold: (value: number) => value,
    readForeignThreshold: () => 0.2,
    saveForeignThreshold: () => undefined,
    lastSkippedInstrumentalCount: () => 431,
    songsWorthTranslating: (rows: { need: { needed: boolean } }[]) => rows.filter(row => row.need.needed),
    userLanguageOfLocale: () => 'zh',
    scanLibraryLanguages: scanMock,
}));

vi.mock('@/services/localPlaylistService', () => ({ getLocalPlaylists: async () => [] }));

vi.mock('@/stores/useLyricsWorkspaceStore', () => ({
    selectTranslationSong: selectMock,
    useLyricsWorkspaceStore: Object.assign(
        (selector: (value: { mode: string; translationSong: null }) => unknown) =>
            selector({ mode: 'translation', translationSong: null }),
        { getState: () => ({ setSection: setSectionMock }) },
    ),
}));

vi.mock('@/components/shared/CustomSelect', () => ({
    CustomSelect: ({ value }: { value: string }) => <span>{value}</span>,
}));

let container: HTMLDivElement | null = null;
let root: Root | null = null;

beforeEach(() => {
    (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
    selectMock.mockReset();
    setSectionMock.mockReset();
    // 18 首：序号越大可能性越高；最后 3 首已有译文（可能性最高，但必须排到最后）。
    const rows = Array.from({ length: 15 }, (_unused, index) => entry(index));
    rows.push(entry(15, { translated: true, share: 0.99 }), entry(16, { translated: true, share: 0.98 }));
    scanMock.mockReset().mockResolvedValue(rows);
});

afterEach(async () => {
    await act(async () => root?.unmount());
    container?.remove();
    container = null;
    root = null;
});

const mount = async () => {
    container = document.createElement('div');
    document.body.appendChild(container);
    root = createRoot(container);
    await act(async () => {
        root?.render(<TranslationLibraryList />);
    });
    await act(async () => {
        await Promise.resolve();
        await Promise.resolve();
    });
};

const rows = () => Array.from(container?.querySelectorAll('[data-translation-library-row]') ?? []);

describe('第一步：选歌表', () => {
    it('一页 15 行，已翻译的排在最后（不在第一页）', async () => {
        await mount();
        expect(rows()).toHaveLength(15);
        const titles = rows().map(node => node.textContent);
        expect(titles).not.toContain('Song 15');
        expect(titles).not.toContain('Song 16');
        // 可能性倒序：第一行是剩下的里面最高的。
        expect(titles[0]).toBe('Song 14');
    });

    it('表头是四列，表格撑满一页高度，没有阈值说明与「看计算」', async () => {
        await mount();
        // 歌名 / 歌手 / 可能性 / 状态：批量翻译移除后不再有勾选列。
        expect(container?.querySelectorAll('[data-translation-library-rows] thead th')).toHaveLength(4);
        expect(container?.querySelector('[data-translation-library-check-all]')).toBeNull();
        // 表格包在自己的滚动区里、`h-full` 铺满面板剩余高度，一页 15 行正好填到底。
        expect(container?.querySelector('[data-translation-library-scroll]')).not.toBeNull();
        expect(container?.querySelector('[data-translation-library-rows]')?.className).toContain('min-h-full');
        const text = container?.textContent ?? '';
        expect(text).not.toContain('lyricsTranslation.selectThresholdHint');
        expect(text).not.toContain('lyricsTranslation.calcFold');
        expect(text).toContain('lyricsTranslation.selectColumnPossibility');
        expect(text).toContain('"count":431');
    });

    it('页脚换页可用：17 首分两页，第二页只剩 2 行', async () => {
        await mount();
        const next = container?.querySelector('[data-lyrics-workspace-button="translation-library-next"]') as HTMLButtonElement | null;
        expect(next).not.toBeNull();
        await act(async () => {
            next?.click();
        });
        expect(rows()).toHaveLength(2);
        expect(rows().map(node => node.textContent)).toEqual(
            expect.arrayContaining(['Song 15', 'Song 16']),
        );
    });

    it('没有批量翻译入口', async () => {
        await mount();
        expect(container?.querySelector('[data-lyrics-workspace-button="translation-batch-start"]')).toBeNull();
    });
});


// 2026-12-11 第 2 条：从第 5 页点进第 2 步、没保存就退回来，表格应该还在那一页；
// 保存过译文之后这首歌的位置与状态都变了，这时回第一页才是对的。
// 表格按可能性倒序：20 首时第 2 页是 Song 4…Song 0。
describe('第一步：从第 2 步退回来时停在哪一页', () => {
    const library = (count: number) => Array.from({ length: count }, (_unused, index) => entry(index));

    it('没保存译文：回到这首歌原来所在的那一页', async () => {
        scanMock.mockReset().mockResolvedValue(library(20));
        await mount();
        const next = container?.querySelector('[data-lyrics-workspace-button="translation-library-next"]') as HTMLButtonElement | null;
        await act(async () => {
            next?.click();
        });
        expect(rows().map(node => node.getAttribute('data-translation-library-row'))).toEqual(
            ['song-4', 'song-3', 'song-2', 'song-1', 'song-0'],
        );
        await act(async () => {
            (container?.querySelector('[data-translation-library-row="song-4"]') as HTMLButtonElement | null)?.click();
        });
        expect(setSectionMock).toHaveBeenCalledWith('source');

        await act(async () => root?.unmount());
        container?.remove();
        container = null;
        root = null;
        await mount();

        expect(rows().map(node => node.getAttribute('data-translation-library-row'))).toEqual(
            ['song-4', 'song-3', 'song-2', 'song-1', 'song-0'],
        );
    });

    it('保存过译文：这首已经置底、位置变了，回第一页', async () => {
        scanMock.mockReset().mockResolvedValue([
            ...library(20).filter(item => item.songId !== 'song-4'),
            entry(4, { translated: true }),
        ]);
        await mount();
        // song-4 置底之后排在最后一位，和选歌时记下的位置对不上，所以停在第一页。
        expect(rows()).toHaveLength(15);
        expect(rows().map(node => node.getAttribute('data-translation-library-row'))).not.toContain('song-4');
    });
});
