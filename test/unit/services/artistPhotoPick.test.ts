import { describe, expect, it } from 'vitest';
import type { ArtistPhoto } from '../../../src/types/artistInfo';
import {
    ARTIST_PHOTO_ROTATION_MS,
    artistBioSummary,
    artistRotationSalt,
    hashArtistSeed,
    pickArtistPhoto,
} from '../../../src/services/artistPhotoPick';

// test/unit/services/artistPhotoPick.test.ts
// 「这一帧显示哪张照片」是纯函数：同一帧稳定、隔一段时间换一张、钉住的永远优先。

const photo = (id: string, pinned = false): ArtistPhoto => ({
    id,
    entityId: 'local-entity-1',
    file: `artist-images/local-entity-1/${id}.jpg`,
    mimeType: 'image/jpeg',
    width: 800,
    height: 800,
    bytes: 1024,
    origin: 'user',
    createdAt: 1,
    ...(pinned ? { pinned: true } : {}),
});

describe('hashArtistSeed', () => {
    it('is stable and unsigned', () => {
        expect(hashArtistSeed('local-entity-1')).toBe(hashArtistSeed('local-entity-1'));
        expect(hashArtistSeed('local-entity-1')).not.toBe(hashArtistSeed('local-entity-2'));
        expect(hashArtistSeed('')).toBe(0x811c9dc5);
        expect(hashArtistSeed('a'.repeat(64))).toBeLessThan(2 ** 32);
    });
});

describe('artistRotationSalt', () => {
    it('moves once per rotation window', () => {
        const start = 1_700_000_010_000; // 正好落在 30 s 窗口的边界上
        expect(artistRotationSalt(start, 0)).toBe(artistRotationSalt(start + ARTIST_PHOTO_ROTATION_MS - 1, 0));
        expect(artistRotationSalt(start, 0)).not.toBe(artistRotationSalt(start + ARTIST_PHOTO_ROTATION_MS, 0));
    });

    it('changes as soon as the page is entered again', () => {
        const now = 1_700_000_000_000;
        expect(artistRotationSalt(now, 0)).not.toBe(artistRotationSalt(now, 1));
    });
});

describe('pickArtistPhoto', () => {
    it('returns null without photos', () => {
        expect(pickArtistPhoto([], { entityId: 'local-entity-1', salt: 0 })).toBeNull();
        expect(pickArtistPhoto(undefined, { entityId: 'local-entity-1', salt: 0 })).toBeNull();
    });

    it('keeps one photo steady and prefers the pinned one', () => {
        const single = photo('a');
        expect(pickArtistPhoto([single], { entityId: 'local-entity-1', salt: 7 })).toBe(single);

        const pinned = photo('b', true);
        const many = [photo('a'), pinned, photo('c'), photo('d')];
        for (let salt = 0; salt < 20; salt += 1) {
            expect(pickArtistPhoto(many, { entityId: 'local-entity-1', salt })).toBe(pinned);
        }
    });

    it('picks by the seed, so the same frame shows the same photo', () => {
        const photos = [photo('a'), photo('b'), photo('c')];
        const first = pickArtistPhoto(photos, { entityId: 'local-entity-1', salt: 3 });
        expect(pickArtistPhoto([...photos], { entityId: 'local-entity-1', salt: 3 })).toBe(first);
        expect(pickArtistPhoto(photos, { entityId: 'local-entity-2', salt: 3 })).toBeTruthy();
    });
});

describe('artistBioSummary', () => {
    it('collapses whitespace and trims', () => {
        expect(artistBioSummary('  一段\n\n简介  ')).toBe('一段 简介');
        expect(artistBioSummary('   ')).toBeNull();
        expect(artistBioSummary(undefined)).toBeNull();
    });

    it('cuts by characters, not UTF-16 units', () => {
        const summary = artistBioSummary('🎵'.repeat(80), 10);
        expect(summary).toBe(`${'🎵'.repeat(9)}…`);
        expect(artistBioSummary('短句', 10)).toBe('短句');
    });
});
