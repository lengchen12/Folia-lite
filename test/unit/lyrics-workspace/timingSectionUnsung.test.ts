// @vitest-environment jsdom
import React, { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { LyricData, SongResult } from '@/types';
import { buildFoliaLyricDocument, serializeFoliaLyricDocument } from '@/utils/lyrics/foliaLyricDocument';
import TimingSection from '@/components/lyrics-workspace/sections/TimingSection';

// test/unit/lyrics-workspace/timingSectionUnsung.test.ts
// 第 3 步的「未参与对齐的行数」：wordTimingRun 已经算出整行落在人声区间外的行（unsung.lines），
// 这里只验组件把它接上并写进状态文案——否则用户会把「这一行没唱、跳过了」当成「对齐跑坏了」。
// 逐字生成、草稿读写、起点标记、时间轴全部 mock；时间轴本身有 lineTimelineProofreading 管。

const {
    generateWordTimingLyricsMock,
    saveLyricsDraftMock,
    loadWorkspaceLyricsMock,
} = vi.hoisted(() => ({
    generateWordTimingLyricsMock: vi.fn(),
    saveLyricsDraftMock: vi.fn(),
    loadWorkspaceLyricsMock: vi.fn(),
}));

const songResult = {
    id: 'media-1',
    name: '夜风',
    durationMs: 200_000,
    localRef: { kind: 'local', songId: 'song-1' },
} as unknown as SongResult;

vi.mock('react-i18next', () => ({
    // i18n/config.ts 会在 import 链上调用 initReactI18next，缺了这一个导出整个文件都起不来。
    initReactI18next: { type: '3rdParty', init: () => undefined },
    useTranslation: () => ({
        t: (key: string, params?: Record<string, unknown>) => (
            params ? `${key} ${JSON.stringify(params)}` : key
        ),
    }),
}));

vi.mock('framer-motion', () => ({
    useMotionValueEvent: vi.fn(),
}));

vi.mock('@/stores/usePlaybackStore', () => ({
    usePlaybackStore: (selector: (state: { currentSong: SongResult; playerState: string }) => unknown) =>
        selector({ currentSong: songResult, playerState: 'paused' }),
}));

vi.mock('@/stores/motionSignals', () => ({
    currentTime: {},
}));

vi.mock('@/player/playerSeekCommands', () => ({
    seekPlaybackNow: vi.fn(),
}));

vi.mock('@/player/playerCommands', () => ({
    togglePlayback: vi.fn(),
}));

vi.mock('@/services/lyrics/wordTimingRun', () => ({
    generateWordTimingLyrics: generateWordTimingLyricsMock,
    cancelWordTimingGeneration: vi.fn(),
}));

vi.mock('@/services/lyrics/lyricsDraft', () => ({
    saveLyricsDraft: saveLyricsDraftMock,
    deleteLyricsDraft: vi.fn(async () => undefined),
}));

vi.mock('@/services/lyrics/lyricsDraftActions', () => ({
    loadWorkspaceLyrics: loadWorkspaceLyricsMock,
}));

vi.mock('@/services/lyrics/textTimingRun', () => ({
    alignTextToAudio: vi.fn(),
}));

vi.mock('@/services/lyrics/lyricAnchor', () => ({
    readLyricAnchor: vi.fn(async () => ({ lineIndex: 0, text: '第一行' })),
    resolveAnchorLine: vi.fn(() => 0),
    writeLyricAnchor: vi.fn(async () => undefined),
    clearLyricAnchor: vi.fn(async () => undefined),
}));

vi.mock('@/services/lyrics/transcriptWindowPreference', () => ({
    readSingleTranscriptWindow: () => 'standard',
    saveSingleTranscriptWindow: vi.fn(),
}));

vi.mock('@/services/lyrics/timingEvidence', () => ({
    readTimingEvidence: () => null,
}));

// 时间轴是重组件（canvas/motion），这一页只关心状态文案；它自己的行为有别的测试管。
vi.mock('@/components/lyrics-workspace/LineTimeline', () => ({
    default: () => React.createElement('div', { 'data-line-timeline': '' }),
}));

vi.mock('@/components/lyrics-workspace/testTiming', () => ({
    activeLineIndexAt: () => -1,
}));

const lyricsWithWords = (): LyricData => ({
    lines: [{
        fullText: '第一行',
        startTime: 1,
        endTime: 2,
        words: [{ text: '第一行', startTime: 1, endTime: 2 }],
    }],
    isWordByWord: true,
} as unknown as LyricData);

const fiaOf = (lyrics: LyricData) => serializeFoliaLyricDocument(
    buildFoliaLyricDocument(lyrics, { song: { title: '夜风' }, source: 'local' }),
);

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
        root.render(React.createElement(TimingSection));
    });
    await flush();
};

const clickWordTiming = async () => {
    await act(async () => {
        container.querySelector<HTMLButtonElement>('button[data-lyrics-workspace-button="word-timing"]')?.click();
    });
    await flush();
    await flush();
};

beforeEach(() => {
    (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
    generateWordTimingLyricsMock.mockReset();
    saveLyricsDraftMock.mockReset();
    loadWorkspaceLyricsMock.mockReset();
    saveLyricsDraftMock.mockResolvedValue(null);
    loadWorkspaceLyricsMock.mockResolvedValue({ fia: fiaOf(lyricsWithWords()), draft: null });
    generateWordTimingLyricsMock.mockResolvedValue({
        ok: true,
        fia: fiaOf(lyricsWithWords()),
        alignedLines: 1,
        totalLines: 3,
        lineDrift: { lines: 0, worstSeconds: 0 },
        lineStartDrift: { lines: 0, worstSeconds: 0 },
        trimmed: { lines: 0, worstSeconds: 0 },
        unsung: { lines: 2 },
    });
});

afterEach(() => {
    act(() => root.unmount());
    container.remove();
    document.body.innerHTML = '';
});

describe('第 3 步「未参与对齐的行数」', () => {
    it('有任何行整行落在人声区间外时，状态里报出这个行数', async () => {
        await renderSection();
        await clickWordTiming();

        expect(generateWordTimingLyricsMock).toHaveBeenCalledTimes(1);
        expect(container.textContent).toContain('lyricsWorkspace.timingUnsung');
        expect(container.textContent).toContain('"n":2');
    });

    it('没有跳过的行时不显示这条提示，仍然报已写好的行数', async () => {
        generateWordTimingLyricsMock.mockResolvedValue({
            ok: true,
            fia: fiaOf(lyricsWithWords()),
            alignedLines: 1,
            totalLines: 1,
            lineDrift: { lines: 0, worstSeconds: 0 },
            lineStartDrift: { lines: 0, worstSeconds: 0 },
            trimmed: { lines: 0, worstSeconds: 0 },
            unsung: { lines: 0 },
        });

        await renderSection();
        await clickWordTiming();

        expect(container.textContent).toContain('lyricsWorkspace.timingDraftSaved');
        expect(container.textContent).not.toContain('lyricsWorkspace.timingUnsung');
    });

    it('行首偏差存在时优先报偏差（unsung 让位，不叠两条）', async () => {
        generateWordTimingLyricsMock.mockResolvedValue({
            ok: true,
            fia: fiaOf(lyricsWithWords()),
            alignedLines: 1,
            totalLines: 3,
            lineDrift: { lines: 0, worstSeconds: 0 },
            lineStartDrift: { lines: 2, worstSeconds: 0.42 },
            trimmed: { lines: 0, worstSeconds: 0 },
            unsung: { lines: 1 },
        });

        await renderSection();
        await clickWordTiming();

        expect(container.textContent).toContain('lyricsWorkspace.timingLineStartDrift');
        expect(container.textContent).not.toContain('lyricsWorkspace.timingUnsung');
    });
});
