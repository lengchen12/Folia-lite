import React, { useCallback, useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Pencil, Trash2 } from 'lucide-react';
import type { LocalPlaylist } from '../../../../types';
import {
    deleteLocalPlaylist,
    getLocalPlaylists,
    LOCAL_PLAYLISTS_UPDATED_EVENT,
    updateLocalPlaylist,
} from '../../../../services/localPlaylistService';
import ConfirmDialog from '../../../shared/ConfirmDialog';
import TextInputDialog from '../../../shared/TextInputDialog';
import { Button, Group, Row, Toggle, option, useSettingsKitTheme, type SettingsGroupDef, type SettingsOptionDef } from '../kit';

// src/components/modal/settings/pages/PlaylistsPage.tsx
// Who is on the home page's playlist shelf, and who is not. The five built-in playlists cannot be
// deleted (the favourite collects hearted songs; the four star shelves are where songs are filed by
// hand), so hiding is the one lever the user has over them — and their own playlists get the same
// lever, plus a rename and a delete here. Songs in the library are never touched by any of these.

const BUILTIN: SettingsGroupDef = { id: 'builtinPlaylists', titleKey: 'options.builtinPlaylists' };
const MINE: SettingsGroupDef = { id: 'myPlaylists', titleKey: 'options.myPlaylists' };

/** The cards are named here so a search can find them; the rows themselves are the playlists. */
export const OPTIONS: SettingsOptionDef[] = [
    option(BUILTIN, 'builtinPlaylists', 'options.builtinPlaylists'),
    option(MINE, 'myPlaylists', 'options.myPlaylists'),
];

const isBuiltin = (playlist: LocalPlaylist) => Boolean(playlist.isFavorite || playlist.builtin);

const notifyLocalPlaylistsUpdated = () => {
    if (typeof window !== 'undefined') {
        window.dispatchEvent(new CustomEvent(LOCAL_PLAYLISTS_UPDATED_EVENT));
    }
};

const formatUpdatedAt = (timestamp: number, language?: string): string => {
    if (!Number.isFinite(timestamp) || timestamp <= 0) {
        return '';
    }
    const date = new Date(timestamp);
    try {
        return new Intl.DateTimeFormat(language || undefined, { year: 'numeric', month: 'short', day: 'numeric' }).format(date);
    } catch {
        return date.toLocaleDateString();
    }
};

export const PlaylistsPage: React.FC = () => {
    const { t, i18n } = useTranslation();
    const { isDaylight } = useSettingsKitTheme();
    const [playlists, setPlaylists] = useState<LocalPlaylist[]>([]);
    const [busyId, setBusyId] = useState<string | null>(null);
    const [renaming, setRenaming] = useState<LocalPlaylist | null>(null);
    const [deleting, setDeleting] = useState<LocalPlaylist | null>(null);
    const [errorKind, setErrorKind] = useState<'load' | 'save' | null>(null);

    const reload = useCallback(async () => {
        try {
            setPlaylists(await getLocalPlaylists());
        } catch (loadError) {
            console.error('[PlaylistsPage] failed to load playlists', loadError);
            setErrorKind('load');
        }
    }, []);

    useEffect(() => {
        void reload();
    }, [reload]);

    const setHidden = async (playlist: LocalPlaylist, hidden: boolean) => {
        if (busyId === playlist.id) {
            return;
        }
        setBusyId(playlist.id);
        setErrorKind(null);
        try {
            await updateLocalPlaylist(playlist.id, current => ({ ...current, hidden }));
            notifyLocalPlaylistsUpdated();
            await reload();
        } catch (saveError) {
            console.error('[PlaylistsPage] failed to update playlist visibility', saveError);
            setErrorKind('save');
        } finally {
            setBusyId(null);
        }
    };

    const renamePlaylist = async (name: string) => {
        const target = renaming;
        if (!target || busyId === target.id) {
            return;
        }
        setBusyId(target.id);
        setErrorKind(null);
        try {
            await updateLocalPlaylist(target.id, current => ({ ...current, name }));
            notifyLocalPlaylistsUpdated();
            await reload();
        } catch (saveError) {
            console.error('[PlaylistsPage] failed to rename playlist', saveError);
            setErrorKind('save');
            // 交给输入框处理：保持打开并显示错误，而不是关掉窗口把问题藏起来。
            throw saveError;
        } finally {
            setBusyId(null);
        }
    };

    const confirmDelete = async () => {
        const target = deleting;
        if (!target || busyId === target.id) {
            return;
        }
        setBusyId(target.id);
        setErrorKind(null);
        try {
            await deleteLocalPlaylist(target.id);
            setDeleting(null);
            notifyLocalPlaylistsUpdated();
            await reload();
        } catch (deleteError) {
            console.error('[PlaylistsPage] failed to delete playlist', deleteError);
            setErrorKind('save');
        } finally {
            setBusyId(null);
        }
    };

    const builtinPlaylists = playlists.filter(isBuiltin);
    const ownPlaylists = playlists.filter(playlist => !isBuiltin(playlist));

    const ownInfo = (playlist: LocalPlaylist): string => {
        const unresolvedCount = playlist.unresolved?.length ?? 0;
        const updatedAt = formatUpdatedAt(playlist.updatedAt || playlist.createdAt, i18n.language);
        const parts = [t('options.playlistOwnHint', { count: playlist.songIds.length })];
        if (unresolvedCount > 0) {
            parts.push(t('options.playlistUnresolved', { count: unresolvedCount }));
        }
        if (playlist.songIds.length === 0 && unresolvedCount === 0) {
            parts.push(t('options.playlistEmpty'));
        }
        if (updatedAt) {
            parts.push(t('options.playlistUpdatedAt', { date: updatedAt }));
        }
        return parts.join(' · ');
    };

    const ownFoot = errorKind ? (
        <span role="alert" className="text-[color:var(--st-err)]">
            {t(errorKind === 'load' ? 'status.playlistLoadFailed' : 'status.playlistSaveFailed')}
        </span>
    ) : (
        <>
            {t('options.playlistOwnCaption')}
            {ownPlaylists.length > 0 && ` ${t('options.playlistOwnCount', { count: ownPlaylists.length })}`}
        </>
    );

    return (
        <>
            <Group def={BUILTIN}>
                {builtinPlaylists.map(playlist => (
                    <Row
                        key={playlist.id}
                        label={playlist.name}
                        hint={t('options.builtinPlaylistCaption')}
                        disabled={busyId === playlist.id}
                    >
                        <Toggle
                            checked={!playlist.hidden}
                            onChange={next => void setHidden(playlist, !next)}
                        />
                    </Row>
                ))}
            </Group>
            <Group def={MINE} foot={ownFoot}>
                {ownPlaylists.length > 0 ? ownPlaylists.map(playlist => (
                    <Row
                        key={playlist.id}
                        label={playlist.name}
                        hint={ownInfo(playlist)}
                        tag={playlist.hidden ? t('options.playlistHiddenTag') : undefined}
                        disabled={busyId === playlist.id}
                    >
                        <Button
                            variant="quiet"
                            icon={Pencil}
                            onClick={() => {
                                setErrorKind(null);
                                setRenaming(playlist);
                            }}
                        >
                            {t('localMusic.rename')}
                        </Button>
                        <Button
                            variant="quiet"
                            icon={Trash2}
                            onClick={() => {
                                setErrorKind(null);
                                setDeleting(playlist);
                            }}
                        >
                            {t('localMusic.delete')}
                        </Button>
                        <Toggle
                            checked={!playlist.hidden}
                            onChange={next => void setHidden(playlist, !next)}
                        />
                    </Row>
                )) : (
                    <p className="px-4 py-3.5 text-xs leading-[19px] text-[color:var(--st-t3)]">
                        {t('options.noUserPlaylists')}
                    </p>
                )}
            </Group>
            <TextInputDialog
                isOpen={renaming !== null}
                title={t('localMusic.renameTitle')}
                description={t('options.renamePlaylistDesc')}
                placeholder={t('localMusic.enterPlaylistName')}
                initialValue={renaming?.name ?? ''}
                confirmLabel={t('localMusic.save')}
                isDaylight={isDaylight}
                errorMessage={t('status.playlistSaveFailed')}
                onClose={() => setRenaming(null)}
                onConfirm={renamePlaylist}
            />
            <ConfirmDialog
                isOpen={deleting !== null}
                title={t('localMusic.deletePlaylist')}
                description={deleting ? t('options.deletePlaylistConfirm', { name: deleting.name }) : ''}
                confirmText={t('localMusic.delete')}
                confirmVariant="danger"
                isDaylight={isDaylight}
                onConfirm={() => void confirmDelete()}
                onClose={() => setDeleting(null)}
            />
        </>
    );
};

export default PlaylistsPage;
