import { describe, expect, it } from 'vitest';
import { appDatabase } from '../../../src/services/appDatabase';

// test/unit/services/appDatabaseArtistTables.test.ts
// 歌手简介与照片是 schema 1.6 新加的两张表（1.7 又加了 year_reviews）：简介按实体 id 一行，照片按「实体 + 文件」多行。

describe('artist info tables', () => {
    it('ships with schema 1.7 and both stores', () => {
        expect(appDatabase.verno).toBe(1.7);
        expect(appDatabase.artist_profiles.schema.primKey.keyPath).toBe('id');
        expect(appDatabase.artist_profiles.schema.indexes.map(index => index.name)).toContain('updatedAt');
        expect(appDatabase.artist_photos.schema.primKey.keyPath).toBe('id');
        expect(appDatabase.artist_photos.schema.indexes.map(index => index.name).sort())
            .toEqual(['createdAt', 'entityId', '[entityId+createdAt]'].sort());
    });
});
