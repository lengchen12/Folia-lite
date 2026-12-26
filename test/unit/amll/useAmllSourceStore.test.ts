import { afterEach, describe, expect, it, vi } from 'vitest';
import {
    useAmllSourceStore,
    filterAmllLibrarySongs,
    mergeAmllLibrarySongs,
} from '@/stores/useAmllSourceStore';
import { getLocalSongs } from '@/services/db';
import { getLocalPlaylists } from '@/services/localPlaylistService';
import { amllBatchController } from '@/services/amll/amllBatchRun';
import type { LocalSong, LocalPlaylist } from '@/types';
import type { AmllBatchState } from '@/services/amll/amllBatchRun';
import type { AmllSearchCandidate } from '@/services/amll/amllApi';

vi.mock('@/services/db', () => ({ getLocalSongs: vi.fn() }));
vi.mock('@/services/localPlaylistService', () => ({ getLocalPlaylists: vi.fn() }));

const TTML = [
    '<tt xmlns="http://www.w3.org/ns/ttml" xmlns:itunes="http://music.apple.com/lyric-ttml-internal" itunes:timing="Line">',
    '<body><div><p begin="00:01.000" end="00:03.000">First line</p></div></body></tt>',
].join('');

const TTML_TRADITIONAL = [
    '<tt xmlns="http://www.w3.org/ns/ttml" xmlns:itunes="http://music.apple.com/lyric-ttml-internal" itunes:timing="Line">',
    '<body><div><p begin="00:01.000" end="00:03.000">遇見 記憶體</p></div></body></tt>',
].join('');

const makeSong = (id: string, title: string, artist: string): LocalSong => ({
    id,
    fileName: `${title}.mp3`,
    filePath: `Root/${title}.mp3`,
    duration: 100,
    fileSize: 10,
    title,
    titleOrigin: 'import',
    importedMetadata: { title, titleSource: 'tag', artistNames: [artist] },
    addedAt: 1,
} as unknown as LocalSong);

const meta: AmllSearchCandidate = {
    key: 'ncm:1',
    sourceLabel: 'NCM',
    platform: 'ncm',
    platformId: '1',
    title: 'Alpha',
    artists: ['A'],
    albums: [],
    musicNames: ['Alpha'],
    artistNames: ['A'],
    albumNames: [],
    ncmMusicIds: ['1'],
    qqMusicIds: [],
};

const batchWith = (
    songId: string,
    status: AmllBatchState['songs'][string]['status'],
    candidates: { key: string; raw: string }[],
): AmllBatchState => ({
    active: false,
    done: 1,
    total: 1,
    requests: 2,
    aborted: null,
    songs: {
        [songId]: {
            status,
            candidates: candidates.map(candidate => ({
                key: candidate.key,
                sourceLabel: 'NCM',
                platform: 'ncm',
                platformId: candidate.key,
                meta,
                raw: candidate.raw,
            })),
        },
    },
});

afterEach(() => {
    useAmllSourceStore.getState().reset();
    useAmllSourceStore.setState({
        librarySongs: [],
        playlists: [],
        libraryLoading: false,
        libraryError: undefined,
    });
    delete (globalThis as unknown as { window?: unknown }).window;
    vi.mocked(getLocalSongs).mockReset();
    vi.mocked(getLocalPlaylists).mockReset();
    vi.restoreAllMocks();
});

describe('filterAmllLibrarySongs', () => {
    it('scopes to playlist and searches by query', () => {
        const songs = [makeSong('a', 'Alpha', 'A'), makeSong('b', 'Beta', 'B')];
        const playlists = [{ id: 'p1', name: 'P', songIds: ['b', 'a'] }] as unknown as LocalPlaylist[];
        expect(filterAmllLibrarySongs(songs, playlists, null, '').map(song => song.id)).toEqual(['a', 'b']);
        expect(filterAmllLibrarySongs(songs, playlists, 'p1', '').map(song => song.id)).toEqual(['b', 'a']);
        expect(filterAmllLibrarySongs(songs, playlists, 'p1', 'Alpha').map(song => song.id)).toEqual(['a']);
        expect(filterAmllLibrarySongs(songs, playlists, 'missing', '')).toEqual([]);
    });
});

describe('mergeAmllLibrarySongs', () => {
    it('keeps previous order while replacing refreshed song objects', () => {
        const previous = [makeSong('b', 'Beta', 'B'), makeSong('a', 'Alpha', 'A')];
        const latest = [makeSong('a', 'Alpha new', 'A'), makeSong('c', 'Gamma', 'C'), makeSong('b', 'Beta new', 'B')];
        const merged = mergeAmllLibrarySongs(previous, latest);
        expect(merged.map(song => song.id)).toEqual(['b', 'a', 'c']);
        expect(merged.map(song => song.title)).toEqual(['Beta new', 'Alpha new', 'Gamma']);
    });
});

describe('useAmllSourceStore', () => {
    it('refreshes library rows and lyrics state without reordering the current list', async () => {
        useAmllSourceStore.setState({
            librarySongs: [makeSong('b', 'Beta', 'B'), makeSong('a', 'Alpha', 'A')],
        });
        vi.mocked(getLocalSongs).mockResolvedValue([
            makeSong('a', 'Alpha new', 'A'),
            makeSong('b', 'Beta new', 'B'),
            makeSong('c', 'Gamma', 'C'),
        ]);
        vi.mocked(getLocalPlaylists).mockResolvedValue([]);

        await useAmllSourceStore.getState().loadLibrary();

        const state = useAmllSourceStore.getState();
        expect(state.libraryLoading).toBe(false);
        expect(state.librarySongs.map(song => song.id)).toEqual(['b', 'a', 'c']);
        expect(state.librarySongs.map(song => song.title)).toEqual(['Beta new', 'Alpha new', 'Gamma']);
    });

    it('selects songs and snapshots rows in selection order when entering fetch tab', () => {
        const songs = [makeSong('a', 'Alpha', 'A'), makeSong('b', 'Beta', 'B'), makeSong('c', 'Gamma', 'C')];
        useAmllSourceStore.setState({ librarySongs: songs });
        const store = useAmllSourceStore.getState();
        store.toggleSongSelection('c');
        store.toggleSongSelection('a');
        useAmllSourceStore.getState().setTab('fetch');
        let state = useAmllSourceStore.getState();
        expect(state.tab).toBe('fetch');
        expect(state.snapshotRows.map(row => row.songId)).toEqual(['c', 'a']);
        expect(state.rows.c).toEqual({ status: 'idle', candidates: [] });

        // Existing row data is preserved when the snapshot is unchanged.
        useAmllSourceStore.getState().applyBatchState(batchWith('a', 'ready', [{ key: 'ncm:1', raw: TTML }]));
        useAmllSourceStore.getState().setTab('select');
        useAmllSourceStore.getState().toggleSongSelection('b'); // remove b? b wasn't selected; select b
        useAmllSourceStore.getState().toggleSongSelection('a'); // remove a
        useAmllSourceStore.getState().setTab('fetch');
        state = useAmllSourceStore.getState();
        expect(state.snapshotRows.map(row => row.songId)).toEqual(['c', 'b']);
        expect(state.rows.a).toBeUndefined();
        expect(state.rows.b).toEqual({ status: 'idle', candidates: [] });
    });

    it('parses fetched candidates and preserves written/sidecar flags for identical raw', () => {
        const songs = [makeSong('a', 'Alpha', 'A')];
        useAmllSourceStore.setState({ librarySongs: songs, selectedSongIds: ['a'] });
        useAmllSourceStore.getState().setTab('fetch');
        useAmllSourceStore.getState().applyBatchState(batchWith('a', 'ready', [
            { key: 'ncm:1', raw: TTML },
            { key: 'qq:2', raw: '   ' },
        ]));
        let row = useAmllSourceStore.getState().rows.a;
        expect(row.status).toBe('ready');
        expect(row.candidates[0].parsed?.lines).toBe(1);
        expect(row.candidates[0].parsed?.fia).toContain('"source": "online"');
        expect(row.candidates[1].parsed).toBeUndefined();
        expect(row.candidates[1].parseError).toBe('empty');

        // Simulate written/sidecar flags, then re-apply the same raw: flags stay.
        useAmllSourceStore.setState({
            rows: {
                a: {
                    ...row,
                    candidates: row.candidates.map(candidate => (
                        candidate.key === 'ncm:1'
                            ? { ...candidate, written: true, sidecarSaved: true }
                            : candidate
                    )),
                },
            },
        });
        useAmllSourceStore.getState().applyBatchState(batchWith('a', 'ready', [{ key: 'ncm:1', raw: TTML }]));
        row = useAmllSourceStore.getState().rows.a;
        expect(row.candidates[0].written).toBe(true);
        expect(row.candidates[0].sidecarSaved).toBe(true);

        // Changed raw resets flags and reparses.
        useAmllSourceStore.getState().applyBatchState(batchWith('a', 'ready', [{ key: 'ncm:1', raw: TTML.replace('First', 'Changed') }]));
        row = useAmllSourceStore.getState().rows.a;
        expect(row.candidates[0].written).toBe(false);
        expect(row.candidates[0].sidecarSaved).toBe(false);
        expect(row.candidates[0].parsed?.fia).toContain('Changed');
    });

    it('selects a valid candidate and rejects unknown ones', () => {
        const songs = [makeSong('a', 'Alpha', 'A')];
        useAmllSourceStore.setState({ librarySongs: songs, selectedSongIds: ['a'] });
        useAmllSourceStore.getState().setTab('fetch');
        useAmllSourceStore.getState().applyBatchState(batchWith('a', 'ready', [{ key: 'ncm:1', raw: TTML }]));
        useAmllSourceStore.getState().selectCandidate('a', 'ncm:1');
        expect(useAmllSourceStore.getState().active).toEqual({ songId: 'a', candidateKey: 'ncm:1' });
        useAmllSourceStore.getState().selectCandidate('a', 'missing');
        expect(useAmllSourceStore.getState().active).toEqual({ songId: 'a', candidateKey: 'ncm:1' });
        useAmllSourceStore.getState().selectCandidate('a', null);
        expect(useAmllSourceStore.getState().active).toBeNull();
    });

    it('writes candidate and saves sidecar through injected deps, marking the candidate', async () => {
        const songs = [makeSong('a', 'Alpha', 'A')];
        useAmllSourceStore.setState({ librarySongs: songs, selectedSongIds: ['a'] });
        useAmllSourceStore.getState().setTab('fetch');
        useAmllSourceStore.getState().applyBatchState(batchWith('a', 'ready', [{ key: 'ncm:1', raw: TTML }]));

        const saveLyricsDraft = vi.fn(async (input: { songId: string; fia: string }) => ({
            ...input,
            kind: 'import' as const,
            lines: 1,
            chars: 10,
            refined: false,
            createdAt: 1,
        }));
        const acceptLyricsDraft = vi.fn(async () => true);
        const writeResult = await useAmllSourceStore.getState().writeCandidate('a', 'ncm:1', {
            deps: {
                getLocalSong: vi.fn(async () => songs[0]),
                getLyricsDraft: vi.fn(async () => null),
                saveLyricsDraft: saveLyricsDraft as never,
                deleteLyricsDraft: vi.fn(async () => undefined),
                acceptLyricsDraft: acceptLyricsDraft as never,
            },
        });
        expect(writeResult).toEqual({ ok: true, code: 'ok', songId: 'a' });
        expect(acceptLyricsDraft).toHaveBeenCalledTimes(1);
        expect(useAmllSourceStore.getState().rows.a.candidates[0].written).toBe(true);

        const fileWrites: string[] = [];
        const fileHandle = {
            createWritable: async () => ({
                write: async (text: string) => {
                    fileWrites.push(text);
                },
                close: async () => undefined,
                abort: async () => undefined,
            }),
        };
        let created = false;
        const directory = {
            queryPermission: async () => 'granted',
            getDirectoryHandle: async () => {
                throw Object.assign(new Error('missing'), { name: 'NotFoundError' });
            },
            getFileHandle: async (_name: string, opts?: { create?: boolean }) => {
                if (!created && !opts?.create) {
                    throw Object.assign(new Error('missing'), { name: 'NotFoundError' });
                }
                created = true;
                return fileHandle;
            },
        };
        const root = {
            queryPermission: async () => 'granted',
            getDirectoryHandle: async () => directory,
            getFileHandle: directory.getFileHandle,
        };
        const sidecarResult = await useAmllSourceStore.getState().saveSidecar('a', 'ncm:1', {
            deps: {
                getLocalSong: vi.fn(async () => songs[0]),
                getDirHandles: vi.fn(async () => ({ Root: root as unknown as FileSystemDirectoryHandle })),
                resyncFolder: vi.fn(async () => []),
            },
        });
        expect(sidecarResult).toMatchObject({ ok: true, code: 'ok', targetPath: 'Root/Alpha.ttml' });
        expect(fileWrites[0]).toContain('<tt');
        expect(useAmllSourceStore.getState().rows.a.candidates[0].sidecarSaved).toBe(true);
    });

    it('converts traditional glyphs when simplify is requested for write and sidecar', async () => {
        const songs = [makeSong('a', 'Alpha', 'A')];
        useAmllSourceStore.setState({ librarySongs: songs, selectedSongIds: ['a'] });
        useAmllSourceStore.getState().setTab('fetch');
        useAmllSourceStore.getState().applyBatchState(batchWith('a', 'ready', [{ key: 'ncm:1', raw: TTML_TRADITIONAL }]));

        const saveLyricsDraft = vi.fn(async (input: { songId: string; fia: string }) => ({
            ...input,
            kind: 'import' as const,
            lines: 1,
            chars: 10,
            refined: false,
            createdAt: 1,
        }));
        const acceptLyricsDraft = vi.fn(async () => true);
        const writeResult = await useAmllSourceStore.getState().writeCandidate('a', 'ncm:1', {
            simplify: true,
            deps: {
                getLocalSong: vi.fn(async () => songs[0]),
                getLyricsDraft: vi.fn(async () => null),
                saveLyricsDraft: saveLyricsDraft as never,
                deleteLyricsDraft: vi.fn(async () => undefined),
                acceptLyricsDraft: acceptLyricsDraft as never,
            },
        });
        expect(writeResult).toEqual({ ok: true, code: 'ok', songId: 'a' });
        const savedFia = (saveLyricsDraft.mock.calls[0] as unknown as [{ fia: string }])[0].fia;
        expect(savedFia).toContain('遇见 记忆体');
        expect(savedFia).not.toContain('遇見');

        const fileWrites: string[] = [];
        const fileHandle = {
            createWritable: async () => ({
                write: async (text: string) => {
                    fileWrites.push(text);
                },
                close: async () => undefined,
                abort: async () => undefined,
            }),
        };
        let created = false;
        const directory = {
            queryPermission: async () => 'granted',
            getDirectoryHandle: async () => {
                throw Object.assign(new Error('missing'), { name: 'NotFoundError' });
            },
            getFileHandle: async (_name: string, opts?: { create?: boolean }) => {
                if (!created && !opts?.create) {
                    throw Object.assign(new Error('missing'), { name: 'NotFoundError' });
                }
                created = true;
                return fileHandle;
            },
        };
        const root = {
            queryPermission: async () => 'granted',
            getDirectoryHandle: async () => directory,
            getFileHandle: directory.getFileHandle,
        };
        const sidecarResult = await useAmllSourceStore.getState().saveSidecar('a', 'ncm:1', {
            simplify: true,
            deps: {
                getLocalSong: vi.fn(async () => songs[0]),
                getDirHandles: vi.fn(async () => ({ Root: root as unknown as FileSystemDirectoryHandle })),
                resyncFolder: vi.fn(async () => []),
            },
        });
        expect(sidecarResult).toMatchObject({ ok: true, code: 'ok', targetPath: 'Root/Alpha.ttml' });
        expect(fileWrites[0]).toContain('遇见 记忆体');
        expect(fileWrites[0]).not.toContain('遇見');
    });

    it('reset cancels an active batch and clears session state', async () => {
        let pendingResolve: ((value: unknown) => void) | null = null;
        const cancel = vi.fn(async () => ({ ok: true }));
        (globalThis as unknown as { window?: unknown }).window = {
            electron: {
                amllLyricsSearch: vi.fn(() => new Promise(resolve => {
                    pendingResolve = resolve;
                })),
                amllLyricsGet: vi.fn(async () => ({ ok: false, error: { kind: 'network' } })),
                amllLyricsCancel: cancel,
            },
        };
        const songs = [makeSong('a', 'Alpha', 'A')];
        useAmllSourceStore.setState({ librarySongs: songs, selectedSongIds: ['a'] });
        useAmllSourceStore.getState().setTab('fetch');
        useAmllSourceStore.getState().startBatch();
        await Promise.resolve();
        expect(useAmllSourceStore.getState().run.active).toBe(true);
        useAmllSourceStore.getState().reset();
        await Promise.resolve();
        const state = useAmllSourceStore.getState();
        expect(cancel).toHaveBeenCalledTimes(1);
        expect(state.tab).toBe('select');
        expect(state.rows).toEqual({});
        expect(state.snapshotRows).toEqual([]);
        expect(state.run.active).toBe(false);
        expect(state.run.aborted).toBeNull();
        expect(state.selectedSongIds).toEqual([]);
        (pendingResolve as ((value: unknown) => void) | null)?.({ ok: true, data: [] });
    });

    it('clears selection when switching playlist and supports deselecting visible rows', () => {
        useAmllSourceStore.setState({ librarySongs: [makeSong('a', 'Alpha', 'A'), makeSong('b', 'Beta', 'B')] });
        const store = useAmllSourceStore.getState();
        store.toggleSongSelection('a');
        store.toggleSongSelection('b');
        store.selectAllVisible(['a']);
        useAmllSourceStore.getState().deselectSongs(['a']);
        expect(useAmllSourceStore.getState().selectedSongIds).toEqual(['b']);
        useAmllSourceStore.getState().setPlaylistId('p1');
        expect(useAmllSourceStore.getState().playlistId).toBe('p1');
        expect(useAmllSourceStore.getState().selectedSongIds).toEqual([]);
    });

    it('ignores late batch notifications after reset cleared the snapshot', () => {
        useAmllSourceStore.getState().applyBatchState({
            active: false,
            done: 1,
            total: 1,
            requests: 1,
            aborted: 'cancelled',
            songs: {},
        });
        const state = useAmllSourceStore.getState();
        expect(state.run).toEqual({ active: false, done: 0, total: 0, requests: 0, aborted: null });
    });

    it('cancels the previous batch and settles transient rows when the selection changes', () => {
        const songs = [makeSong('a', 'Alpha', 'A'), makeSong('b', 'Beta', 'B'), makeSong('c', 'Gamma', 'C')];
        useAmllSourceStore.setState({
            librarySongs: songs,
            selectedSongIds: ['a', 'b'],
            tab: 'select',
            rows: {
                a: { status: 'fetching', candidates: [], fetchProgress: { index: 1, total: 2 } },
                b: { status: 'ready', candidates: [] },
            },
            active: { songId: 'a', candidateKey: 'ncm:1' },
            run: { active: true, done: 0, total: 2, requests: 1, aborted: null },
        });
        useAmllSourceStore.setState({ selectedSongIds: ['b', 'c'] });
        const cancel = vi.spyOn(amllBatchController, 'cancel').mockResolvedValue(undefined);

        useAmllSourceStore.getState().setTab('fetch');

        const state = useAmllSourceStore.getState();
        expect(cancel).toHaveBeenCalledTimes(1);
        expect(state.rows.a).toBeUndefined();
        expect(state.rows.b).toEqual({ status: 'ready', candidates: [] });
        expect(state.rows.c).toEqual({ status: 'idle', candidates: [] });
        expect(state.active).toBeNull();
    });

    it('ignores a loadLibrary result that arrives after reset and allows a fresh load', async () => {
        let resolveSongs: ((songs: LocalSong[]) => void) | null = null;
        vi.mocked(getLocalSongs).mockImplementationOnce(() => new Promise(resolve => {
            resolveSongs = resolve;
        }));
        vi.mocked(getLocalPlaylists).mockResolvedValueOnce([]);
        const firstLoad = useAmllSourceStore.getState().loadLibrary();
        for (let i = 0; i < 50 && vi.mocked(getLocalSongs).mock.calls.length === 0; i += 1) {
            await new Promise(resolve => setTimeout(resolve, 0));
        }
        expect(getLocalSongs).toHaveBeenCalledTimes(1);

        useAmllSourceStore.getState().reset();
        (resolveSongs as ((songs: LocalSong[]) => void) | null)?.([makeSong('a', 'Alpha', 'A')]);
        await firstLoad;
        expect(useAmllSourceStore.getState().librarySongs).toEqual([]);

        vi.mocked(getLocalSongs).mockResolvedValueOnce([makeSong('b', 'Beta', 'B')]);
        vi.mocked(getLocalPlaylists).mockResolvedValueOnce([]);
        await useAmllSourceStore.getState().loadLibrary();
        expect(useAmllSourceStore.getState().librarySongs.map(song => song.id)).toEqual(['b']);
        expect(useAmllSourceStore.getState().libraryLoading).toBe(false);
    });
});
