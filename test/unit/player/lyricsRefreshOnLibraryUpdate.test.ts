// @vitest-environment jsdom
import { describe, expect, it, vi } from 'vitest';
import type { SongResult } from '../../../src/types';
import { bindLyricsRefreshOnLibraryUpdate } from '../../../src/player/lyricsRefreshOnLibraryUpdate';

const localSong = {
    id: 'local:local_1_song#t1',
    name: 'Song',
    localRef: { kind: 'local', songId: 'local_1_song' },
} as unknown as SongResult;

describe('bindLyricsRefreshOnLibraryUpdate', () => {
    it('refreshes the shown local song when the library record changes', () => {
        const refresh = vi.fn();
        const unbind = bindLyricsRefreshOnLibraryUpdate('test-local-music-updated', () => localSong, refresh);
        window.dispatchEvent(new CustomEvent('test-local-music-updated'));
        expect(refresh).toHaveBeenCalledWith(localSong);
        unbind();
    });

    it('ignores non-local and empty current songs', () => {
        const refresh = vi.fn();
        const unbind = bindLyricsRefreshOnLibraryUpdate(
            'test-local-music-updated',
            () => ({ id: 'remote-1', name: 'Remote', localRef: null } as unknown as SongResult),
            refresh,
        );
        window.dispatchEvent(new CustomEvent('test-local-music-updated'));
        unbind();

        const unbindEmpty = bindLyricsRefreshOnLibraryUpdate('test-local-music-updated', () => null, refresh);
        window.dispatchEvent(new CustomEvent('test-local-music-updated'));
        unbindEmpty();
        expect(refresh).not.toHaveBeenCalled();
    });

    it('stops refreshing after unbind', () => {
        const refresh = vi.fn();
        const unbind = bindLyricsRefreshOnLibraryUpdate('test-local-music-updated', () => localSong, refresh);
        unbind();
        window.dispatchEvent(new CustomEvent('test-local-music-updated'));
        expect(refresh).not.toHaveBeenCalled();
    });
});
