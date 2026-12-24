import { describe, expect, it } from 'vitest';
import {
    compareReconciledFiles,
    scanRootAudioFiles,
    type IgnoredRootFileInfo,
    type ReconcileSongRow,
    type RootFileReconcileInfo,
} from '@/services/library/localFileReconcile';

// test/unit/services/library/localFileReconcile.test.ts
// File reconciliation is a read-only report: disk files with no row are orphans, rows that say
// missing while the file is still on disk are stale, and files hidden by `.foliaignore` or an
// excluded folder are listed with the rule that hid them. Merged placeholder rows are never
// treated as orphans/missing/stale, and multiple roots share one `root/relative/path` space.

const file = (overrides: Partial<RootFileReconcileInfo> = {}): RootFileReconcileInfo => ({
    rootFolderName: 'Music',
    filePath: 'Music/Album/Song.flac',
    fileName: 'Song.flac',
    fileSize: 1_000,
    lastModified: 100,
    ...overrides,
});

const ignored = (
    reason: IgnoredRootFileInfo['reason'],
    overrides: Partial<RootFileReconcileInfo> = {},
): IgnoredRootFileInfo => ({
    ...file(overrides),
    reason,
});

const row = (overrides: Partial<ReconcileSongRow> = {}): ReconcileSongRow => ({
    id: 'local_row',
    filePath: 'Music/Album/Song.flac',
    fileName: 'Song.flac',
    title: 'Song',
    availability: 'present',
    ...overrides,
});

describe('compareReconciledFiles', () => {
    it('splits orphan, missing, stale-missing and ignored files across roots', () => {
        const rows: ReconcileSongRow[] = [
            // present row whose file is on disk: matched, reported nowhere.
            row({ id: 'r_present', filePath: 'Music/A/a.flac', fileName: 'a.flac', title: 'A' }),
            // missing row whose file is still on disk → staleMissingRows.
            row({ id: 'r_stale', filePath: 'Music/B/b.mp3', fileName: 'b.mp3', title: 'B', availability: 'missing' }),
            // hidden missing row whose file is still on disk → staleMissingRows, hidden flag kept.
            row({
                id: 'r_hidden_stale',
                filePath: 'Music/A/hidden.flac',
                fileName: 'hidden.flac',
                title: 'Hidden',
                availability: 'missing',
                hiddenByUser: true,
            }),
            // missing row with no file anywhere → missingRowsOnDisk.
            row({ id: 'r_gone', filePath: 'Music/B/gone.flac', fileName: 'gone.flac', title: 'Gone', availability: 'missing' }),
            // merged placeholder: file still on disk, listed only in mergedRows.
            row({
                id: 'r_merged',
                filePath: 'Music/A/merged.flac',
                fileName: 'merged.flac',
                title: 'Merged',
                availability: 'missing',
                hiddenByUser: true,
                mergedIntoId: 'r_keep',
            }),
            // missing row whose file only exists under an ignore rule.
            row({
                id: 'r_ignored_row',
                filePath: 'Music/A/ignored.tmp.mp3',
                fileName: 'ignored.tmp.mp3',
                title: 'Ignored',
                availability: 'missing',
            }),
            // row under a root that was not scanned at all.
            row({ id: 'r_unscanned', filePath: 'Podcasts/p.mp3', fileName: 'p.mp3', title: 'P', availability: 'missing' }),
        ];

        const rootFiles: RootFileReconcileInfo[] = [
            file({ rootFolderName: 'Music', filePath: 'Music/A/a.flac', fileName: 'a.flac' }),
            file({ rootFolderName: 'Music', filePath: 'Music/B/b.mp3', fileName: 'b.mp3' }),
            file({ rootFolderName: 'Music', filePath: 'Music/A/hidden.flac', fileName: 'hidden.flac' }),
            file({ rootFolderName: 'Music', filePath: 'Music/A/merged.flac', fileName: 'merged.flac' }),
            // orphan in Music.
            file({ rootFolderName: 'Music', filePath: 'Music/A/orphan.flac', fileName: 'orphan.flac' }),
            // orphan in a second root.
            file({ rootFolderName: 'Movies', filePath: 'Movies/c.mp3', fileName: 'c.mp3' }),
            // a second-root present row is matched, not orphan.
            file({ rootFolderName: 'Movies', filePath: 'Movies/kept.mp3', fileName: 'kept.mp3' }),
        ];

        const ignoredFiles: IgnoredRootFileInfo[] = [
            ignored(
                { kind: 'foliaignore', sourceDirectory: '', ruleLine: 2, ruleText: '*.tmp.mp3', viaDirectory: false },
                { rootFolderName: 'Music', filePath: 'Music/A/ignored.tmp.mp3', fileName: 'ignored.tmp.mp3' },
            ),
            // ignored file with a present row: annotated, still listed as ignored.
            ignored(
                { kind: 'foliaignore', sourceDirectory: 'Music/A', ruleLine: 1, ruleText: 'rowpresent.mp3', viaDirectory: false },
                { rootFolderName: 'Music', filePath: 'Music/A/rowpresent.mp3', fileName: 'rowpresent.mp3' },
            ),
            // ignored file with no row at all: ignored, not an orphan.
            ignored(
                { kind: 'excluded-folder', folderPath: 'Movies/Hidden' },
                { rootFolderName: 'Movies', filePath: 'Movies/Hidden/secret.mp3', fileName: 'secret.mp3' },
            ),
        ];

        const result = compareReconciledFiles({
            rows: rows.concat(row({
                id: 'r_movies_present',
                filePath: 'Movies/kept.mp3',
                fileName: 'kept.mp3',
                title: 'Kept',
            })),
            rootFiles,
            ignoredFiles,
            scannedRoots: ['Music', 'Movies'],
        });

        expect(result.orphanFiles.map(item => item.filePath)).toEqual([
            'Movies/c.mp3',
            'Music/A/orphan.flac',
        ]);
        expect(result.orphanFiles.every(item => item.explanation === 'not-in-database')).toBe(true);

        expect(result.missingRowsOnDisk).toEqual([
            { rowId: 'r_gone', filePath: 'Music/B/gone.flac', fileName: 'gone.flac', title: 'Gone', hiddenByUser: false },
        ]);

        expect(result.staleMissingRows.map(item => ({
            rowId: item.rowId,
            filePath: item.filePath,
            hiddenByUser: item.hiddenByUser,
            onDiskName: item.file.fileName,
        }))).toEqual([
            { rowId: 'r_hidden_stale', filePath: 'Music/A/hidden.flac', hiddenByUser: true, onDiskName: 'hidden.flac' },
            { rowId: 'r_stale', filePath: 'Music/B/b.mp3', hiddenByUser: false, onDiskName: 'b.mp3' },
        ]);

        // Merged rows are excluded from orphan/stale/missing and listed separately.
        expect(result.mergedRows).toEqual([{
            rowId: 'r_merged',
            mergedIntoId: 'r_keep',
            filePath: 'Music/A/merged.flac',
            fileName: 'merged.flac',
            title: 'Merged',
            availability: 'missing',
            hiddenByUser: true,
            onDisk: true,
            ignoredOnDisk: false,
        }]);
        expect(result.orphanFiles.some(item => item.filePath === 'Music/A/merged.flac')).toBe(false);
        expect(result.staleMissingRows.some(item => item.rowId === 'r_merged')).toBe(false);

        expect(result.missingRowsInIgnoredFiles.map(item => ({
            rowId: item.rowId,
            filePath: item.filePath,
            reason: item.ignoredFile.reason,
        }))).toEqual([{
            rowId: 'r_ignored_row',
            filePath: 'Music/A/ignored.tmp.mp3',
            reason: { kind: 'foliaignore', sourceDirectory: '', ruleLine: 2, ruleText: '*.tmp.mp3', viaDirectory: false },
        }]);

        expect(result.ignoredFiles.map(item => ({
            filePath: item.filePath,
            reason: item.reason,
            rowId: item.rowId,
            rowAvailability: item.rowAvailability,
            rowMerged: item.rowMerged,
        }))).toEqual([
            {
                filePath: 'Movies/Hidden/secret.mp3',
                reason: { kind: 'excluded-folder', folderPath: 'Movies/Hidden' },
                rowId: undefined,
                rowAvailability: undefined,
                rowMerged: undefined,
            },
            {
                filePath: 'Music/A/ignored.tmp.mp3',
                reason: { kind: 'foliaignore', sourceDirectory: '', ruleLine: 2, ruleText: '*.tmp.mp3', viaDirectory: false },
                rowId: 'r_ignored_row',
                rowAvailability: 'missing',
                rowMerged: false,
            },
            {
                filePath: 'Music/A/rowpresent.mp3',
                reason: { kind: 'foliaignore', sourceDirectory: 'Music/A', ruleLine: 1, ruleText: 'rowpresent.mp3', viaDirectory: false },
                rowId: undefined,
                rowAvailability: undefined,
                rowMerged: undefined,
            },
        ]);

        // Rows whose root was not scanned are left out of missingRowsOnDisk and named instead.
        expect(result.unscannedRoots).toEqual(['Podcasts']);
        expect(result.missingRowsOnDisk.some(item => item.rowId === 'r_unscanned')).toBe(false);

        expect(result.counts).toEqual({
            rootAudioFiles: 7,
            orphanFiles: 2,
            ignoredFiles: 3,
            missingRowsOnDisk: 1,
            staleMissingRows: 2,
            mergedRows: 1,
        });
    });

    it('treats every root as scanned when scannedRoots is omitted and excludes unreadable paths', () => {
        const result = compareReconciledFiles({
            rows: [
                row({ id: 'r_missing', filePath: 'Music/A/gone.flac', fileName: 'gone.flac', availability: 'missing' }),
                row({ id: 'r_under_unreadable', filePath: 'Music/Locked/x.flac', fileName: 'x.flac', availability: 'missing' }),
                row({ id: 'r_merged_missing', filePath: 'Music/A/merged.flac', fileName: 'merged.flac', availability: 'missing', mergedIntoId: 'r_keep' }),
            ],
            rootFiles: [],
            ignoredFiles: [],
            unreadablePaths: ['Music/Locked'],
        });

        expect(result.missingRowsOnDisk.map(item => item.rowId)).toEqual(['r_missing']);
        expect(result.unscannedRoots).toEqual([]);
        expect(result.mergedRows).toEqual([{
            rowId: 'r_merged_missing',
            mergedIntoId: 'r_keep',
            filePath: 'Music/A/merged.flac',
            fileName: 'merged.flac',
            title: 'Song',
            availability: 'missing',
            hiddenByUser: false,
            onDisk: false,
            ignoredOnDisk: false,
        }]);
    });

    it('normalizes backslash paths and reports a merged row whose file is only ignored on disk', () => {
        const result = compareReconciledFiles({
            rows: [
                row({ id: 'r_win', filePath: 'Music\\Album\\Song.flac', fileName: 'Song.flac' }),
                row({
                    id: 'r_merged_ignored',
                    filePath: 'Music\\Album\\Merged.flac',
                    fileName: 'Merged.flac',
                    availability: 'missing',
                    hiddenByUser: true,
                    mergedIntoId: 'r_win',
                }),
            ],
            rootFiles: [file({ filePath: 'Music/Album/Song.flac', fileName: 'Song.flac' })],
            ignoredFiles: [
                ignored(
                    { kind: 'foliaignore', sourceDirectory: '', ruleLine: 1, ruleText: '*.flac', viaDirectory: false },
                    { rootFolderName: 'Music', filePath: 'Music/Album/Merged.flac', fileName: 'Merged.flac' },
                ),
            ],
        });

        expect(result.orphanFiles).toEqual([]);
        expect(result.mergedRows[0]).toMatchObject({ onDisk: false, ignoredOnDisk: true });
        expect(result.ignoredFiles[0]).toMatchObject({ filePath: 'Music/Album/Merged.flac', rowId: 'r_merged_ignored', rowMerged: true });
    });
});

type FakeNode =
    | { kind: 'file'; name: string; size?: number; lastModified?: number; text?: string; }
    | { kind: 'directory'; name: string; children: FakeNode[]; };

const makeFileHandle = (node: Extract<FakeNode, { kind: 'file' }>): FileSystemFileHandle => ({
    kind: 'file',
    name: node.name,
    async getFile() {
        return {
            name: node.name,
            size: node.size ?? 100,
            lastModified: node.lastModified ?? 10,
            async text() { return node.text ?? ''; },
        } as File;
    },
}) as unknown as FileSystemFileHandle;

const makeDirectoryHandle = (node: Extract<FakeNode, { kind: 'directory' }>): FileSystemDirectoryHandle => ({
    kind: 'directory',
    name: node.name,
    async *values() {
        for (const child of node.children) {
            yield child.kind === 'directory' ? makeDirectoryHandle(child) : makeFileHandle(child);
        }
    },
}) as unknown as FileSystemDirectoryHandle;

describe('scanRootAudioFiles', () => {
    it('follows nested .foliaignore and excluded folders and explains every ignored audio file', async () => {
        const root: Extract<FakeNode, { kind: 'directory' }> = {
            kind: 'directory',
            name: 'Music',
            children: [
                {
                    kind: 'file',
                    name: '.foliaignore',
                    text: '# ignore temp files\n*.tmp.mp3\nIgnoredDir/\n',
                },
                {
                    kind: 'directory',
                    name: 'Album',
                    children: [
                        { kind: 'file', name: 'Keep.flac', size: 111, lastModified: 11 },
                        { kind: 'file', name: 'skip.tmp.mp3', size: 222, lastModified: 22 },
                        { kind: 'file', name: 'notes.txt', size: 1 },
                        {
                            kind: 'file',
                            name: '.foliaignore',
                            text: 'nested.flac\n',
                        },
                        { kind: 'file', name: 'nested.flac', size: 333, lastModified: 33 },
                        {
                            kind: 'directory',
                            name: 'IgnoredDir',
                            children: [
                                { kind: 'file', name: 'inside.flac', size: 444, lastModified: 44 },
                            ],
                        },
                        {
                            kind: 'directory',
                            name: 'Sub',
                            children: [
                                { kind: 'file', name: 'sub.mp3', size: 555, lastModified: 55 },
                            ],
                        },
                    ],
                },
                {
                    kind: 'directory',
                    name: 'Hidden',
                    children: [
                        { kind: 'file', name: 'secret.mp3', size: 666, lastModified: 66 },
                    ],
                },
            ],
        };

        const result = await scanRootAudioFiles('Music', makeDirectoryHandle(root), {
            ignoredFolderPaths: ['Music/Hidden'],
        });

        expect(result.files.map(item => [item.filePath, item.fileSize])).toEqual([
            ['Music/Album/Keep.flac', 111],
            ['Music/Album/Sub/sub.mp3', 555],
        ]);

        expect(result.ignoredFiles.map(item => [item.filePath, item.reason])).toEqual([
            ['Music/Album/IgnoredDir/inside.flac', {
                kind: 'foliaignore',
                sourceDirectory: '',
                ruleLine: 3,
                ruleText: 'IgnoredDir/',
                viaDirectory: true,
            }],
            ['Music/Album/nested.flac', {
                kind: 'foliaignore',
                sourceDirectory: 'Album',
                ruleLine: 1,
                ruleText: 'nested.flac',
                viaDirectory: false,
            }],
            ['Music/Album/skip.tmp.mp3', {
                kind: 'foliaignore',
                sourceDirectory: '',
                ruleLine: 2,
                ruleText: '*.tmp.mp3',
                viaDirectory: false,
            }],
            ['Music/Hidden/secret.mp3', {
                kind: 'excluded-folder',
                folderPath: 'Music/Hidden',
            }],
        ]);
        expect(result.unreadablePaths).toEqual([]);
        expect(result.ignoreRuleCount).toBe(3);
        expect(result.files.every(item => item.rootFolderName === 'Music')).toBe(true);
    });
});
