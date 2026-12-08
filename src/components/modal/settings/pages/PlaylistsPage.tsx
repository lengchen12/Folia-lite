import React, { useCallback, useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import type { LocalPlaylist } from '../../../../types';
import { getLocalPlaylists, updateLocalPlaylist } from '../../../../services/localPlaylistService';
import { Group, Row, Toggle, option, type SettingsGroupDef, type SettingsOptionDef } from '../kit';

// src/components/modal/settings/pages/PlaylistsPage.tsx
// Who is on the home page's playlist shelf, and who is not. The five built-in playlists cannot be
// deleted (the favourite collects hearted songs; the four star shelves are where songs are filed by
// hand), so hiding is the one lever the user has over them — and their own playlists get the same
// lever. Deleting a personal playlist stays on the playlist card itself, where the songs are.

const BUILTIN: SettingsGroupDef = { id: 'builtinPlaylists', titleKey: 'options.builtinPlaylists' };
const MINE: SettingsGroupDef = { id: 'myPlaylists', titleKey: 'options.myPlaylists' };

/** The cards are named here so a search can find them; the rows themselves are the playlists. */
export const OPTIONS: SettingsOptionDef[] = [
    option(BUILTIN, 'builtinPlaylists', 'options.builtinPlaylists'),
    option(MINE, 'myPlaylists', 'options.myPlaylists'),
];

const isBuiltin = (playlist: LocalPlaylist) => Boolean(playlist.isFavorite || playlist.builtin);

export const PlaylistsPage: React.FC = () => {
    const { t } = useTranslation();
    const [playlists, setPlaylists] = useState<LocalPlaylist[]>([]);
    const [busyId, setBusyId] = useState<string | null>(null);

    const reload = useCallback(async () => {
        setPlaylists(await getLocalPlaylists());
    }, []);

    useEffect(() => {
        void reload();
    }, [reload]);

    const setHidden = async (playlist: LocalPlaylist, hidden: boolean) => {
        setBusyId(playlist.id);
        try {
            await updateLocalPlaylist(playlist.id, current => ({ ...current, hidden }));
            await reload();
        } finally {
            setBusyId(null);
        }
    };

    const builtinPlaylists = playlists.filter(isBuiltin);
    const ownPlaylists = playlists.filter(playlist => !isBuiltin(playlist));

    const row = (playlist: LocalPlaylist, hint: string) => (
        <Row
            key={playlist.id}
            label={playlist.name}
            hint={hint}
            disabled={busyId === playlist.id}
        >
            <Toggle
                checked={!playlist.hidden}
                onChange={next => void setHidden(playlist, !next)}
            />
        </Row>
    );

    return (
        <>
            <Group def={BUILTIN} foot={t('options.builtinPlaylistsDesc')}>
                {builtinPlaylists.map(playlist => row(
                    playlist,
                    playlist.isFavorite
                        ? t('options.playlistFavouriteHint')
                        : t('options.playlistStarsHint', { count: playlist.builtinStars ?? 0 }),
                ))}
            </Group>
            {ownPlaylists.length > 0 && (
                <Group def={MINE}>
                    {ownPlaylists.map(playlist => row(playlist, t('options.playlistOwnHint', { count: playlist.songIds.length })))}
                </Group>
            )}
        </>
    );
};

export default PlaylistsPage;
