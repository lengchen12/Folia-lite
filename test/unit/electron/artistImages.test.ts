import { createRequire } from 'node:module';
import { mkdtempSync, readdirSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

// test/unit/electron/artistImages.test.ts
// 歌手照片仓：每歌手一个目录、原图直接是 jpg/png、同内容不重写、尺寸不合就拒、孤儿能收干净。

const require = createRequire(import.meta.url);
const { createArtistImageStore } = require('../../../electron/artistImages.cjs');

const png = (payload: string) => Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    Buffer.from(payload),
]);
const jpeg = (payload: string) => Buffer.concat([Buffer.from([0xff, 0xd8, 0xff]), Buffer.from(payload)]);

const ENTITY = 'local-entity-1';

describe('createArtistImageStore', () => {
    let root: string;
    let dims: { width: number; height: number };
    let resized: Buffer;
    let store: ReturnType<typeof createArtistImageStore>;

    beforeEach(() => {
        root = mkdtempSync(path.join(tmpdir(), 'folia-artist-images-'));
        dims = { width: 1200, height: 800 };
        resized = jpeg('downsampled');
        store = createArtistImageStore({
            getDirectory: () => root,
            decode: () => ({ ...dims, resized }),
            createThumbnail: async () => ({ data: Buffer.from('thumb'), mimeType: 'image/jpeg' }),
        });
    });

    afterEach(() => {
        rmSync(root, { recursive: true, force: true });
    });

    it('writes a png into its own folder and does not rewrite the same bytes', async () => {
        const bytes = png('original');
        const first = await store.write({ entityId: ENTITY, bytes });
        expect(first).toMatchObject({ width: 1200, height: 800, mimeType: 'image/png', bytes: bytes.byteLength });
        expect(first.file).toMatch(/^[0-9a-f]{16}\.png$/);

        const folder = path.join(root, ENTITY);
        const before = statSync(path.join(folder, first.file)).mtimeMs;
        const second = await store.write({ entityId: ENTITY, bytes });
        expect(second.file).toBe(first.file);
        expect(statSync(path.join(folder, first.file)).mtimeMs).toBe(before);
        expect(readdirSync(folder)).toEqual([first.file]);

        expect(await store.list(ENTITY)).toEqual([{ entityId: ENTITY, fileName: first.file }]);
        expect(await store.list('../etc')).toEqual([]);
    });

    it('refuses tiny images, unknown formats and bad ids', async () => {
        dims = { width: 300, height: 300 };
        await expect(store.write({ entityId: ENTITY, bytes: png('tiny') })).rejects.toThrow(/too small/);
        await expect(store.write({ entityId: ENTITY, bytes: Buffer.from('not an image') })).rejects.toThrow(/Unsupported/);
        await expect(store.write({ entityId: '../escape', bytes: png('x') })).rejects.toThrow(/Invalid entity id/);
        await expect(store.write({ entityId: ENTITY, bytes: Buffer.alloc(0) })).rejects.toThrow(/Empty image/);
    });

    it('downsamples anything longer than 2048 and stores it as jpeg', async () => {
        dims = { width: 3000, height: 2000 };
        const result = await store.write({ entityId: ENTITY, bytes: png('huge') });
        expect(result).toMatchObject({
            mimeType: 'image/jpeg',
            originalWidth: 3000,
            originalHeight: 2000,
            bytes: resized.byteLength,
        });
        expect(result.file.endsWith('.jpg')).toBe(true);
    });

    it('deletes the photo together with its thumbnails', async () => {
        const written = await store.write({ entityId: ENTITY, bytes: png('once') });
        writeFileSync(path.join(root, ENTITY, `${written.file}.256.jpg`), 'thumb');
        await store.remove({ entityId: ENTITY, fileName: written.file });
        expect(await store.list(ENTITY)).toEqual([]);
    });

    it('cleans orphans, temp files and empty folders but keeps the known ones', async () => {
        const kept = await store.write({ entityId: ENTITY, bytes: png('kept') });
        writeFileSync(path.join(root, ENTITY, '0123456789abcdef.png'), 'orphan');
        writeFileSync(path.join(root, ENTITY, '0123456789abcdef.png.tmp'), 'temp');
        writeFileSync(path.join(root, ENTITY, `${kept.file}.512.jpg`), 'thumb');

        const result = await store.clean([`${ENTITY}/${kept.file}`]);
        expect(result.removed).toBe(2);
        expect(readdirSync(path.join(root, ENTITY)).sort()).toEqual([`${kept.file}.512.jpg`, kept.file].sort());
    });

    it('serves the original and a thumbnail through the protocol branch', async () => {
        const written = await store.write({ entityId: ENTITY, bytes: png('serve') });
        const original = await store.resolveRequest(new URL(`folia-cover://artist/${ENTITY}/${written.file}`));
        expect(original).toMatchObject({ mimeType: 'image/png' });
        expect(original.dataPath.endsWith(written.file)).toBe(true);

        const thumb = await store.resolveRequest(new URL(`folia-cover://artist/${ENTITY}/${written.file}?size=256`));
        expect(thumb).toMatchObject({ mimeType: 'image/jpeg' });
        expect(thumb.dataPath.endsWith(`${written.file}.256.jpg`)).toBe(true);

        expect(await store.resolveRequest(new URL(`folia-cover://artist/${ENTITY}/missing.png`))).toBeNull();
        expect(await store.resolveRequest(new URL('folia-cover://artist/only-one-segment'))).toBeNull();
    });
});
