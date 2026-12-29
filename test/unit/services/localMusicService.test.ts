import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

// Deleting songs also takes them out of the playlists, and those rows live in the app database
// now, so this suite needs an IndexedDB the same way a browser has one.
import 'fake-indexeddb/auto';
import { parseBlob } from 'music-metadata';
import {
    deleteFolderSongs,
    clearFolderIgnore,
    EMBEDDED_METADATA_VERSION,
    deleteSongsByIds,
    deleteLocalSong as deleteLocalMusicSong,
    extractMetadataFromFilename,
    getAudioFromFile,
    getAudioFromLocalSong,
    hideSongsByIds,
    importFolder,
    listHiddenSongIds,
    unhideSongsByIds,
    LocalFolderUnavailableError,
    resyncAllFolders,
    resyncFolder,
    removeImportedRoot,
} from '@/services/localMusicService';
import {
    deleteDirHandle,
    deleteLocalLibrarySnapshot,
    deleteLocalSong,
    deleteLocalSongs,
    getDirHandles,
    getFromCache,
    getLocalLibrarySnapshot,
    getLocalSongs,
    saveDirHandles,
    saveLocalLibrarySnapshot,
    saveLocalSong,
    saveLocalSongs,
    saveToCache,
} from '@/services/db';
import { removeCachedCover } from '@/services/coverCache';
import { useLyricSettingsStore } from '@/stores/useLyricSettingsStore';
import { useStatusMessageStore } from '@/stores/useStatusMessageStore';
import { createLocalPlaylist, getLocalPlaylists } from '@/services/localPlaylistService';
import { applyUploadedLocalLyrics } from '@/utils/lyrics/localLyricsUpload';
import { setLocalFolderIgnored } from '@/services/localLibraryFolderIgnore';
import type { LocalLibrarySnapshot, LocalSong } from '@/types';
import { audio, block, flac, jpeg, picture } from '../utils/flacMetadataFixtures';
import { DEFAULT_LOCAL_LYRIC_FORMAT_ORDER } from '@/utils/lyrics/localLyricFormatOrder';
import { LyricParserFactory } from '@/utils/lyrics/LyricParserFactory';

// test/unit/services/localMusicService.test.ts
// Covers local folder import root reuse and subfolder resync routing.

vi.mock('@/services/db', () => {
    const mocks = {
        deleteDirHandle: vi.fn(),
        deleteLocalLibrarySnapshot: vi.fn(),
        deleteLocalSong: vi.fn(),
        deleteLocalSongs: vi.fn(),
        getDirHandles: vi.fn(),
        getFromCache: vi.fn(),
        getLocalLibrarySnapshot: vi.fn(),
        getLocalSongs: vi.fn(),
        saveDirHandles: vi.fn(),
        saveLocalLibrarySnapshot: vi.fn(),
        saveLocalSong: vi.fn(),
        saveLocalSongs: vi.fn(),
        saveToCache: vi.fn(),
    };
    return {
        ...mocks,
        // The service reads the library through `readLocalLibrary` so it can tell "no songs" from
        // "the read failed"; this fake answers from the same `getLocalSongs` mock the cases drive.
        readLocalLibrary: vi.fn(async () => ({ songs: await mocks.getLocalSongs(), ok: true })),
    };
});
vi.mock('@/services/coverCache', () => ({
    removeCachedCover: vi.fn(),
}));

class FakeFileHandle {
    kind = 'file' as const;
    name: string;
    private file: File;

    constructor(name: string, options: { content?: BlobPart; lastModified?: number; type?: string; } = {}) {
        this.name = name;
        this.file = new File([options.content ?? 'audio'], name, {
            type: options.type ?? 'audio/mpeg',
            lastModified: options.lastModified ?? 1000,
        });
    }

    async getFile() {
        return this.file;
    }

    replace(options: { content?: BlobPart; lastModified?: number; type?: string; } = {}) {
        this.file = new File([options.content ?? 'audio'], this.name, {
            type: options.type ?? 'audio/mpeg',
            lastModified: options.lastModified ?? 1000,
        });
    }
}

class FakeDirectoryHandle {
    kind = 'directory' as const;
    private readonly entries: Array<FakeDirectoryHandle | FakeFileHandle>;

    constructor(
        public name: string,
        entries: Array<FakeDirectoryHandle | FakeFileHandle> = [],
        private readonly sameEntryToken = name
    ) {
        this.entries = entries;
    }

    async *values() {
        for (const entry of this.entries) {
            yield entry;
        }
    }

    add(entry: FakeDirectoryHandle | FakeFileHandle) {
        this.entries.push(entry);
    }

    async getDirectoryHandle(name: string) {
        const entry = this.entries.find(item => item.kind === 'directory' && item.name === name);
        if (!entry || entry.kind !== 'directory') {
            throw new Error(`Missing directory ${name}`);
        }
        return entry;
    }

    async getFileHandle(name: string) {
        const entry = this.entries.find(item => item.kind === 'file' && item.name === name);
        if (!entry || entry.kind !== 'file') {
            throw new Error(`Missing file ${name}`);
        }
        return entry;
    }

    async queryPermission() {
        return 'granted' as PermissionState;
    }

    async requestPermission() {
        return 'granted' as PermissionState;
    }

    async isSameEntry(other: FileSystemHandle): Promise<boolean> {
        return other instanceof FakeDirectoryHandle && other.sameEntryToken === this.sameEntryToken;
    }
}

const createLibraryHandle = (token = 'library-root') => new FakeDirectoryHandle('Music', [
    new FakeDirectoryHandle('Disc 1', [
        new FakeFileHandle('Track 01.mp3'),
    ], `${token}:disc-1`),
], token);

const createLibraryHandleWithLyric = (lyricName: string, lyricContent: string, token = 'library-root') => new FakeDirectoryHandle('Music', [
    new FakeDirectoryHandle('Disc 1', [
        new FakeFileHandle('Track 01.mp3'),
        new FakeFileHandle(lyricName, { content: lyricContent, type: 'text/plain' }),
    ], `${token}:disc-1`),
], token);

const createSong = (patch: Partial<LocalSong> = {}): LocalSong => ({
    id: 'local-track-01',
    fileName: 'Track 01.mp3',
    filePath: 'Music/Disc 1/Track 01.mp3',
    title: 'Track 01',
    titleOrigin: 'import',
    importedMetadata: { title: 'Track 01', titleSource: 'filename', artistNames: [] },
    duration: 0,
    fileSize: 5,
    fileLastModified: 1000,
    fileSignature: 'Music/Disc 1/Track 01.mp3::5::1000',
    mimeType: 'audio/mpeg',
    addedAt: 1000,
    folderName: 'Music/Disc 1',
    ...patch,
});

const createSnapshotWithLegacyOtherLyricKind = (): LocalLibrarySnapshot => ({
    rootFolderName: 'Music',
    scannedAt: 1000,
    tree: {
        name: 'Music',
        relativePath: 'Music',
        hash: 'legacy-root',
        files: [],
        children: [
            {
                name: 'Disc 1',
                relativePath: 'Music/Disc 1',
                hash: 'legacy-disc',
                files: [
                    {
                        name: 'Track 01.mp3',
                        relativePath: 'Music/Disc 1/Track 01.mp3',
                        kind: 'audio',
                        size: 5,
                        lastModified: 1000,
                        signature: 'Music/Disc 1/Track 01.mp3::5::1000',
                    },
                    {
                        name: 'Track 01.ttml',
                        relativePath: 'Music/Disc 1/Track 01.ttml',
                        kind: 'other',
                        size: 43,
                        lastModified: 1000,
                        signature: 'Music/Disc 1/Track 01.ttml::43::1000',
                    },
                ],
                children: [],
            },
        ],
    },
});

describe('localMusicService', () => {
    describe('extractMetadataFromFilename', () => {
        it.each([
            ['01. Title.wav', 'Title'],
            ['01 - Title.wav', 'Title'],
            ['1-01 恋せよ乙女!.wav', '恋せよ乙女!'],
            ['01 - Apple Lossless.alac', 'Apple Lossless'],
            ['01 - WavPack fallback.wv', 'WavPack fallback'],
            ['02 - Monkey fallback.ape', 'Monkey fallback'],
        ])('removes explicit track prefixes from %s', (fileName, title) => {
            expect(extractMetadataFromFilename(fileName)).toEqual({ title });
        });

        it.each([
            '2024.wav',
            '2024 Title.wav',
            '1234. Title.wav',
        ])('preserves numeric titles that are not explicit track prefixes: %s', (fileName) => {
            expect(extractMetadataFromFilename(fileName)).toEqual({
                title: fileName.replace(/\.wav$/, ''),
            });
        });
    });

    beforeEach(() => {
        vi.mocked(deleteDirHandle).mockReset();
        vi.mocked(deleteLocalLibrarySnapshot).mockReset();
        vi.mocked(deleteLocalSong).mockReset();
        vi.mocked(deleteLocalSongs).mockReset();
        vi.mocked(getDirHandles).mockReset();
        vi.mocked(getFromCache).mockReset();
        vi.mocked(getLocalLibrarySnapshot).mockReset();
        vi.mocked(getLocalSongs).mockReset();
        vi.mocked(saveDirHandles).mockReset();
        vi.mocked(saveLocalLibrarySnapshot).mockReset();
        vi.mocked(saveLocalSong).mockReset();
        vi.mocked(saveLocalSongs).mockReset();
        vi.mocked(saveToCache).mockReset();
        vi.mocked(removeCachedCover).mockReset();

        vi.mocked(getLocalSongs).mockResolvedValue([]);
        vi.mocked(getLocalLibrarySnapshot).mockResolvedValue(null);
        vi.mocked(getDirHandles).mockResolvedValue({});
        vi.mocked(saveDirHandles).mockResolvedValue(undefined);
        vi.mocked(saveLocalSongs).mockResolvedValue(undefined);
        vi.mocked(saveLocalLibrarySnapshot).mockResolvedValue(undefined);
        vi.mocked(getFromCache).mockResolvedValue([]);
        useLyricSettingsStore.setState({ localLyricFormatOrder: [...DEFAULT_LOCAL_LYRIC_FORMAT_ORDER] });

        vi.stubGlobal('window', {
            electron: {},
            showDirectoryPicker: vi.fn(),
            dispatchEvent: vi.fn(),
        });
        vi.stubGlobal('CustomEvent', class {
            constructor(public type: string, public init?: CustomEventInit) {}
        });
    });

    describe('local audio playback input', () => {
        afterEach(() => vi.restoreAllMocks());

        it.each(['accessible', 'persisted', 'stale'] as const)('repairs FLAC playback from a %s file handle', async route => {
            const source = flac([block(6, picture({ mime: '', image: jpeg }), true)]);
            const handle = new FakeFileHandle('Cover.flac', { content: source, type: 'audio/flac' });
            const file = await handle.getFile();
            const original = new Uint8Array(await file.arrayBuffer());
            const stale = new FakeFileHandle('Cover.flac');
            vi.spyOn(stale, 'getFile').mockRejectedValue(new Error('Stale handle'));
            vi.spyOn(console, 'error').mockImplementation(() => undefined);
            vi.mocked(getDirHandles).mockResolvedValue({
                Music: new FakeDirectoryHandle('Music', [handle]) as unknown as FileSystemDirectoryHandle,
            });
            const song = createSong({
                id: `flac-playback-${route}`,
                fileName: 'Cover.flac',
                filePath: 'Music/Cover.flac',
                folderName: 'Music',
                fileHandle: route === 'persisted' ? undefined : (route === 'stale' ? stale : handle) as unknown as FileSystemFileHandle,
            });
            const createUrl = vi.spyOn(URL, 'createObjectURL').mockReturnValue('blob:repaired-local-flac');

            expect(await getAudioFromLocalSong(song)).toBe('blob:repaired-local-flac');
            const playbackInput = createUrl.mock.calls[0][0] as Blob;
            expect(playbackInput).not.toBe(file);
            expect(await playbackInput.slice(54, 64).text()).toBe('image/jpeg');
            expect((await parseBlob(playbackInput)).common.picture?.[0].data).toEqual(jpeg);
            expect(new Uint8Array(await playbackInput.slice(-audio.length).arrayBuffer())).toEqual(audio);
            expect(new Uint8Array(await file.arrayBuffer())).toEqual(original);
        });

        it('repairs direct file input before creating the playback URL', async () => {
            const file = new File([flac([block(6, picture({ mime: '', image: jpeg }), true)])], 'Cover.flac');
            const createUrl = vi.spyOn(URL, 'createObjectURL').mockReturnValue('blob:repaired-direct-file');
            expect(await getAudioFromFile(file)).toBe('blob:repaired-direct-file');
            expect(await (createUrl.mock.calls[0][0] as Blob).slice(54, 64).text()).toBe('image/jpeg');
        });

        it.each([
            ['valid FLAC', flac([block(6, picture(), true)])],
            ['MP3', new Blob(['ID3 mp3 audio'], { type: 'audio/mpeg' })],
        ])('uses the original File for %s without creating a replacement Blob', async (_, source) => {
            const file = new File([source], 'Valid audio', { type: source.type });
            const createUrl = vi.spyOn(URL, 'createObjectURL').mockReturnValue('blob:unchanged-file');
            expect(await getAudioFromFile(file)).toBe('blob:unchanged-file');
            expect(createUrl).toHaveBeenCalledWith(file);
        });
    });

    it('rescans the existing root when the same folder is imported again', async () => {
        const persistedHandle = createLibraryHandle();
        const selectedHandle = createLibraryHandle();
        vi.mocked(getDirHandles).mockResolvedValue({ Music: persistedHandle as unknown as FileSystemDirectoryHandle });
        vi.mocked((window as any).showDirectoryPicker).mockResolvedValue(selectedHandle as unknown as FileSystemDirectoryHandle);

        const importedSongs = await importFolder();

        expect(importedSongs).toHaveLength(1);
        expect(saveDirHandles).toHaveBeenCalledWith({ Music: selectedHandle });
        expect(saveLocalLibrarySnapshot).toHaveBeenCalledWith(expect.objectContaining({ rootFolderName: 'Music' }));
        expect(saveLocalSongs).toHaveBeenCalledWith([
            expect.objectContaining<Partial<LocalSong>>({
                filePath: 'Music/Disc 1/Track 01.mp3',
                folderName: 'Music/Disc 1',
            }),
        ]);
    });

    it('imports formats handled by the Electron transcode fallback', async () => {
        (window as any).electron.requestTranscodeFallback = vi.fn();
        const fallbackFileNames = [
            'Track.alac',
            'Track.ape',
            'Track.wv',
            'Track.tta',
            'Track.wma',
            'Track.aif',
            'Track.aiff',
            'Track.caf',
            'Track.dsf',
            'Track.dff',
        ];
        const selectedHandle = new FakeDirectoryHandle('Music', [
            ...fallbackFileNames.map(name => new FakeFileHandle(name, { type: 'application/octet-stream' })),
            new FakeFileHandle('Not Audio.txt', { type: 'text/plain' }),
        ]);
        vi.mocked((window as any).showDirectoryPicker).mockResolvedValue(
            selectedHandle as unknown as FileSystemDirectoryHandle,
        );

        const importedSongs = await importFolder();

        expect(importedSongs.map(song => song.fileName).sort()).toEqual(fallbackFileNames.sort());
        expect(saveLocalLibrarySnapshot).toHaveBeenCalledWith(expect.objectContaining({
            tree: expect.objectContaining({
                files: expect.arrayContaining(fallbackFileNames.map(name => expect.objectContaining({
                    name,
                    kind: 'audio',
                }))),
            }),
        }));
    });

    it('indexes formats the browser cannot decode, and leaves them for the HiFi route', async () => {
        const selectedHandle = new FakeDirectoryHandle('Music', [
            new FakeFileHandle('Playable.mp3'),
            new FakeFileHandle('Lossless.wv', { type: 'audio/wavpack' }),
            new FakeFileHandle('Lossless.wma', { type: 'audio/x-ms-wma' }),
        ]);
        vi.mocked((window as any).showDirectoryPicker).mockResolvedValue(
            selectedHandle as unknown as FileSystemDirectoryHandle,
        );

        const importedSongs = await importFolder();

        expect(importedSongs.map(song => song.fileName).sort()).toEqual([
            'Lossless.wma',
            'Lossless.wv',
            'Playable.mp3',
        ]);
    });

    it('reuses handles collected during traversal without probing or resolving file paths again', async () => {
        const lyricHandle = new FakeFileHandle('Track.lrc', { content: '[00:00.00]Track', type: 'text/plain' });
        const coverHandle = new FakeFileHandle('cover.jpg', { content: 'cover', type: 'image/jpeg' });
        const albumHandle = new FakeDirectoryHandle('Album', [
            new FakeFileHandle('Track.mp3'),
            lyricHandle,
            coverHandle,
        ]);
        const selectedHandle = new FakeDirectoryHandle('Music', [albumHandle]);
        const rootDirectoryLookup = vi.spyOn(selectedHandle, 'getDirectoryHandle');
        const rootFileLookup = vi.spyOn(selectedHandle, 'getFileHandle');
        const albumDirectoryLookup = vi.spyOn(albumHandle, 'getDirectoryHandle');
        const albumFileLookup = vi.spyOn(albumHandle, 'getFileHandle');
        const lyricFileLookup = vi.spyOn(lyricHandle, 'getFile');
        const coverFileLookup = vi.spyOn(coverHandle, 'getFile');
        vi.mocked((window as any).showDirectoryPicker).mockResolvedValue(
            selectedHandle as unknown as FileSystemDirectoryHandle,
        );

        const importedSongs = await importFolder();

        expect(importedSongs).toHaveLength(1);
        expect(rootDirectoryLookup).not.toHaveBeenCalled();
        expect(rootFileLookup).not.toHaveBeenCalled();
        expect(albumDirectoryLookup).not.toHaveBeenCalled();
        expect(albumFileLookup).not.toHaveBeenCalled();
        expect(lyricFileLookup).toHaveBeenCalledOnce();
        expect(coverFileLookup).toHaveBeenCalledOnce();
    });

    describe('targeted rescan for watched changes', () => {
        const createIncrementalFixture = async () => {
            const track01 = new FakeFileHandle('Track 01.mp3', { content: 'aaaa' });
            const lyric01 = new FakeFileHandle('Track 01.lrc', { content: '[00:00.00]old', type: 'text/plain' });
            const track02 = new FakeFileHandle('Track 02.mp3', { content: 'bbbb' });
            const track03 = new FakeFileHandle('Track 03.mp3', { content: 'cccc' });
            const disc1 = new FakeDirectoryHandle('Disc 1', [track01, lyric01, track02], 'library-root:disc-1');
            const disc2 = new FakeDirectoryHandle('Disc 2', [track03], 'library-root:disc-2');
            const root = new FakeDirectoryHandle('Music', [disc1, disc2], 'library-root');

            vi.mocked((window as any).showDirectoryPicker).mockResolvedValue(root as unknown as FileSystemDirectoryHandle);
            const songs = await importFolder();
            const snapshot = vi.mocked(saveLocalLibrarySnapshot).mock.calls.at(-1)![0] as LocalLibrarySnapshot;
            return { root, disc1, disc2, track01, lyric01, track02, track03, songs, snapshot };
        };

        const prepareResync = (
            fixture: { root: FakeDirectoryHandle; songs: LocalSong[]; snapshot: LocalLibrarySnapshot },
        ) => {
            const previous = fixture.songs.map(song => ({ ...song, embeddedMetadataVersion: EMBEDDED_METADATA_VERSION }));
            vi.mocked(getDirHandles).mockResolvedValue({ Music: fixture.root as unknown as FileSystemDirectoryHandle });
            vi.mocked(getLocalSongs).mockResolvedValue(previous);
            vi.mocked(getLocalLibrarySnapshot).mockResolvedValue(fixture.snapshot);
            return previous;
        };

        const byName = (songs: LocalSong[], fileName: string) => songs.find(song => song.fileName === fileName)!;

        it('patches only the changed branch without listing unchanged directories', async () => {
            const fixture = await createIncrementalFixture();
            const previous = prepareResync(fixture);
            const rootValues = vi.spyOn(fixture.root, 'values');
            const disc1Values = vi.spyOn(fixture.disc1, 'values');
            const track02Read = vi.spyOn(fixture.track02, 'getFile');
            const track03Read = vi.spyOn(fixture.track03, 'getFile');

            fixture.track01.replace({ content: 'changed-audio', lastModified: 5000 });
            fixture.lyric01.replace({ content: '[00:00.00]new', type: 'text/plain', lastModified: 5000 });

            const resynced = (await resyncFolder('Music', {
                changedPaths: ['Disc 1/Track 01.mp3', 'Disc 1/Track 01.lrc'],
            }))!;

            expect(rootValues).not.toHaveBeenCalled();
            expect(disc1Values).not.toHaveBeenCalled();
            expect(track02Read).not.toHaveBeenCalled();
            expect(track03Read).not.toHaveBeenCalled();
            expect(saveLocalLibrarySnapshot).toHaveBeenLastCalledWith(expect.objectContaining({
                tree: expect.objectContaining({
                    name: 'Music',
                    children: expect.arrayContaining([
                        expect.objectContaining({
                            name: 'Disc 1',
                            files: expect.arrayContaining([
                                expect.objectContaining({
                                    name: 'Track 01.mp3',
                                    signature: 'Music/Disc 1/Track 01.mp3::13::5000',
                                }),
                            ]),
                        }),
                    ]),
                }),
            }));
            const savedSnapshot = vi.mocked(saveLocalLibrarySnapshot).mock.calls.at(-1)![0] as LocalLibrarySnapshot;
            expect(savedSnapshot.tree.children.find(child => child.name === 'Disc 2'))
                .toBe(fixture.snapshot.tree.children.find(child => child.name === 'Disc 2'));

            const track01 = byName(resynced, 'Track 01.mp3');
            expect(track01).not.toBe(byName(previous, 'Track 01.mp3'));
            expect(track01).toMatchObject({
                id: byName(previous, 'Track 01.mp3').id,
                fileSize: 13,
                fileLastModified: 5000,
                localLyricsContent: '[00:00.00]new',
            });
            expect(byName(resynced, 'Track 02.mp3')).toBe(byName(previous, 'Track 02.mp3'));
            expect(byName(resynced, 'Track 03.mp3')).toBe(byName(previous, 'Track 03.mp3'));
        });

        it('adds a new file inside an existing folder without listing the folder', async () => {
            const fixture = await createIncrementalFixture();
            const previous = prepareResync(fixture);
            const rootValues = vi.spyOn(fixture.root, 'values');
            const disc1Values = vi.spyOn(fixture.disc1, 'values');
            fixture.track01.replace({ content: 'aaaa' });
            // The initial import left the fake handles untouched; add the new file after it.
            const newTrack = new FakeFileHandle('New Track.mp3', { content: 'new-audio' });
            fixture.disc1.add(newTrack);

            const resynced = (await resyncFolder('Music', {
                changedPaths: ['Disc 1/New Track.mp3'],
            }))!;

            expect(rootValues).not.toHaveBeenCalled();
            expect(disc1Values).not.toHaveBeenCalled();
            expect(byName(resynced, 'New Track.mp3')).toMatchObject({
                filePath: 'Music/Disc 1/New Track.mp3',
                folderName: 'Music/Disc 1',
            });
            expect(byName(resynced, 'Track 01.mp3')).toBe(byName(previous, 'Track 01.mp3'));
            expect(byName(resynced, 'Track 03.mp3')).toBe(byName(previous, 'Track 03.mp3'));
        });

        it('rescans a newly appeared directory without touching its siblings', async () => {
            const fixture = await createIncrementalFixture();
            const previous = prepareResync(fixture);
            const rootValues = vi.spyOn(fixture.root, 'values');
            const disc1Values = vi.spyOn(fixture.disc1, 'values');
            const newDisc = new FakeDirectoryHandle('Disc 3', [
                new FakeFileHandle('New Song.mp3', { content: 'new-disc-song' }),
            ], 'library-root:disc-3');
            fixture.root.add(newDisc);
            const newDiscValues = vi.spyOn(newDisc, 'values');

            const resynced = (await resyncFolder('Music', {
                changedPaths: ['Disc 3/New Song.mp3'],
            }))!;

            expect(rootValues).not.toHaveBeenCalled();
            expect(disc1Values).not.toHaveBeenCalled();
            expect(newDiscValues).toHaveBeenCalledTimes(1);
            expect(byName(resynced, 'New Song.mp3')).toMatchObject({
                filePath: 'Music/Disc 3/New Song.mp3',
                folderName: 'Music/Disc 3',
            });
            expect(byName(resynced, 'Track 01.mp3')).toBe(byName(previous, 'Track 01.mp3'));
        });

        it('falls back to a full scan when a changed path no longer resolves', async () => {
            const fixture = await createIncrementalFixture();
            const previous = prepareResync(fixture);
            const rootValues = vi.spyOn(fixture.root, 'values');
            const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);

            const resynced = (await resyncFolder('Music', {
                changedPaths: ['Disc 1/Missing.mp3'],
            }))!;

            expect(rootValues).toHaveBeenCalledTimes(1);
            expect(warn).toHaveBeenCalledWith(
                '[LocalMusic][Import] Incremental rescan could not be applied; falling back to a full scan:',
                expect.any(Error),
            );
            expect(byName(resynced, 'Track 01.mp3')).toBe(byName(previous, 'Track 01.mp3'));
            expect(byName(resynced, 'Track 02.mp3')).toBe(byName(previous, 'Track 02.mp3'));
            expect(byName(resynced, 'Track 03.mp3')).toBe(byName(previous, 'Track 03.mp3'));
            warn.mockRestore();
        });
    });

    it('applies root .foliaignore rules to files, snapshots, and nested directories', async () => {
        const selectedHandle = new FakeDirectoryHandle('Music', [
            new FakeFileHandle('.foliaignore', {
                content: 'Ignored/\n*.tmp.mp3\n!keep.tmp.mp3\n',
                type: 'text/plain',
            }),
            new FakeDirectoryHandle('Ignored', [new FakeFileHandle('Hidden.mp3')]),
            new FakeDirectoryHandle('Visible', [
                new FakeFileHandle('Drop.tmp.mp3'),
                new FakeFileHandle('keep.tmp.mp3'),
                new FakeFileHandle('Track.mp3'),
            ]),
        ]);
        vi.mocked((window as any).showDirectoryPicker).mockResolvedValue(
            selectedHandle as unknown as FileSystemDirectoryHandle,
        );

        const importedSongs = await importFolder();

        expect(importedSongs.map(song => song.filePath)).toEqual([
            'Music/Visible/keep.tmp.mp3',
            'Music/Visible/Track.mp3',
        ]);
        expect(saveLocalLibrarySnapshot).toHaveBeenCalledWith(expect.objectContaining({
            tree: expect.objectContaining({
                children: [expect.objectContaining({
                    relativePath: 'Music/Visible',
                    files: expect.arrayContaining([
                        expect.objectContaining({ relativePath: 'Music/Visible/keep.tmp.mp3' }),
                        expect.objectContaining({ relativePath: 'Music/Visible/Track.mp3' }),
                    ]),
                })],
            }),
        }));
    });

    it('applies nested .foliaignore rules relative to each directory', async () => {
        const selectedHandle = new FakeDirectoryHandle('Music', [
            new FakeFileHandle('.foliaignore', { content: '*.mp3\n', type: 'text/plain' }),
            new FakeDirectoryHandle('Album', [
                new FakeFileHandle('.foliaignore', { content: '!keep.mp3\n*.flac\n', type: 'text/plain' }),
                new FakeFileHandle('keep.mp3'),
                new FakeFileHandle('drop.mp3'),
                new FakeFileHandle('drop.flac'),
            ]),
            new FakeDirectoryHandle('Other', [new FakeFileHandle('keep.mp3')]),
        ]);
        vi.mocked((window as any).showDirectoryPicker).mockResolvedValue(
            selectedHandle as unknown as FileSystemDirectoryHandle,
        );

        const importedSongs = await importFolder();

        expect(importedSongs.map(song => song.filePath)).toEqual(['Music/Album/keep.mp3']);
        const savedSnapshot = vi.mocked(saveLocalLibrarySnapshot).mock.calls[0][0];
        expect(savedSnapshot.tree.children.map(node => node.relativePath)).toEqual([
            'Music/Album',
            'Music/Other',
        ]);
        expect(savedSnapshot.tree.children[0].files).toEqual([
            expect.objectContaining({ relativePath: 'Music/Album/keep.mp3' }),
        ]);
    });

    it('routes a child-folder resync through the imported root handle', async () => {
        const persistedHandle = createLibraryHandle();
        vi.mocked(getDirHandles).mockResolvedValue({ Music: persistedHandle as unknown as FileSystemDirectoryHandle });

        const importedSongs = await resyncFolder('Music/Disc 1');

        expect(importedSongs).toHaveLength(1);
        expect((window as any).showDirectoryPicker).not.toHaveBeenCalled();
        expect(saveDirHandles).toHaveBeenCalledWith({ Music: persistedHandle });
        expect(saveLocalLibrarySnapshot).toHaveBeenCalledWith(expect.objectContaining({ rootFolderName: 'Music' }));
        expect(saveLocalSongs).toHaveBeenCalledWith([
            expect.objectContaining<Partial<LocalSong>>({
                filePath: 'Music/Disc 1/Track 01.mp3',
                folderName: 'Music/Disc 1',
            }),
        ]);
    });

    it.each([
        ['Track 01.ttml', '<tt xmlns="http://www.w3.org/ns/ttml"></tt>', 'ttml'],
        ['Track 01.qrc', '[1000,500](1000,500)Hi', 'qrc'],
        ['Track 01.yrc', '[1000,500](1000,500,0)Hi', 'yrc'],
        ['Track 01.krc', '[1000,500]<0,500,0>Hi', 'krc'],
    ] as const)('indexes %s sidecar lyrics with an explicit format', async (lyricName, lyricContent, expectedFormat) => {
        const selectedHandle = createLibraryHandleWithLyric(lyricName, lyricContent);
        vi.mocked((window as any).showDirectoryPicker).mockResolvedValue(selectedHandle as unknown as FileSystemDirectoryHandle);

        const importedSongs = await importFolder();

        expect(importedSongs).toHaveLength(1);
        expect(saveLocalSongs).toHaveBeenCalledWith([
            expect.objectContaining<Partial<LocalSong>>({
                filePath: 'Music/Disc 1/Track 01.mp3',
                hasLocalLyrics: true,
                localLyricsContent: lyricContent,
                localLyricsFormat: expectedFormat,
            }),
        ]);
    });

    it('prefers a Folia .fia sidecar over an .lrc of the same name', async () => {
        const fiaContent = '{"format":"folia-lyricdata","version":1,"song":{},"lyrics":{"lines":[]}}';
        const selectedHandle = new FakeDirectoryHandle('Music', [
            new FakeDirectoryHandle('Disc 1', [
                new FakeFileHandle('Track 01.mp3'),
                new FakeFileHandle('Track 01.lrc', { content: '[00:00.00]plain', type: 'text/plain' }),
                new FakeFileHandle('Track 01.fia', { content: fiaContent, type: 'application/json' }),
            ], 'library-root:disc-1'),
        ], 'library-root');
        vi.mocked((window as any).showDirectoryPicker).mockResolvedValue(selectedHandle as unknown as FileSystemDirectoryHandle);

        await importFolder();

        expect(saveLocalSongs).toHaveBeenCalledWith([
            expect.objectContaining<Partial<LocalSong>>({
                filePath: 'Music/Disc 1/Track 01.mp3',
                hasLocalLyrics: true,
                localLyricsContent: fiaContent,
            }),
        ]);
    });

    it('reads the next sidecar when the highest-priority one has no timed lines', async () => {
        const selectedHandle = new FakeDirectoryHandle('Music', [
            new FakeDirectoryHandle('Disc 1', [
                new FakeFileHandle('Track 01.mp3'),
                new FakeFileHandle('Track 01.lrc', { content: 'no timing in this file', type: 'text/plain' }),
                new FakeFileHandle('Track 01.yrc', { content: '[1000,500](1000,500,0)Hi', type: 'text/plain' }),
            ], 'library-root:disc-1'),
        ], 'library-root');
        vi.mocked((window as any).showDirectoryPicker).mockResolvedValue(selectedHandle as unknown as FileSystemDirectoryHandle);

        const parseSpy = vi.spyOn(LyricParserFactory, 'parse').mockImplementation(async (source) => (
            source.type === 'local' && source.lrcContent.includes('(')
                ? { lines: [{ startTime: 1, endTime: 1.5, fullText: 'Hi', words: [] }] } as never
                : { lines: [] } as never
        ));
        try {
            await importFolder();

            expect(saveLocalSongs).toHaveBeenCalledWith([
                expect.objectContaining<Partial<LocalSong>>({
                    filePath: 'Music/Disc 1/Track 01.mp3',
                    hasLocalLyrics: true,
                    localLyricsContent: '[1000,500](1000,500,0)Hi',
                    localLyricsFormat: 'yrc',
                }),
            ]);
        } finally {
            parseSpy.mockRestore();
        }
    });

    it('keeps the highest-priority sidecar as plain text when none has timed lines', async () => {
        const selectedHandle = new FakeDirectoryHandle('Music', [
            new FakeDirectoryHandle('Disc 1', [
                new FakeFileHandle('Track 01.mp3'),
                new FakeFileHandle('Track 01.lrc', { content: 'first plain text', type: 'text/plain' }),
                new FakeFileHandle('Track 01.yrc', { content: 'second plain text', type: 'text/plain' }),
            ], 'library-root:disc-1'),
        ], 'library-root');
        vi.mocked((window as any).showDirectoryPicker).mockResolvedValue(selectedHandle as unknown as FileSystemDirectoryHandle);

        const parseSpy = vi.spyOn(LyricParserFactory, 'parse').mockResolvedValue({ lines: [] } as never);
        try {
            await importFolder();

            expect(saveLocalSongs).toHaveBeenCalledWith([
                expect.objectContaining<Partial<LocalSong>>({
                    filePath: 'Music/Disc 1/Track 01.mp3',
                    hasLocalLyrics: true,
                    localLyricsContent: 'first plain text',
                }),
            ]);
        } finally {
            parseSpy.mockRestore();
        }
    });

    describe('lyric format order', () => {
        const lrcContent = '[00:00.00]plain';
        const ttmlContent = '<tt xmlns="http://www.w3.org/ns/ttml"></tt>';
        const TTML_FIRST = ['ttml', 'lrc', 'vtt', 'qrc', 'yrc', 'krc'] as const;
        type FileSpec = { name: string; content?: string; lastModified?: number; };
        const DEFAULT_FILES: FileSpec[] = [
            { name: 'Track 01.mp3' },
            { name: 'Track 01.lrc', content: lrcContent },
            { name: 'Track 01.ttml', content: ttmlContent },
            { name: 'Track 02.mp3' },
            { name: 'Track 02.lrc', content: lrcContent },
        ];
        const createHandle = (files: FileSpec[]) => new FakeDirectoryHandle('Music', [
            new FakeDirectoryHandle('Disc 1', files.map(file => new FakeFileHandle(file.name, {
                content: file.content,
                lastModified: file.lastModified,
                type: file.content === undefined ? undefined : 'text/plain',
            })), 'library-root:disc-1'),
        ], 'library-root');
        const byName = (songs: LocalSong[], fileName: string) => songs.find(song => song.fileName === fileName)!;

        // Imports once with the current order and returns the persisted songs and snapshot.
        const importOnce = async (files = DEFAULT_FILES) => {
            vi.mocked((window as any).showDirectoryPicker).mockResolvedValue(createHandle(files) as unknown as FileSystemDirectoryHandle);
            const songs = await importFolder();
            const snapshot = vi.mocked(saveLocalLibrarySnapshot).mock.calls.at(-1)![0] as LocalLibrarySnapshot;
            return { songs, snapshot };
        };

        // Resyncs against the given records. Unchanged tracks come back as these same objects, so a
        // reference check tells re-read tracks from reused ones without racing background hydration.
        const resyncWith = async (songs: LocalSong[], snapshot: LocalLibrarySnapshot, files = DEFAULT_FILES) => {
            // Background hydration needs a Worker, so mark the songs as hydrated to keep the
            // metadata-version rescan out of the diff under test.
            const previous = songs.map(song => ({ ...song, embeddedMetadataVersion: EMBEDDED_METADATA_VERSION }));
            vi.mocked(getDirHandles).mockResolvedValue({ Music: createHandle(files) as unknown as FileSystemDirectoryHandle });
            vi.mocked(getLocalSongs).mockResolvedValue(previous);
            vi.mocked(getLocalLibrarySnapshot).mockResolvedValue(snapshot);
            const resynced = (await resyncFolder('Music'))!;
            return { resynced, previous };
        };

        it('picks the sidecar format ranked first by the configured order', async () => {
            useLyricSettingsStore.setState({ localLyricFormatOrder: [...TTML_FIRST] });

            const { songs, snapshot } = await importOnce();

            expect(byName(songs, 'Track 01.mp3')).toMatchObject({
                localLyricsContent: ttmlContent,
                localLyricsFormat: 'ttml',
                localLyricsOrigin: 'sidecar',
            });
            expect(snapshot.lyricFormatOrder).toEqual([...TTML_FIRST]);
        });

        it('ranks translation sidecars by the same order', async () => {
            useLyricSettingsStore.setState({ localLyricFormatOrder: ['vtt', 'lrc', 'ttml', 'qrc', 'yrc', 'krc'] });

            const { songs } = await importOnce([
                { name: 'Track 01.mp3' },
                { name: 'Track 01.t.lrc', content: '[00:00.00]lrc translation' },
                { name: 'Track 01.t.vtt', content: 'WEBVTT\n\n00:00.000 --> 00:01.000\nvtt translation' },
            ]);

            expect(byName(songs, 'Track 01.mp3').localTranslationLyricsContent).toContain('vtt translation');
        });

        it('re-reads only tracks whose winning sidecar changes after the order changes', async () => {
            const { songs, snapshot } = await importOnce();
            expect(byName(songs, 'Track 01.mp3').localLyricsContent).toBe(lrcContent);

            useLyricSettingsStore.setState({ localLyricFormatOrder: [...TTML_FIRST] });
            const { resynced, previous } = await resyncWith(songs, snapshot);

            const track1 = byName(resynced, 'Track 01.mp3');
            expect(track1).not.toBe(byName(previous, 'Track 01.mp3'));
            expect(track1).toMatchObject({ id: byName(previous, 'Track 01.mp3').id, localLyricsContent: ttmlContent, localLyricsFormat: 'ttml' });
            expect(byName(resynced, 'Track 02.mp3')).toBe(byName(previous, 'Track 02.mp3'));
        });

        it('re-reads every audio file that shares the affected sidecar', async () => {
            const files: FileSpec[] = [
                { name: 'Track 01.mp3' },
                { name: 'Track 01.flac' },
                { name: 'Track 01.lrc', content: lrcContent },
                { name: 'Track 01.ttml', content: ttmlContent },
            ];
            const { songs, snapshot } = await importOnce(files);

            useLyricSettingsStore.setState({ localLyricFormatOrder: [...TTML_FIRST] });
            const { resynced } = await resyncWith(songs, snapshot, files);

            expect(byName(resynced, 'Track 01.mp3').localLyricsContent).toBe(ttmlContent);
            expect(byName(resynced, 'Track 01.flac').localLyricsContent).toBe(ttmlContent);
        });

        it('treats a snapshot without a stored order as scanned with the default order', async () => {
            const { songs, snapshot } = await importOnce();
            const { lyricFormatOrder: _omitted, ...legacySnapshot } = snapshot;

            const unchanged = await resyncWith(songs, legacySnapshot);
            expect(byName(unchanged.resynced, 'Track 01.mp3')).toBe(byName(unchanged.previous, 'Track 01.mp3'));
            expect(byName(unchanged.resynced, 'Track 02.mp3')).toBe(byName(unchanged.previous, 'Track 02.mp3'));

            useLyricSettingsStore.setState({ localLyricFormatOrder: [...TTML_FIRST] });
            const reordered = await resyncWith(songs, legacySnapshot);
            expect(byName(reordered.resynced, 'Track 01.mp3').localLyricsContent).toBe(ttmlContent);
        });

        it('keeps the stored order when a folder ignore rewrites the snapshot', async () => {
            useLyricSettingsStore.setState({ localLyricFormatOrder: [...TTML_FIRST] });
            const { songs, snapshot } = await importOnce();
            let storedSnapshot = snapshot;
            vi.mocked(getLocalLibrarySnapshot).mockImplementation(async () => storedSnapshot);
            vi.mocked(saveLocalLibrarySnapshot).mockImplementation(async value => { storedSnapshot = value; });

            await setLocalFolderIgnored('Music/Elsewhere', true);
            expect(storedSnapshot.lyricFormatOrder).toEqual([...TTML_FIRST]);

            // Back to the default: the track scanned under ttml-first has to switch back to its .lrc.
            useLyricSettingsStore.setState({ localLyricFormatOrder: [...DEFAULT_LOCAL_LYRIC_FORMAT_ORDER] });
            const { resynced } = await resyncWith(songs, storedSnapshot);
            expect(byName(resynced, 'Track 01.mp3').localLyricsContent).toBe(lrcContent);
        });

        it('keeps uploaded lyrics when only the format order changes', async () => {
            const { songs, snapshot } = await importOnce();
            const uploaded = songs.map(song => song.fileName === 'Track 01.mp3'
                ? applyUploadedLocalLyrics(song, { content: '[00:00.00]uploaded', isTranslation: false, fileName: 'mine.lrc' })
                : song);

            useLyricSettingsStore.setState({ localLyricFormatOrder: [...TTML_FIRST] });
            const { resynced } = await resyncWith(uploaded, snapshot);

            expect(byName(resynced, 'Track 01.mp3')).toMatchObject({
                localLyricsContent: '[00:00.00]uploaded',
                localLyricsOrigin: 'upload',
            });
        });

        it('keeps uploaded lyrics when a sidecar changes on disk, and stamps the sidecar change', async () => {
            const { songs, snapshot } = await importOnce();
            const uploaded = songs.map(song => song.fileName === 'Track 01.mp3'
                ? applyUploadedLocalLyrics(song, { content: '[00:00.00]uploaded', isTranslation: false, fileName: 'mine.lrc' })
                : song);
            const ingestedAt = byName(uploaded, 'Track 01.mp3').localLyricsIngestedAt;
            expect(typeof ingestedAt).toBe('number');
            const editedFiles = DEFAULT_FILES.map(file => file.name === 'Track 01.lrc'
                ? { ...file, content: '[00:00.00]edited', lastModified: 2000 }
                : file);

            const { resynced } = await resyncWith(uploaded, snapshot, editedFiles);

            const track1 = byName(resynced, 'Track 01.mp3');
            // 外挂变了只刷新镜像：写库的逐字稿仍然占播放槽位（决策 B），origin 仍是 upload。
            expect(track1).toMatchObject({
                localLyricsContent: '[00:00.00]uploaded',
                localLyricsOrigin: 'upload',
                hasLocalSidecarLyrics: true,
                localSidecarLyricsContent: '[00:00.00]edited',
            });
            expect(track1.localLyricsIngestedAt).toBe(ingestedAt);
            expect(typeof track1.localSidecarLyricsChangedAt).toBe('number');
        });

        it('keeps an uploaded translation when its sidecar changes on disk', async () => {
            const files: FileSpec[] = [...DEFAULT_FILES, { name: 'Track 01.t.lrc', content: '[00:00.00]trans' }];
            const { songs, snapshot } = await importOnce(files);
            const uploaded = songs.map(song => song.fileName === 'Track 01.mp3'
                ? applyUploadedLocalLyrics(song, { content: '[00:00.00]mine', isTranslation: true, fileName: 'mine.t.lrc' })
                : song);
            const editedFiles = files.map(file => file.name === 'Track 01.t.lrc'
                ? { ...file, content: '[00:00.00]edited trans', lastModified: 2000 }
                : file);

            const { resynced } = await resyncWith(uploaded, snapshot, editedFiles);

            expect(byName(resynced, 'Track 01.mp3')).toMatchObject({
                localTranslationLyricsContent: '[00:00.00]mine',
                localTranslationLyricsOrigin: 'upload',
            });
        });

        it('does not stamp a change on the first scan that records the sidecar mirror', async () => {
            // 首次写镜像只是建立基线。否则版本号一抬，下一轮全库扫描会给每首外挂歌盖一个
            // 「刚变过」的时间戳，元数据工作台一次冒出上千条假问题。
            const { songs } = await importOnce();

            expect(byName(songs, 'Track 02.mp3').localSidecarLyricsChangedAt).toBeUndefined();
        });

        it('treats the first mirror write after a scan-version bump as a baseline', async () => {
            const { songs, snapshot } = await importOnce();
            const legacy = songs.map((song) => {
                const {
                    hasLocalSidecarLyrics: _has,
                    localSidecarLyricsContent: _content,
                    localSidecarLyricsFormat: _format,
                    ...rest
                } = song;
                return { ...rest, embeddedMetadataVersion: EMBEDDED_METADATA_VERSION - 1 };
            });
            vi.mocked(getDirHandles).mockResolvedValue({ Music: createHandle(DEFAULT_FILES) as unknown as FileSystemDirectoryHandle });
            vi.mocked(getLocalSongs).mockResolvedValue(legacy);
            vi.mocked(getLocalLibrarySnapshot).mockResolvedValue(snapshot);

            const resynced = await resyncFolder('Music');

            expect(byName(resynced!, 'Track 02.mp3')).toMatchObject({
                hasLocalSidecarLyrics: true,
                localSidecarLyricsContent: lrcContent,
            });
            expect(byName(resynced!, 'Track 02.mp3').localSidecarLyricsChangedAt).toBeUndefined();
        });

        it('records the sidecar mirror so an upload does not hide the file next to the audio', async () => {
            const { songs, snapshot } = await importOnce();
            // 导入时外挂就该进镜像，哪怕播放槽位也只有这一份。
            expect(byName(songs, 'Track 02.mp3')).toMatchObject({
                localLyricsOrigin: 'sidecar',
                hasLocalSidecarLyrics: true,
                localSidecarLyricsContent: lrcContent,
            });

            const uploaded = songs.map(song => song.fileName === 'Track 01.mp3'
                ? applyUploadedLocalLyrics(song, { content: '[00:00.00]uploaded', isTranslation: false, fileName: 'mine.lrc' })
                : song);
            const { resynced } = await resyncWith(uploaded, snapshot);

            // 上传占播放槽位，外挂仍然从文件读进镜像：工作台/元数据工作台两边都要同时看到两份。
            expect(byName(resynced, 'Track 01.mp3')).toMatchObject({
                localLyricsContent: '[00:00.00]uploaded',
                localLyricsOrigin: 'upload',
                hasLocalSidecarLyrics: true,
                localSidecarLyricsContent: lrcContent,
            });
        });
    });

    it('rescans audio when a sidecar file kind changes from legacy other to lyric', async () => {
        const lyricContent = '<tt xmlns="http://www.w3.org/ns/ttml"></tt>';
        const persistedHandle = createLibraryHandleWithLyric('Track 01.ttml', lyricContent);
        vi.mocked(getDirHandles).mockResolvedValue({ Music: persistedHandle as unknown as FileSystemDirectoryHandle });
        vi.mocked(getLocalSongs).mockResolvedValue([createSong()]);
        vi.mocked(getLocalLibrarySnapshot).mockResolvedValue(createSnapshotWithLegacyOtherLyricKind());

        const importedSongs = await resyncFolder('Music');

        expect(importedSongs).toHaveLength(1);
        expect(saveLocalSongs).toHaveBeenCalledWith([
            expect.objectContaining<Partial<LocalSong>>({
                id: 'local-track-01',
                filePath: 'Music/Disc 1/Track 01.mp3',
                hasLocalLyrics: true,
                localLyricsContent: lyricContent,
                localLyricsFormat: 'ttml',
            }),
        ]);
    });

    it('deduplicates nested folders before rescanning all imported roots', async () => {
        const musicHandle = createLibraryHandle('music-root');
        const otherHandle = createLibraryHandle('other-root');
        vi.mocked(getDirHandles).mockResolvedValue({
            Music: musicHandle as unknown as FileSystemDirectoryHandle,
            Other: otherHandle as unknown as FileSystemDirectoryHandle,
        });
        vi.mocked(getLocalSongs).mockResolvedValue([
            createSong({ id: 'music-track-01', folderName: 'Music/Disc 1', filePath: 'Music/Disc 1/Track 01.mp3' }),
            createSong({ id: 'music-track-02', folderName: 'Music/Disc 1/Sub', filePath: 'Music/Disc 1/Sub/Track 02.mp3' }),
            createSong({ id: 'other-track-01', folderName: 'Other/Disc 1', filePath: 'Other/Disc 1/Track 01.mp3', fileSignature: 'Other/Disc 1/Track 01.mp3::5::1000' }),
        ]);

        const importedSongs = await resyncAllFolders();

        expect(importedSongs).toHaveLength(2);
        expect(saveLocalLibrarySnapshot).toHaveBeenCalledTimes(2);
        expect(saveLocalLibrarySnapshot).toHaveBeenCalledWith(expect.objectContaining({ rootFolderName: 'Music' }));
        expect(saveLocalLibrarySnapshot).toHaveBeenCalledWith(expect.objectContaining({ rootFolderName: 'Other' }));
    });

    it('removes the external cover cache when deleting a local song', async () => {
        await deleteLocalMusicSong('local-track-01');

        expect(deleteLocalSong).toHaveBeenCalledWith('local-track-01');
        expect(removeCachedCover).toHaveBeenCalledWith('cover_local_local-track-01');
    });

    it('removes every external cover cache when deleting a folder tree', async () => {
        vi.mocked(getLocalSongs).mockResolvedValue([
            createSong({ id: 'song-1' }),
            createSong({
                id: 'song-2',
                folderName: 'Music/Disc 1/Sub',
                filePath: 'Music/Disc 1/Sub/Track 02.mp3',
            }),
            createSong({
                id: 'song-3',
                folderName: 'Other',
                filePath: 'Other/Track 03.mp3',
            }),
        ]);

        await deleteFolderSongs('Music/Disc 1');

        expect(deleteLocalSongs).toHaveBeenCalledWith(['song-1', 'song-2']);
        expect(removeCachedCover).toHaveBeenCalledTimes(2);
        expect(removeCachedCover).toHaveBeenCalledWith('cover_local_song-1');
        expect(removeCachedCover).toHaveBeenCalledWith('cover_local_song-2');
    });

    it('persists a deleted child as ignored, skips its contents, and restores it after clearing ignore', async () => {
        let snapshot: LocalLibrarySnapshot | null = null;
        vi.mocked(getLocalLibrarySnapshot).mockImplementation(async () => snapshot);
        vi.mocked(saveLocalLibrarySnapshot).mockImplementation(async value => { snapshot = value; });
        const ignoredChild = new FakeDirectoryHandle('Disc 1', [new FakeFileHandle('Hidden.mp3')]);
        const traverseChild = vi.spyOn(ignoredChild, 'values');
        const root = new FakeDirectoryHandle('Music', [ignoredChild]);
        vi.mocked(getDirHandles).mockResolvedValue({ Music: root as unknown as FileSystemDirectoryHandle });

        await deleteFolderSongs('Music/Disc 1');
        expect(snapshot!.ignoredFolderPaths).toEqual(['Music/Disc 1']);
        expect(snapshot!.tree.children[0]).toMatchObject({ ignored: true, files: [], children: [] });
        expect(deleteDirHandle).not.toHaveBeenCalled();

        expect(await resyncAllFolders()).toEqual([]);
        expect(traverseChild).not.toHaveBeenCalled();
        expect(snapshot!.tree.children[0]).toMatchObject({ ignored: true, relativePath: 'Music/Disc 1' });

        await clearFolderIgnore('Music/Disc 1');
        expect(snapshot!.ignoredFolderPaths).toEqual([]);
        expect(snapshot!.tree.children[0].ignored).not.toBe(true);
        expect(traverseChild).toHaveBeenCalled();
        expect(saveLocalSongs).toHaveBeenCalledWith([
            expect.objectContaining({ filePath: 'Music/Disc 1/Hidden.mp3' }),
        ]);
    });

    it('matches ignored paths literally without excluding similarly named siblings', async () => {
        let snapshot: LocalLibrarySnapshot | null = null;
        vi.mocked(getLocalLibrarySnapshot).mockImplementation(async () => snapshot);
        vi.mocked(saveLocalLibrarySnapshot).mockImplementation(async value => { snapshot = value; });
        const root = new FakeDirectoryHandle('Music', [
            new FakeDirectoryHandle('[Live]', [new FakeFileHandle('Hidden.mp3')]),
            new FakeDirectoryHandle('[Live] 2', [new FakeFileHandle('Keep.mp3')]),
        ]);
        vi.mocked(getDirHandles).mockResolvedValue({ Music: root as unknown as FileSystemDirectoryHandle });
        await deleteFolderSongs('Music/[Live]');

        expect(await resyncFolder('Music')).toEqual([
            expect.objectContaining({ filePath: 'Music/[Live] 2/Keep.mp3' }),
        ]);
    });

    it('cleans cover cache when deleting a selected batch by song id', async () => {
        vi.mocked(getLocalSongs).mockResolvedValue([createSong({ id: 'song-1' })]);

        await deleteSongsByIds(['song-1', 'song-1']);

        expect(deleteLocalSongs).toHaveBeenCalledWith(['song-1']);
        expect(removeCachedCover).toHaveBeenCalledWith('cover_local_song-1');
    });

    it('removing a song for real clears its play history along with the row', async () => {
        vi.mocked(getLocalSongs).mockResolvedValue([createSong({ id: 'song-purge' })]);
        const { appDatabase } = await import('@/services/appDatabase');
        await appDatabase.play_events.put({
            id: 'event-purge', songId: 'song-purge', startedAt: 1, endedAt: 2, heardMs: 1,
            durationMs: 1, completed: 1, endReason: 'ended', seekCount: 0, day: 19_000,
        } as never);
        await appDatabase.play_daily.put({
            id: '19000:song-purge', day: 19_000, songId: 'song-purge', plays: 1,
            completed: 1, skipped: 0, heardMs: 1, legacy: 0,
        } as never);
        await appDatabase.song_affinity.put({ songId: 'song-purge' } as never);
        await appDatabase.local_library_assignments.put({ songId: 'song-purge' } as never);

        await deleteSongsByIds(['song-purge']);

        expect(await appDatabase.play_events.where('songId').equals('song-purge').count()).toBe(0);
        expect(await appDatabase.play_daily.where('songId').equals('song-purge').count()).toBe(0);
        expect(await appDatabase.song_affinity.get('song-purge')).toBeUndefined();
        expect(await appDatabase.local_library_assignments.get('song-purge')).toBeUndefined();
    });

    describe('hiding a song keeps the row, its references, and its file', () => {
        const missingFile = () => {
            const handle = new FakeFileHandle('Track 01.mp3');
            (handle as unknown as { getFile: () => Promise<File>; }).getFile =
                () => Promise.reject(new DOMException('The file is gone', 'NotFoundError'));
            return handle as unknown as FileSystemFileHandle;
        };
        const writtenRows = () => vi.mocked(saveLocalSongs).mock.calls.at(-1)?.[0] as LocalSong[];

        it('marks the row hidden and keeps everything that points at it', async () => {
            vi.mocked(getLocalSongs).mockResolvedValue([createSong({ id: 'song-hidden' })]);
            const { appDatabase } = await import('@/services/appDatabase');
            await appDatabase.play_events.put({
                id: 'event-hidden', songId: 'song-hidden', startedAt: 1, endedAt: 2, heardMs: 1,
                durationMs: 1, completed: 1, endReason: 'ended', seekCount: 0, day: 19_000,
            } as never);
            await appDatabase.song_affinity.put({ songId: 'song-hidden' } as never);
            await appDatabase.local_library_assignments.put({ songId: 'song-hidden' } as never);

            expect(await hideSongsByIds(['song-hidden', 'song-hidden'])).toBe(1);

            expect(saveLocalSongs).toHaveBeenCalledWith([
                expect.objectContaining({ id: 'song-hidden', availability: 'missing', hiddenByUser: true }),
            ]);
            expect(deleteLocalSongs).not.toHaveBeenCalled();
            expect(deleteLocalSong).not.toHaveBeenCalled();
            expect(await appDatabase.play_events.where('songId').equals('song-hidden').count()).toBe(1);
            expect(await appDatabase.song_affinity.get('song-hidden')).toBeDefined();
            expect(await appDatabase.local_library_assignments.get('song-hidden')).toBeDefined();
        });

        it('ignores ids that are unknown or already missing', async () => {
            vi.mocked(getLocalSongs).mockResolvedValue([
                createSong({ id: 'song-missing', availability: 'missing' }),
            ]);

            expect(await hideSongsByIds(['song-missing', 'song-unknown'])).toBe(0);
            expect(saveLocalSongs).not.toHaveBeenCalled();
        });

        it('lists only the rows the listener hid', async () => {
            vi.mocked(getLocalSongs).mockResolvedValue([
                createSong({ id: 'song-listener-hidden', availability: 'missing', hiddenByUser: true }),
                createSong({ id: 'song-scanner-missing', availability: 'missing' }),
                createSong({ id: 'song-visible' }),
            ]);

            expect(await listHiddenSongIds()).toEqual(['song-listener-hidden']);
        });

        it('restores a hidden song whose file is still there', async () => {
            vi.mocked(getLocalSongs).mockResolvedValue([createSong({
                id: 'song-back',
                availability: 'missing',
                hiddenByUser: true,
                missingDetectedAt: 500,
                fileHandle: new FakeFileHandle('Track 01.mp3') as unknown as FileSystemFileHandle,
            })]);

            expect(await unhideSongsByIds(['song-back'])).toEqual({ restored: 1, missing: 0 });
            expect(writtenRows()[0]?.availability).toBeUndefined();
            expect(writtenRows()[0]?.missingDetectedAt).toBeUndefined();
            expect(writtenRows()[0]?.hiddenByUser).toBeUndefined();
        });

        it('honours the unhide but leaves a song whose file is gone missing for the scanner', async () => {
            vi.mocked(getLocalSongs).mockResolvedValue([createSong({
                id: 'song-gone',
                availability: 'missing',
                hiddenByUser: true,
                missingDetectedAt: 500,
                fileHandle: missingFile(),
            })]);

            expect(await unhideSongsByIds(['song-gone'])).toEqual({ restored: 0, missing: 1 });
            expect(writtenRows()[0]).toEqual(expect.objectContaining({ availability: 'missing' }));
            expect(writtenRows()[0]?.hiddenByUser).toBeUndefined();
            expect(writtenRows()[0]?.missingDetectedAt).toBe(500);
        });

        it('leaves rows the scanner marked missing alone', async () => {
            vi.mocked(getLocalSongs).mockResolvedValue([
                createSong({ id: 'song-scanner', availability: 'missing' }),
            ]);

            expect(await unhideSongsByIds(['song-scanner'])).toEqual({ restored: 0, missing: 0 });
            expect(saveLocalSongs).not.toHaveBeenCalled();
        });
    });

    it('removes an imported root even when it contains no music', async () => {
        vi.mocked(getLocalSongs).mockResolvedValue([]);

        await removeImportedRoot('EmptyRoot');

        expect(deleteDirHandle).toHaveBeenCalledWith('EmptyRoot');
        expect(deleteLocalLibrarySnapshot).toHaveBeenCalledWith('EmptyRoot');
        expect(deleteLocalSongs).not.toHaveBeenCalled();
    });

    it('clears ignored children when deleting their entire root from folder details', async () => {
        vi.mocked(getLocalLibrarySnapshot).mockResolvedValue({
            rootFolderName: 'Music', scannedAt: 1, ignoredFolderPaths: ['Music/Hidden'],
            tree: { name: 'Music', relativePath: 'Music', hash: '', files: [], children: [] },
        });
        await deleteFolderSongs('Music');
        expect(deleteDirHandle).toHaveBeenCalledWith('Music');
        expect(deleteLocalLibrarySnapshot).toHaveBeenCalledWith('Music');
        expect(saveLocalLibrarySnapshot).not.toHaveBeenCalled();
    });

    describe('a folder that cannot be read is not a folder whose files were deleted', () => {
        const gone = () => new DOMException('The drive is gone', 'NotFoundError');
        const unreadable = (handle: FakeDirectoryHandle) => {
            (handle as unknown as { values: () => AsyncIterable<never>; }).values = () => ({
                [Symbol.asyncIterator]: () => ({ next: () => Promise.reject(gone()) }),
            });
            return handle;
        };
        const unreadableFile = (name: string) => {
            const handle = new FakeFileHandle(name);
            (handle as unknown as { getFile: () => Promise<File>; }).getFile = () => Promise.reject(gone());
            return handle;
        };
        const twoDiscs = (token = 'library-root') => new FakeDirectoryHandle('Music', [
            new FakeDirectoryHandle('Disc 1', [new FakeFileHandle('Track 01.mp3')], `${token}:disc-1`),
            new FakeDirectoryHandle('Disc 2', [new FakeFileHandle('Track 02.mp3')], `${token}:disc-2`),
        ], token);
        const setRootHandle = (handle: FakeDirectoryHandle) => {
            vi.mocked(getDirHandles).mockResolvedValue({ Music: handle as unknown as FileSystemDirectoryHandle });
        };
        // 先正常扫一遍，把扫出来的歌和快照当成「已经在曲库里」的状态。
        const importOnce = async (handle: FakeDirectoryHandle) => {
            setRootHandle(handle);
            const songs = await resyncFolder('Music') as LocalSong[];
            const snapshot = vi.mocked(saveLocalLibrarySnapshot).mock.calls.at(-1)?.[0] as LocalLibrarySnapshot;
            vi.mocked(getLocalSongs).mockResolvedValue(songs);
            vi.mocked(getLocalLibrarySnapshot).mockResolvedValue(snapshot);
            vi.mocked(deleteLocalSong).mockClear();
            vi.mocked(saveLocalSongs).mockClear();
            vi.mocked(saveLocalLibrarySnapshot).mockClear();
            vi.mocked(saveDirHandles).mockClear();
            return { songs, snapshot };
        };
        const flattenPaths = (snapshot: LocalLibrarySnapshot) => {
            const paths: string[] = [];
            const walk = (node: LocalLibrarySnapshot['tree']) => {
                node.files.forEach(file => paths.push(file.relativePath));
                node.children.forEach(walk);
            };
            walk(snapshot.tree);
            return paths.sort();
        };

        beforeEach(() => {
            useStatusMessageStore.setState({ message: null });
        });

        it('abandons the scan when the root cannot be listed: no song deleted, no snapshot saved, and the user is told', async () => {
            await importOnce(twoDiscs());
            setRootHandle(unreadable(twoDiscs()));

            const error = await resyncFolder('Music').catch((caught: unknown) => caught);

            expect(error).toBeInstanceOf(LocalFolderUnavailableError);
            expect(error).toMatchObject({ rootFolderName: 'Music', reason: 'unreadable' });
            expect(deleteLocalSong).not.toHaveBeenCalled();
            expect(saveLocalLibrarySnapshot).not.toHaveBeenCalled();
            expect(saveDirHandles).not.toHaveBeenCalled();
            const message = useStatusMessageStore.getState().message;
            expect(message).toMatchObject({ type: 'error' });
            expect(message?.text).toContain('“Music”');
            expect(message?.text).not.toContain('localMusic.');
            expect(message?.note).toBeTruthy();
            expect(message?.note).not.toContain('localMusic.');
            expect((error as Error).message).toBe(message?.text);
        });

        it('marks a file that disappeared as missing, keeping its row and its playlists', async () => {
            const { songs } = await importOnce(twoDiscs());
            const gone = songs.find(song => song.filePath.includes('Track 02'))!;
            await createLocalPlaylist('Still here', [gone]);

            // Disc 2 is gone this time round; Disc 1 is untouched.
            setRootHandle(new FakeDirectoryHandle('Music', [
                new FakeDirectoryHandle('Disc 1', [new FakeFileHandle('Track 01.mp3')], 'library-root:disc-1'),
            ], 'library-root'));

            await resyncFolder('Music');

            // The row is not deleted; it is only taken out of the visible library.
            expect(deleteLocalSong).not.toHaveBeenCalled();
            const savedRows = vi.mocked(saveLocalSongs).mock.calls
                .flatMap(call => call[0] as LocalSong[])
                .filter(song => song.id === gone.id);
            expect(savedRows.some(row => row.availability === 'missing')).toBe(true);
            expect(savedRows.every(row => row.title === gone.title)).toBe(true);
            // The playlist keeps the member, so putting the file back brings the song back in place.
            const playlist = (await getLocalPlaylists()).find(item => item.name === 'Still here');
            expect(playlist?.songIds).toContain(gone.id);
        });

        it('stays quiet when the caller asked not to announce (the auto scan), and still throws', async () => {
            await importOnce(twoDiscs());
            setRootHandle(unreadable(twoDiscs()));

            await expect(resyncFolder('Music', { announceUnavailable: false })).rejects.toBeInstanceOf(LocalFolderUnavailableError);

            expect(useStatusMessageStore.getState().message).toBeNull();
            expect(deleteLocalSong).not.toHaveBeenCalled();
        });

        it('keeps the songs under a subfolder that cannot be listed, and carries its snapshot branch over', async () => {
            const { songs, snapshot } = await importOnce(twoDiscs());
            const next = new FakeDirectoryHandle('Music', [
                new FakeDirectoryHandle('Disc 1', [new FakeFileHandle('Track 01.mp3')], 'library-root:disc-1'),
                unreadable(new FakeDirectoryHandle('Disc 2', [], 'library-root:disc-2')),
            ], 'library-root');
            setRootHandle(next);

            const result = await resyncFolder('Music');

            expect(deleteLocalSong).not.toHaveBeenCalled();
            expect(result?.map(song => song.id).sort()).toEqual(songs.map(song => song.id).sort());
            const saved = vi.mocked(saveLocalLibrarySnapshot).mock.calls.at(-1)?.[0] as LocalLibrarySnapshot;
            expect(flattenPaths(saved)).toEqual(flattenPaths(snapshot));
            expect(useStatusMessageStore.getState().message).toBeNull();
        });

        it('keeps an already-missing row under an unreadable subfolder missing with its original time', async () => {
            const { songs } = await importOnce(twoDiscs());
            const missing = songs.find(song => song.filePath.includes('Track 02')) as LocalSong;
            vi.mocked(getLocalSongs).mockResolvedValue(songs.map(song => (
                song.id === missing.id
                    ? { ...song, availability: 'missing', missingDetectedAt: 500 }
                    : song
            )));
            setRootHandle(new FakeDirectoryHandle('Music', [
                new FakeDirectoryHandle('Disc 1', [new FakeFileHandle('Track 01.mp3')], 'library-root:disc-1'),
                unreadable(new FakeDirectoryHandle('Disc 2', [], 'library-root:disc-2')),
            ], 'library-root'));

            const resynced = await resyncFolder('Music') as LocalSong[];

            expect(resynced.find(row => row.id === missing.id)).toEqual(expect.objectContaining({
                availability: 'missing',
                missingDetectedAt: 500,
            }));
        });

        it('keeps the songs under an unreadable subfolder even when there is no earlier snapshot of it', async () => {
            const { songs } = await importOnce(twoDiscs());
            vi.mocked(getLocalLibrarySnapshot).mockResolvedValue(null);
            setRootHandle(new FakeDirectoryHandle('Music', [
                new FakeDirectoryHandle('Disc 1', [new FakeFileHandle('Track 01.mp3')], 'library-root:disc-1'),
                unreadable(new FakeDirectoryHandle('Disc 2', [], 'library-root:disc-2')),
            ], 'library-root'));

            const result = await resyncFolder('Music');

            expect(deleteLocalSong).not.toHaveBeenCalled();
            expect(result?.map(song => song.id).sort()).toEqual(songs.map(song => song.id).sort());
        });

        it('keeps the song of a file that is listed but cannot be read, and reconciles its siblings', async () => {
            const { songs } = await importOnce(twoDiscs());
            const sibling = songs.find(song => song.filePath === 'Music/Disc 1/Track 01.mp3') as LocalSong;
            setRootHandle(new FakeDirectoryHandle('Music', [
                new FakeDirectoryHandle('Disc 1', [], 'library-root:disc-1'),
                new FakeDirectoryHandle('Disc 2', [unreadableFile('Track 02.mp3')], 'library-root:disc-2'),
            ], 'library-root'));

            const result = await resyncFolder('Music');

            expect(deleteLocalSong).not.toHaveBeenCalled();
            const savedRows = vi.mocked(saveLocalSongs).mock.calls
                .flatMap(call => call[0] as LocalSong[])
                .filter(song => song.id === sibling.id);
            expect(savedRows.some(row => row.availability === 'missing')).toBe(true);
            expect(result?.map(song => song.filePath)).toEqual(['Music/Disc 2/Track 02.mp3']);
        });

        it('does not take a sibling folder with the same name prefix for the unreadable one', async () => {
            const discs = () => [
                new FakeDirectoryHandle('Disc 1', [new FakeFileHandle('Track 01.mp3')], 'r:disc-1'),
                new FakeDirectoryHandle('Disc 10', [new FakeFileHandle('Track 10.mp3')], 'r:disc-10'),
            ];
            const { songs } = await importOnce(new FakeDirectoryHandle('Music', discs(), 'library-root'));
            const inDisc10 = songs.find(song => song.filePath === 'Music/Disc 10/Track 10.mp3') as LocalSong;
            setRootHandle(new FakeDirectoryHandle('Music', [
                unreadable(new FakeDirectoryHandle('Disc 1', [], 'r:disc-1')),
                new FakeDirectoryHandle('Disc 10', [], 'r:disc-10'),
            ], 'library-root'));

            await resyncFolder('Music');

            expect(deleteLocalSong).not.toHaveBeenCalled();
            const savedRows = vi.mocked(saveLocalSongs).mock.calls
                .flatMap(call => call[0] as LocalSong[]);
            expect(savedRows.some(row => row.id === inDisc10.id && row.availability === 'missing')).toBe(true);
        });

        it('does not delete when a readable root yields no file at all while the library has songs for it', async () => {
            await importOnce(twoDiscs());
            setRootHandle(new FakeDirectoryHandle('Music', [], 'library-root'));

            const error = await resyncFolder('Music').catch((caught: unknown) => caught);

            expect(error).toMatchObject({ name: 'LocalFolderUnavailableError', reason: 'empty' });
            expect(deleteLocalSong).not.toHaveBeenCalled();
            expect(saveLocalLibrarySnapshot).not.toHaveBeenCalled();
            expect(useStatusMessageStore.getState().message).toMatchObject({ type: 'error' });
        });

        it('lets an empty result through when the folder carries .foliaignore rules', async () => {
            const { songs } = await importOnce(twoDiscs());
            setRootHandle(new FakeDirectoryHandle('Music', [
                new FakeFileHandle('.foliaignore', { content: 'Disc 1/\nDisc 2/\n', type: 'text/plain' }),
                new FakeDirectoryHandle('Disc 1', [new FakeFileHandle('Track 01.mp3')], 'library-root:disc-1'),
                new FakeDirectoryHandle('Disc 2', [new FakeFileHandle('Track 02.mp3')], 'library-root:disc-2'),
            ], 'library-root'));

            await resyncFolder('Music');

            expect(deleteLocalSong).not.toHaveBeenCalled();
            const savedRows = vi.mocked(saveLocalSongs).mock.calls
                .flatMap(call => call[0] as LocalSong[]);
            for (const song of songs) {
                expect(savedRows.some(row => row.id === song.id && row.availability === 'missing')).toBe(true);
            }
        });

        it('rescans the other folders when one of them is unreadable, then reports that one', async () => {
            const other = new FakeDirectoryHandle('Other', [new FakeFileHandle('Song.mp3')], 'other-root');
            vi.mocked(getDirHandles).mockResolvedValue({
                Music: unreadable(twoDiscs()) as unknown as FileSystemDirectoryHandle,
                Other: other as unknown as FileSystemDirectoryHandle,
            });

            await expect(resyncAllFolders()).rejects.toMatchObject({ rootFolderName: 'Music', reason: 'unreadable' });

            expect(saveLocalLibrarySnapshot).toHaveBeenCalledWith(expect.objectContaining({ rootFolderName: 'Other' }));
            expect(useStatusMessageStore.getState().message?.text).toContain('“Music”');
        });

        it('brings a missing row back when its file is replaced by a quality upgrade', async () => {
            const file = new FakeFileHandle('Track 01.mp3');
            const handle = new FakeDirectoryHandle('Music', [
                new FakeDirectoryHandle('Disc 1', [file], 'upgrade:disc-1'),
            ], 'upgrade');
            const { songs, snapshot } = await importOnce(handle);
            const original = songs[0] as LocalSong;
            // 目录监听在升级替换时先看到文件消失，把行标成了 missing。
            vi.mocked(getLocalSongs).mockResolvedValue([{
                ...original,
                availability: 'missing',
                missingDetectedAt: 500,
            }]);
            vi.mocked(getLocalLibrarySnapshot).mockResolvedValue(snapshot);
            setRootHandle(handle);

            // 同路径换成了更大、更新时间更晚的文件。
            file.replace({ content: 'upgraded-audio-content', lastModified: 2000 });
            const resynced = await resyncFolder('Music') as LocalSong[];

            expect(resynced.map(song => song.id)).toEqual([original.id]);
            const saved = vi.mocked(saveLocalSongs).mock.calls
                .flatMap(call => call[0] as LocalSong[])
                .filter(row => row.id === original.id)
                .at(-1);
            expect(saved?.fileSize).toBeGreaterThan(original.fileSize);
            expect(saved?.availability).toBeUndefined();
            expect(saved?.missingDetectedAt).toBeUndefined();
            expect(saved?.hiddenByUser).toBeUndefined();
        });

        it('keeps a listener-hidden row hidden when its changed file is rebuilt', async () => {
            const file = new FakeFileHandle('Track 01.mp3');
            const handle = new FakeDirectoryHandle('Music', [
                new FakeDirectoryHandle('Disc 1', [file], 'hidden-upgrade:disc-1'),
            ], 'hidden-upgrade');
            const { songs, snapshot } = await importOnce(handle);
            const original = songs[0] as LocalSong;
            vi.mocked(getLocalSongs).mockResolvedValue([{
                ...original,
                availability: 'missing',
                missingDetectedAt: 500,
                hiddenByUser: true,
            }]);
            vi.mocked(getLocalLibrarySnapshot).mockResolvedValue(snapshot);
            setRootHandle(handle);

            file.replace({ content: 'upgraded-audio-content', lastModified: 2000 });
            await resyncFolder('Music');

            const saved = vi.mocked(saveLocalSongs).mock.calls
                .flatMap(call => call[0] as LocalSong[])
                .filter(row => row.id === original.id)
                .at(-1);
            expect(saved).toEqual(expect.objectContaining({
                availability: 'missing',
                hiddenByUser: true,
            }));
        });

        it('restores a missing row whose file was already back before this rescan', async () => {
            const handle = new FakeDirectoryHandle('Music', [
                new FakeDirectoryHandle('Disc 1', [new FakeFileHandle('Track 01.mp3')], 'already-back:disc-1'),
            ], 'already-back');
            const { songs, snapshot } = await importOnce(handle);
            const original = songs[0] as LocalSong;
            vi.mocked(getLocalSongs).mockResolvedValue([{
                ...original,
                availability: 'missing',
                missingDetectedAt: 500,
            }]);
            vi.mocked(getLocalLibrarySnapshot).mockResolvedValue(snapshot);
            setRootHandle(handle);

            const resynced = await resyncFolder('Music') as LocalSong[];

            expect(resynced.map(song => song.id)).toEqual([original.id]);
            const saved = vi.mocked(saveLocalSongs).mock.calls
                .flatMap(call => call[0] as LocalSong[])
                .filter(row => row.id === original.id)
                .at(-1);
            expect(saved?.availability).toBeUndefined();
            expect(saved?.missingDetectedAt).toBeUndefined();
        });
    });

    // The second pass of a scan builds changed rows without parsing tags, because the background
    // hydration pass fills the heavy fields afterwards. That pass only works while the file handles
    // are still in memory — if the app is closed first, anything the second pass wrote as "empty"
    // stays empty forever. So it must carry over what the old row already knew.
    it('keeps embedded lyrics when a rescan rewrites a row without parsing its tags', async () => {
        const handle = createLibraryHandle('lyrics-kept');
        vi.mocked(getDirHandles).mockResolvedValue({
            Music: handle as unknown as FileSystemDirectoryHandle,
        });
        vi.mocked(getLocalSongs).mockResolvedValue([
            createSong({
                hasEmbeddedLyrics: true,
                embeddedLyricsContent: '[00:01.00]hello',
                fileLastModified: 999,
                duration: 240_000,
            }),
        ]);

        await resyncFolder('Music');

        const written = vi.mocked(saveLocalSongs).mock.calls.flatMap(([songs]) => songs);
        const row = written.find(song => song.filePath === 'Music/Disc 1/Track 01.mp3');
        expect(row?.hasEmbeddedLyrics).toBe(true);
        expect(row?.embeddedLyricsContent).toBe('[00:01.00]hello');
        expect(row?.duration).toBe(240_000);
    });
});
