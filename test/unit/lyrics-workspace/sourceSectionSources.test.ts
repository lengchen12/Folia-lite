// @vitest-environment jsdom
import React, { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { LocalSong, LyricData, SongResult } from '@/types';
import SourceSection from '@/components/lyrics-workspace/sections/SourceSection';

// test/unit/lyrics-workspace/sourceSectionSources.test.ts
// 歌词工作台第 1 步的左栏三个来源（现有内嵌 / 现有外挂 / 现有系统）各是一份独立的词。
// 这里真的把 SourceSection 挂到 jsdom 里：三份同时在库里时三颗按钮都要能点；第 4 步「写入曲库」
// 派发曲库更新事件后，组件必须重新读一次这一行，而不是继续用陈旧的 props。

const { getLocalSongMock, variantsMock, setSectionMock, TEST_LIBRARY_UPDATED_EVENT } = vi.hoisted(() => ({
    getLocalSongMock: vi.fn(),
    variantsMock: vi.fn(),
    setSectionMock: vi.fn(),
    TEST_LIBRARY_UPDATED_EVENT: 'test-local-music-updated',
}));

const songResult = {
    id: 'media-1',
    name: 'My Heart Will Go On',
    durationMs: 311_000,
    localRef: { kind: 'local', songId: 'song-1' },
} as unknown as SongResult;

/** 当前播放的歌：切歌的用例改这里，再让 root 重渲染一次。 */
const songState = vi.hoisted(() => ({ songId: 'song-1' }));
const candidateMock = vi.hoisted(() => ({ read: vi.fn(async (_songId: string) => null as unknown) }));

vi.mock('react-i18next', () => ({
    useTranslation: () => ({ t: (key: string) => key }),
}));

vi.mock('@/stores/usePlaybackStore', () => ({
    usePlaybackStore: (selector: (state: { currentSong: SongResult | null; playQueue: SongResult[] }) => unknown) =>
        selector({
            currentSong: { ...songResult, localRef: { kind: 'local', songId: songState.songId } } as unknown as SongResult,
            playQueue: [],
        }),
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
    LOCAL_MUSIC_UPDATED_EVENT: TEST_LIBRARY_UPDATED_EVENT,
}));

vi.mock('@/services/lyrics/asrLyricsRun', () => ({
    asrLyricsAvailable: async () => false,
    cancelAsrLyricsGeneration: vi.fn(),
    generateAsrLyrics: vi.fn(),
}));

vi.mock('@/services/lyrics/lyricsDraft', () => ({
    saveLyricsDraft: vi.fn(async () => null),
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
    readLyricsCandidate: candidateMock.read,
    writeLyricsCandidate: vi.fn(async () => undefined),
}));

const buildLocalSong = (overrides: Partial<LocalSong> = {}): LocalSong => ({
    id: 'song-1',
    fileName: 'My Heart Will Go On.flac',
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

const sourceButtons = () => Array.from(
    container.querySelectorAll<HTMLButtonElement>('button[data-source-switch]'),
);

beforeEach(() => {
    (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
    songState.songId = 'song-1';
    candidateMock.read.mockReset();
    candidateMock.read.mockResolvedValue(null);
    getLocalSongMock.mockReset();
    variantsMock.mockReset();
    setSectionMock.mockReset();
    getLocalSongMock.mockResolvedValue(buildLocalSong({
        hasEmbeddedLyrics: true,
        hasLocalSidecarLyrics: true,
        hasLocalLyrics: true,
        localLyricsOrigin: 'upload',
    }));
    variantsMock.mockResolvedValue({
        sidecar: lyricsOf('外挂'),
        system: lyricsOf('写回'),
        embedded: lyricsOf('内嵌'),
    });
});

afterEach(() => {
    act(() => root.unmount());
    container.remove();
    document.body.innerHTML = '';
});

describe('歌词工作台第 1 步的三个来源', () => {
    it('外挂 / 系统 / 内嵌同时存在时三颗来源按钮都亮', async () => {
        await renderSection();

        const buttons = sourceButtons();
        expect(buttons.map(button => button.dataset.sourceSwitch)).toEqual(['embedded', 'local', 'system']);
        expect(buttons.every(button => button.hasAttribute('data-source-present'))).toBe(true);
        expect(buttons.every(button => button.disabled)).toBe(false);
        expect(getLocalSongMock).toHaveBeenCalledWith('song-1');
    });

    it('只有外挂时不点亮内嵌与系统，且左栏显示外挂的时间戳', async () => {
        variantsMock.mockResolvedValue({ sidecar: lyricsOf('外挂'), system: null, embedded: null });

        await renderSection();

        const buttons = sourceButtons();
        expect(buttons[0].hasAttribute('data-source-present')).toBe(false); // embedded
        expect(buttons[1].hasAttribute('data-source-present')).toBe(true); // local = 外挂
        expect(buttons[2].hasAttribute('data-source-present')).toBe(false); // system
        const leftText = container.querySelector('[data-lyrics-source-pane="existing"]')?.textContent ?? '';
        expect(leftText).toContain('[00:01.00] 外挂');
    });

    it('写库事件后重新读库，新出现的来源会点亮（不靠陈旧 props）', async () => {
        variantsMock.mockResolvedValueOnce({ sidecar: lyricsOf('外挂'), system: null, embedded: null });
        await renderSection();
        expect(sourceButtons()[2].hasAttribute('data-source-present')).toBe(false);

        variantsMock.mockResolvedValue({
            sidecar: lyricsOf('外挂'),
            system: lyricsOf('写回'),
            embedded: lyricsOf('内嵌'),
        });
        await act(async () => {
            window.dispatchEvent(new Event(TEST_LIBRARY_UPDATED_EVENT));
        });
        await flush();

        expect(getLocalSongMock).toHaveBeenCalledTimes(2);
        expect(variantsMock).toHaveBeenCalledTimes(2);
        expect(sourceButtons().every(button => button.hasAttribute('data-source-present'))).toBe(true);
    });

    it('切到没有草稿的歌时清空右栏，上一首的候选词不会留下来', async () => {
        candidateMock.read.mockImplementation(async (songId: string) => (
            songId === 'song-1' ? { text: '第一首的候选词', channel: 'import', timed: false } : null
        ));
        await renderSection();
        const candidateBox = () => container.querySelector<HTMLTextAreaElement>('textarea[data-lyrics-source-pane="candidate"]');
        expect(candidateBox()?.value).toBe('第一首的候选词');

        songState.songId = 'song-2';
        await act(async () => {
            root.render(React.createElement(SourceSection));
        });
        await flush();

        expect(candidateBox()?.value).toBe('');
    });
});
