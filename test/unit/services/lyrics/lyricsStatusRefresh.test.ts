// @vitest-environment jsdom
import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('../../../../src/services/db', () => ({
    getLocalSong: async (id: string) => (id === 'song-1' ? { id: 'song-1' } : null),
}));

vi.mock('../../../../src/utils/lyrics/localSongLyrics', () => ({
    resolveLocalSongLyrics: async () => ({
        lyrics: null,
        source: 'local',
        status: { granularity: 'word', provenance: 'app' },
    }),
}));

import { NO_LYRICS_STATUS } from '../../../../src/utils/lyrics/lyricsStatus';
import { refreshLyricsStatusIfPlaying } from '../../../../src/services/lyrics/lyricsStatusRefresh';
import { useLyricsStatusStore } from '../../../../src/stores/useLyricsStatusStore';

// src/services/lyrics/lyricsStatusRefresh：只在「被覆盖的就是正在播的那首」时重新解析并发布。

const reset = () => useLyricsStatusStore.setState({ songId: null, status: NO_LYRICS_STATUS });

beforeEach(() => {
    reset();
});

describe('refreshLyricsStatusIfPlaying', () => {
    it('leaves the badge alone when the written song is not the one playing', async () => {
        await refreshLyricsStatusIfPlaying('song-2');
        expect(useLyricsStatusStore.getState().status).toEqual(NO_LYRICS_STATUS);
    });

    it('republishes the sheet when the written song is the one playing', async () => {
        useLyricsStatusStore.setState({ songId: 'song-1', status: NO_LYRICS_STATUS });
        await refreshLyricsStatusIfPlaying('song-1');
        expect(useLyricsStatusStore.getState().status).toEqual({ granularity: 'word', provenance: 'app' });
    });
});
