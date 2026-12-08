import { describe, expect, it } from 'vitest';
import { describeUnresolvedEntry, resolveCollectionCountMeta } from '@/library/suites/bravais/bravaisPlaylistUnresolved';

// test/unit/library/bravais/bravaisPlaylistUnresolved.test.ts
// 歌单「未找到」的纯规则（M3-09）：灰行文字怎么拼、集合页小字什么时候说「N 条未找到」。

const entry = (overrides: Partial<Parameters<typeof describeUnresolvedEntry>[0]> = {}) => ({
    path: 'C:\\Music\\Album\\Song.flac',
    durationSec: 215,
    artist: 'Artist',
    title: 'Title',
    addedAt: 1,
    ...overrides,
});

describe('describeUnresolvedEntry', () => {
    it('joins artist, title and the file name', () => {
        expect(describeUnresolvedEntry(entry())).toEqual({
            path: 'C:\\Music\\Album\\Song.flac',
            label: 'Artist - Title · Song.flac',
            candidates: 0,
        });
    });

    it('keeps the half it has when one side is missing', () => {
        expect(describeUnresolvedEntry(entry({ artist: null })).label).toBe('Title · Song.flac');
        expect(describeUnresolvedEntry(entry({ title: null })).label).toBe('Artist · Song.flac');
    });

    it('falls back to the file name when EXTINF carried no names', () => {
        expect(describeUnresolvedEntry(entry({ artist: null, title: null })).label).toBe('Song.flac');
        expect(describeUnresolvedEntry(entry({ path: '/music/no-slashes', artist: null, title: null })).label).toBe('no-slashes');
    });

    it('reports how many fuzzy candidates the matcher left', () => {
        expect(describeUnresolvedEntry(entry({ candidates: ['song-1', 'song-2'] })).candidates).toBe(2);
    });
});

describe('resolveCollectionCountMeta', () => {
    it('shows the match label while filtering', () => {
        expect(resolveCollectionCountMeta({
            isFilterActive: true, matchLabel: '3 / 12', trackCount: 12, unresolvedCount: 4,
        })).toEqual({ kind: 'match', label: '3 / 12' });
    });

    it('says how many rows were not found when nothing matched at all', () => {
        expect(resolveCollectionCountMeta({
            isFilterActive: false, matchLabel: '', trackCount: 0, unresolvedCount: 4,
        })).toEqual({ kind: 'unresolved', count: 4 });
    });

    it('stays at the track count when at least one song matched, or there are no grey rows', () => {
        expect(resolveCollectionCountMeta({
            isFilterActive: false, matchLabel: '', trackCount: 3, unresolvedCount: 4,
        })).toEqual({ kind: 'tracks', count: 3 });
        expect(resolveCollectionCountMeta({
            isFilterActive: false, matchLabel: '', trackCount: 0, unresolvedCount: 0,
        })).toEqual({ kind: 'tracks', count: 0 });
    });
});
