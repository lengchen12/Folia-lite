import { describe, expect, it, vi } from 'vitest';
import {
    writeAmllLyricsToLibrary,
    saveAmllRawLyricsSidecar,
    deriveAmllSidecarTarget,
    type AmllLibraryWriteDeps,
    type AmllSidecarDeps,
} from '@/services/lyrics/lyricsLibraryWrite';
import type { LocalSong } from '@/types';
import type { LyricsDraft } from '@/services/lyrics/lyricsDraftModel';
import type { LyricsDraftInput } from '@/services/lyrics/lyricsDraft';

const FIA = JSON.stringify({
    format: 'folia-lyricdata',
    version: 1,
    exportedAt: '2026-01-01T00:00:00.000Z',
    source: 'online',
    song: {},
    lyrics: {
        lines: [
            { startTime: 1000, endTime: 3000, fullText: 'First line', words: [] },
            { startTime: 3000, endTime: 5000, fullText: 'Second line', words: [] },
        ],
    },
});

const song = (overrides: Partial<LocalSong> = {}): LocalSong => ({
    id: 'song-1',
    fileName: 'Track.mp3',
    filePath: 'Root/Disc 1/Track.mp3',
    duration: 100,
    fileSize: 10,
    title: 'Track',
    titleOrigin: 'import',
    importedMetadata: { title: 'Track', titleSource: 'tag', artistNames: ['Artist'] },
    ...overrides,
} as LocalSong);

const draftOf = (input: LyricsDraftInput): LyricsDraft => ({
    ...input,
    createdAt: 1,
    params: input.params,
} as LyricsDraft);

const makeLibraryDeps = (overrides: Partial<AmllLibraryWriteDeps> = {}) => {
    const saved: LyricsDraft[] = [];
    const deleted: string[] = [];
    const deps: AmllLibraryWriteDeps = {
        getLocalSong: vi.fn(async () => song()),
        getLyricsDraft: vi.fn(async () => null),
        saveLyricsDraft: vi.fn(async (input: LyricsDraftInput) => {
            const draft = draftOf(input);
            saved.push(draft);
            return draft;
        }),
        deleteLyricsDraft: vi.fn(async (songId: string) => {
            deleted.push(songId);
        }),
        acceptLyricsDraft: vi.fn(async () => true),
        ...overrides,
    };
    return { deps, saved, deleted };
};

describe('writeAmllLyricsToLibrary', () => {
    it('writes through the draft/accept path', async () => {
        const { deps, saved } = makeLibraryDeps();
        const result = await writeAmllLyricsToLibrary({ songId: 'song-1', fia: FIA }, deps);
        expect(result).toEqual({ ok: true, code: 'ok', songId: 'song-1' });
        expect(saved).toHaveLength(1);
        expect(saved[0]).toMatchObject({ songId: 'song-1', kind: 'import', lines: 2, refined: false });
        expect(deps.acceptLyricsDraft).toHaveBeenCalledWith(saved[0]);
    });

    it('returns not-local / empty / unreadable failures', async () => {
        const missing = makeLibraryDeps({ getLocalSong: vi.fn(async () => undefined) });
        expect(await writeAmllLyricsToLibrary({ songId: 'x', fia: FIA }, missing.deps))
            .toEqual({ ok: false, code: 'not-local', songId: 'x' });

        const present = makeLibraryDeps();
        expect(await writeAmllLyricsToLibrary({ songId: 'song-1', fia: '  ' }, present.deps))
            .toEqual({ ok: false, code: 'empty', songId: 'song-1' });
        expect(await writeAmllLyricsToLibrary({ songId: 'song-1', fia: 'not json' }, present.deps))
            .toEqual({ ok: false, code: 'unreadable', songId: 'song-1' });
        expect(present.deps.saveLyricsDraft).not.toHaveBeenCalled();
    });

    it('requires explicit overwrite when lyrics already exist', async () => {
        const existing = makeLibraryDeps({
            getLocalSong: vi.fn(async () => song({ hasLocalLyrics: true })),
        });
        expect(await writeAmllLyricsToLibrary({ songId: 'song-1', fia: FIA }, existing.deps))
            .toEqual({ ok: false, code: 'overwrite-needed', songId: 'song-1' });
        expect(existing.deps.saveLyricsDraft).not.toHaveBeenCalled();

        const overwrite = makeLibraryDeps({
            getLocalSong: vi.fn(async () => song({ hasLocalLyrics: true })),
        });
        expect(await writeAmllLyricsToLibrary({ songId: 'song-1', fia: FIA, overwriteExisting: true }, overwrite.deps))
            .toEqual({ ok: true, code: 'ok', songId: 'song-1' });
        expect(overwrite.deps.saveLyricsDraft).toHaveBeenCalledTimes(1);
    });

    it('cleans up the draft and restores the previous one when accept throws', async () => {
        const previous = draftOf({ songId: 'song-1', kind: 'asr', fia: '{"old":1}', lines: 1, chars: 1, refined: false });
        const { deps, saved, deleted } = makeLibraryDeps({
            getLyricsDraft: vi.fn(async () => previous),
            acceptLyricsDraft: vi.fn(async () => {
                throw new Error('db down');
            }),
        });
        const result = await writeAmllLyricsToLibrary({ songId: 'song-1', fia: FIA }, deps);
        expect(result).toMatchObject({ ok: false, code: 'write-failed', message: 'db down' });
        expect(deleted).toEqual(['song-1']);
        expect(saved).toHaveLength(2);
        expect(saved[1]).toMatchObject({ kind: 'asr', fia: '{"old":1}' });
    });

    it('removes the draft without restoring when the song is no longer local', async () => {
        const previous = draftOf({ songId: 'song-1', kind: 'asr', fia: '{"old":1}', lines: 1, chars: 1, refined: false });
        const { deps, saved, deleted } = makeLibraryDeps({
            getLyricsDraft: vi.fn(async () => previous),
            acceptLyricsDraft: vi.fn(async () => false),
        });
        const result = await writeAmllLyricsToLibrary({ songId: 'song-1', fia: FIA }, deps);
        expect(result).toEqual({ ok: false, code: 'not-local', songId: 'song-1' });
        expect(deleted).toEqual(['song-1']);
        expect(saved).toHaveLength(1);
    });
});

interface MockFile {
    name: string;
    writes: string[];
    close: () => Promise<void>;
    abort: () => Promise<void>;
    write: (text: string) => Promise<void>;
}

interface MockDir {
    queryPermission: ReturnType<typeof vi.fn>;
    requestPermission: ReturnType<typeof vi.fn>;
    getDirectoryHandle: ReturnType<typeof vi.fn>;
    getFileHandle: ReturnType<typeof vi.fn>;
}

const makeDir = (options: {
    dirs?: Record<string, MockDir>;
    files?: Record<string, MockFile>;
    permission?: PermissionState;
    requestPermission?: PermissionState;
}): MockDir => {
    const dirs = options.dirs ?? {};
    const files = options.files ?? {};
    const handle = {
        queryPermission: vi.fn(async () => options.permission ?? 'granted'),
        requestPermission: vi.fn(async () => options.requestPermission ?? 'granted'),
        getDirectoryHandle: vi.fn(async (name: string) => {
            const child = dirs[name];
            if (!child) {
                const error = new Error('not found');
                error.name = 'NotFoundError';
                throw error;
            }
            return child;
        }),
        getFileHandle: vi.fn(async (name: string, opts?: { create?: boolean }) => {
            const existing = files[name];
            if (!existing && !opts?.create) {
                const error = new Error('not found');
                error.name = 'NotFoundError';
                throw error;
            }
            const file = existing ?? makeFile(name);
            files[name] = file;
            return {
                getFile: async () => ({ text: async () => file.writes.join('') }),
                createWritable: async () => ({
                    write: async (text: string) => {
                        file.writes.push(text);
                    },
                    close: async () => {
                        await file.close();
                    },
                    abort: async () => {
                        await file.abort();
                    },
                }),
            };
        }),
    };
    return handle;
};

const makeFile = (name: string): MockFile => {
    const file: MockFile = {
        name,
        writes: [],
        write: async (text: string) => {
            file.writes.push(text);
        },
        close: vi.fn(async () => undefined),
        abort: vi.fn(async () => undefined),
    };
    return file;
};

const baseSong = song();

const makeSidecarDeps = (root: MockDir | undefined, overrides: Partial<AmllSidecarDeps> = {}): AmllSidecarDeps => ({
    getLocalSong: vi.fn(async (id: string) => (id === 'song-1' ? baseSong : undefined)),
    getDirHandles: vi.fn(async (): Promise<Record<string, FileSystemDirectoryHandle>> => (
        root ? { Root: root as unknown as FileSystemDirectoryHandle } : {}
    )),
    resyncFolder: vi.fn(async () => []),
    ...overrides,
});

describe('deriveAmllSidecarTarget', () => {
    it('derives the same-directory .ttml sidecar from the audio basename', () => {
        expect(deriveAmllSidecarTarget({ filePath: 'Root/Disc 1/Track 01.flac', folderName: 'Root' })).toEqual({
            rootFolderName: 'Root',
            relativePath: 'Disc 1/Track 01.ttml',
            targetPath: 'Root/Disc 1/Track 01.ttml',
            fileName: 'Track 01.ttml',
            directorySegments: ['Disc 1'],
        });
        expect(deriveAmllSidecarTarget({ filePath: 'Root/Track.mp3', folderName: 'Root' }))
            .toMatchObject({ targetPath: 'Root/Track.ttml', directorySegments: [] });
        expect(deriveAmllSidecarTarget({ filePath: '', folderName: 'Root' })).toBeNull();
    });
});

describe('saveAmllRawLyricsSidecar', () => {
    it('writes the .ttml sidecar into the song directory and resyncs the root folder', async () => {
        const disc = makeDir({});
        const root = makeDir({ dirs: { 'Disc 1': disc } });
        const deps = makeSidecarDeps(root);
        const result = await saveAmllRawLyricsSidecar({ songId: 'song-1', raw: '<tt>raw</tt>' }, deps);
        expect(result).toMatchObject({
            ok: true,
            code: 'ok',
            targetPath: 'Root/Disc 1/Track.ttml',
            created: true,
            resynced: true,
        });
        expect(disc.getFileHandle.mock.calls[0]).toEqual(['Track.ttml']);
        expect(disc.getFileHandle.mock.calls[1]).toEqual(['Track.ttml', { create: true }]);
        expect(deps.resyncFolder).toHaveBeenCalledWith('Root', { announceUnavailable: false });
    });

    it('returns overwrite-needed for an existing target unless overwrite is explicit', async () => {
        const existing = makeFile('Track.ttml');
        const disc = makeDir({ files: { 'Track.ttml': existing } });
        const root = makeDir({ dirs: { 'Disc 1': disc } });
        const deps = makeSidecarDeps(root);
        const blocked = await saveAmllRawLyricsSidecar({ songId: 'song-1', raw: '<tt>new</tt>' }, deps);
        expect(blocked).toMatchObject({ ok: false, code: 'overwrite-needed', targetPath: 'Root/Disc 1/Track.ttml' });
        expect(existing.writes).toEqual([]);
        expect(deps.resyncFolder).not.toHaveBeenCalled();

        const allowed = await saveAmllRawLyricsSidecar({ songId: 'song-1', raw: '<tt>new</tt>', overwrite: true }, deps);
        expect(allowed).toMatchObject({ ok: true, code: 'ok', created: false });
        expect(existing.writes).toEqual(['<tt>new</tt>']);
    });

    it('reports missing handle / permission / empty / not-local failures', async () => {
        expect(await saveAmllRawLyricsSidecar({ songId: 'missing', raw: '<tt/>' }, makeSidecarDeps(undefined)))
            .toMatchObject({ ok: false, code: 'not-local' });
        expect(await saveAmllRawLyricsSidecar({ songId: 'song-1', raw: '   ' }, makeSidecarDeps(undefined)))
            .toMatchObject({ ok: false, code: 'empty' });
        expect(await saveAmllRawLyricsSidecar({ songId: 'song-1', raw: '<tt/>' }, makeSidecarDeps(undefined)))
            .toMatchObject({ ok: false, code: 'missing-handle' });

        const denied = makeDir({ permission: 'prompt', requestPermission: 'denied' });
        expect(await saveAmllRawLyricsSidecar({ songId: 'song-1', raw: '<tt/>' }, makeSidecarDeps(denied)))
            .toMatchObject({ ok: false, code: 'missing-handle', message: 'permission-denied' });

        const root = makeDir({ dirs: {} });
        expect(await saveAmllRawLyricsSidecar({ songId: 'song-1', raw: '<tt/>' }, makeSidecarDeps(root)))
            .toMatchObject({ ok: false, code: 'missing-handle' });
    });
});
