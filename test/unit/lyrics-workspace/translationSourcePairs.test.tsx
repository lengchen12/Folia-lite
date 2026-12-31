// @vitest-environment jsdom
import React, { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import TranslationSourceSection from '@/components/lyrics-workspace/sections/TranslationSourceSection';

// test/unit/lyrics-workspace/translationSourcePairs.test.tsx
// 翻译第二步（现在是自动的）：进这一步就建草稿并顺手识别，视图直接是「一行一对」，
// 左原文、右译文，拆出来的行带一个常驻的「还原」图标。
//   ①载入即一行一对：老字幕把译文挤在外文后面，右栏当场摊出那句中文。
//   ②识别错的行点还原 → restoreTranslationRow(songId, index, target, source, 原文)。
//   ③没有草稿也没有来源歌词时给「没有歌词」而不是空白。
// 依赖全部 mock 成纯数据，不碰 IPC / 存储。

const { state, actions } = vi.hoisted(() => ({
    state: {
        song: { id: 'song-1', title: '不然你要我怎样' },
    },
    actions: {
        openDraft: vi.fn(),
        loadFia: vi.fn(),
        loadTranslation: vi.fn(),
        restore: vi.fn(),
        swap: vi.fn(),
        restoreAll: vi.fn(),
        writeLibrary: vi.fn(),
        recognize: vi.fn(),
        aiSplit: vi.fn(),
        reimport: vi.fn(),
        getLocalSong: vi.fn(),
    },
}));

// i18n 配置会在别的 store 里被间接引入，所以只覆盖 useTranslation，其余导出保持原样。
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

vi.mock('@/stores/useLyricsWorkspaceStore', () => ({
    useLyricsWorkspaceStore: (selector: (value: { translationSong: { id: string; title: string } }) => unknown) =>
        selector({ translationSong: state.song }),
}));

vi.mock('@/services/lyrics/lyricsLanguage', async importOriginal => {
    const actual = await importOriginal<Record<string, unknown>>();
    return { ...actual, readTranslationTarget: () => 'zh', userLanguageOfLocale: () => 'zh' };
});

vi.mock('@/services/db', () => ({ getLocalSong: actions.getLocalSong }));

vi.mock('@/services/lyrics/lyricsDraftActions', () => ({
    loadLyricsFiaForSource: actions.loadFia,
    loadCurrentTranslationLines: actions.loadTranslation,
    openTranslationDraft: actions.openDraft,
    recognizeTranslationInDraft: actions.recognize,
    splitTranslationWithAi: actions.aiSplit,
    reimportTranslationDraft: actions.reimport,
    restoreTranslationRow: actions.restore,
    swapTranslationDraft: actions.swap,
    restoreAllTranslationRows: actions.restoreAll,
    writeTranslationToLibrary: actions.writeLibrary,
}));

// 草稿正文是 .fia（folia-lyricdata JSON），不是 LRC：这里造一份最小的合法文档。
const fiaOf = (lines: string[]): string => JSON.stringify({
    format: 'folia-lyricdata',
    version: 1,
    lyrics: {
        lines: lines.map((fullText, index) => ({
            fullText,
            startTime: 1 + index * 4,
            endTime: 4 + index * 4,
            words: [],
        })),
    },
});

const FIA = fiaOf([
    'She got a body like an hourglass她的身体凹凸有致又怎样',
    '她真的什么都好',
    'Every night in my dreams',
]);

let container: HTMLDivElement | null = null;
let root: Root | null = null;

const mount = async () => {
    container = document.createElement('div');
    document.body.appendChild(container);
    root = createRoot(container);
    await act(async () => {
        root?.render(<TranslationSourceSection />);
    });
    await act(async () => {
        await Promise.resolve();
        await Promise.resolve();
        await Promise.resolve();
    });
};

const cells = (selector: string) =>
    Array.from(container?.querySelectorAll(selector) ?? []).map(node => node.textContent?.trim() ?? '');

beforeEach(() => {
    (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
    state.song = { id: 'song-1', title: '不然你要我怎样' };
    actions.openDraft.mockReset().mockResolvedValue({ fia: FIA });
    // 还原之后草稿是「一句合回去的正文 + 这一句记进 restored」；视图必须带着 restored 重排，
    // 否则同一句会被就地再拆一次，界面看起来「点了没反应」（用户 2026-12-11 第 2 条）。
    actions.restore.mockReset().mockResolvedValue({
        fia: fiaOf(['She got a body like an hourglass她的身体凹凸有致又怎样']),
        restored: ['She got a body like an hourglass她的身体凹凸有致又怎样'],
    });
    actions.getLocalSong.mockReset().mockResolvedValue({
        title: '不然你要我怎样',
        importedMetadata: { title: '不然你要我怎样', artistNames: ['陈奕迅'], albumName: '米·闪' },
    });
    actions.loadTranslation.mockReset().mockResolvedValue(null);
    actions.loadFia.mockReset().mockResolvedValue(null);
    actions.swap.mockReset().mockResolvedValue({ fia: fiaOf(['她的身体凹凸有致又怎样', '她真的什么都好']), restored: [] });
    actions.restoreAll.mockReset().mockResolvedValue({
        fia: fiaOf(['She got a body like an hourglass她的身体凹凸有致又怎样', '她真的什么都好', 'Every night in my dreams']),
        restored: ['She got a body like an hourglass她的身体凹凸有致又怎样'],
    });
    actions.writeLibrary.mockReset().mockResolvedValue({ lines: 3, translated: 1 });
    actions.recognize.mockReset();
    actions.aiSplit.mockReset();
    actions.reimport.mockReset().mockResolvedValue({ draft: { fia: FIA, restored: [] } });
});

afterEach(async () => {
    await act(async () => root?.unmount());
    container?.remove();
    container = null;
    root = null;
});

describe('翻译第二步：一行一对', () => {
    it('载入就把行内双语拆成左右两栏，并标明来自草稿', async () => {
        await mount();
        expect(actions.openDraft).toHaveBeenCalledWith('song-1', 'system', 'zh');
        expect(cells('[data-translation-plain-source]')).toEqual([
            'She got a body like an hourglass',
            '她真的什么都好',
            'Every night in my dreams',
        ]);
        expect(cells('[data-translation-plain-target]')).toEqual(['她的身体凹凸有致又怎样', '—', '—']);
        expect(container?.querySelector('[data-translation-from-draft]')).not.toBeNull();
        expect(container?.querySelector('[data-translation-pair-count]')?.textContent).toContain('"pairs":1');
    });

    it('点还原把这行合回一行，参数带上屏幕上的原文', async () => {
        await mount();
        const restore = container?.querySelector('[data-translation-restore="0"]') as HTMLButtonElement | null;
        expect(restore).not.toBeNull();
        await act(async () => {
            restore?.click();
        });
        expect(actions.restore).toHaveBeenCalledWith(
            'song-1',
            0,
            'zh',
            'system',
            'She got a body like an hourglass',
            '她的身体凹凸有致又怎样',
        );
        // 还原完这句只剩一行整句：不带上 restored 重排的话，它会被当场再拆成左右两栏。
        expect(cells('[data-translation-plain-source]')).toEqual([
            'She got a body like an hourglass她的身体凹凸有致又怎样',
        ]);
        expect(cells('[data-translation-plain-target]')).toEqual(['—']);
    });

    it('既没有草稿也没有来源歌词时给「没有歌词」而不是空白', async () => {
        actions.openDraft.mockResolvedValue(null);
        await mount();
        expect(container?.textContent).toContain('lyricsTranslation.plainNoLyrics');
    });
    it('交换原文和译文：整份对调之后列表跟着换', async () => {
        await mount();
        const swap = container?.querySelector('[data-lyrics-workspace-button="translation-swap"]') as HTMLButtonElement | null;
        expect(swap).not.toBeNull();
        await act(async () => {
            swap?.click();
        });
        expect(actions.swap).toHaveBeenCalledWith('song-1', 'zh', 'system');
        expect(cells('[data-translation-plain-source]')).toEqual(['她的身体凹凸有致又怎样', '她真的什么都好']);
    });

    it('一键还原：一次把可还原的行全合回正文', async () => {
        await mount();
        const restoreAll = container?.querySelector('[data-lyrics-workspace-button="translation-restore-all"]') as HTMLButtonElement | null;
        expect(restoreAll).not.toBeNull();
        await act(async () => {
            restoreAll?.click();
        });
        expect(actions.restoreAll).toHaveBeenCalledWith('song-1', 'zh', 'system');
    });

    it('已有译文时点识别不报「没有认出译文」', async () => {
        actions.recognize.mockResolvedValue({
            draft: { fia: FIA, restored: [] },
            pairs: 0,
            inline: 0,
            ambiguous: 0,
            translated: 1,
        });
        await mount();
        const recognize = container?.querySelector('[data-lyrics-workspace-button="translation-recognize"]') as HTMLButtonElement | null;
        expect(recognize).not.toBeNull();
        await act(async () => {
            recognize?.click();
        });
        await act(async () => {
            await Promise.resolve();
            await Promise.resolve();
        });
        expect(container?.querySelector('[data-translation-recognize-note]')?.textContent).toContain('lyricsTranslation.recognizeAlready');
        expect(container?.querySelector('[data-translation-recognize-note]')?.textContent).not.toContain('recognizeNone');
    });

    it('第二步也有「写入曲库」，写完后按来源重读一遍', async () => {
        await mount();
        const write = container?.querySelector('[data-lyrics-workspace-button="translation-source-write-library"]') as HTMLButtonElement | null;
        expect(write).not.toBeNull();
        expect(write?.textContent).toContain('lyricsTranslation.previewWriteLibrary');
        await act(async () => {
            write?.click();
        });
        await act(async () => {
            await Promise.resolve();
            await Promise.resolve();
            await Promise.resolve();
        });
        expect(actions.writeLibrary).toHaveBeenCalledWith('song-1', 'zh', 'system');
        // 写库后草稿已删：再读一次（openDraft 会被重新调用），提示用第 4 步同一句完成文案。
        expect(actions.openDraft).toHaveBeenCalledTimes(2);
        expect(container?.textContent).toContain('lyricsTranslation.previewWriteDone');
    });

    it('AI 识别原文与译文：拆开后左右两栏显示原文和已有译文', async () => {
        const splitFia = JSON.stringify({
            format: 'folia-lyricdata',
            version: 1,
            lyrics: {
                lines: [{
                    fullText: '水面に散った 琥珀の枯れ葉を',
                    translation: '若能抵达你身边',
                    startTime: 1,
                    endTime: 4,
                    words: [],
                }],
            },
        });
        actions.aiSplit.mockResolvedValue({
            ok: true,
            splits: 1,
            lines: 1,
            draft: { fia: splitFia, restored: [] },
        });
        await mount();
        const ai = container?.querySelector('[data-lyrics-workspace-button="translation-ai-split"]') as HTMLButtonElement | null;
        expect(ai).not.toBeNull();
        expect(ai?.textContent).toContain('lyricsTranslation.aiSplit');
        await act(async () => {
            ai?.click();
        });
        await act(async () => {
            await Promise.resolve();
            await Promise.resolve();
        });
        expect(actions.aiSplit).toHaveBeenCalledWith('song-1', 'system', 'zh');
        expect(cells('[data-translation-plain-source]')).toEqual(['水面に散った 琥珀の枯れ葉を']);
        expect(cells('[data-translation-plain-target]')).toEqual(['若能抵达你身边']);
        expect(container?.querySelector('[data-translation-recognize-note]')?.textContent).toContain('lyricsTranslation.aiSplitDone');
    });

    it('切歌后丢弃上一首的 AI 分行结果', async () => {
        const staleFia = JSON.stringify({
            format: 'folia-lyricdata',
            version: 1,
            lyrics: {
                lines: [{
                    fullText: '旧歌原文',
                    translation: '旧歌译文',
                    startTime: 1,
                    endTime: 4,
                    words: [],
                }],
            },
        });
        let resolveSplit: (value: unknown) => void = () => {};
        actions.aiSplit.mockReturnValue(new Promise(resolve => {
            resolveSplit = resolve;
        }));
        actions.openDraft.mockImplementation(async (songId: string) => ({
            fia: songId === 'song-2' ? fiaOf(['新歌唯一一句']) : FIA,
            restored: [],
        }));
        await mount();
        const ai = container?.querySelector('[data-lyrics-workspace-button="translation-ai-split"]') as HTMLButtonElement | null;
        expect(ai).not.toBeNull();
        await act(async () => {
            ai?.click();
        });
        state.song = { id: 'song-2', title: '新歌' };
        await act(async () => {
            root?.render(<TranslationSourceSection />);
            await Promise.resolve();
            await Promise.resolve();
            await Promise.resolve();
        });
        expect(cells('[data-translation-plain-source]')).toEqual(['新歌唯一一句']);
        await act(async () => {
            resolveSplit({ ok: true, splits: 1, lines: 1, draft: { fia: staleFia, restored: [] } });
            await Promise.resolve();
            await Promise.resolve();
        });
        expect(cells('[data-translation-plain-source]')).toEqual(['新歌唯一一句']);
        expect(container?.querySelector('[data-translation-recognize-note]')?.textContent ?? '')
            .not.toContain('lyricsTranslation.aiSplitDone');
    });

    it('切歌后丢弃上一首的还原结果', async () => {
        let resolveRestore: (value: unknown) => void = () => {};
        actions.restore.mockReturnValue(new Promise(resolve => {
            resolveRestore = resolve;
        }));
        actions.openDraft.mockImplementation(async (songId: string) => ({
            fia: songId === 'song-2' ? fiaOf(['新歌唯一一句']) : FIA,
            restored: [],
        }));
        await mount();
        const restore = container?.querySelector('[data-translation-restore="0"]') as HTMLButtonElement | null;
        expect(restore).not.toBeNull();
        await act(async () => {
            restore?.click();
        });
        state.song = { id: 'song-2', title: '新歌' };
        await act(async () => {
            root?.render(<TranslationSourceSection />);
            await Promise.resolve();
            await Promise.resolve();
            await Promise.resolve();
        });
        expect(cells('[data-translation-plain-source]')).toEqual(['新歌唯一一句']);
        await act(async () => {
            resolveRestore({ fia: fiaOf(['旧歌还原结果']), restored: [] });
            await Promise.resolve();
            await Promise.resolve();
        });
        expect(cells('[data-translation-plain-source]')).toEqual(['新歌唯一一句']);
        expect(container?.textContent ?? '').not.toContain('lyricsTranslation.restoreDone');
    });

    it('换源等待中切歌，新歌正常载入且旧结果不覆盖', async () => {
        let resolveReimport: (value: unknown) => void = () => {};
        actions.reimport.mockReturnValue(new Promise(resolve => {
            resolveReimport = resolve;
        }));
        actions.openDraft.mockImplementation(async (songId: string) => ({
            fia: songId === 'song-2' ? fiaOf(['新歌唯一一句']) : FIA,
            restored: [],
        }));
        await mount();
        const sidecar = container?.querySelector('[data-translation-source-tab="sidecar"]') as HTMLButtonElement | null;
        expect(sidecar).not.toBeNull();
        await act(async () => {
            sidecar?.click();
        });
        state.song = { id: 'song-2', title: '新歌' };
        await act(async () => {
            root?.render(<TranslationSourceSection />);
            await Promise.resolve();
            await Promise.resolve();
            await Promise.resolve();
        });
        expect(cells('[data-translation-plain-source]')).toEqual(['新歌唯一一句']);
        await act(async () => {
            resolveReimport({ draft: { fia: fiaOf(['旧歌换源结果']), restored: [] } });
            await Promise.resolve();
            await Promise.resolve();
        });
        expect(cells('[data-translation-plain-source]')).toEqual(['新歌唯一一句']);
        const recognize = container?.querySelector('[data-lyrics-workspace-button="translation-recognize"]') as HTMLButtonElement | null;
        expect(recognize?.disabled).toBe(false);
    });
});
