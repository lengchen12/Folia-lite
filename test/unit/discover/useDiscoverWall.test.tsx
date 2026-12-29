// @vitest-environment jsdom
import React, { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('react-i18next', async () => {
    const actual = (await vi.importActual('react-i18next')) as Record<string, unknown>;
    return {
        ...actual,
        useTranslation: () => ({ t: (key: string) => key, i18n: { language: 'en' } }),
    };
});
vi.mock('../../../src/services/discover/loadDiscover', () => ({
    loadDiscoverData: vi.fn(),
}));
vi.mock('../../../src/services/discover/discoverSnapshot', () => ({
    readDiscoverSnapshot: vi.fn(),
    saveDiscoverSnapshot: vi.fn(),
}));
vi.mock('../../../src/services/playbackAdapters', () => ({
    buildLocalQueue: (songs: unknown[]) => songs,
}));
const reviewMocks = vi.hoisted(() => ({
    ensureTodayReview: vi.fn(),
    readTodayReviewPreview: vi.fn(),
    todayReviewSignature: vi.fn(({ day, nonce }: { day: string; nonce: number }) => `${day}#${nonce}`),
}));
vi.mock('../../../src/services/discover/todayReview', () => reviewMocks);

import { useDiscoverWall, type SmartPlaylistWall } from '../../../src/components/app/lattice/useDiscoverWall';
import { loadDiscoverData, type DiscoverData } from '../../../src/services/discover/loadDiscover';
import { readDiscoverSnapshot, saveDiscoverSnapshot, type DiscoverSnapshot } from '../../../src/services/discover/discoverSnapshot';
import { smartPlaylistOf } from '../../../src/services/discover/smartPlaylists';
import { dayKeyOf } from '../../../src/services/discover/seededDraw';
import { useAppViewStore } from '../../../src/stores/useAppViewStore';
import { useSmartPlaylistSettingsStore } from '../../../src/stores/useSmartPlaylistSettingsStore';
import type { LocalSong } from '../../../src/types';
import type { DiscoverSection } from '../../../src/types/localDiscover';

// test/unit/discover/useDiscoverWall.test.tsx
// 探索墙的首屏快照与「读库失败不写快照」：读库成功才在 1200ms 后落盘；
// 读库失败时墙是空页（loading 结束、给出空文案），绝不把空墙写回快照；
// 先有旧快照时首屏标 stale，真库结果到了就替换。

const NOW = new Date(2026, 11, 16, 12, 0, 0).getTime();
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
let root: Root | null = null;

const song = (id: string): LocalSong => ({
    id,
    fileName: `${id}.flac`,
    filePath: `Lib/${id}.flac`,
    folderName: 'Lib',
    title: id,
    titleOrigin: 'import',
    importedMetadata: { title: id, titleSource: 'embedded', artistNames: [] },
    duration: 240_000,
    fileSize: 1,
    mimeType: 'audio/flac',
    addedAt: NOW,
});

const emptyData = (): DiscoverData => ({
    songs: [],
    events: [],
    daily: [],
    mutedIds: new Set<string>(),
    now: NOW,
});

const freshSongData = (): DiscoverData => ({
    songs: [song('fresh-a'), song('fresh-b')],
    events: [],
    daily: [],
    mutedIds: new Set<string>(),
    now: NOW,
});

const section = (songs: LocalSong[]): DiscoverSection => ({
    id: 'discover-new-arrivals',
    titleKey: 'home.discoverNew',
    songs,
});

const snapshotOf = (sections: DiscoverSection[]): DiscoverSnapshot => ({
    version: 1,
    playlist: 'new',
    nonce: 0,
    day: dayKeyOf(NOW),
    savedAt: NOW - 60_000,
    sections,
});

const sleep = (ms: number) => act(async () => {
    await new Promise(resolve => setTimeout(resolve, ms));
});

const mount = () => {
    let wall: SmartPlaylistWall | null = null;
    function Probe() {
        wall = useDiscoverWall({ isOn: true });
        return null;
    }
    root = createRoot(document.createElement('div'));
    act(() => root!.render(React.createElement(Probe)));
    return () => {
        if (wall === null) throw new Error('wall not mounted');
        return wall;
    };
};

const flushMicrotasks = () => act(async () => {
    await Promise.resolve();
    await Promise.resolve();
    await new Promise(resolve => setTimeout(resolve, 0));
});

beforeEach(() => {
    vi.clearAllMocks();
    vi.mocked(readDiscoverSnapshot).mockResolvedValue(null);
    vi.mocked(saveDiscoverSnapshot).mockResolvedValue(undefined);
    reviewMocks.ensureTodayReview.mockReturnValue(new Promise(() => {}));
    reviewMocks.readTodayReviewPreview.mockResolvedValue(null);
    useAppViewStore.setState({ discoverPlaylist: 'new', discoverNonce: 0 });
});

afterEach(() => {
    act(() => root?.unmount());
    root = null;
});

describe('useDiscoverWall — snapshot saving', () => {
    it('does not save the empty wall when reading the library failed', async () => {
        vi.mocked(loadDiscoverData).mockRejectedValue(new Error('database closed'));
        const wall = mount();
        await flushMicrotasks();

        expect(wall().loading).toBe(false);
        expect(wall().stale).toBe(false);
        expect(wall().sections).toEqual([]);
        expect(wall().emptyText).toBe(smartPlaylistOf('new').emptyKey);
        // A broken read must not write an empty wall back as the next launch's snapshot.
        await sleep(1400);
        expect(saveDiscoverSnapshot).not.toHaveBeenCalled();
    });

    it('does not resurrect an old snapshot as if it were fresh when only the read failed', async () => {
        vi.mocked(readDiscoverSnapshot).mockResolvedValue(snapshotOf([section([song('old-a')])]));
        vi.mocked(loadDiscoverData).mockRejectedValue(new Error('database closed'));
        const wall = mount();
        await flushMicrotasks();

        expect(wall().sections).toEqual([]);
        expect(wall().emptyText).toBe(smartPlaylistOf('new').emptyKey);
        await sleep(1400);
        expect(saveDiscoverSnapshot).not.toHaveBeenCalled();
    });

    it('saves the wall 1200ms after a successful read', async () => {
        vi.mocked(loadDiscoverData).mockResolvedValue(freshSongData());
        const wall = mount();
        await flushMicrotasks();

        expect(wall().loading).toBe(false);
        expect(wall().stale).toBe(false);
        expect(wall().sections.length).toBeGreaterThan(0);
        expect(loadDiscoverData).toHaveBeenCalledWith(expect.objectContaining({ playlist: 'new' }));
        expect(saveDiscoverSnapshot).not.toHaveBeenCalled();

        await sleep(1300);
        expect(saveDiscoverSnapshot).toHaveBeenCalledTimes(1);
        expect(saveDiscoverSnapshot).toHaveBeenCalledWith(expect.objectContaining({
            playlist: 'new',
            nonce: 0,
            day: dayKeyOf(NOW),
            sections: expect.any(Array),
        }));
    });
});

describe('useDiscoverWall — first-paint snapshot', () => {
    it('shows the saved snapshot as stale until the real read replaces it', async () => {
        let resolveLoad: (data: DiscoverData) => void = () => {};
        vi.mocked(loadDiscoverData).mockReturnValue(new Promise<DiscoverData>(resolve => {
            resolveLoad = resolve;
        }));
        vi.mocked(readDiscoverSnapshot).mockResolvedValue(snapshotOf([section([song('old-a'), song('old-b')])]));
        const wall = mount();
        await flushMicrotasks();

        expect(readDiscoverSnapshot).toHaveBeenCalledWith('new', { nonce: 0 });
        expect(wall().stale).toBe(true);
        expect(wall().loading).toBe(false);
        expect(wall().sections.length).toBeGreaterThan(0);
        expect(wall().canReroll).toBe(true);
        expect(saveDiscoverSnapshot).not.toHaveBeenCalled();

        resolveLoad(emptyData());
        await flushMicrotasks();
        expect(wall().stale).toBe(false);
        expect(wall().sections).toEqual([]);
        expect(wall().canReroll).toBe(false);
        expect(wall().emptyText).toBe(smartPlaylistOf('new').emptyKey);
    });
});

describe('useDiscoverWall — review preview', () => {
    it('shows the previous review while the review for this draw is still in flight', async () => {
        vi.mocked(loadDiscoverData).mockResolvedValue(freshSongData());
        reviewMocks.readTodayReviewPreview.mockResolvedValue('previous review');
        reviewMocks.ensureTodayReview.mockReturnValue(new Promise(() => {}));
        useAppViewStore.setState({ discoverPlaylist: 'today', discoverNonce: 0 });
        useSmartPlaylistSettingsStore.setState({ todayReviewEnabled: true });

        const wall = mount();
        await flushMicrotasks();

        expect(reviewMocks.readTodayReviewPreview).toHaveBeenCalled();
        expect(Array.from(wall().notes.values())).toContain('previous review');
        act(() => useSmartPlaylistSettingsStore.setState({ todayReviewEnabled: false }));
    });
});
