import { describe, expect, it, vi } from 'vitest';
import {
    buildSidecarExportPlan,
    probeSidecarExport,
    runSidecarExport,
    type SidecarExportPlan,
} from '@/services/lyricExport/batchSidecarExport';
import type { ExportableLyric, LyricExportFormat } from '@/services/lyricExport/types';
import type { LyricSidecarDeps, LyricSidecarExtension } from '@/services/lyrics/lyricsLibraryWrite';
import { writeLocalLyricSidecar } from '@/services/lyrics/lyricsLibraryWrite';
import type { LocalSong } from '@/types';

interface FakeDir {
    queryPermission: ReturnType<typeof vi.fn>;
    requestPermission: ReturnType<typeof vi.fn>;
    getDirectoryHandle: ReturnType<typeof vi.fn>;
    getFileHandle: ReturnType<typeof vi.fn>;
}

const makeDir = (options: {
    files?: Map<string, string>;
    dirs?: Record<string, FakeDir>;
    permission?: PermissionState;
    requestPermission?: PermissionState;
} = {}): FakeDir => {
    const files = options.files ?? new Map<string, string>();
    const dirs = options.dirs ?? {};
    return {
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
            if (!files.has(name) && !opts?.create) {
                const error = new Error('not found');
                error.name = 'NotFoundError';
                throw error;
            }
            return {
                getFile: async () => ({ text: async () => files.get(name) ?? '' }),
                createWritable: async () => ({
                    write: async (text: string) => {
                        files.set(name, text);
                    },
                    close: async () => undefined,
                    abort: async () => undefined,
                }),
            };
        }),
    };
};

const song = (id: string, filePath = `Root/${id}.mp3`, patch: Partial<LocalSong> = {}): LocalSong => ({
    id,
    fileName: filePath.split('/').pop() ?? `${id}.mp3`,
    filePath,
    title: id,
    titleOrigin: 'import',
    importedMetadata: { title: id, titleSource: 'tag', artistNames: ['Artist'] },
    duration: 1000,
    fileSize: 1,
    addedAt: 0,
    ...patch,
} as LocalSong);

const entry = (songId: string, overrides: Partial<ExportableLyric> = {}): ExportableLyric => ({
    songKey: `local:${songId}`,
    lyrics: {
        lines: [{ startTime: 0, endTime: 1000, fullText: 'line', words: [] }],
    } as ExportableLyric['lyrics'],
    source: 'local',
    song: { title: songId },
    offsetKey: songId,
    localSongId: songId,
    localPath: `Album/${songId}`,
    ...overrides,
});

const options = { includeTranslation: false, includeRomanization: false };

const makeDeps = (roots: Record<string, FakeDir>, songs: Record<string, LocalSong>) => {
    const resyncFolder = vi.fn(async () => []);
    const deps: LyricSidecarDeps = {
        getLocalSong: vi.fn(async (id: string) => songs[id]),
        getDirHandles: vi.fn(async () => Object.fromEntries(
            Object.entries(roots).map(([name, handle]) => [name, handle as unknown as FileSystemDirectoryHandle]),
        )),
        resyncFolder,
    };
    return { deps, resyncFolder };
};

const planFor = (
    songs: LocalSong[],
    formats: LyricExportFormat[],
    entries = songs.map(item => entry(item.id)),
): SidecarExportPlan => buildSidecarExportPlan(
    entries,
    new Map(songs.map(item => [item.id, item])),
    formats,
    options,
);

describe('buildSidecarExportPlan', () => {
    it('plans sidecars from localSongId, not the numeric offset key', () => {
        const songA = song('a', 'Root/Album/Track.mp3');
        const plan = buildSidecarExportPlan(
            [{ ...entry('a'), offsetKey: -40541919 }],
            new Map([[songA.id, songA]]),
            ['lrc'],
            options,
        );
        expect(plan.failures).toEqual([]);
        expect(plan.targets.map(target => [target.songId, target.relativePath])).toEqual([
            ['a', 'Album/Track.lrc'],
        ]);

        const missing = buildSidecarExportPlan(
            [{ ...entry('a'), offsetKey: -40541919, localSongId: undefined }],
            new Map([[songA.id, songA]]),
            ['lrc'],
            options,
        );
        expect(missing.targets).toEqual([]);
        expect(missing.failures.map(failure => failure.reason)).toEqual(['missing-song']);
    });

    it('maps formats to controlled extensions and derives sidecar paths', () => {
        const songA = song('a', 'Root/Album/Song × 1.mp3');
        const plan = planFor([songA], ['fia', 'lrc', 'vtt', 'ttml']);
        expect(plan.failures).toEqual([]);
        expect(plan.targets.map(target => [target.format, target.ext, target.relativePath, target.rootFolderName])).toEqual([
            ['fia', 'fia', 'Album/Song × 1.fia', 'Root'],
            ['lrc', 'lrc', 'Album/Song × 1.lrc', 'Root'],
            ['vtt', 'vtt', 'Album/Song × 1.vtt', 'Root'],
            ['ttml', 'ttml', 'Album/Song × 1.ttml', 'Root'],
        ]);
        expect(plan.targets.every(target => target.content.trim().length > 0)).toBe(true);
    });

    it('reports duplicate destination paths, duplicate song+format and missing songs', () => {
        const songA = song('a', 'Root/Album/Same.mp3');
        const songB = song('b', 'Root/Album/same.mp3');
        const songC = song('c', 'Root/Album/c.mp3');
        const entries = [
            entry('a'),
            entry('a'),
            entry('b'),
            entry('missing'),
        ];
        const plan = buildSidecarExportPlan(
            entries,
            new Map([[songA.id, songA], [songB.id, songB], [songC.id, songC]]),
            ['lrc'],
            options,
        );
        expect(plan.targets.map(target => target.songId)).toEqual(['a']);
        expect(plan.duplicates).toHaveLength(2);
        expect(plan.duplicates.map(item => [item.songId, item.keptSongId])).toEqual([['a', 'a'], ['b', 'a']]);
        expect(plan.failures.map(failure => failure.reason)).toEqual(['missing-song']);
    });
});

describe('probe and run sidecar export', () => {
    it('probes existing targets and skips them or overwrites them with one resync per root', async () => {
        const files = new Map<string, string>([['a.lrc', 'old']]);
        const root = makeDir({ files });
        const songs = { a: song('a'), b: song('b') };
        const { deps, resyncFolder } = makeDeps({ Root: root }, songs);
        const plan = planFor([songs.a, songs.b], ['lrc']);

        const probe = await probeSidecarExport(plan, deps);
        expect([...probe.existingKeys]).toEqual(['a\u0000lrc']);
        expect(probe.failures).toEqual([]);

        const skipped = await runSidecarExport(plan, {
            overwriteExisting: false,
            probe,
            deps,
        });
        expect(skipped).toMatchObject({
            created: 1,
            overwritten: 0,
            skippedExisting: 1,
            skippedDuplicates: 0,
            failed: 0,
            resyncedFolders: ['Root'],
            cancelled: false,
            processed: 2,
            total: 2,
        });
        expect(files.get('a.lrc')).toBe('old');
        expect(files.get('b.lrc')).toContain('line');
        expect(resyncFolder).toHaveBeenCalledTimes(1);
        expect(resyncFolder).toHaveBeenCalledWith('Root', { announceUnavailable: false });

        const overwritten = await runSidecarExport(plan, {
            overwriteExisting: true,
            probe,
            deps,
        });
        expect(overwritten).toMatchObject({ created: 0, overwritten: 2, skippedExisting: 0 });
        expect(files.get('a.lrc')).toContain('line');
    });

    it('reports missing handles and missing songs without throwing', async () => {
        const songs = { a: song('a'), b: song('b') };
        const { deps, resyncFolder } = makeDeps({}, songs);
        const plan = planFor([songs.a, songs.b], ['lrc'], [entry('a'), entry('b'), entry('gone')]);
        const probe = await probeSidecarExport(plan, deps);
        expect(probe.failures.map(failure => failure.code)).toEqual(['missing-handle', 'missing-handle']);
        const summary = await runSidecarExport(plan, { overwriteExisting: false, probe, deps });
        expect(summary).toMatchObject({ created: 0, failed: 3, processed: 2, total: 2 });
        expect(summary.failures.map(failure => failure.code).sort()).toEqual([
            'missing-handle', 'missing-handle', 'write-failed',
        ]);
        expect(resyncFolder).not.toHaveBeenCalled();
    });

    it('asks for root write permission only once across probe and concurrent writes', async () => {
        const files = new Map<string, string>();
        const root = makeDir({ files, permission: 'prompt', requestPermission: 'granted' });
        const songs = { a: song('a'), b: song('b') };
        const { deps } = makeDeps({ Root: root }, songs);
        const sidecarDeps = { ...deps, permissionCache: new WeakSet<FileSystemDirectoryHandle>() };
        const plan = planFor([songs.a, songs.b], ['lrc']);
        await probeSidecarExport(plan, sidecarDeps);
        const summary = await runSidecarExport(plan, {
            overwriteExisting: false,
            probe: { existingKeys: new Set(), failures: [], cancelled: false, done: 2, total: 2 },
            deps: sidecarDeps,
        });
        expect(summary.created).toBe(2);
        expect(root.requestPermission).toHaveBeenCalledTimes(1);
        expect([...files.keys()].sort()).toEqual(['a.lrc', 'b.lrc']);
    });

    it('stops before writing when aborted and reports cancellation', async () => {
        const files = new Map<string, string>();
        const songs = { a: song('a'), b: song('b') };
        const { deps, resyncFolder } = makeDeps({ Root: makeDir({ files }) }, songs);
        const plan = planFor([songs.a, songs.b], ['lrc']);
        const controller = new AbortController();
        controller.abort();
        const summary = await runSidecarExport(plan, {
            overwriteExisting: false,
            signal: controller.signal,
            deps,
        });
        expect(summary).toMatchObject({ cancelled: true, processed: 0, total: 2, created: 0 });
        expect(files.size).toBe(0);
        expect(resyncFolder).not.toHaveBeenCalled();
    });

    it('rejects unsupported sidecar extensions and empty content', async () => {
        const root = makeDir();
        const songs = { a: song('a') };
        const { deps } = makeDeps({ Root: root }, songs);
        expect(await writeLocalLyricSidecar({
            songId: 'a',
            ext: 'exe' as LyricSidecarExtension,
            content: 'x',
        }, deps)).toMatchObject({ ok: false, code: 'unsupported-format' });
        expect(await writeLocalLyricSidecar({
            songId: 'a',
            ext: 'lrc',
            content: '   ',
        }, deps)).toMatchObject({ ok: false, code: 'empty' });
    });
});
