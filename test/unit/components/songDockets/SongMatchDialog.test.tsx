// @vitest-environment jsdom
// src/components/song-dockets/SongMatchDialog 的交互：左栏只放旧条目，右栏是候选与预演。
// 这里守三件事：曲库不占一列、没有预演不能确认、任何失败都不在本地假装成功。
import React, { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import i18n from 'i18next';
import { initReactI18next } from 'react-i18next';
import zhCN from '../../../../src/i18n/locales/zh-CN';
import type { LocalPlaylist, LocalSong } from '../../../../src/types';
import type { SongDocket, SongMatchPreview, SongMatchResult } from '../../../../src/services/library/songDockets';
import SongMatchDialog from '../../../../src/components/song-dockets/SongMatchDialog';
import { getLocalSongs } from '../../../../src/services/db';
import { getLocalPlaylists } from '../../../../src/services/localPlaylistService';
import { detectSongDuplicates } from '../../../../src/services/library/songDuplicates';
import {
    deleteOldEntry,
    listSongDockets,
    matchSongToDocket,
    matchSongToMissingRow,
    mergeSongs,
    previewMergeSongs,
    previewOldEntryDelete,
    previewSongMatch,
    previewSongToMissingRow,
    scoreSongDocket,
    scoreSongToMissingSong,
} from '../../../../src/services/library/songDockets';

vi.mock('../../../../src/components/floating-base/FloatingPanelFrame', () => ({
    FloatingPanelFrame: ({ open, children, testId }: { open: boolean; children: React.ReactNode; testId?: string }) =>
        open ? <div data-testid={testId}>{children}</div> : null,
    FloatingPanelHeader: ({ title }: { title: string }) => <div>{title}</div>,
}));
vi.mock('../../../../src/components/glass/useGlassDaylight', () => ({ useGlassDaylight: () => false }));
vi.mock('../../../../src/components/shared/ConfirmDialog', () => ({
    default: ({ isOpen, onConfirm }: { isOpen: boolean; onConfirm: () => void }) =>
        isOpen ? (
            <button type="button" data-testid="delete-confirm" onClick={onConfirm}>
                确认删除
            </button>
        ) : null,
}));
vi.mock('../../../../src/services/db', () => ({ getLocalSongs: vi.fn() }));
vi.mock('../../../../src/services/localPlaylistService', () => ({
    addSongIdsToLocalPlaylist: vi.fn(),
    buildCanonicalLocalSongIdIndex: vi.fn(),
    getFavoriteLocalPlaylist: vi.fn(),
    getLocalPlaylists: vi.fn(),
    removeSongsFromLocalPlaylist: vi.fn(),
}));
vi.mock('../../../../src/services/library/songDockets', () => ({
    deleteOldEntry: vi.fn(),
    listSongDockets: vi.fn(),
    matchSongToDocket: vi.fn(),
    matchSongToMissingRow: vi.fn(),
    previewSongMatch: vi.fn(),
    previewSongToMissingRow: vi.fn(),
    previewOldEntryDelete: vi.fn(),
    previewMergeSongs: vi.fn(),
    mergeSongs: vi.fn(),
    scoreSongDocket: vi.fn(),
    scoreSongToMissingSong: vi.fn(),
}));
vi.mock('../../../../src/services/library/songDuplicates', () => ({
    detectSongDuplicates: vi.fn(() => ({ groups: [] })),
}));

const SONG = {
    id: 'song-new',
    title: '夜曲',
    fileName: '夜曲.flac',
    filePath: 'C:\\Music\\周杰伦\\夜曲.flac',
    duration: 227000,
    addedAt: Date.UTC(2026, 11, 9),
    playCount: 0,
    importedMetadata: { title: '夜曲', titleSource: 'embedded', artistNames: ['周杰伦'] },
} as unknown as LocalSong;

const SONG_TWO = {
    ...SONG,
    id: 'song-two',
    title: '夜曲 (live)',
    fileName: '夜曲 live.flac',
    filePath: 'D:\\Music\\夜曲 live.flac',
} as unknown as LocalSong;

const DOCKET: SongDocket = {
    id: 'song-old',
    identityKey: '夜曲|周杰伦|十一月的萧邦|113',
    playCount: 7,
    lastPlayedAt: Date.UTC(2026, 10, 20),
    addedAt: Date.UTC(2025, 5, 1),
    deletedAt: Date.UTC(2026, 11, 1),
};

const MISSING = {
    ...SONG,
    id: 'local_missing',
    title: '红尘客栈',
    fileName: '红尘客栈.flac',
    filePath: 'D:\\Music\\周杰伦\\红尘客栈.flac',
    duration: 228000,
    playCount: 4,
    addedAt: Date.UTC(2025, 4, 1),
    availability: 'missing',
    missingDetectedAt: Date.UTC(2026, 11, 2),
} as unknown as LocalSong;

const HIDDEN = {
    ...MISSING,
    id: 'local_hidden',
    title: '夜曲',
    fileName: '夜曲.flac',
    filePath: 'D:\\Music\\周杰伦\\夜曲.flac',
    hiddenByUser: true,
    missingDetectedAt: Date.UTC(2026, 11, 3),
} as unknown as LocalSong;

const PREVIEW: SongMatchPreview = {
    playCount: 7,
    completedCount: 5,
    skipCount: 2,
    totalHeardMs: 900000,
    lastPlayedAt: Date.UTC(2026, 10, 20),
    addedAt: Date.UTC(2025, 5, 1),
    historyEvents: 12,
    playlistEntries: 3,
};

let root: Root | null = null;
const container = document.createElement('div');

const deferred = <T,>() => {
    let resolve!: (value: T) => void;
    const promise = new Promise<T>(res => {
        resolve = res;
    });
    return { promise, resolve };
};

const flush = async () => {
    await act(async () => {
        await Promise.resolve();
        await Promise.resolve();
    });
};

const $ = (selector: string) => document.querySelector<HTMLElement>(selector);
const $$ = (selector: string) => Array.from(document.querySelectorAll<HTMLElement>(selector));
const textOf = (selector: string) => ($(selector)?.textContent ?? '').replace(/\s+/g, ' ').trim();

const click = async (element: HTMLElement | null) => {
    if (element === null) throw new Error('元素不在文档里');
    await act(async () => {
        element.click();
    });
};

const renderDialog = async () => {
    root = createRoot(container);
    await act(async () => {
        root?.render(<SongMatchDialog isOpen onClose={() => undefined} />);
    });
    await flush();
};

const pickFileWith = (path: string) => {
    const pickSongDocketFile = vi.fn(async () => ({ path }));
    Object.defineProperty(window, 'electron', { value: { pickSongDocketFile }, configurable: true });
};

beforeAll(async () => {
    (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
    await i18n.use(initReactI18next).init({
        lng: 'zh-CN',
        fallbackLng: 'zh-CN',
        resources: { 'zh-CN': { translation: zhCN } },
        interpolation: { escapeValue: false },
    });
});

beforeEach(() => {
    vi.mocked(getLocalPlaylists).mockResolvedValue([]);
    vi.mocked(getLocalSongs).mockResolvedValue([SONG]);
    vi.mocked(listSongDockets).mockResolvedValue([DOCKET]);
    vi.mocked(scoreSongDocket).mockReturnValue(0.82);
    vi.mocked(scoreSongToMissingSong).mockReturnValue(0.82);
    vi.mocked(previewSongMatch).mockResolvedValue(PREVIEW);
    vi.mocked(previewSongToMissingRow).mockResolvedValue(PREVIEW);
    vi.mocked(detectSongDuplicates).mockReturnValue({ groups: [] });
    vi.mocked(previewMergeSongs).mockResolvedValue({
        ...PREVIEW,
        ratingBefore: [], ratingAfter: ['rating_5'],
        keptFilePath: SONG.filePath, keptFileName: SONG.fileName, keptFileSize: 100, keptDurationMs: 1000,
        absorbedFilePath: SONG_TWO.filePath, absorbedFileName: SONG_TWO.fileName, absorbedDurationMs: 2000,
        absorbedRowAfter: 'hidden-merged',
    });
    vi.mocked(mergeSongs).mockResolvedValue({ ok: true, mergedId: 'song-new', absorbedRowAfter: 'hidden-merged' });
    vi.mocked(matchSongToDocket).mockResolvedValue({ ok: true, mergedId: 'song-old' });
    vi.mocked(matchSongToMissingRow).mockResolvedValue({ ok: true, mergedId: 'local_missing' });
    vi.mocked(deleteOldEntry).mockResolvedValue(true);
    vi.mocked(previewOldEntryDelete).mockImplementation(async (kind, id) => ({
        kind, id, title: '夜曲', isHiddenByUser: false, playEvents: 1, playlistEntries: 0,
        ratingShelves: [], playCount: 7, favoriteCount: 0,
    }));
    document.body.innerHTML = '';
    document.body.appendChild(container);
});

afterEach(async () => {
    if (root !== null) {
        await act(async () => {
            root?.unmount();
        });
        root = null;
    }
    document.body.innerHTML = '';
    delete (window as { electron?: unknown }).electron;
    vi.clearAllMocks();
});

describe('SongMatchDialog', () => {
    it('只列旧条目，不给曲库单开一列', async () => {
        await renderDialog();

        expect($$('[data-song-match-docket]')).toHaveLength(1);
        expect(textOf('[data-song-match-column="dockets"]')).toContain('旧条目');
        expect($$('[data-song-match-column]')).toHaveLength(1);
        expect($('[data-song-match-library]')).toBeNull();
        expect(textOf('[data-song-match-count]')).toBe('1');
    });

    it('选中旧条目后按相似度列候选，点候选才出预演', async () => {
        vi.mocked(getLocalSongs).mockResolvedValueOnce([SONG, SONG_TWO]);
        vi.mocked(scoreSongDocket).mockImplementation(song => (song.id === 'song-two' ? 0.91 : 0.52));
        await renderDialog();

        await click($('[data-song-match-docket-select]'));
        const candidates = $$('[data-song-match-candidate]');
        expect(candidates.map(row => row.dataset.songMatchCandidate)).toEqual(['song-two', 'song-new']);
        expect(textOf('[data-song-match-candidate="song-two"]')).toContain('91%');
        expect(textOf('[data-song-match-candidate="song-two"]')).toContain('到库');

        await click($('[data-song-match-candidate="song-new"]'));
        expect($('[data-song-match-candidate="song-new"]')?.dataset.songMatchSelected).toBe('');
        expect(textOf('[data-song-match-preview-text]')).toContain('播放 0 + 7 = 7');
        expect(($('[data-song-match-confirm]') as HTMLButtonElement | null)?.disabled).toBe(false);
    });

    it('相似度低于阈值的行不列出来，给空态', async () => {
        vi.mocked(scoreSongDocket).mockReturnValue(0.2);
        await renderDialog();

        await click($('[data-song-match-docket-select]'));
        expect($$('[data-song-match-candidate]')).toHaveLength(0);
        expect(textOf('[data-song-match-candidates]')).toContain('曲库里没有够像的文件');
    });

    it('前几名没有目标时，可以在整个曲库里搜索并手动选中', async () => {
        vi.mocked(getLocalSongs).mockResolvedValueOnce([SONG, SONG_TWO]);
        vi.mocked(scoreSongDocket).mockReturnValue(0);
        await renderDialog();

        await click($('[data-song-match-docket-select]'));
        expect($$('[data-song-match-candidate]')).toHaveLength(0);

        const search = $('[data-song-match-search="candidates"]') as HTMLInputElement | null;
        if (search === null) throw new Error('缺候选搜索框');
        const setValue = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, 'value')?.set;
        await act(async () => {
            setValue?.call(search, 'live');
            search.dispatchEvent(new Event('input', { bubbles: true }));
        });

        expect($$('[data-song-match-candidate]')).toHaveLength(1);
        expect($('[data-song-match-candidate="song-two"]')?.textContent).toContain('夜曲 (live)');

        await click($('[data-song-match-candidate="song-two"]'));
        await flush();
        expect(previewSongMatch).toHaveBeenCalledWith('song-two', 'song-old');
        expect($('[data-song-match-candidate="song-two"]')?.dataset.songMatchSelected).toBe('');
        expect(($('[data-song-match-confirm]') as HTMLButtonElement | null)?.disabled).toBe(false);
    });

    it('「选择文件…」命中曲库时选中它，并说明已选中', async () => {
        pickFileWith('c:/music/周杰伦/夜曲.FLAC');
        await renderDialog();

        await click($('[data-song-match-docket-select]'));
        await click($('[data-song-match-pick]'));
        await flush();

        expect(textOf('[data-song-match-status]')).toBe('已选中该文件：夜曲.flac');
        expect($('[data-song-match-candidate="song-new"]')?.dataset.songMatchSelected).toBe('');
        expect(matchSongToDocket).not.toHaveBeenCalled();
    });

    it('「选择文件…」不在曲库时只提示，不导入也不选中', async () => {
        pickFileWith('E:\\Elsewhere\\没导入过的歌.flac');
        await renderDialog();

        await click($('[data-song-match-docket-select]'));
        await click($('[data-song-match-pick]'));
        await flush();

        expect(textOf('[data-song-match-status]')).toBe('该文件不在曲库，请先导入。');
        expect($$('[data-song-match-candidate][data-song-match-selected]')).toHaveLength(0);
        expect(($('[data-song-match-confirm]') as HTMLButtonElement | null)?.disabled).toBe(true);
        expect(matchSongToDocket).not.toHaveBeenCalled();
    });

    it('预演没回来之前确认按钮不可用，确认也只写一次库', async () => {
        const gate = deferred<SongMatchPreview | null>();
        vi.mocked(previewSongMatch).mockReturnValueOnce(gate.promise);
        await renderDialog();

        await click($('[data-song-match-docket-select]'));
        await click($('[data-song-match-candidate="song-new"]'));

        const confirm = $('[data-song-match-confirm]') as HTMLButtonElement | null;
        expect(confirm?.disabled).toBe(true);
        expect(matchSongToDocket).not.toHaveBeenCalled();

        await act(async () => {
            gate.resolve(PREVIEW);
        });
        await flush();
        expect(($('[data-song-match-confirm]') as HTMLButtonElement | null)?.disabled).toBe(false);

        await click($('[data-song-match-confirm]'));
        await flush();
        expect(matchSongToDocket).toHaveBeenCalledTimes(1);
        expect(matchSongToDocket).toHaveBeenCalledWith('song-new', 'song-old');
        expect(textOf('[data-song-match-status]')).toBe('已认领：夜曲');
        expect($$('[data-song-match-candidate][data-song-match-selected]')).toHaveLength(0);
    });

    it('连点确认也只调一次 matchSongToDocket', async () => {
        const gate = deferred<SongMatchResult>();
        vi.mocked(matchSongToDocket).mockReturnValueOnce(gate.promise);
        await renderDialog();

        await click($('[data-song-match-docket-select]'));
        await click($('[data-song-match-candidate="song-new"]'));
        const confirm = $('[data-song-match-confirm]') as HTMLButtonElement | null;
        if (confirm === null) throw new Error('缺确认按钮');
        await act(async () => {
            confirm.click();
            confirm.click();
            confirm.click();
        });

        await act(async () => {
            gate.resolve({ ok: true, mergedId: 'song-old' });
        });
        await flush();
        expect(matchSongToDocket).toHaveBeenCalledTimes(1);
    });

    it('删除档案失败时报错并重读，不把行从本地抹掉', async () => {
        vi.mocked(deleteOldEntry).mockResolvedValueOnce(false);
        await renderDialog();

        await click($('[data-song-match-delete]'));
        await click($('[data-testid="delete-confirm"]'));
        await flush();

        expect(textOf('[data-song-match-status]')).toBe('删不掉这条档案，列表已经重新读取。');
        expect($$('[data-song-match-docket]')).toHaveLength(1);
        expect(listSongDockets).toHaveBeenCalledTimes(2);
    });

    it('没有旧条目时给出空态', async () => {
        vi.mocked(listSongDockets).mockResolvedValueOnce([]);
        await renderDialog();

        expect(textOf('[data-song-match-dockets]')).toContain('没有可匹配的旧条目');
        expect(textOf('[data-song-match-empty]')).toContain('从左边选一条旧条目');
    });

    it('重复页签先预演再合并，并允许切换保留行', async () => {
        vi.mocked(getLocalPlaylists).mockResolvedValueOnce([
            { id: 'rating_5', name: '收藏', kind: 'favorite', songIds: ['song-new'], createdAt: 1, updatedAt: 1 } as unknown as LocalPlaylist,
        ]);
        vi.mocked(detectSongDuplicates).mockReturnValue({
            groups: [{
                songs: [SONG, SONG_TWO],
                evidence: [{ kind: 'title-artist', score: 0.9 }],
                confidence: 'high',
                warnings: [],
                suggestedKeepId: SONG.id,
            } as never],
        });
        vi.mocked(getLocalSongs).mockResolvedValueOnce([SONG, SONG_TWO]);
        await renderDialog();

        await click($('[data-song-match-tab="duplicates"]'));
        await flush();
        expect($$('[data-song-dup-member]')).toHaveLength(2);
        expect($('[data-song-dup-member="song-new"]')?.textContent).toContain('评级 5');
        expect($('[data-song-merge-confirm]')).not.toBeNull();
        expect((($('[data-song-merge-confirm]') as HTMLButtonElement).disabled)).toBe(false);

        await click($('[data-song-dup-keep="song-two"]'));
        await flush();
        await click($('[data-song-merge-confirm]'));
        await flush();
        expect(mergeSongs).toHaveBeenCalledWith({ keepId: 'song-two', mergeId: 'song-new', keepFileFrom: 'keep' });
        expect(previewMergeSongs).toHaveBeenCalledWith({ keepId: 'song-two', mergeId: 'song-new', keepFileFrom: 'keep' });
    });

    it('列出仍在库里但文件缺失的行，显示可读元数据而不是数据库 id', async () => {
        vi.mocked(getLocalSongs).mockResolvedValueOnce([SONG, MISSING]);
        await renderDialog();

        const row = $('[data-song-match-missing="local_missing"]');
        expect(row).not.toBeNull();
        expect(row?.textContent).toContain('红尘客栈');
        expect(row?.textContent).toContain('缺失');
        expect(row?.querySelector('[data-song-match-delete]')).not.toBeNull();
        expect($$('[data-song-match-docket]')).toHaveLength(1);
        expect(container.textContent).not.toContain('local_missing');
        expect(getLocalSongs).toHaveBeenCalledWith({ includeMissing: true });
    });

    it('缺失行走缺失行预演，确认时调 matchSongToMissingRow', async () => {
        vi.mocked(getLocalSongs).mockResolvedValueOnce([SONG, MISSING]);
        await renderDialog();

        await click($('[data-song-match-missing-select]'));
        expect($$('[data-song-match-candidate]').map(row => row.dataset.songMatchCandidate)).toEqual(['song-new']);
        await click($('[data-song-match-candidate="song-new"]'));
        await flush();
        expect(previewSongToMissingRow).toHaveBeenCalledWith('song-new', 'local_missing');
        expect(previewSongMatch).not.toHaveBeenCalled();

        await click($('[data-song-match-confirm]'));
        await flush();
        expect(matchSongToMissingRow).toHaveBeenCalledWith('song-new', 'local_missing');
        expect(matchSongToDocket).not.toHaveBeenCalled();
        expect(textOf('[data-song-match-status]')).toBe('已认领：红尘客栈');
    });

    it('旧条目按缺失、隐藏、旧档案分组；隐藏行可列候选并提示认领后仍保持隐藏', async () => {
        vi.mocked(getLocalSongs).mockResolvedValueOnce([SONG, MISSING, HIDDEN]);
        await renderDialog();

        expect($$('[data-song-match-group]').map(group => group.dataset.songMatchGroup))
            .toEqual(['missing', 'hidden', 'docket']);
        const hiddenRow = $('[data-song-match-hidden="local_hidden"]');
        expect(hiddenRow?.querySelector('[data-song-match-delete]')).not.toBeNull();

        await click(hiddenRow?.querySelector<HTMLElement>('[data-song-match-missing-select]') ?? null);
        expect($$('[data-song-match-candidate]').map(row => row.dataset.songMatchCandidate))
            .toContain('song-new');
        expect(textOf('[data-song-match-hidden-warning]')).toContain('保持隐藏');

        await click($('[data-song-match-candidate="song-new"]'));
        await flush();
        expect(previewSongToMissingRow).toHaveBeenCalledWith('song-new', 'local_hidden');

        await click($('[data-song-match-confirm]'));
        await flush();
        expect(matchSongToMissingRow).toHaveBeenCalledWith('song-new', 'local_hidden');
    });
});
