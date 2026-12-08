import { createRequire } from 'module';
import { mkdtemp, readdir, rm, stat, utimes, writeFile } from 'fs/promises';
import { tmpdir } from 'os';
import path from 'path';
import { afterEach, describe, expect, it, vi } from 'vitest';

// test/unit/electron/localCoverAssets.test.ts
// Proves cover bytes alone are enough: the file name, stat and a header sniff replace the old JSON sidecar.

const require = createRequire(import.meta.url);
const {
    createLocalCoverAssetStore,
    getLocalCoverAssetDirectory,
    parseThumbnailSize,
    removeLegacyCoverDescriptors,
    sniffMimeType,
} = require('../../../electron/localCoverAssets.cjs') as {
    createLocalCoverAssetStore: (options: {
        getDirectory: () => string;
        createThumbnail?: (source: Buffer, requestedSize: number) => Promise<{
            data: Buffer;
            mimeType?: string;
        } | null>;
    }) => {
        has: (assetId: string) => Promise<boolean>;
        read: (assetId: string) => Promise<{
            id: string;
            mimeType: string;
            size: number;
            dataPath: string;
        } | null>;
        write: (assetId: string, data: Buffer, mimeType: string) => Promise<{
            mimeType: string;
            size: number;
        }>;
        warmThumbnails: (assetId: string, options?: { sizes?: number[] }) => Promise<number>;
        clearThumbnails: () => Promise<{ removed: number; bytes: number }>;
    };
    getLocalCoverAssetDirectory: (userDataDirectory: string) => string;
    parseThumbnailSize: (url: URL) => number | null;
    removeLegacyCoverDescriptors: (directory: string) => Promise<number>;
    sniffMimeType: (bytes: Buffer) => string | null;
};

const DIGEST = 'a'.repeat(64);
const ASSET_ID = `sha256:${DIGEST}`;
const PNG_BYTES = Buffer.from([
    0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a,
    0x00, 0x00, 0x00, 0x0d, 0x49, 0x48, 0x44, 0x52,
]);

let tempDirectories: string[] = [];

const makeDirectory = async (): Promise<string> => {
    const directory = await mkdtemp(path.join(tmpdir(), 'folia-cover-'));
    tempDirectories.push(directory);
    return directory;
};

afterEach(async () => {
    vi.restoreAllMocks();
    await Promise.all(tempDirectories.map(directory => rm(directory, { recursive: true, force: true })));
    tempDirectories = [];
});

describe('localCoverAssets', () => {
    it('places local-library covers directly under userData', () => {
        const userDataDirectory = path.join('C:', 'Users', 'tester', 'Folia');

        expect(getLocalCoverAssetDirectory(userDataDirectory)).toBe(
            path.join(userDataDirectory, 'local-cover-assets'),
        );
    });

    it('accepts only the supported clear thumbnail sizes', () => {
        expect(parseThumbnailSize(new URL('folia-cover://asset/id?size=512'))).toBe(512);
        expect(parseThumbnailSize(new URL('folia-cover://asset/id?size=1024'))).toBe(1024);
        expect(parseThumbnailSize(new URL('folia-cover://asset/id?size=256'))).toBe(256);
    });

    it('sniffs every supported header without a descriptor', () => {
        expect(sniffMimeType(Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0x00]))).toBe('image/jpeg');
        expect(sniffMimeType(PNG_BYTES)).toBe('image/png');
        expect(sniffMimeType(Buffer.from('GIF89a', 'latin1'))).toBe('image/gif');
        expect(sniffMimeType(Buffer.concat([
            Buffer.from('RIFF', 'latin1'),
            Buffer.from([0x1a, 0x00, 0x00, 0x00]),
            Buffer.from('WEBP', 'latin1'),
        ]))).toBe('image/webp');
        expect(sniffMimeType(Buffer.concat([
            Buffer.from([0x00, 0x00, 0x00, 0x1c]),
            Buffer.from('ftypavif', 'latin1'),
        ]))).toBe('image/avif');
        expect(sniffMimeType(Buffer.concat([
            Buffer.from([0x00, 0x00, 0x00, 0x1c]),
            Buffer.from('ftypavis', 'latin1'),
        ]))).toBe('image/avif');
        expect(sniffMimeType(Buffer.concat([
            Buffer.from([0x00, 0x00, 0x00, 0x1c]),
            Buffer.from('ftypheic', 'latin1'),
        ]))).toBe('image/heic');
        expect(sniffMimeType(Buffer.concat([
            Buffer.from([0x00, 0x00, 0x00, 0x1c]),
            Buffer.from('ftypheix', 'latin1'),
        ]))).toBe('image/heic');
        expect(sniffMimeType(Buffer.from([0x42, 0x4d, 0x00, 0x00]))).toBe('image/bmp');
        expect(sniffMimeType(Buffer.from('not an image', 'latin1'))).toBeNull();
    });

    it('leaves a stored cover alone when the same bytes arrive again', async () => {
        const directory = await makeDirectory();
        const store = createLocalCoverAssetStore({ getDirectory: () => directory });
        await store.write(ASSET_ID, PNG_BYTES, 'image/png');
        const dataPath = path.join(directory, `${DIGEST}.bin`);
        const past = new Date('2020-01-01T00:00:00Z');
        await utimes(dataPath, past, past);

        await store.write(ASSET_ID, PNG_BYTES, 'image/png');

        const after = await stat(dataPath);
        expect(after.mtimeMs).toBe(Math.floor(past.getTime() / 1000) * 1000);
        await expect(store.has(ASSET_ID)).resolves.toBe(true);
    });

    it('writes only the .bin and derives the descriptor from the file itself', async () => {
        const directory = await makeDirectory();
        const store = createLocalCoverAssetStore({ getDirectory: () => directory });

        await store.write(ASSET_ID, PNG_BYTES, 'image/png');

        await expect(readdir(directory)).resolves.toEqual([`${DIGEST}.bin`]);
        await expect(store.has(ASSET_ID)).resolves.toBe(true);
        await expect(store.read(ASSET_ID)).resolves.toEqual({
            id: ASSET_ID,
            mimeType: 'image/png',
            size: PNG_BYTES.byteLength,
            dataPath: path.join(directory, `${DIGEST}.bin`),
        });
    });

    it('ignores and deletes a legacy sidecar that disagrees with the bytes', async () => {
        const directory = await makeDirectory();
        const store = createLocalCoverAssetStore({ getDirectory: () => directory });
        await store.write(ASSET_ID, PNG_BYTES, 'image/png');
        await writeFile(path.join(directory, `${DIGEST}.json`), JSON.stringify({
            id: ASSET_ID,
            mimeType: 'image/gif',
            size: 999,
            updatedAt: 1,
        }), 'utf8');

        const descriptor = await store.read(ASSET_ID);

        expect(descriptor).toMatchObject({ mimeType: 'image/png', size: PNG_BYTES.byteLength });
        await expect(readdir(directory)).resolves.toEqual([`${DIGEST}.bin`]);
    });

    it('removes every legacy descriptor from the cover directory in one startup sweep', async () => {
        const directory = await makeDirectory();
        const store = createLocalCoverAssetStore({ getDirectory: () => directory });
        await store.write(ASSET_ID, PNG_BYTES, 'image/png');
        await writeFile(path.join(directory, `${DIGEST}.json`), '{}', 'utf8');
        await writeFile(path.join(directory, `${'b'.repeat(64)}.json`), '{}', 'utf8');
        await writeFile(path.join(directory, `${'c'.repeat(64)}.bin.512.jpg`), 'jpeg', 'utf8');

        await expect(removeLegacyCoverDescriptors(directory)).resolves.toBe(2);
        const leftovers = await readdir(directory);
        expect(leftovers.sort()).toEqual([
            `${DIGEST}.bin`,
            `${'c'.repeat(64)}.bin.512.jpg`,
        ]);
        await expect(removeLegacyCoverDescriptors(directory)).resolves.toBe(0);
        await expect(removeLegacyCoverDescriptors(path.join(directory, 'missing'))).resolves.toBe(0);
    });
});

describe('warmThumbnails', () => {
    type ThumbnailGenerator = (source: Buffer, requestedSize: number) => Promise<{
        data: Buffer;
        mimeType?: string;
    } | null>;

    const makeStoreWithStoredCover = async (createThumbnail: ThumbnailGenerator) => {
        const directory = await makeDirectory();
        const store = createLocalCoverAssetStore({ getDirectory: () => directory, createThumbnail });
        await store.write(ASSET_ID, PNG_BYTES, 'image/png');
        return { directory, store };
    };

    it('generates only the missing 256 and 512 thumbnails and is idempotent', async () => {
        const requestedSizes: number[] = [];
        const { directory, store } = await makeStoreWithStoredCover(async (_source, size) => {
            requestedSizes.push(size);
            return { data: Buffer.from(`jpeg-${size}`), mimeType: 'image/jpeg' };
        });

        await expect(store.warmThumbnails(ASSET_ID)).resolves.toBe(2);
        await expect(store.warmThumbnails(ASSET_ID)).resolves.toBe(0);

        expect(requestedSizes).toEqual([256, 512]);
        expect((await readdir(directory)).sort()).toEqual([
            `${DIGEST}.bin`,
            `${DIGEST}.bin.256.jpg`,
            `${DIGEST}.bin.512.jpg`,
        ].sort());
    });

    it('joins the queued job instead of queueing the same asset again', async () => {
        const requestedSizes: number[] = [];
        let active = 0;
        let peak = 0;
        const { store } = await makeStoreWithStoredCover(async (_source, size) => {
            requestedSizes.push(size);
            active += 1;
            peak = Math.max(peak, active);
            await new Promise(resolve => setTimeout(resolve, 5));
            active -= 1;
            return { data: Buffer.from(`jpeg-${size}`), mimeType: 'image/jpeg' };
        });

        const created = await Promise.all([
            store.warmThumbnails(ASSET_ID),
            store.warmThumbnails(ASSET_ID),
            store.warmThumbnails(ASSET_ID),
        ]);

        expect(requestedSizes).toEqual([256, 512]);
        expect(peak).toBeLessThanOrEqual(2);
        expect(created).toEqual([2, 2, 2]);
    });

    it('warms only the supported requested sizes', async () => {
        const requestedSizes: number[] = [];
        const { directory, store } = await makeStoreWithStoredCover(async (_source, size) => {
            requestedSizes.push(size);
            return { data: Buffer.from(`jpeg-${size}`), mimeType: 'image/jpeg' };
        });

        await expect(store.warmThumbnails(ASSET_ID, { sizes: [1024, 99] })).resolves.toBe(1);

        expect(requestedSizes).toEqual([1024]);
        expect((await readdir(directory)).sort()).toEqual([`${DIGEST}.bin`, `${DIGEST}.bin.1024.jpg`].sort());
    });

    it('logs a failed size once, keeps the other size, and never rejects', async () => {
        const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
        const attemptedSizes: number[] = [];
        const { directory, store } = await makeStoreWithStoredCover(async (_source, size) => {
            attemptedSizes.push(size);
            if (size === 256) throw new Error('decode failed');
            return { data: Buffer.from('jpeg-512'), mimeType: 'image/jpeg' };
        });

        await expect(store.warmThumbnails(ASSET_ID)).resolves.toBe(1);
        await expect(store.warmThumbnails(ASSET_ID)).resolves.toBe(0);

        expect(attemptedSizes).toEqual([256, 512]);
        expect(warn).toHaveBeenCalledTimes(1);
        expect((await readdir(directory)).sort()).toEqual([`${DIGEST}.bin`, `${DIGEST}.bin.512.jpg`].sort());
    });

    it('does not decode a cover smaller than the target twice', async () => {
        let decodes = 0;
        const { directory, store } = await makeStoreWithStoredCover(async () => {
            decodes += 1;
            return null;
        });

        await expect(store.warmThumbnails(ASSET_ID)).resolves.toBe(0);
        await expect(store.warmThumbnails(ASSET_ID)).resolves.toBe(0);

        expect(decodes).toBe(2);
        await expect(readdir(directory)).resolves.toEqual([`${DIGEST}.bin`]);
    });

    it('clears only the derived sizes, never the stored original', async () => {
        const { directory, store } = await makeStoreWithStoredCover(async () => ({
            data: Buffer.from('jpeg-512'),
            mimeType: 'image/jpeg',
        }));
        await store.warmThumbnails(ASSET_ID);
        await writeFile(path.join(directory, `${DIGEST}.bin.1024.jpg`), Buffer.from('jpeg-1024'));
        await expect(readdir(directory)).resolves.toEqual(
            [`${DIGEST}.bin`, `${DIGEST}.bin.256.jpg`, `${DIGEST}.bin.512.jpg`, `${DIGEST}.bin.1024.jpg`].sort(),
        );

        await expect(store.clearThumbnails()).resolves.toMatchObject({ removed: 3 });
        await expect(readdir(directory)).resolves.toEqual([`${DIGEST}.bin`]);
        // The original is the only copy of the cover, so it has to survive the clear.
        await expect(store.has(ASSET_ID)).resolves.toBe(true);
    });

    it('ignores invalid ids and stores created without a generator', async () => {
        const directory = await makeDirectory();
        const store = createLocalCoverAssetStore({ getDirectory: () => directory });
        await expect(store.warmThumbnails('sha256:not-a-digest')).resolves.toBe(0);

        await store.write(ASSET_ID, PNG_BYTES, 'image/png');
        await expect(store.warmThumbnails(ASSET_ID)).resolves.toBe(0);
        await expect(readdir(directory)).resolves.toEqual([`${DIGEST}.bin`]);
    });
});
