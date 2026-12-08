import React, { useEffect, useMemo, useState } from 'react';
import '../../src/i18n/config';
import PlaylistPickerDialog from '../../src/components/shared/PlaylistPickerDialog';
import AddToPlaylistHost from '../../src/components/app/overlays/AddToPlaylistHost';
import { openAddToPlaylist, useAddToPlaylistStore } from '../../src/stores/useAddToPlaylistStore';
import { usePlaybackStore } from '../../src/stores/usePlaybackStore';
import type { LocalPlaylist, LocalSong, SongResult } from '../../src/types';
import { isLocalPlaybackSong } from '../../src/utils/appPlaybackGuards';
import type { ProbeDefinition } from './definition';

// dev/probes/playlistPicker.probe.tsx
// The "add to playlist" picker with fixtures, so its list order, its search box, its inline failures
// and its two kinds of Escape can be driven without a library on disk. Parameters: playlists=few|many
// (3 or 12, the favourites view always last), songs=<count> (1-3), theme=dark|light,
// fail=add|create (the write rejects), open=on|off, host=on (mount the real host and a star gated by
// the availability it publishes, with a playing song seeded into the playback store).

export interface PlaylistPickerProbeProps {
    playlists?: 'few' | 'many';
    songs?: number;
    theme?: 'dark' | 'light';
    fail?: 'add' | 'create';
    open?: 'on' | 'off';
    host?: 'on' | 'off';
}

const FAVORITE: LocalPlaylist = {
    id: 'pl-liked',
    name: 'Liked Songs',
    songIds: ['probe-song-2'],
    createdAt: 0,
    updatedAt: 0,
    kind: 'favorite',
    isFavorite: true,
};

const buildPlaylists = (kind: 'few' | 'many'): LocalPlaylist[] => {
    const named: LocalPlaylist[] = kind === 'few'
        ? [
            { id: 'pl-driving', name: 'Driving', songIds: ['probe-song-1', 'probe-song-2'], createdAt: 0, updatedAt: 0, kind: 'manual' },
            { id: 'pl-focus', name: 'Focus', songIds: ['probe-song-1'], createdAt: 0, updatedAt: 0, kind: 'manual' },
        ]
        : Array.from({ length: 11 }, (_, index) => {
            const number = String(index + 1).padStart(2, '0');
            return {
                id: `pl-${number}`,
                name: `Playlist ${number}`,
                songIds: index % 3 === 0 ? ['probe-song-1'] : [],
                createdAt: 0,
                updatedAt: 0,
                kind: 'manual' as const,
            };
        });
    return [...named, FAVORITE];
};

const buildSongs = (count: number): SongResult[] => Array.from({ length: Math.min(3, Math.max(1, count)) }, (_, index) => {
    const id = `probe-song-${index + 1}`;
    return {
        id,
        name: `Probe Song ${index + 1}`,
        artist: 'Probe Artist',
        album: 'Probe Album',
        isLocal: true,
        localRef: { songId: id },
    } as unknown as SongResult;
});

const PlaylistPickerProbe: React.FC<PlaylistPickerProbeProps> = ({
    playlists = 'few',
    songs = 2,
    theme = 'dark',
    fail,
    open = 'on',
    host = 'off',
}) => {
    const [isOpen, setIsOpen] = useState(open === 'on');
    const [added, setAdded] = useState('');
    const [created, setCreated] = useState('');
    const [closed, setClosed] = useState(0);
    const [writes, setWrites] = useState<string[]>([]);

    const rows = useMemo(() => buildPlaylists(playlists), [playlists]);
    const picked = useMemo(() => buildSongs(songs), [songs]);
    const librarySongIds = useMemo(() => new Set(rows.flatMap(row => row.songIds)), [rows]);

    const close = () => {
        setIsOpen(false);
        setClosed(count => count + 1);
    };

    // The host reads the song that is playing; a probe page has no audio stack, so it is seeded here.
    useEffect(() => {
        if (host !== 'on') return;
        usePlaybackStore.setState({ currentSong: picked[0] });
        return () => usePlaybackStore.setState({ currentSong: null });
    }, [host, picked]);

    const availability = useAddToPlaylistStore(state => state.availability);

    const writeAdd = (playlistId: string, songsToAdd: readonly SongResult[]) => {
        if (fail === 'add') return Promise.reject(new Error('probe: add refused'));
        setWrites(list => [...list, `${playlistId}:${songsToAdd.length}`]);
        setAdded(playlistId);
        return Promise.resolve();
    };

    const writeRemove = (playlistId: string, songsToAdd: readonly SongResult[]) => {
        if (fail === 'add') return Promise.reject(new Error('probe: remove refused'));
        setWrites(list => [...list, `-${playlistId}:${songsToAdd.length}`]);
        return Promise.resolve();
    };

    const writeCreate = (name: string, songsToAdd: readonly SongResult[]) => {
        if (fail === 'create') return Promise.reject(new Error('probe: create refused'));
        setWrites(list => [...list, `${name}:${songsToAdd.length}`]);
        setCreated(name);
        return Promise.resolve();
    };

    return (
        <div
            data-probe-playlist-picker
            data-probe-added={added}
            data-probe-created={created}
            data-probe-closed={String(closed)}
            data-probe-open={isOpen ? 'on' : 'off'}
            data-probe-writes={writes.join(',')}
            data-probe-applicable={availability.isApplicable ? 'on' : 'off'}
            data-probe-can-add={availability.canAdd ? 'on' : 'off'}
            className="min-h-[420px] bg-[var(--bg-color)] p-6"
        >
            <button type="button" data-probe-action="open" onClick={() => setIsOpen(true)} className="rounded-lg bg-[var(--st-fill)] px-3 py-1.5 text-[13px]">
                Open picker
            </button>

            {host === 'on' ? (
                <>
                    {/* The panel's star, gated exactly as SongActions gates it. */}
                    <button
                        type="button"
                        data-probe-action="star"
                        hidden={!availability.isApplicable}
                        disabled={!availability.canAdd}
                        onClick={openAddToPlaylist}
                        className="ml-2 rounded-lg bg-[var(--st-fill)] px-3 py-1.5 text-[13px]"
                    >
                        Star
                    </button>
                    <AddToPlaylistHost
                        localSongs={rows.flatMap(row => row.songIds.map(id => ({ id }) as unknown as LocalSong))}
                        localPlaylists={rows}
                        isDaylight={theme === 'light'}
                        onAddSongsToPlaylist={writeAdd}
                        onRemoveFromPlaylist={writeRemove}
                        getSongRating={() => null}
                        onRefreshPlaylists={() => Promise.resolve()}
                        onCreatePlaylistWithSongs={writeCreate}
                    />
                </>
            ) : (
                <PlaylistPickerDialog
                    isOpen={isOpen}
                    isDaylight={theme === 'light'}
                    songs={picked}
                    playlists={rows}
                    librarySongIds={librarySongIds}
                    songRating={null}
                    pendingIds={picked.map(song => (isLocalPlaybackSong(song) ? song.localRef.songId : '')).filter(id => id !== '')}
                    onClose={close}
                    onAddToPlaylist={writeAdd}
                    onRemoveFromPlaylist={writeRemove}
                    onCreatePlaylist={writeCreate}
                />
            )}
        </div>
    );
};

const definition: ProbeDefinition = {
    id: 'playlistPicker',
    title: 'Add to playlist · picker',
    description: 'The shared picker with fixtures. playlists=few|many songs=1..3 theme=dark|light fail=add|create open=on|off host=on|off',
    Component: PlaylistPickerProbe as React.ComponentType,
};

export default definition;
