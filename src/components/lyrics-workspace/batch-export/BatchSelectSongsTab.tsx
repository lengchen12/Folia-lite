import React, { useMemo } from 'react';
import { useTranslation } from 'react-i18next';
import { Search } from 'lucide-react';
import {
    BATCH_EXPORT_SCOPES,
    filterBatchExportSongs,
    type BatchExportScope,
} from '../../../services/lyricExport/batchExportFilters';
import { lyricsStateOf } from '../../../services/metadata/metadataWorkspace';
import { localSongAlbumText, localSongArtistText } from '../../../stores/useAmllSourceStore';
import { useBatchExportStore } from '../../../stores/useBatchExportStore';
import { CustomSelect } from '../../shared/CustomSelect';
import type { CustomSelectOption } from '../../shared/CustomSelectMenu';
import { LyricsStateIcons } from '../../metadata-workspace/LyricsStateIcons';
import { Btn } from '../ui';

// src/components/lyrics-workspace/batch-export/BatchSelectSongsTab.tsx
// 批量导出选歌页：歌单 / 范围 / 搜索叠加筛选，勾选集合跨筛选保留。

const scopeLabelKey: Record<BatchExportScope, string> = {
    all: 'lyricsWorkspace.batchExport.scopeAll',
    libraryLyrics: 'lyricsWorkspace.batchExport.scopeLibraryLyrics',
    favoriteTop50: 'lyricsWorkspace.batchExport.scopeFavoriteTop50',
    recentTop50: 'lyricsWorkspace.batchExport.scopeRecentTop50',
};

const BatchSelectSongsTab: React.FC = () => {
    const { t } = useTranslation();
    const librarySongs = useBatchExportStore(state => state.librarySongs);
    const playlists = useBatchExportStore(state => state.playlists);
    const ratings = useBatchExportStore(state => state.ratings);
    const recentEvents = useBatchExportStore(state => state.recentEvents);
    const libraryLoading = useBatchExportStore(state => state.libraryLoading);
    const libraryError = useBatchExportStore(state => state.libraryError);
    const query = useBatchExportStore(state => state.query);
    const playlistId = useBatchExportStore(state => state.playlistId);
    const scope = useBatchExportStore(state => state.scope);
    const selectedIds = useBatchExportStore(state => state.selectedIds);
    const running = useBatchExportStore(state => state.running);
    const phase = useBatchExportStore(state => state.phase);
    const setQuery = useBatchExportStore(state => state.setQuery);
    const setPlaylistId = useBatchExportStore(state => state.setPlaylistId);
    const setScope = useBatchExportStore(state => state.setScope);
    const setTab = useBatchExportStore(state => state.setTab);
    const toggleSong = useBatchExportStore(state => state.toggleSong);
    const selectVisible = useBatchExportStore(state => state.selectVisible);
    const clearSelection = useBatchExportStore(state => state.clearSelection);

    const locked = running || phase === 'awaiting-confirm';

    const visibleSongs = useMemo(() => filterBatchExportSongs({
        songs: librarySongs,
        playlists,
        ratings,
        recentEvents,
        query,
        playlistId,
        scope,
        now: Date.now(),
    }), [librarySongs, playlists, ratings, recentEvents, query, playlistId, scope]);

    const lyricsById = useMemo(
        () => new Map(visibleSongs.map(song => [song.id, lyricsStateOf(song)])),
        [visibleSongs],
    );
    const playlistOptions = useMemo<CustomSelectOption[]>(() => [
        {
            value: '',
            label: t('lyricsWorkspace.batchExport.playlistAll', { count: librarySongs.length }),
        },
        ...playlists.map(playlist => ({
            value: playlist.id,
            label: t('lyricsWorkspace.batchExport.playlistOption', { name: playlist.name, count: playlist.songIds.length }),
        })),
    ], [librarySongs.length, playlists, t]);
    const scopeOptions = useMemo<CustomSelectOption[]>(
        () => BATCH_EXPORT_SCOPES.map(item => ({ value: item, label: t(scopeLabelKey[item]) })),
        [t],
    );
    const selectedSet = useMemo(() => new Set(selectedIds), [selectedIds]);
    const allSelected = visibleSongs.length > 0 && visibleSongs.every(song => selectedSet.has(song.id));
    const someSelected = !allSelected && visibleSongs.some(song => selectedSet.has(song.id));

    const toggleAllVisible = () => {
        const visibleIds = visibleSongs.map(song => song.id);
        selectVisible(visibleIds, !allSelected);
    };

    const showLoading = libraryLoading && librarySongs.length === 0;
    let emptyText = '';
    if (!showLoading && !libraryError && visibleSongs.length === 0) {
        if (librarySongs.length === 0) emptyText = t('lyricsWorkspace.batchExport.emptyLibrary');
        else if (query.trim()) emptyText = t('lyricsWorkspace.batchExport.emptyFiltered');
        else if (playlistId) emptyText = t('lyricsWorkspace.batchExport.emptyPlaylist');
        else emptyText = t('lyricsWorkspace.batchExport.emptyScope');
    }

    return (
        <div className="flex min-h-0 flex-1 flex-col gap-2.5" data-batch-select-tab="">
            <div className="flex flex-wrap items-center gap-2">
                <div className="w-[220px]">
                    <CustomSelect
                        ariaLabel={t('lyricsWorkspace.batchExport.playlistLabel')}
                        value={playlistId ?? ''}
                        onChange={value => setPlaylistId(value || null)}
                        options={playlistOptions}
                        disabled={locked}
                        triggerClassName="h-9 rounded-lg border border-[color:var(--st-line)] bg-[var(--st-fill1)] px-2.5 text-[12px] text-[color:var(--st-t1)] outline-none focus:border-[color:var(--st-accent)] disabled:opacity-45"
                    />
                </div>
                <div className="w-[180px]">
                    <CustomSelect
                        ariaLabel={t('lyricsWorkspace.batchExport.scopeLabel')}
                        value={scope}
                        onChange={value => setScope(value as BatchExportScope)}
                        options={scopeOptions}
                        disabled={locked}
                        triggerClassName="h-9 rounded-lg border border-[color:var(--st-line)] bg-[var(--st-fill1)] px-2.5 text-[12px] text-[color:var(--st-t1)] outline-none focus:border-[color:var(--st-accent)] disabled:opacity-45"
                    />
                </div>
                <div className="relative min-w-[180px] flex-1">
                    <Search
                        size={14}
                        strokeWidth={1.8}
                        className="pointer-events-none absolute left-2.5 top-1/2 -translate-y-1/2 text-[color:var(--st-t3)]"
                    />
                    <input
                        type="text"
                        data-batch-search=""
                        value={query}
                        disabled={locked}
                        onChange={event => setQuery(event.target.value)}
                        placeholder={t('lyricsWorkspace.batchExport.searchPlaceholder')}
                        aria-label={t('lyricsWorkspace.batchExport.searchPlaceholder')}
                        className="h-9 w-full rounded-lg border border-[color:var(--st-line)] bg-[var(--st-fill1)] pl-8 pr-2.5 text-[12px] text-[color:var(--st-t1)] outline-none placeholder:text-[color:var(--st-t3)] focus:border-[color:var(--st-accent)] disabled:opacity-55"
                    />
                </div>
            </div>

            <div className="min-h-0 flex-1 overflow-y-auto rounded-xl border border-[color:var(--st-line)] bg-[var(--st-fill)]" data-batch-song-table="">
                {showLoading ? (
                    <div className="flex h-full items-center justify-center p-6 text-[12px] text-[color:var(--st-t3)]">
                        {t('lyricsWorkspace.batchExport.loading')}
                    </div>
                ) : libraryError ? (
                    <div className="flex h-full items-center justify-center p-6 text-[12px] text-[color:var(--st-t2)]" role="alert">
                        {t('lyricsWorkspace.batchExport.loadError', { reason: libraryError })}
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
                                        ref={element => {
                                            if (element) element.indeterminate = someSelected;
                                        }}
                                        type="checkbox"
                                        data-batch-select-all=""
                                        className="h-3.5 w-3.5 cursor-pointer align-middle accent-[var(--st-accent)] disabled:opacity-45"
                                        checked={allSelected}
                                        disabled={locked}
                                        onChange={toggleAllVisible}
                                        aria-label={t('lyricsWorkspace.batchExport.selectAll')}
                                    />
                                </th>
                                <th className="w-[34%] border-b border-[color:var(--st-line)] bg-[var(--st-menu)] px-1 py-2 font-medium">{t('lyricsWorkspace.batchExport.colTitle')}</th>
                                <th className="w-[22%] border-b border-[color:var(--st-line)] bg-[var(--st-menu)] px-1 py-2 font-medium">{t('lyricsWorkspace.batchExport.colArtist')}</th>
                                <th className="border-b border-[color:var(--st-line)] bg-[var(--st-menu)] px-3 py-2 font-medium">{t('lyricsWorkspace.batchExport.colAlbum')}</th>
                                <th className="w-[126px] border-b border-[color:var(--st-line)] bg-[var(--st-menu)] px-2 py-2 font-medium" title={t('lyricsWorkspace.batchExport.colLyricsStatus')}>{t('lyricsWorkspace.batchExport.colLyricsStatus')}</th>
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
                                        data-batch-song-row={song.id}
                                        data-selected={checked ? 'true' : 'false'}
                                        className={`h-9 cursor-pointer text-[12px] transition-colors [&>td]:border-b [&>td]:border-[color:var(--st-line2)] [&:last-child>td]:border-b-0 ${checked ? 'bg-[var(--st-fill2)]' : 'hover:bg-[var(--st-fill1)]'}`}
                                        onClick={event => {
                                            if (locked) return;
                                            if ((event.target as HTMLElement).closest('input,button,select')) return;
                                            toggleSong(song.id);
                                        }}
                                    >
                                        <td className="px-3 py-1 align-middle">
                                            <input
                                                type="checkbox"
                                                data-batch-song-check={song.id}
                                                className="h-3.5 w-3.5 cursor-pointer align-middle accent-[var(--st-accent)] disabled:opacity-45"
                                                checked={checked}
                                                disabled={locked}
                                                onChange={() => toggleSong(song.id)}
                                                aria-label={t('lyricsWorkspace.batchExport.selectSong', { title })}
                                            />
                                        </td>
                                        <td className="truncate px-1 py-1 text-[color:var(--st-t1)]" title={title}>{title}</td>
                                        <td className="truncate px-1 py-1 text-[color:var(--st-t2)]" title={artist}>{artist}</td>
                                        <td className="truncate px-3 py-1 text-[color:var(--st-t2)]" title={album}>{album}</td>
                                        <td className="px-2 py-1 align-middle">
                                            <span className="flex items-center" data-batch-song-lyrics={song.id}>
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

            <div className="flex shrink-0 flex-wrap items-center justify-between gap-3">
                <span className="text-[12px] text-[color:var(--st-t2)]" data-batch-selected-count={selectedIds.length}>
                    {t('lyricsWorkspace.batchExport.selectedCount', { count: selectedIds.length })}
                </span>
                <div className="flex items-center gap-1.5">
                    <Btn
                        testId="batch-select-visible"
                        disabled={locked || visibleSongs.length === 0 || allSelected}
                        onClick={toggleAllVisible}
                    >
                        {t('lyricsWorkspace.batchExport.selectVisible')}
                    </Btn>
                    <Btn
                        testId="batch-clear-selection"
                        disabled={locked || selectedIds.length === 0}
                        onClick={clearSelection}
                    >
                        {t('lyricsWorkspace.batchExport.clearSelection')}
                    </Btn>
                    <Btn
                        tone="primary"
                        testId="batch-next-export"
                        disabled={locked || selectedIds.length === 0}
                        onClick={() => setTab('export')}
                    >
                        {t('lyricsWorkspace.batchExport.nextStep')}
                    </Btn>
                </div>
            </div>
        </div>
    );
};

export default BatchSelectSongsTab;
