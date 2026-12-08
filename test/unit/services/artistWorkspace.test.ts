import { describe, expect, it } from 'vitest';
import type { LocalLibraryEntity } from '../../../src/types/localLibrary';
import type { ArtistPhoto, ArtistProfile } from '../../../src/types/artistInfo';
import {
    buildArtistWorkspaceRows,
    filterArtistWorkspaceRows,
} from '../../../src/services/metadata/artistWorkspace';

// test/unit/services/artistWorkspace.test.ts
// 工作台「歌手」分区：一行一位歌手，按歌数降序；筛选只管「缺简介 / 缺照片 / 搜名字与简介」。

const entity = (id: string, displayName: string, mergedInto?: string): LocalLibraryEntity => ({
    id,
    kind: 'artist',
    displayName,
    ...(mergedInto ? { mergedInto } : {}),
} as unknown as LocalLibraryEntity);

const photo = (entityId: string, id = 'p1'): ArtistPhoto => ({
    id,
    entityId,
    file: `artist-images/${entityId}/${id}.jpg`,
    mimeType: 'image/jpeg',
    width: 800,
    height: 800,
    bytes: 1,
    origin: 'user',
    createdAt: 1,
});

const profile = (id: string, bio: string): ArtistProfile => ({
    id,
    bio,
    bioOrigin: 'manual',
    updatedAt: 7,
});

describe('buildArtistWorkspaceRows', () => {
    it('counts songs once per artist and sorts by song count then name', () => {
        const rows = buildArtistWorkspaceRows(
            [entity('a1', 'Zed'), entity('a2', 'Amy'), entity('a3', 'Bo')],
            [
                { songId: 's1', artistEntityIds: ['a1', 'a3'], albumEntityId: 'al1' },
                { songId: 's2', artistEntityIds: ['a1', 'a1'], albumEntityId: 'al1' },
                { songId: 's3', artistEntityIds: ['a2'], albumEntityId: 'al2' },
            ],
            [],
            [],
        );
        expect(rows.map(row => [row.name, row.songCount])).toEqual([['Zed', 2], ['Amy', 1], ['Bo', 1]]);
        expect(rows[0]).toMatchObject({ entityId: 'a1', albumCount: 1, photoCount: 0, bioExcerpt: null, bioUpdatedAt: null });
    });

    it('leaves merged entities out and counts photos per artist', () => {
        const rows = buildArtistWorkspaceRows(
            [entity('a1', 'Kept'), entity('a2', 'Gone', 'a1')],
            [{ songId: 's1', artistEntityIds: ['a1', 'a2'] }],
            [photo('a1', 'p1'), photo('a1', 'p2')],
            [profile('a1', '行一\n\n行二')],
        );
        expect(rows).toHaveLength(1);
        expect(rows[0]).toMatchObject({ name: 'Kept', songCount: 1, photoCount: 2, bioExcerpt: '行一 行二', bioUpdatedAt: 7 });
    });

    it('treats a blank bio as no bio and cuts the excerpt', () => {
        const rows = buildArtistWorkspaceRows(
            [entity('a1', 'One'), entity('a2', 'Two')],
            [
                { songId: 's1', artistEntityIds: ['a1'] },
                { songId: 's2', artistEntityIds: ['a2'] },
            ],
            [],
            [profile('a1', '   '), profile('a2', 'x'.repeat(200))],
        );
        expect(rows.find(row => row.entityId === 'a1')!.bioExcerpt).toBeNull();
        expect(rows.find(row => row.entityId === 'a2')!.bioExcerpt).toHaveLength(80);
    });

    it('leaves artists without songs out of the list', () => {
        // 改过标签再扫一遍之后，旧名字会剩下空壳实体；零首歌的行不该占着清单。
        const rows = buildArtistWorkspaceRows(
            [entity('a1', 'Real'), entity('a2', 'Shell')],
            [{ songId: 's1', artistEntityIds: ['a1'] }],
            [],
            [],
        );
        expect(rows.map(row => row.entityId)).toEqual(['a1']);
    });
});

describe('filterArtistWorkspaceRows', () => {
    const rows = buildArtistWorkspaceRows(
        [entity('a1', '有图有简介'), entity('a2', '有图没简介'), entity('a3', '没图没简介')],
        [
            { songId: 's1', artistEntityIds: ['a1'] },
            { songId: 's2', artistEntityIds: ['a2'] },
            { songId: 's3', artistEntityIds: ['a3'] },
        ],
        [photo('a1'), photo('a2')],
        [profile('a1', '一位钢琴家')],
    );

    it('filters by missing bio and missing photo', () => {
        expect(filterArtistWorkspaceRows(rows, { query: '', filter: 'without-bio' }).map(row => row.entityId).sort())
            .toEqual(['a2', 'a3']);
        expect(filterArtistWorkspaceRows(rows, { query: '', filter: 'without-photo' }).map(row => row.entityId))
            .toEqual(['a3']);
        expect(filterArtistWorkspaceRows(rows, { query: '', filter: 'all' })).toHaveLength(3);
    });

    it('matches the name or the bio, case-insensitively', () => {
        expect(filterArtistWorkspaceRows(rows, { query: '钢琴', filter: 'all' }).map(row => row.entityId)).toEqual(['a1']);
        expect(filterArtistWorkspaceRows(rows, { query: '没图', filter: 'all' })).toHaveLength(1);
        expect(filterArtistWorkspaceRows(rows, { query: 'nothing', filter: 'all' })).toHaveLength(0);
    });
});
