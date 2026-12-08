import { describe, expect, it } from 'vitest';
import { applyPlaylistOrderDraft, moveEntryByDelta, songIdOf } from '../../../../src/library/suites/bravais/bravaisPlaylistOrder';

// M2-09 刀 B 的两条纯规则：草稿怎么套到条目上、一格怎么挪。
// 认不出的条目必须留下（曲库已经不在了的条目只是画不出来，不能因为一次排序被丢掉）。

const trackOf = (songId: string | null) => (songId === null
    ? undefined
    : ({ id: songId, isLocal: true, localRef: { songId } } as never));

const item = (key: string) => ({ key, kind: 'track' as const, title: key }) as never;

describe('songIdOf', () => {
    it('reads the local id and says null for anything else', () => {
        expect(songIdOf(trackOf('a'))).toBe('a');
        expect(songIdOf(undefined)).toBeNull();
        expect(songIdOf({ id: 'x' } as never)).toBeNull();
    });
});

describe('applyPlaylistOrderDraft', () => {
    const keys = ['k1', 'k2', 'k3'];
    const tracks: Record<string, string> = { k1: 'a', k2: 'b', k3: 'c' };
    const lookup = (key: string) => trackOf(tracks[key] ?? null);

    it('leaves the list alone without a draft', () => {
        const items = keys.map(item);
        expect(applyPlaylistOrderDraft(items, undefined, lookup)).toBe(items);
        expect(applyPlaylistOrderDraft(items, [], lookup)).toBe(items);
    });

    it('puts the drafted songs first, in the drafted order', () => {
        const items = keys.map(item);
        const result = applyPlaylistOrderDraft(items, ['c', 'a'], lookup);
        expect(result.map(entry => entry.key)).toEqual(['k3', 'k1', 'k2']);
    });

    it('keeps what the draft does not mention, in their own order, at the end', () => {
        const items = keys.map(item);
        const result = applyPlaylistOrderDraft(items, ['b'], lookup);
        expect(result.map(entry => entry.key)).toEqual(['k2', 'k1', 'k3']);
    });

    it('keeps a row whose song is gone instead of dropping it', () => {
        const items = [...keys.map(item), item('k4')];
        const result = applyPlaylistOrderDraft(items, ['c', 'b'], lookup);
        expect(result.map(entry => entry.key)).toEqual(['k3', 'k2', 'k1', 'k4']);
    });
});

describe('moveEntryByDelta', () => {
    const list = ['a', 'b', 'c'];

    it('moves one step in either direction', () => {
        expect(moveEntryByDelta(list, 1, -1)).toEqual(['b', 'a', 'c']);
        expect(moveEntryByDelta(list, 1, 1)).toEqual(['a', 'c', 'b']);
    });

    it('refuses to move past either end', () => {
        expect(moveEntryByDelta(list, 0, -1)).toBeNull();
        expect(moveEntryByDelta(list, 2, 1)).toBeNull();
        expect(moveEntryByDelta(list, -1, 1)).toBeNull();
        expect(moveEntryByDelta(list, 3, -1)).toBeNull();
    });

    it('does not touch the list it was given', () => {
        const source = [...list];
        moveEntryByDelta(source, 0, 1);
        expect(source).toEqual(list);
    });
});
