import { describe, expect, it } from 'vitest';
import { readVorbisTags } from '../../../src/utils/vorbisTags';

const vorbis = (entries: Record<string, string>) => ({
    vorbis: Object.entries(entries).map(([id, value]) => ({ id, value })),
    APEv2: [
        { id: 'Title', value: '美丽的神话Ⅱ_孙楠 韩红' },
        { id: 'Album', value: '神话(The Myth 电影原声音乐)' },
    ],
});

describe('readVorbisTags', () => {
    it('reads the Vorbis comments, not the APEv2 tag that sits beside them', () => {
        const tags = readVorbisTags(vorbis({
            TITLE: '美丽的神话',
            ARTIST: '韩红; 孙楠',
            ALBUM: '忘不了你',
            DATE: '2005',
            TRACKNUMBER: '10',
        }));

        expect(tags).toMatchObject({
            title: '美丽的神话',
            artist: '韩红; 孙楠',
            artists: ['韩红', '孙楠'],
            album: '忘不了你',
            year: 2005,
            trackNumber: 10,
        });
    });

    it('returns null when the file has no Vorbis block at all', () => {
        expect(readVorbisTags(undefined)).toBeNull();
        expect(readVorbisTags({ APEv2: [{ id: 'Title', value: 'x' }] })).toBeNull();
    });

    it('leaves the artist list off when there is only one name', () => {
        expect(readVorbisTags(vorbis({ ARTIST: '王菲' }))?.artists).toBeUndefined();
    });

    it('skips empty values and falls back across the comment keys', () => {
        const tags = readVorbisTags(vorbis({ TITLE: '  ', COMMENT: '', DESCRIPTION: '一张原声' }));

        expect(tags?.title).toBeUndefined();
        expect(tags?.comment).toBe('一张原声');
    });

    it('turns loose dates into a year and rejects nonsense', () => {
        expect(readVorbisTags(vorbis({ DATE: '2005-05-01' }))?.year).toBe(2005);
        expect(readVorbisTags(vorbis({ DATE: 'unknown' }))?.year).toBeUndefined();
        expect(readVorbisTags(vorbis({ TRACKNUMBER: '0' }))?.trackNumber).toBeUndefined();
    });
});
