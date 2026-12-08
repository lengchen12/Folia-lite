import { describe, expect, it } from 'vitest';
import {
    BRAVAIS_ARTIST_VIEW_CYCLE,
    BRAVAIS_ARTIST_VIEW_LABEL,
    nextBravaisArtistViewMode,
} from '../../../../src/library/suites/bravais/bravaisArtistView';
import type { BravaisArtistViewMode } from '../../../../src/library/suites/bravais/bravaisLayer';

// test/unit/library/bravais/bravaisArtistView.test.ts
// 歌手页的三种排法（library/suites/bravais/bravaisArtistView.ts）：缝顶那颗图标按固定顺序循环，
// 循环完回到「单曲 + 专辑」；文案键与顺序都只写在一处，两个入口（海报与列表）读同一份。

describe('bravais artist view modes', () => {
    it('cycles 单曲+专辑 → 所有歌曲 → 所有专辑 → 回到开头', () => {
        expect(BRAVAIS_ARTIST_VIEW_CYCLE).toEqual(['mixed', 'songs', 'albums']);
        expect(nextBravaisArtistViewMode('mixed')).toBe('songs');
        expect(nextBravaisArtistViewMode('songs')).toBe('albums');
        expect(nextBravaisArtistViewMode('albums')).toBe('mixed');
    });

    it('falls back to the default view for a mode it does not know', () => {
        expect(nextBravaisArtistViewMode('something-else' as BravaisArtistViewMode)).toBe('mixed');
    });

    it('has one label per mode, all under the artist view namespace and all different', () => {
        const keys = BRAVAIS_ARTIST_VIEW_CYCLE.map(mode => BRAVAIS_ARTIST_VIEW_LABEL[mode]);

        expect(keys).toHaveLength(3);
        expect(new Set(keys).size).toBe(3);
        keys.forEach(key => expect(key.startsWith('libraryBravaisArtist.view')).toBe(true));
        expect(Object.keys(BRAVAIS_ARTIST_VIEW_LABEL).sort()).toEqual([...BRAVAIS_ARTIST_VIEW_CYCLE].sort());
    });
});
