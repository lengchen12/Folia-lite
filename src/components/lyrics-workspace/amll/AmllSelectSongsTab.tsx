import React, { useEffect, useMemo, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Check, ChevronDown, ListMusic, RefreshCw, Search } from 'lucide-react';
import {
    filterAmllLibrarySongs,
    localSongAlbumText,
    localSongArtistText,
    useAmllSourceStore,
} from '../../../stores/useAmllSourceStore';
import type { LocalPlaylist } from '../../../types';
import { lyricsStateOf } from '../../../services/metadata/metadataWorkspace';
import { LyricsStateIcons } from '../../metadata-workspace/LyricsStateIcons';
import { Btn } from '../ui';

// src/components/lyrics-workspace/amll/AmllSelectSongsTab.tsx
// 选歌页：本曲库搜索 + 自绘歌单挑选 + 可勾选列表。勾选顺序即进入「获取与预览」后的歌曲顺序。
type PlaylistPickerProps = {
    playlists: readonly LocalPlaylist[];
    playlistId: string | null;
    totalSongs: number;
    onChange: (playlistId: string | null) => void;
};

const PlaylistPicker: React.FC<PlaylistPickerProps> = ({ playlists, playlistId, totalSongs, onChange }) => {
    const { t } = useTranslation();
    const [open, setOpen] = useState(false);
    const rootRef = useRef<HTMLDivElement>(null);
    const selected = playlistId ? playlists.find(playlist => playlist.id === playlistId) ?? null : null;
    const label = selected ? selected.name : t('lyricsWorkspace.amll.playlistAll');
    const count = selected ? selected.songIds.length : totalSongs;

    useEffect(() => {
        if (!open) return;
        const handlePointer = (event: MouseEvent) => {
            if (rootRef.current && !rootRef.current.contains(event.target as Node)) setOpen(false);
        };
        const handleKey = (event: KeyboardEvent) => {
            if (event.key === 'Escape') setOpen(false);
        };
        document.addEventListener('mousedown', handlePointer);
        document.addEventListener('keydown', handleKey);
        return () => {
            document.removeEventListener('mousedown', handlePointer);
            document.removeEventListener('keydown', handleKey);
        };
    }, [open]);

    const pick = (nextId: string | null) => {
        setOpen(false);
        onChange(nextId);
    };

    return (
        <div className="relative shrink-0" ref={rootRef} data-amll-playlist-picker="">
            <button
                type="button"
                className="flex h-9 max-w-[220px] items-center gap-1.5 rounded-lg border border-[color:var(--st-line)] bg-[var(--st-fill1)] px-2.5 text-[12px] text-[color:var(--st-t1)] transition-colors hover:bg-[var(--st-fill2)]"
                aria-haspopup="listbox"
                aria-expanded={open}
                onClick={() => setOpen(value => !value)}
            >
                <ListMusic size={14} strokeWidth={1.8} className="shrink-0 text-[color:var(--st-t2)]" />
                <span className="truncate">{label}</span>
                <span className="shrink-0 text-[11px] text-[color:var(--st-t3)]">· {count}</span>
                <ChevronDown size={13} strokeWidth={1.8} className="shrink-0 text-[color:var(--st-t3)]" />
            </button>
            {open ? (
                <div
                    role="listbox"
                    data-amll-playlist-menu=""
                    className="absolute left-0 top-[calc(100%+4px)] z-40 max-h-[280px] min-w-[200px] max-w-[300px] overflow-y-auto rounded-xl border border-[color:var(--st-line)] bg-[var(--st-menu)] p-1 shadow-xl"
                >
                    <button
                        type="button"
                        role="option"
                        aria-selected={playlistId === null}
                        data-amll-playlist-option="__all__"
                        className="flex w-full items-center gap-2 rounded-lg px-2.5 py-1.5 text-left text-[12px] text-[color:var(--st-t1)] hover:bg-[var(--st-fill1)]"
                        onClick={() => pick(null)}
                    >
                        <span className="w-3.5 shrink-0 text-[color:var(--st-accent)]">
                            {playlistId === null ? <Check size={13} strokeWidth={2} /> : null}
                        </span>
                        <span className="min-w-0 flex-1 truncate">{t('lyricsWorkspace.amll.playlistAll')}</span>
                        <span className="shrink-0 text-[11px] text-[color:var(--st-t3)]">{totalSongs}</span>
                    </button>
                    {playlists.map(playlist => (
                        <button
                            key={playlist.id}
                            type="button"
                            role="option"
                            aria-selected={playlistId === playlist.id}
                            data-amll-playlist-option={playlist.id}
                            className="flex w-full items-center gap-2 rounded-lg px-2.5 py-1.5 text-left text-[12px] text-[color:var(--st-t1)] hover:bg-[var(--st-fill1)]"
                            onClick={() => pick(playlist.id)}
                        >
                            <span className="w-3.5 shrink-0 text-[color:var(--st-accent)]">
                                {playlistId === playlist.id ? <Check size={13} strokeWidth={2} /> : null}
                            </span>
                            <span className="min-w-0 flex-1 truncate">{playlist.name}</span>
                            <span className="shrink-0 text-[11px] text-[color:var(--st-t3)]">{playlist.songIds.length}</span>
                        </button>
                    ))}
                </div>
            ) : null}
        </div>
    );
};

const AmllSelectSongsTab: React.FC = () => {
    const { t } = useTranslation();
    const librarySongs = useAmllSourceStore(state => state.librarySongs);
    const playlists = useAmllSourceStore(state => state.playlists);
    const libraryLoading = useAmllSourceStore(state => state.libraryLoading);
    const libraryError = useAmllSourceStore(state => state.libraryError);
    const loadLibrary = useAmllSourceStore(state => state.loadLibrary);
    const query = useAmllSourceStore(state => state.query);
    const playlistId = useAmllSourceStore(state => state.playlistId);
    const selectedSongIds = useAmllSourceStore(state => state.selectedSongIds);
    const setQuery = useAmllSourceStore(state => state.setQuery);
    const setPlaylistId = useAmllSourceStore(state => state.setPlaylistId);
    const toggleSongSelection = useAmllSourceStore(state => state.toggleSongSelection);
    const selectAllVisible = useAmllSourceStore(state => state.selectAllVisible);
    const deselectSongs = useAmllSourceStore(state => state.deselectSongs);
    const nextStep = useAmllSourceStore(state => state.nextStep);

    const visibleSongs = useMemo(
        () => filterAmllLibrarySongs(librarySongs, playlists, playlistId, query),
        [librarySongs, playlists, playlistId, query],
    );
    const lyricsById = useMemo(
        () => new Map(visibleSongs.map(song => [song.id, lyricsStateOf(song)])),
        [visibleSongs],
    );
    const selectedSet = useMemo(() => new Set(selectedSongIds), [selectedSongIds]);
    const allSelected = visibleSongs.length > 0 && visibleSongs.every(song => selectedSet.has(song.id));
    const someSelected = !allSelected && visibleSongs.some(song => selectedSet.has(song.id));
    const selectAllRef = useRef<HTMLInputElement>(null);

    useEffect(() => {
        if (selectAllRef.current) selectAllRef.current.indeterminate = someSelected;
    }, [someSelected]);

    // 从「获取与预览」返回时重新挂载，读一遍最新曲库，让写入/侧车后的歌词状态立即反映出来。
    useEffect(() => {
        void loadLibrary();
    }, [loadLibrary]);

    const toggleAllVisible = () => {
        const visibleIds = visibleSongs.map(song => song.id);
        if (allSelected) deselectSongs(visibleIds);
        else selectAllVisible(visibleIds);
    };

    const showLoading = libraryLoading && librarySongs.length === 0;
    let emptyText = '';
    if (!showLoading && !libraryError && visibleSongs.length === 0) {
        if (librarySongs.length === 0) emptyText = t('lyricsWorkspace.amll.emptyLibrary');
        else if (query.trim()) emptyText = t('lyricsWorkspace.amll.emptyFiltered');
        else if (playlistId) emptyText = t('lyricsWorkspace.amll.emptyPlaylist');
        else emptyText = t('lyricsWorkspace.amll.emptyLibrary');
    }

    return (
        <div className="flex min-h-0 flex-1 flex-col gap-2.5" data-amll-select-tab="">
            <div className="flex items-center gap-2">
                <PlaylistPicker
                    playlists={playlists}
                    playlistId={playlistId}
                    totalSongs={librarySongs.length}
                    onChange={setPlaylistId}
                />
                <div className="relative min-w-0 flex-1">
                    <Search
                        size={14}
                        strokeWidth={1.8}
                        className="pointer-events-none absolute left-2.5 top-1/2 -translate-y-1/2 text-[color:var(--st-t3)]"
                    />
                    <input
                        type="text"
                        data-amll-search=""
                        value={query}
                        onChange={event => setQuery(event.target.value)}
                        placeholder={t('lyricsWorkspace.amll.searchPlaceholder')}
                        aria-label={t('lyricsWorkspace.amll.searchPlaceholder')}
                        className="h-9 w-full rounded-lg border border-[color:var(--st-line)] bg-[var(--st-fill1)] pl-8 pr-2.5 text-[12px] text-[color:var(--st-t1)] outline-none placeholder:text-[color:var(--st-t3)] focus:border-[color:var(--st-accent)]"
                    />
                </div>
                <button
                    type="button"
                    data-amll-refresh=""
                    onClick={() => { void loadLibrary(); }}
                    disabled={libraryLoading}
                    title={t('lyricsWorkspace.amll.refreshLyricsStatus')}
                    aria-label={t('lyricsWorkspace.amll.refreshLyricsStatus')}
                    className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg border border-[color:var(--st-line)] bg-[var(--st-fill1)] text-[color:var(--st-t2)] transition-colors hover:bg-[var(--st-fill2)] hover:text-[color:var(--st-t1)] disabled:cursor-wait disabled:opacity-60"
                >
                    <RefreshCw size={14} strokeWidth={1.8} className={libraryLoading ? 'animate-spin' : ''} />
                </button>
            </div>

            <div className="min-h-0 flex-1 overflow-y-auto rounded-xl border border-[color:var(--st-line)] bg-[var(--st-fill)]" data-amll-song-table="">
                {showLoading ? (
                    <div className="flex h-full items-center justify-center p-6 text-[12px] text-[color:var(--st-t3)]">
                        {t('lyricsWorkspace.amll.loading')}
                    </div>
                ) : libraryError ? (
                    <div className="flex h-full items-center justify-center p-6 text-[12px] text-[color:var(--st-t2)]" role="alert">
                        {t('lyricsWorkspace.amll.loadError', { reason: libraryError })}
                    </div>
                ) : visibleSongs.length === 0 ? (
                    <div className="flex h-full items-center justify-center p-6 text-[12px] text-[color:var(--st-t3)]">
                        {emptyText}
                    </div>
                ) : (
                    <table className="w-full table-fixed border-separate border-spacing-0 text-left">
                        <thead className="sticky top-0 z-20">
                            <tr className="text-[11px] text-[color:var(--st-t2)]">
                                <th className="w-10 border-b border-[color:var(--st-line)] bg-[var(--st-menu)] px-3 py-2 font-medium">
                                    <input
                                        ref={selectAllRef}
                                        type="checkbox"
                                        data-amll-select-all=""
                                        className="h-3.5 w-3.5 cursor-pointer align-middle accent-[var(--st-accent)]"
                                        checked={allSelected}
                                        onChange={toggleAllVisible}
                                        aria-label={t('lyricsWorkspace.amll.selectAll')}
                                    />
                                </th>
                                <th className="w-[34%] border-b border-[color:var(--st-line)] bg-[var(--st-menu)] px-1 py-2 font-medium">{t('lyricsWorkspace.amll.colTitle')}</th>
                                <th className="w-[23%] border-b border-[color:var(--st-line)] bg-[var(--st-menu)] px-1 py-2 font-medium">{t('lyricsWorkspace.amll.colArtist')}</th>
                                <th className="border-b border-[color:var(--st-line)] bg-[var(--st-menu)] px-3 py-2 font-medium">{t('lyricsWorkspace.amll.colAlbum')}</th>
                                <th className="w-[126px] border-b border-[color:var(--st-line)] bg-[var(--st-menu)] px-2 py-2 font-medium" title={t('lyricsWorkspace.amll.colLyricsStatus')}>{t('lyricsWorkspace.amll.colLyricsStatus')}</th>
                            </tr>
                        </thead>
                        <tbody>
                            {visibleSongs.map(song => {
                                const checked = selectedSet.has(song.id);
                                const title = song.title || song.fileName || '';
                                const artist = localSongArtistText(song);
                                const album = localSongAlbumText(song);
                                return (
                                    <tr
                                        key={song.id}
                                        data-amll-song-row={song.id}
                                        data-selected={checked ? 'true' : 'false'}
                                        className={`h-9 cursor-pointer text-[12px] transition-colors [&>td]:border-b [&>td]:border-[color:var(--st-line2)] [&:last-child>td]:border-b-0 ${checked ? 'bg-[var(--st-fill2)]' : 'hover:bg-[var(--st-fill1)]'}`}
                                        onClick={event => {
                                            if ((event.target as HTMLElement).closest('input,button')) return;
                                            toggleSongSelection(song.id);
                                        }}
                                    >
                                        <td className="px-3 py-1 align-middle">
                                            <input
                                                type="checkbox"
                                                data-amll-song-check={song.id}
                                                className="h-3.5 w-3.5 cursor-pointer align-middle accent-[var(--st-accent)]"
                                                checked={checked}
                                                onChange={() => toggleSongSelection(song.id)}
                                                aria-label={t('lyricsWorkspace.amll.selectSong', { title })}
                                            />
                                        </td>
                                        <td className="truncate px-1 py-1 text-[color:var(--st-t1)]" title={title}>{title}</td>
                                        <td className="truncate px-1 py-1 text-[color:var(--st-t2)]" title={artist}>{artist}</td>
                                        <td className="truncate px-3 py-1 text-[color:var(--st-t2)]" title={album}>{album}</td>
                                        <td className="px-2 py-1 align-middle">
                                            <span className="flex items-center" data-amll-song-lyrics={song.id}>
                                                <LyricsStateIcons lyrics={lyricsById.get(song.id) ?? { library: false, embedded: false, sidecar: false }} />
                                            </span>
                                        </td>
                                    </tr>
                                );
                            })}
                        </tbody>
                    </table>
                )}
            </div>

            <div className="flex shrink-0 items-center justify-between gap-3">
                <span className="text-[12px] text-[color:var(--st-t2)]" data-amll-selected-count={selectedSongIds.length}>
                    {t('lyricsWorkspace.amll.selectedCount', { count: selectedSongIds.length })}
                </span>
                <Btn
                    tone="primary"
                    testId="amll-next-step"
                    disabled={selectedSongIds.length === 0}
                    onClick={nextStep}
                >
                    {t('lyricsWorkspace.amll.nextStep')}
                </Btn>
            </div>
        </div>
    );
};

export default AmllSelectSongsTab;
