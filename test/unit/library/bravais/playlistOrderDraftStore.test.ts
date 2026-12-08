import { beforeEach, describe, expect, it } from 'vitest';
import { useBravaisPlaylistOrderStore } from '../../../../src/library/suites/bravais/useBravaisPlaylistOrderStore';

// test/unit/library/bravais/playlistOrderDraftStore.test.ts
// 歌单条目上下移之后、写盘返回之前的那份草稿（useBravaisPlaylistOrderStore）：每个歌单一条 songId 顺序，
// 互不影响；写完或失败都要能单独清掉一个，清一个不认识的歌单不该惊动任何订阅者。

describe('useBravaisPlaylistOrderStore', () => {
    beforeEach(() => {
        useBravaisPlaylistOrderStore.setState({ orders: {} });
    });

    it('keeps a draft per playlist, without touching the others', () => {
        const store = useBravaisPlaylistOrderStore.getState();

        store.setOrder('list-a', ['3', '1', '2']);
        store.setOrder('list-b', ['9']);
        expect(useBravaisPlaylistOrderStore.getState().orders).toEqual({
            'list-a': ['3', '1', '2'],
            'list-b': ['9'],
        });

        store.setOrder('list-a', ['2', '1']);
        expect(useBravaisPlaylistOrderStore.getState().orders).toEqual({
            'list-a': ['2', '1'],
            'list-b': ['9'],
        });
    });

    it('replaces a draft instead of appending to it', () => {
        const store = useBravaisPlaylistOrderStore.getState();

        store.setOrder('list-a', ['1', '2']);
        store.setOrder('list-a', ['2']);

        expect(useBravaisPlaylistOrderStore.getState().orders['list-a']).toEqual(['2']);
    });

    it('drops one playlist when the write came back, leaving the rest drafted', () => {
        const store = useBravaisPlaylistOrderStore.getState();
        store.setOrder('list-a', ['1']);
        store.setOrder('list-b', ['2']);

        store.clearOrder('list-a');

        expect(useBravaisPlaylistOrderStore.getState().orders).toEqual({ 'list-b': ['2'] });
    });

    it('does nothing when the playlist has no draft', () => {
        const store = useBravaisPlaylistOrderStore.getState();
        store.setOrder('list-a', ['1']);
        const before = useBravaisPlaylistOrderStore.getState();

        before.clearOrder('list-z');

        expect(useBravaisPlaylistOrderStore.getState()).toBe(before);
    });
});
