import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { ArtistPhoto, ArtistProfile } from '../../../src/types/artistInfo';

// src/services/artistInfo.ts 的门面：一次读库建内存索引，保存/加图/删图之后靠代次通知重渲染。
// 这一组用假表盯着「重读后再通知」这条：以前是把索引置空就通知，读者拿到的永远是空索引，
// 于是工作台里的照片与简介看起来「一保存就没了」，卡片墙也永远拿不到新图。

type Store = { profiles: ArtistProfile[]; photos: ArtistPhoto[] };

const store = vi.hoisted<Store>(() => ({ profiles: [], photos: [] }));

const matchesEntity = (photo: ArtistPhoto, entityId: string) => photo.entityId === entityId;

vi.mock('../../../src/services/appDatabase', () => ({
    appDatabase: {
        artist_profiles: {
            toArray: async () => [...store.profiles],
            get: async (id: string) => store.profiles.find(profile => profile.id === id),
            put: async (profile: ArtistProfile) => {
                const index = store.profiles.findIndex(item => item.id === profile.id);
                if (index >= 0) store.profiles[index] = profile;
                else store.profiles.push(profile);
            },
            delete: async (id: string) => {
                store.profiles = store.profiles.filter(profile => profile.id !== id);
            },
        },
        artist_photos: {
            toArray: async () => [...store.photos],
            put: async (photo: ArtistPhoto) => {
                const index = store.photos.findIndex(item => item.id === photo.id);
                if (index >= 0) store.photos[index] = photo;
                else store.photos.push(photo);
            },
            delete: async (id: string) => {
                store.photos = store.photos.filter(photo => photo.id !== id);
            },
            bulkPut: async (rows: ArtistPhoto[]) => {
                for (const row of rows) {
                    const index = store.photos.findIndex(item => item.id === row.id);
                    if (index >= 0) store.photos[index] = row;
                    else store.photos.push(row);
                }
            },
            where: () => ({
                equals: (entityId: string) => ({
                    toArray: async () => store.photos.filter(photo => matchesEntity(photo, entityId)),
                }),
            }),
        },
    },
}));

const {
    artistBioOf,
    artistPhotosOf,
    loadArtistInfoIndex,
    saveArtistProfile,
    subscribeArtistInfo,
} = await import('../../../src/services/artistInfo');

const photo = (entityId: string, file: string, id = file): ArtistPhoto => ({
    id,
    entityId,
    file,
    mimeType: 'image/jpeg',
    width: 800,
    height: 800,
    bytes: 1000,
    origin: 'user',
    createdAt: 1,
});

describe('artist info index', () => {
    beforeEach(() => {
        store.profiles = [];
        store.photos = [];
    });

    it('reads the database once and answers from memory', async () => {
        store.profiles = [{ id: 'a1', bio: '行一', bioOrigin: 'manual', updatedAt: 1 }];
        store.photos = [photo('a1', 'one.jpg')];
        await loadArtistInfoIndex({ force: true });
        expect(artistBioOf('a1')).toBe('行一');
        expect(artistPhotosOf('a1').map(item => item.file)).toEqual(['one.jpg']);
        expect(artistBioOf('a2')).toBeNull();
    });

    it('reloads before it tells listeners, so the new bio is already readable', async () => {
        store.profiles = [{ id: 'a1', bio: '旧简介', bioOrigin: 'manual', updatedAt: 1 }];
        await loadArtistInfoIndex({ force: true });

        const seen: (string | null)[] = [];
        const unsubscribe = subscribeArtistInfo(() => seen.push(artistBioOf('a1')));
        await saveArtistProfile('a1', '新简介');
        unsubscribe();

        // 通知发生的那一刻索引必须已经换代（旧实现这里会读到 null）。
        expect(seen.length).toBeGreaterThan(0);
        expect(seen.every(bio => bio === '新简介')).toBe(true);
        expect(artistBioOf('a1')).toBe('新简介');
    });

    it('drops a cleared bio instead of keeping the old text', async () => {
        store.profiles = [{ id: 'a1', bio: '要删掉', bioOrigin: 'manual', updatedAt: 1 }];
        await loadArtistInfoIndex({ force: true });
        await saveArtistProfile('a1', '   ');
        expect(artistBioOf('a1')).toBeNull();
        expect(store.profiles).toHaveLength(0);
    });
});
