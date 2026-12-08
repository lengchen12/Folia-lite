import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Plus, Search, X } from 'lucide-react';
import ThemedDialog from './ThemedDialog';
import { SheetButton } from './Sheet';
import { FIELD_CLASS } from '../modal/settings/kit/TextField';
import {
    buildPlaylistPickerRows,
    matchesPlaylistSearch,
    playlistNameProblem,
    shouldShowPlaylistSearch,
    splitPlaylistPickerRows,
    type PlaylistPickerRow,
} from './playlistPickerModel';
import { isLocalPlaybackSong } from '../../utils/appPlaybackGuards';
import { rateSong } from '../../services/songRating';
import { RatingHearts } from '../ui/RatingHeart';
import type { LocalPlaylist, SongResult } from '../../types';
import type { SongRating } from '../../services/ratingNames';

// src/components/shared/PlaylistPickerDialog.tsx
// The one place the app asks "which playlist": the panel's star, a Lattice card and the command
// palette all open this dialog, listing the shelves the library actually holds. A new playlist is
// made in the same box, so choosing an existing one and making a new one do not become two flows.
//
// Two behaviours worth stating, because they are what the shelves mean:
// - the five heart shelves ARE the rating. Clicking one rates the song (and clicking the same one
//   again clears it), from any entry point, so a song can never stand on two of them.
// - picking a playlist no longer closes the box: a person adding one song to three playlists should
//   not have to reopen it three times. Only Escape, the close button or the scrim close it.

interface PlaylistPickerDialogProps {
    isOpen: boolean;
    isDaylight?: boolean;
    /** The songs about to be added; the title says how many. */
    songs: readonly SongResult[];
    playlists: readonly LocalPlaylist[];
    /** Ids of the songs the library still holds, counted under each playlist's name. */
    librarySongIds: ReadonlySet<string>;
    /** The rating the one selected song already has, or null. */
    songRating: SongRating | null;
    /** The songs about to be added, already mapped to the ids the playlists store. */
    pendingIds: readonly string[];
    onClose: () => void;
    onAddToPlaylist: (playlistId: string, songs: readonly SongResult[]) => Promise<void>;
    onRemoveFromPlaylist: (playlistId: string, songs: readonly SongResult[]) => Promise<void>;
    onCreatePlaylist: (name: string, songs: readonly SongResult[]) => Promise<void>;
}

const CELL_CLASS = 'st-t-fast flex min-w-0 items-center gap-2 rounded-lg border border-transparent px-2 py-1.5 text-left text-[13px] text-[color:var(--st-t1)] transition-colors enabled:hover:bg-[var(--st-fill2)] disabled:cursor-not-allowed disabled:opacity-45';
// 用边框而不是 ring：滚动容器会把外扩 1px 的描边裁掉。
const STANDING_CLASS = 'border-[color:var(--st-accent)] bg-[color-mix(in_srgb,var(--st-accent)_20%,transparent)]';
const HEADING_CLASS = 'px-1 pt-1 text-[11px] font-medium tracking-wide text-[color:var(--st-t3)]';

const PlaylistPickerDialog: React.FC<PlaylistPickerDialogProps> = ({
    isOpen,
    isDaylight = false,
    songs,
    playlists,
    librarySongIds,
    songRating,
    pendingIds: pendingIdsProp,
    onClose,
    onAddToPlaylist,
    onRemoveFromPlaylist,
    onCreatePlaylist,
}) => {
    const { t } = useTranslation();
    const [query, setQuery] = useState('');
    const [isCreating, setIsCreating] = useState(false);
    const [name, setName] = useState('');
    const [busy, setBusy] = useState<'idle' | 'adding' | 'removing' | 'creating'>('idle');
    const [error, setError] = useState<string | null>(null);
    const nameRef = useRef<HTMLInputElement | null>(null);

    // Each opening starts clean: a name typed last time must not ride along into this one.
    useEffect(() => {
        if (!isOpen) return;
        setQuery('');
        setError(null);
        setIsCreating(false);
        setName('');
        setBusy('idle');
    }, [isOpen]);

    useEffect(() => {
        if (isCreating) nameRef.current?.focus();
    }, [isCreating]);

    // 歌单里存的是 canonical id（重复导入的那份会被换掉），所以待加的那几首也要先换算，
    // 否则「这首歌在这个歌单里」判不出来，点一下只会又写一遍。
    const pendingIds = useMemo(
        () => pendingIdsProp.length > 0
            ? [...pendingIdsProp]
            : songs.map(song => (isLocalPlaybackSong(song) ? song.localRef.songId : '')).filter(id => id !== ''),
        [pendingIdsProp, songs],
    );
    const rows = useMemo(
        () => buildPlaylistPickerRows({ playlists, librarySongIds, pendingIds }),
        [playlists, librarySongIds, pendingIds],
    );
    const showSearch = shouldShowPlaylistSearch(rows.length);
    const shownRows = useMemo(
        () => (showSearch ? rows.filter(row => matchesPlaylistSearch(row.name, query)) : rows),
        [rows, query, showSearch],
    );
    const sections = useMemo(() => splitPlaylistPickerRows(shownRows), [shownRows]);
    const isBusy = busy !== 'idle';
    const single = songs.length === 1;

    const runPick = useCallback(async (row: PlaylistPickerRow) => {
        if (isBusy) return;
        setError(null);
        try {
            // A heart shelf is the rating itself, whatever door the click came through.
            if (row.hearts !== null) {
                setBusy('adding');
                const next = single && songRating === row.hearts ? null : (row.hearts as SongRating);
                for (const songId of pendingIds) {
                    await rateSong(songId, next);
                }
                return;
            }
            // One song standing on this shelf, clicked again: it steps off rather than adding twice.
            if (single && row.containsAny) {
                setBusy('removing');
                await onRemoveFromPlaylist(row.id, songs);
                return;
            }
            if (row.containsAll) return;
            setBusy('adding');
            await onAddToPlaylist(row.id, songs);
        } catch {
            setError(t('playlistPicker.addFailed'));
        } finally {
            setBusy('idle');
        }
    }, [isBusy, onAddToPlaylist, onRemoveFromPlaylist, pendingIds, single, songRating, songs, t]);

    const runCreate = useCallback(async () => {
        const problem = playlistNameProblem(name, playlists.map(playlist => playlist.name));
        if (problem === 'empty') {
            setError(t('playlistPicker.nameEmpty'));
            return;
        }
        if (problem === 'duplicate') {
            setError(t('playlistPicker.nameDuplicate'));
            return;
        }
        setBusy('creating');
        setError(null);
        try {
            await onCreatePlaylist(name.trim(), songs);
            setIsCreating(false);
            setName('');
        } catch {
            setError(t('playlistPicker.createFailed'));
        } finally {
            setBusy('idle');
        }
    }, [name, onCreatePlaylist, playlists, songs, t]);

    const renderCell = (row: PlaylistPickerRow) => {
        // 多选时「整张歌单都装着了」就没什么可加；单选时那一行是「点一下移出」，必须可点。
        const standing = single ? row.containsAny : row.containsAll;
        const blocked = isBusy || (!single && row.containsAll);
        const title = row.hearts !== null
            ? t('playlistPicker.rateWithHearts', { count: row.hearts })
            : standing
                ? (single ? t('playlistPicker.removeFromPlaylist') : t('playlistPicker.inPlaylist'))
                : undefined;
        return (
            <li key={row.id}>
                <button
                    type="button"
                    data-testid="playlist-picker-row"
                    data-playlist-id={row.id}
                    data-playlist-favorite={row.isFavorite ? 'true' : undefined}
                    data-playlist-hearts={row.hearts ?? undefined}
                    data-in-playlist={standing ? 'true' : undefined}
                    disabled={blocked}
                    title={title}
                    onClick={() => void runPick(row)}
                    className={`${CELL_CLASS} w-full ${standing ? STANDING_CLASS : ''}`}
                >
                    <span className="flex min-w-0 flex-1 items-center gap-1.5">
                        {row.hearts !== null
                            ? <RatingHearts count={row.hearts} size={13} />
                            : <span className="min-w-0 truncate">{row.name}</span>}
                    </span>
                    <span className="shrink-0 text-[11px] tabular-nums text-[color:var(--st-t3)]">{row.songCount}</span>
                </button>
            </li>
        );
    };

    return (
        <ThemedDialog
            isOpen={isOpen}
            onClose={onClose}
            isDaylight={isDaylight}
            size="m"
            title={t('localMusic.addToPlaylist')}
            headerActions={(
                <span className="text-[12px] tabular-nums text-[color:var(--st-t3)]" data-testid="playlist-picker-count">
                    {t('libraryBravais.trackCount', { count: songs.length })}
                </span>
            )}
            closeDisabled={isBusy}
        >
            <div className="flex min-h-0 flex-col gap-2" data-testid="playlist-picker">
                {showSearch && (
                    <label className="flex shrink-0 items-center gap-2">
                        <Search size={14} className="shrink-0 text-[color:var(--st-t3)]" aria-hidden />
                        <input
                            type="text"
                            value={query}
                            onChange={event => setQuery(event.target.value)}
                            placeholder={t('playlist.searchPlaylists')}
                            spellCheck={false}
                            data-testid="playlist-picker-search"
                            className={`${FIELD_CLASS} w-full px-2.5`}
                        />
                    </label>
                )}
                {shownRows.length === 0 ? (
                    <p className="px-1 py-3 text-center text-[12px] text-[color:var(--st-t3)]" data-testid="playlist-picker-empty">
                        {rows.length === 0 ? t('localMusic.noPlaylistsFound') : t('localMusic.noResults')}
                    </p>
                ) : (
                    <div className="flex max-h-[46vh] flex-col gap-1 overflow-y-auto" data-testid="playlist-picker-list">
                        {sections.builtIn.length > 0 && (
                            <div data-testid="playlist-picker-builtin">
                                <p className={HEADING_CLASS}>{t('playlistPicker.builtInShelves')}</p>
                                <ul className="grid grid-cols-2 gap-1">{sections.builtIn.map(renderCell)}</ul>
                            </div>
                        )}
                        {sections.user.length > 0 && (
                            <div data-testid="playlist-picker-user">
                                <p className={HEADING_CLASS}>{t('playlistPicker.userPlaylists')}</p>
                                <ul className="grid grid-cols-2 gap-1">{sections.user.map(renderCell)}</ul>
                            </div>
                        )}
                    </div>
                )}
                {error !== null && (
                    <p className="shrink-0 px-1 text-[12px] leading-[18px] text-[color:var(--st-err)]" role="alert" data-testid="playlist-picker-error">
                        {error}
                    </p>
                )}
                <div className="mt-1 shrink-0">
                    {isCreating ? (
                        <div className="flex items-center gap-2">
                            <input
                                ref={nameRef}
                                type="text"
                                value={name}
                                onChange={event => {
                                    setName(event.target.value);
                                    setError(null);
                                }}
                                onKeyDown={event => {
                                    if (event.key === 'Escape') {
                                        event.preventDefault();
                                        event.stopPropagation();
                                        setIsCreating(false);
                                        setName('');
                                        setError(null);
                                        return;
                                    }
                                    if (event.key === 'Enter' && !event.nativeEvent.isComposing) {
                                        event.preventDefault();
                                        void runCreate();
                                    }
                                }}
                                placeholder={t('localMusic.enterPlaylistName')}
                                spellCheck={false}
                                disabled={isBusy}
                                data-testid="playlist-picker-name"
                                className={`${FIELD_CLASS} w-full px-2.5`}
                            />
                            <SheetButton
                                variant="primary"
                                disabled={isBusy || name.trim() === ''}
                                onClick={() => void runCreate()}
                                data-testid="playlist-picker-create"
                            >
                                {t('localMusic.createPlaylist')}
                            </SheetButton>
                            <button
                                type="button"
                                onClick={() => {
                                    setIsCreating(false);
                                    setName('');
                                    setError(null);
                                }}
                                aria-label={t('playlistPicker.cancelCreate')}
                                data-testid="playlist-picker-create-cancel"
                                className="st-t-fast inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-lg text-[color:var(--st-t2)] transition-colors hover:bg-[var(--st-fill2)]"
                            >
                                <X size={14} aria-hidden />
                            </button>
                        </div>
                    ) : (
                        <button
                            type="button"
                            onClick={() => {
                                setIsCreating(true);
                                setError(null);
                            }}
                            disabled={isBusy}
                            data-testid="playlist-picker-create-open"
                            className={`${CELL_CLASS} w-full gap-2`}
                        >
                            <Plus size={14} className="shrink-0" aria-hidden />
                            <span className="min-w-0 flex-1 truncate">{t('localMusic.createPlaylist')}</span>
                        </button>
                    )}
                </div>
            </div>
        </ThemedDialog>
    );
};

export default PlaylistPickerDialog;
