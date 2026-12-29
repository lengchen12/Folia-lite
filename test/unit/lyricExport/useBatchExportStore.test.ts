import { beforeEach, describe, expect, it, vi } from 'vitest';
import { useBatchExportStore } from '@/stores/useBatchExportStore';
import type * as LyricExportFilesModule from '@/services/lyricExport/lyricExportFiles';

const { collectMock, buildArchiveMock, downloadMock } = vi.hoisted(() => ({
    collectMock: vi.fn(),
    buildArchiveMock: vi.fn(),
    downloadMock: vi.fn(),
}));
vi.mock('@/services/lyricExport/collectSelectedLyrics', () => ({ collectSelectedLyrics: collectMock }));
vi.mock('@/services/lyricExport/buildLyricExportArchive', () => ({ buildLyricExportArchive: buildArchiveMock }));
vi.mock('@/services/lyricExport/lyricExportFiles', async importOriginal => ({
    ...(await importOriginal<typeof LyricExportFilesModule>()),
    triggerBlobDownload: downloadMock,
}));

beforeEach(() => {
    useBatchExportStore.getState().resetSession();
    collectMock.mockReset();
    buildArchiveMock.mockReset();
    downloadMock.mockReset();
});

describe('useBatchExportStore session state', () => {
    it('keeps selection across search/scope changes and supports visible bulk selection', () => {
        const store = useBatchExportStore.getState();
        store.toggleSong('a');
        store.toggleSong('b', true);
        store.setQuery('alpha');
        store.setScope('favoriteTop50');
        expect(useBatchExportStore.getState().selectedIds).toEqual(['a', 'b']);

        useBatchExportStore.getState().selectVisible(['b', 'c'], true);
        expect(useBatchExportStore.getState().selectedIds).toEqual(['a', 'b', 'c']);
        useBatchExportStore.getState().selectVisible(['a', 'c'], false);
        expect(useBatchExportStore.getState().selectedIds).toEqual(['b']);

        useBatchExportStore.getState().clearSelection();
        expect(useBatchExportStore.getState().selectedIds).toEqual([]);
    });

    it('keeps at least one export format in canonical order', () => {
        expect(useBatchExportStore.getState().formats).toEqual(['lrc']);
        useBatchExportStore.getState().toggleFormat('ttml');
        useBatchExportStore.getState().toggleFormat('fia');
        expect(useBatchExportStore.getState().formats).toEqual(['fia', 'lrc', 'ttml']);
        useBatchExportStore.getState().toggleFormat('lrc');
        expect(useBatchExportStore.getState().formats).toEqual(['fia', 'ttml']);
        useBatchExportStore.getState().toggleFormat('ttml');
        useBatchExportStore.getState().toggleFormat('fia');
        expect(useBatchExportStore.getState().formats).toEqual(['fia']);
        useBatchExportStore.getState().toggleFormat('fia');
        expect(useBatchExportStore.getState().formats).toEqual(['fia']);
    });

    it('validates empty selection and empty formats before starting', async () => {
        await useBatchExportStore.getState().startExport();
        expect(useBatchExportStore.getState().error).toBe('no-selection');

        useBatchExportStore.setState({
            librarySongs: [{
                id: 'a',
                fileName: 'a.mp3',
                filePath: 'Root/a.mp3',
                title: 'A',
                duration: 1,
                addedAt: 0,
            } as never],
            selectedIds: ['a'],
            formats: [],
        });
        useBatchExportStore.getState().setQuery('keep');
        await useBatchExportStore.getState().startExport();
        expect(useBatchExportStore.getState().error).toBe('no-format');
        expect(useBatchExportStore.getState().query).toBe('keep');
    });

    it('resets session-only settings and selection', () => {
        const store = useBatchExportStore.getState();
        store.setTab('export');
        store.setQuery('x');
        store.setPlaylistId('p');
        store.setScope('favoriteTop50');
        store.toggleSong('a');
        store.setIncludeTranslation(false);
        store.setIncludeRomanization(true);
        store.setOutputMode('zip');
        store.setConflictPolicy('overwrite');
        store.resetSession();
        const state = useBatchExportStore.getState();
        expect(state).toMatchObject({
            tab: 'select',
            query: '',
            playlistId: null,
            scope: 'all',
            selectedIds: [],
            formats: ['lrc'],
            includeTranslation: true,
            includeRomanization: false,
            outputMode: 'sidecar',
            conflictPolicy: 'skip',
            running: false,
            phase: 'idle',
            result: null,
            overwritePrompt: null,
        });
    });

    it('counts ZIP lyric sources by localSongId instead of the numeric offset key', async () => {
        const songs = [
            { id: 'song-sidecar', filePath: 'Root/Album/Sidecar.mp3', localLyricsOrigin: 'sidecar', title: 'Sidecar' },
            { id: 'song-db', filePath: 'Root/Album/Db.mp3', localLyricsOrigin: 'app', title: 'Db' },
        ] as never[];
        collectMock.mockResolvedValue({
            entries: [
                { songKey: 'local:song-sidecar', source: 'local', localSongId: 'song-sidecar', offsetKey: -101 },
                { songKey: 'local:song-db', source: 'local', localSongId: 'song-db', offsetKey: -202 },
            ],
            skipped: [],
        });
        buildArchiveMock.mockResolvedValue({
            blob: new Blob(['zip']),
            fileName: 'lyrics.zip',
            manifest: {
                exported: [
                    { songKey: 'local:song-sidecar', files: [{ path: 'a.lrc', content: 'a' }] },
                    { songKey: 'local:song-db', files: [{ path: 'b.lrc', content: 'b' }] },
                ],
            },
        });
        useBatchExportStore.setState({
            librarySongs: songs,
            selectedIds: ['song-sidecar', 'song-db'],
            formats: ['lrc'],
            outputMode: 'zip',
        });

        await useBatchExportStore.getState().startExport();

        const state = useBatchExportStore.getState();
        expect(state.error).toBeUndefined();
        expect(state.phase).toBe('done');
        expect(state.result?.sourceCounts).toEqual({ sidecar: 1, database: 1 });
        expect(downloadMock).toHaveBeenCalledWith(expect.any(Blob), 'lyrics.zip');
    });
});
