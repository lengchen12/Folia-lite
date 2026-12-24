// @vitest-environment jsdom
import React, { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { LocalSong, LyricData, SongResult } from '@/types';
import SourceSection from '@/components/lyrics-workspace/sections/SourceSection';

// test/unit/lyrics-workspace/sourceSectionCleanAndPanes.test.ts
// 第 1 步新增的两件事，都在真实挂载的组件上验：
//   ①「清洗」按钮：把右栏候选（带行首章）解析回行、过 cleanLyricSheet、再写回右栏，
//     译文用 `// 译文` 标记行挂在上一行后面；此时「用作新歌词」必须落成带时间轴的草稿，
//     而且译文进 translation 字段，不能把 `[mm:ss.xx]` 或 `//` 当成歌词正文。
//   ②两栏「忠实显示」：左栏有行时间/译文/注音/逐字时间就都摊开；右栏下面的只读预览
//     只要候选自带这些信息（而不是只有听写留下的逐字稿）就要渲染。
// 依赖的模块全部 mock 成纯数据，避免碰 IPC / 主进程缓存。

const {
    getLocalSongMock,
    variantsMock,
    setSectionMock,
    saveLyricsDraftMock,
    readLyricsCandidateMock,
    writeLyricsCandidateMock,
    PANE_LABELS,
} = vi.hoisted(() => {
    // 三个新前缀键给真中文：这两段断言的是「人看见什么」，不是键名。
    const labels: Record<string, string> = {
        'lyricsWorkspace.sourceLineTranslation': '译文：',
        'lyricsWorkspace.sourceLineWords': '逐字：',
    };
    return {
        getLocalSongMock: vi.fn(),
        variantsMock: vi.fn(),
        setSectionMock: vi.fn(),
        saveLyricsDraftMock: vi.fn(),
        readLyricsCandidateMock: vi.fn(),
        writeLyricsCandidateMock: vi.fn(),
        PANE_LABELS: labels,
    };
});

const songResult = {
    id: 'media-1',
    name: '夜风',
    durationMs: 200_000,
    localRef: { kind: 'local', songId: 'song-1' },
} as unknown as SongResult;

// 参数字段要能看见：清洗提示带 `n`、行数提示带 `count`，直接 JSON 出来最方便断言。
vi.mock('react-i18next', () => ({
    useTranslation: () => ({
        t: (key: string, params?: Record<string, unknown>) => {
            if (params) return `${key} ${JSON.stringify(params)}`;
            return PANE_LABELS[key] ?? key;
        },
    }),
}));

vi.mock('@/stores/usePlaybackStore', () => ({
    usePlaybackStore: (selector: (state: { currentSong: SongResult | null; playQueue: SongResult[] }) => unknown) =>
        selector({ currentSong: songResult, playQueue: [songResult] }),
}));

vi.mock('@/stores/useLyricSettingsStore', () => ({
    useLyricSettingsStore: (selector: (state: { localLyricsPriority: 'local' | 'embedded' }) => unknown) =>
        selector({ localLyricsPriority: 'local' }),
}));

vi.mock('@/stores/useLyricsWorkspaceStore', () => ({
    useLyricsWorkspaceStore: (selector: (state: { setSection: typeof setSectionMock }) => unknown) =>
        selector({ setSection: setSectionMock }),
}));

vi.mock('@/services/db', () => ({
    getLocalSong: getLocalSongMock,
}));

vi.mock('@/utils/lyrics/localSongLyrics', () => ({
    resolveLocalSongLyricVariants: variantsMock,
}));

vi.mock('@/services/localMusicService', () => ({
    LOCAL_MUSIC_UPDATED_EVENT: 'test-local-music-updated',
}));

vi.mock('@/services/lyrics/asrLyricsRun', () => ({
    asrLyricsAvailable: async () => false,
    cancelAsrLyricsGeneration: vi.fn(),
    generateAsrLyrics: vi.fn(),
}));

vi.mock('@/services/lyrics/lyricsDraft', () => ({
    saveLyricsDraft: saveLyricsDraftMock,
}));

vi.mock('@/services/lyrics/lyricsDraftActions', () => ({
    loadCurrentLyricsFia: vi.fn(async () => null),
}));

vi.mock('@/services/aiText', () => ({
    isLyricLookupAvailable: () => false,
}));

vi.mock('@/services/lyrics/lyricsImport', () => ({
    importLyricsFileIntoDraft: vi.fn(),
}));

vi.mock('@/services/lyrics/lyricsLookup', () => ({
    lookupLyricsForSong: vi.fn(),
    saveTextDraft: vi.fn(),
}));

vi.mock('@/services/lyrics/lyricsCandidateCache', () => ({
    clearLyricsCandidate: vi.fn(async () => undefined),
    readLyricsCandidate: readLyricsCandidateMock,
    writeLyricsCandidate: writeLyricsCandidateMock,
}));

const buildLocalSong = (overrides: Partial<LocalSong> = {}): LocalSong => ({
    id: 'song-1',
    fileName: '夜风.flac',
    fileSize: 1024,
    ...overrides,
} as LocalSong);

const lyricsOf = (...texts: string[]): LyricData => ({
    lines: texts.map((text, index) => ({
        fullText: text,
        startTime: index + 1,
        endTime: index + 1.5,
    })),
    isWordByWord: false,
} as unknown as LyricData);

// 一份「什么都有」的现有歌词：行时间、译文、注音、逐字时间。
const richLyrics = (): LyricData => ({
    lines: [
        {
            fullText: '甲乙',
            startTime: 1,
            endTime: 2,
            translation: 'AB',
            words: [
                { text: '甲', startTime: 1, endTime: 1.4 },
                { text: '乙', startTime: 1.5, endTime: 2 },
            ],
        },
        { fullText: '丙丁', startTime: 3, endTime: 4 },
    ],
    isWordByWord: true,
} as unknown as LyricData);

const flush = async () => {
    await act(async () => {
        await new Promise(resolve => setTimeout(resolve, 0));
    });
};

let container: HTMLDivElement;
let root: Root;

const renderSection = async () => {
    container = document.createElement('div');
    document.body.appendChild(container);
    root = createRoot(container);
    await act(async () => {
        root.render(React.createElement(SourceSection));
    });
    await flush();
};

const button = (testId: string) => container.querySelector<HTMLButtonElement>(
    `button[data-lyrics-workspace-button="${testId}"]`,
);
const candidateTextarea = () => container.querySelector<HTMLTextAreaElement>(
    'textarea[data-lyrics-source-pane="candidate"]',
);
const click = async (testId: string) => {
    await act(async () => {
        button(testId)?.click();
    });
    await flush();
};

// 「使用现有歌词」把左栏那份搬进右栏，右栏行首才有 `[mm:ss.xx]` 章。
const useExisting = () => click('use-existing');
const cleanSheet = () => click('clean-sheet');
const chooseSingingLanguage = async (language: 'zh' | 'en' | 'auto') => {
    const option = container.querySelector<HTMLButtonElement>(
        `[data-singing-language-option="${language}"]`,
    );
    await act(async () => {
        option?.dispatchEvent(new MouseEvent('click', { bubbles: true }));
    });
    await flush();
};

beforeEach(() => {
    (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
    window.localStorage.clear();
    getLocalSongMock.mockReset();
    variantsMock.mockReset();
    setSectionMock.mockReset();
    saveLyricsDraftMock.mockReset();
    readLyricsCandidateMock.mockReset();
    writeLyricsCandidateMock.mockReset();
    getLocalSongMock.mockResolvedValue(buildLocalSong({ hasLocalSidecarLyrics: true }));
    variantsMock.mockResolvedValue({ sidecar: lyricsOf('外挂'), system: null, embedded: null });
    saveLyricsDraftMock.mockResolvedValue(null);
    readLyricsCandidateMock.mockResolvedValue(null);
    writeLyricsCandidateMock.mockResolvedValue(undefined);
});

afterEach(() => {
    act(() => root.unmount());
    container.remove();
    document.body.innerHTML = '';
});

describe('第 1 步「清洗」按钮', () => {
    it('候选为空时禁用，取到候选后可用', async () => {
        await renderSection();
        expect(button('clean-sheet')?.disabled).toBe(true);

        await useExisting();
        expect(button('clean-sheet')?.disabled).toBe(false);
    });

    it('清洗按脚本切段：演唱语言留在正文，另一段写成 // 译文行，并提示规范了几行', async () => {
        // 7 个汉字对 5 个拉丁字母：演唱语言判成中文，hello 被拆到翻译。
        variantsMock.mockResolvedValue({
            sidecar: lyricsOf('夜风起的时候 hello'),
            system: null,
            embedded: null,
        });
        await renderSection();
        await useExisting();
        expect(candidateTextarea()?.value).toBe('[00:01.00] 夜风起的时候 hello');

        await cleanSheet();

        expect(candidateTextarea()?.value).toBe('[00:01.00] 夜风起的时候\n// hello');
        // 提示里带 changedLines，且右栏仍可编辑（不是只读）。
        expect(container.textContent).toContain('lyricsWorkspace.sourceCleaned');
        expect(container.textContent).toContain('"n":1');
        expect(candidateTextarea()?.readOnly).toBe(false);
        expect(button('clean-sheet')?.disabled).toBe(false);
    });

    it('清洗后「用作新歌词」把译文放进 translation，正文里没有时间戳与标记行', async () => {
        variantsMock.mockResolvedValue({
            sidecar: lyricsOf('夜风起的时候 hello'),
            system: null,
            embedded: null,
        });
        await renderSection();
        await useExisting();
        await cleanSheet();

        await click('apply-new-lyrics');

        expect(saveLyricsDraftMock).toHaveBeenCalledTimes(1);
        const draft = saveLyricsDraftMock.mock.calls[0][0] as { songId: string; fia: string; refined: boolean };
        expect(draft.songId).toBe('song-1');
        const document = JSON.parse(draft.fia) as {
            lyrics: { lines: { fullText: string; startTime: number; translation?: string }[] };
        };
        expect(document.lyrics.lines).toHaveLength(1);
        expect(document.lyrics.lines[0].fullText).toBe('夜风起的时候');
        expect(document.lyrics.lines[0].translation).toBe('hello');
        expect(document.lyrics.lines[0].startTime).toBe(1);
        expect(setSectionMock).toHaveBeenCalledWith('content');
    });

    it('候选缓存按 manual + timed 写回，关掉面板再回来不会丢清洗结果', async () => {
        variantsMock.mockResolvedValue({
            sidecar: lyricsOf('夜风起的时候 hello'),
            system: null,
            embedded: null,
        });
        await renderSection();
        await useExisting();
        await cleanSheet();

        // rememberCandidate 有 400ms 防抖；等它落地。
        await act(async () => {
            await new Promise(resolve => setTimeout(resolve, 450));
        });

        const last = writeLyricsCandidateMock.mock.calls.at(-1) as unknown as [
            string,
            { text: string; channel: string; timed: boolean },
        ];
        expect(last[0]).toBe('song-1');
        expect(last[1].channel).toBe('manual');
        expect(last[1].timed).toBe(true);
        expect(last[1].text).toBe('[00:01.00] 夜风起的时候\n// hello');
    });
});

describe('第 1 步：一个来源一张纸，右栏只有一个框', () => {
    it('左栏把逐字时间写在字缝里，不再单起一行', async () => {
        variantsMock.mockResolvedValue({ sidecar: richLyrics(), system: null, embedded: null });
        await renderSection();
        await useExisting();

        const left = container.querySelector('[data-lyrics-source-pane="existing"]')?.textContent ?? '';
        // 行首章 + 正文 + 字缝里的逐字章，一行说完，不再有「逐字：甲 00:01.00 | 乙 00:01.50」这种副行。
        expect(left).toContain('[00:01.00] 甲<00:01.50>乙');
        expect(left).toContain('译文：AB');
        expect(container.querySelector('[data-lyrics-source-line-words]')).toBeNull();
        // 第二行只有时间与正文，缺哪项就不显示哪项。
        expect(container.querySelector('[data-lyrics-source-line-translation="1"]')).toBeNull();
    });

    it('右栏只有一个文本框：逐字时间就是正文的一部分', async () => {
        variantsMock.mockResolvedValue({ sidecar: richLyrics(), system: null, embedded: null });
        await renderSection();
        await useExisting();

        // 右栏不再有第二块只读预览——逐字时间写进了文本本身。
        expect(container.querySelector('[data-lyrics-source-words]')).toBeNull();
        expect(container.querySelectorAll('textarea')).toHaveLength(1);
        const value = candidateTextarea()?.value ?? '';
        expect(value).toContain('[00:01.00] 甲<00:01.50>乙');
        expect(value).toContain('// AB');
    });

    it('纯文本候选也不多一块：只有一个框', async () => {
        readLyricsCandidateMock.mockResolvedValue({ text: '只是纯文本', channel: 'manual', timed: false });

        await renderSection();

        expect(candidateTextarea()?.value).toBe('只是纯文本');
        expect(container.querySelector('[data-lyrics-source-words]')).toBeNull();
        expect(container.querySelectorAll('textarea')).toHaveLength(1);
    });
});

describe('演唱语言三档', () => {
    it('点一下就换高亮，并按歌记住', async () => {
        variantsMock.mockResolvedValue({ sidecar: richLyrics(), system: null, embedded: null });
        await renderSection();

        const zh = () => container.querySelector('[data-singing-language-option="zh"]');
        const auto = () => container.querySelector('[data-singing-language-option="auto"]');
        expect(auto()?.hasAttribute('data-active')).toBe(true);
        expect(zh()?.hasAttribute('data-active')).toBe(false);

        await act(async () => {
            zh()?.dispatchEvent(new MouseEvent('click', { bubbles: true }));
        });
        await flush();

        expect(zh()?.hasAttribute('data-active')).toBe(true);
        expect(auto()?.hasAttribute('data-active')).toBe(false);
        expect(window.localStorage.getItem('lyrics_singing_language_v1')).toContain('zh');
    });

    it('点名中文后按原文语言规则处理：译文列当正文、原文降为注释', async () => {
        variantsMock.mockResolvedValue({ sidecar: richLyrics(), system: null, embedded: null });
        await renderSection();
        await chooseSingingLanguage('zh');
        await useExisting();

        expect(container.querySelectorAll('[data-lyrics-source-unsung]').length).toBe(1);
        expect(container.querySelectorAll('[data-lyrics-source-sung]').length).toBe(1);
        expect(candidateTextarea()?.value).toBe('[00:01.00] AB\n// 甲乙\n[00:03.00] 丙丁');

        await click('apply-new-lyrics');

        const draft = saveLyricsDraftMock.mock.calls[0][0] as { fia: string };
        const document = JSON.parse(draft.fia) as {
            lyrics: { lines: { fullText: string; translation?: string }[] };
        };
        expect(document.lyrics.lines[0].fullText).toBe('AB');
        expect(document.lyrics.lines[0].translation).toBe('甲乙');
        expect(document.lyrics.lines[1].fullText).toBe('丙丁');
    });

    it('点英文或保持自动时保留原文正文，不换位译文', async () => {
        const cover: LyricData = {
            lines: [
                { fullText: 'Hello world', startTime: 1, endTime: 2, translation: '你好世界' },
                { fullText: 'Second line', startTime: 3, endTime: 4, translation: '第二行' },
            ],
            isWordByWord: false,
        } as unknown as LyricData;
        variantsMock.mockResolvedValue({ sidecar: cover, system: null, embedded: null });
        await renderSection();
        await chooseSingingLanguage('en');
        await useExisting();

        expect(container.querySelector('[data-lyrics-source-unsung]')).toBeNull();
        expect(container.querySelector('[data-lyrics-source-sung]')).toBeNull();
        expect(candidateTextarea()?.value).toBe('[00:01.00] Hello world\n// 你好世界\n[00:03.00] Second line\n// 第二行');

        await click('apply-new-lyrics');
        const draft = saveLyricsDraftMock.mock.calls[0][0] as { fia: string };
        const document = JSON.parse(draft.fia) as {
            lyrics: { lines: { fullText: string; translation?: string }[] };
        };
        expect(document.lyrics.lines[0].fullText).toBe('Hello world');
        expect(document.lyrics.lines[0].translation).toBe('你好世界');
    });

    it('点名中文演唱后，清洗按中文切段：英文再多也不会把中文当译文', async () => {
        // 汉字只有 2 个，拉丁字母有 10 个；不传演唱语言时清洗器会按拉丁语占多数把中文切进译文。
        variantsMock.mockResolvedValue({ sidecar: lyricsOf('夜风 hello world'), system: null, embedded: null });
        await renderSection();
        await chooseSingingLanguage('zh');
        await useExisting();
        await cleanSheet();

        expect(candidateTextarea()?.value).toBe('[00:01.00] 夜风\n// hello world');

        await click('apply-new-lyrics');
        const draft = saveLyricsDraftMock.mock.calls[0][0] as { fia: string };
        const document = JSON.parse(draft.fia) as {
            lyrics: { lines: { fullText: string; translation?: string }[] };
        };
        expect(document.lyrics.lines[0].fullText).toBe('夜风');
        expect(document.lyrics.lines[0].translation).toBe('hello world');
    });

    it('点名中文演唱时，外文原词 + 中文译文把译文当正文，英文原文降为注释', async () => {
        const cover: LyricData = {
            lines: [
                { fullText: 'Hello world', startTime: 1, endTime: 2, translation: '你好世界' },
                { fullText: 'Second line', startTime: 3, endTime: 4, translation: '第二行' },
            ],
            isWordByWord: false,
        } as unknown as LyricData;
        variantsMock.mockResolvedValue({ sidecar: cover, system: null, embedded: null });
        await renderSection();
        await chooseSingingLanguage('zh');

        expect(container.querySelectorAll('[data-lyrics-source-unsung]').length).toBe(2);
        expect(container.querySelectorAll('[data-lyrics-source-sung]').length).toBe(2);

        await useExisting();
        expect(candidateTextarea()?.value).toBe('[00:01.00] 你好世界\n// Hello world\n[00:03.00] 第二行\n// Second line');

        await click('apply-new-lyrics');
        const draft = saveLyricsDraftMock.mock.calls.at(-1)?.[0] as { fia: string };
        const document = JSON.parse(draft.fia) as {
            lyrics: { lines: { fullText: string; translation?: string }[] };
        };
        expect(document.lyrics.lines[0].fullText).toBe('你好世界');
        expect(document.lyrics.lines[0].translation).toBe('Hello world');
        expect(document.lyrics.lines[1].fullText).toBe('第二行');
        expect(document.lyrics.lines[1].translation).toBe('Second line');
    });
});
