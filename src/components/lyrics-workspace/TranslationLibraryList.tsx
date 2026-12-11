import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { ChevronLeft, ChevronRight, Loader2, RefreshCw, Search } from 'lucide-react';
import {
    MAX_FOREIGN_THRESHOLD,
    MIN_FOREIGN_THRESHOLD,
    clampForeignThreshold,
    lastSkippedInstrumentalCount,
    readForeignThreshold,
    saveForeignThreshold,
    scanLibraryLanguages,
    songsWorthTranslating,
    userLanguageOfLocale,
    type LibraryLanguageEntry,
} from '../../services/lyrics/lyricsLanguage';
import { getLocalPlaylists } from '../../services/localPlaylistService';
import { selectTranslationSong, useLyricsWorkspaceStore } from '../../stores/useLyricsWorkspaceStore';
import type { LocalPlaylist } from '../../types';
import { Bar, Btn, Hint } from './ui';
import { CustomSelect } from '../shared/CustomSelect';

// src/components/lyrics-workspace/TranslationLibraryList.tsx
// 翻译工作台第一步的选歌表：**只列「非当前界面语言的字符占比超过阈值」的歌**。
// 用户语言取自界面语言（不是手选的目标语言），阈值可在本页改、默认 20%，改完点「清点曲库」生效。
//
// 批量翻译整条链已经移除（用户 2026-12-11 第 5 条：大多数译文仍要人逐行核对，批量跑出来的东西
// 只能当草稿，反而要人再扫一遍）：这里只负责挑歌，选一首进第 2 步。
// 表格按 15 行一页、行高 36px，一页正好铺满面板——以前 30px 一行、下面留一大片空。
const PAGE_SIZE = 15;

/**
 * 选歌那一刻这首歌在表里的位置（全局下标）。退回第 1 步时用它决定落在哪一页：
 * 位置没变（还没保存译文，顺序不动）就回到原来那一页；保存过译文之后顺序变了，回第一页才对。
 * 放在模块级而不是 store 里：它只在本次会话内的一次「进第 2 步再退回来」里有效，刷新后从头开始是对的。
 */
let pickedPosition: { songId: string; index: number } | null = null;

/** 可能性：非当前语言字符的占比。0–1，显示成整数百分比。 */
const possibilityPercent = (entry: LibraryLanguageEntry): number => Math.round(entry.foreignShare * 100);

const TranslationLibraryList: React.FC = () => {
    const { t, i18n } = useTranslation();
    const mode = useLyricsWorkspaceStore(state => state.mode);
    const selected = useLyricsWorkspaceStore(state => state.translationSong);
    const userLanguage = userLanguageOfLocale(i18n.language);
    const [thresholdPercent, setThresholdPercent] = useState(() => Math.round(readForeignThreshold() * 100));
    const [entries, setEntries] = useState<LibraryLanguageEntry[] | null>(null);
    const [skippedInstrumental, setSkippedInstrumental] = useState(0);
    const [playlists, setPlaylists] = useState<LocalPlaylist[]>([]);
    const [playlistId, setPlaylistId] = useState('all');
    const [query, setQuery] = useState('');
    const [page, setPage] = useState(0);
    const [scanning, setScanning] = useState(false);
    const [failed, setFailed] = useState(false);
    // 改阈值只改输入框，不立刻重扫（重扫要读整库带正文的表）；点「清点曲库」才用新值。
    const thresholdRef = useRef(thresholdPercent);
    thresholdRef.current = thresholdPercent;

    const scan = useCallback(async (force: boolean) => {
        setScanning(true);
        setFailed(false);
        try {
            const rows = await scanLibraryLanguages({
                target: userLanguage,
                foreignThreshold: thresholdRef.current / 100,
                force,
            });
            setEntries(rows);
            setSkippedInstrumental(lastSkippedInstrumentalCount());
            setPage(0);
        } catch {
            setFailed(true);
        } finally {
            setScanning(false);
        }
    }, [userLanguage]);

    useEffect(() => {
        void getLocalPlaylists().then(setPlaylists).catch(() => setPlaylists([]));
    }, []);

    // 只在翻译模式里扫描：逐字稿不需要这份名单。界面语言变了也要重清点。
    useEffect(() => {
        if (mode !== 'translation') return;
        void scan(false);
    }, [mode, scan]);

    // 批量跑完重扫一遍：状态列里的「已翻译」要跟着变化，否则刚翻完的歌还写着没翻。
    const playlistSongIds = useMemo(() => {
        if (playlistId === 'all') return null;
        const playlist = playlists.find(item => item.id === playlistId);
        return playlist ? new Set(playlist.songIds) : null;
    }, [playlistId, playlists]);

    // 排序：已经有译文的置底（还轮不到它们），剩下的按可能性从高到低——第一行就该是最像外语的。
    const filtered = useMemo(() => {
        if (!entries) return [];
        const needle = query.trim().toLowerCase();
        return entries
            .filter(entry => {
                if (!entry.need.needed) return false;
                if (playlistSongIds && !playlistSongIds.has(entry.songId)) return false;
                if (!needle) return true;
                return entry.title.toLowerCase().includes(needle) || entry.artist.toLowerCase().includes(needle);
            })
            .sort((left, right) => (
                Number(left.hasTranslation) - Number(right.hasTranslation)
                || right.foreignShare - left.foreignShare
            ));
    }, [entries, playlistSongIds, query]);

    const pageCount = Math.max(1, Math.ceil(filtered.length / PAGE_SIZE));
    const currentPage = Math.min(page, pageCount - 1);
    const shown = filtered.slice(currentPage * PAGE_SIZE, currentPage * PAGE_SIZE + PAGE_SIZE);
    const worth = entries ? songsWorthTranslating(entries) : [];

    // 筛选一变就回第一页：留在第 3 页看空表是最常见的「列表没东西」误会。
    // 但「从第 2 步退回来」不该回第一页（用户 2026-12-11 第 2 条）：选歌时记下的那个位置还在原地，
    // 就落回它所在的那一页；位置变了（保存过译文，排序把「已翻译」置底了）说明表已经不一样，回第一页。
    const restoredRef = useRef(false);
    useEffect(() => {
        if (!entries) return;
        if (!restoredRef.current) {
            restoredRef.current = true;
            const picked = pickedPosition;
            if (picked) {
                const index = filtered.findIndex(item => item.songId === picked.songId);
                // 保存过译文的那首已经置底、也不该再按老位置回：位置一样但状态变了，同样回第一页。
                if (index >= 0 && index === picked.index && !filtered[index].hasTranslation) {
                    setPage(Math.floor(index / PAGE_SIZE));
                    return;
                }
            }
        }
        setPage(0);
    }, [entries, filtered]);

    const pick = (entry: LibraryLanguageEntry) => {
        pickedPosition = {
            songId: entry.songId,
            index: filtered.findIndex(item => item.songId === entry.songId),
        };
        selectTranslationSong({ id: entry.songId, title: entry.title, artist: entry.artist });
        useLyricsWorkspaceStore.getState().setSection('source');
    };

    const onThresholdChange = (value: string) => {
        const parsed = Number(value.replace(/[^0-9]/g, ''));
        if (!Number.isFinite(parsed)) return;
        setThresholdPercent(Math.round(clampForeignThreshold(parsed / 100) * 100));
    };

    if (mode !== 'translation') return null;

    return (
        <div className="flex h-full min-h-0 flex-1 flex-col gap-2" data-translation-library-list="">
            <Bar testId="translation-library-bar">
                <div className="flex flex-wrap items-center gap-1.5">
                    <span className="text-[11.5px] text-[var(--st-t3)]" data-translation-library-language="">
                        {t('lyricsTranslation.selectUserLanguage', {
                            language: t(`lyricsTranslation.target${userLanguage === 'id' ? 'Id' : userLanguage === 'other' ? 'Other' : userLanguage.charAt(0).toUpperCase() + userLanguage.slice(1)}`),
                        })}
                    </span>
                    <label className="flex items-center gap-1 text-[11.5px] text-[var(--st-t3)]">
                        {t('lyricsTranslation.selectThreshold')}
                        <input
                            type="number"
                            min={Math.round(MIN_FOREIGN_THRESHOLD * 100)}
                            max={Math.round(MAX_FOREIGN_THRESHOLD * 100)}
                            step={5}
                            value={thresholdPercent}
                            onChange={event => onThresholdChange(event.target.value)}
                            onBlur={() => saveForeignThreshold(thresholdPercent / 100)}
                            data-translation-threshold=""
                            className="h-6 w-[58px] rounded border border-[color:var(--st-line)] bg-transparent px-1 text-right text-[11.5px] text-[var(--st-t1)] outline-none"
                        />
                        <span>%</span>
                    </label>
                    <label className="flex items-center gap-1 text-[11.5px] text-[var(--st-t3)]">
                        <Search className="h-3.5 w-3.5" />
                        <input
                            type="search"
                            value={query}
                            onChange={event => setQuery(event.target.value)}
                            placeholder={t('lyricsTranslation.selectSearchPlaceholder')}
                            data-translation-search=""
                            className="h-6 w-[150px] rounded border border-[color:var(--st-line)] bg-transparent px-1.5 text-[11.5px] text-[var(--st-t1)] outline-none placeholder:text-[var(--st-t3)]"
                        />
                    </label>
                    <label className="flex items-center gap-1 text-[11.5px] text-[var(--st-t3)]">
                        {t('lyricsTranslation.selectPlaylist')}
                        <CustomSelect
                            value={playlistId}
                            onChange={setPlaylistId}
                            options={[
                                { value: 'all', label: t('lyricsTranslation.selectPlaylistAll') },
                                ...playlists.map(item => ({ value: item.id, label: item.name })),
                            ]}
                            compact
                            ariaLabel={t('lyricsTranslation.selectPlaylist')}
                        />
                    </label>
                    <Btn tone="plain" onClick={() => void scan(true)} disabled={scanning} testId="translation-library-refresh">
                        {scanning ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <RefreshCw className="h-3.5 w-3.5" />}
                        {scanning ? t('lyricsTranslation.scanLibraryScanning') : t('lyricsTranslation.scanLibrary')}
                    </Btn>
                    {failed ? <Hint>{t('lyricsTranslation.scanLibraryFailed')}</Hint> : null}
                </div>
            </Bar>
            {skippedInstrumental > 0 ? (
                <Hint>
                    <span data-translation-instrumental-skipped="">{t('lyricsTranslation.selectInstrumentalSkipped', { count: skippedInstrumental })}</span>
                </Hint>
            ) : null}

            {filtered.length > 0 ? (
                <div className="flex min-h-0 flex-1 flex-col gap-1" data-translation-library="">
                    {/* 表格撑满剩余高度：`table h-full` 会把多出来的高度摊给各行，
                        一页 15 行正好铺满面板底部，不再留一片空。 */}
                    <div className="min-h-0 flex-1 overflow-y-auto" data-translation-library-scroll="">
                        <table className="min-h-full w-full table-fixed border-collapse" data-translation-library-rows="">
                            <thead>
                                <tr className="h-10 border-b border-[color:var(--st-line)] bg-[var(--st-fill)] text-[12.5px] text-[var(--st-t2)]">
                                    <th className="w-[46%] px-2 text-left font-medium">{t('lyricsTranslation.selectColumnTitle')}</th>
                                    <th className="w-[26%] px-2 text-left font-medium">{t('lyricsTranslation.selectColumnArtist')}</th>
                                    <th className="w-[15%] px-2 text-right font-medium">{t('lyricsTranslation.selectColumnPossibility')}</th>
                                    <th className="px-2 text-right font-medium">{t('lyricsTranslation.selectColumnStatus')}</th>
                                </tr>
                            </thead>
                            <tbody>
                                {shown.map(entry => {
                                    const active = selected?.id === entry.songId;
                                    const percent = possibilityPercent(entry);
                                    return (
                                        <tr
                                            key={entry.songId}
                                            onClick={() => pick(entry)}
                                            data-translation-library-item={entry.songId}
                                            className={`h-9 cursor-pointer border-b border-[color:var(--st-line)] text-[13px] last:border-b-0 hover:bg-[var(--st-fill)] ${
                                                active ? 'bg-[var(--st-fill2)]' : ''
                                            }`}
                                        >
                                            <td className="min-w-0 px-2">
                                                <button
                                                    type="button"
                                                    onClick={event => {
                                                        event.stopPropagation();
                                                        pick(entry);
                                                    }}
                                                    data-translation-library-row={entry.songId}
                                                    data-selected={active ? '' : undefined}
                                                    className="block w-full truncate text-left text-[var(--st-t1)]"
                                                    title={entry.title}
                                                >
                                                    {entry.title}
                                                </button>
                                            </td>
                                            <td className="truncate px-2 text-[var(--st-t3)]" title={entry.artist}>{entry.artist}</td>
                                            <td
                                                className="px-2 text-right tabular-nums text-[var(--st-t1)]"
                                                data-translation-foreign-share=""
                                                data-translation-possibility={percent}
                                            >
                                                {percent}%
                                            </td>
                                            <td className="px-2 text-right">
                                                {entry.hasTranslation ? (
                                                    <span className="rounded bg-[var(--st-fill2)] px-1 py-0.5 text-[11px] text-[var(--st-t3)]">
                                                        {t('lyricsTranslation.selectBadgeTranslated')}
                                                    </span>
                                                ) : null}
                                            </td>
                                        </tr>
                                    );
                                })}
                            </tbody>
                        </table>
                    </div>
                    <div className="flex shrink-0 items-center justify-between gap-2 border-t border-[color:var(--st-line)] pt-1" data-translation-library-footer="">
                        <span className="text-[11.5px] text-[var(--st-t3)]" data-translation-library-page="">
                            {t('lyricsTranslation.selectPage', { page: currentPage + 1, pages: pageCount })}
                        </span>
                        <div className="flex items-center gap-1">
                            <Btn
                                tone="plain"
                                onClick={() => setPage(value => Math.max(0, value - 1))}
                                disabled={currentPage === 0}
                                testId="translation-library-prev"
                            >
                                <ChevronLeft className="h-3.5 w-3.5" />
                                {t('lyricsTranslation.selectPagePrev')}
                            </Btn>
                            <Btn
                                tone="plain"
                                onClick={() => setPage(value => Math.min(pageCount - 1, value + 1))}
                                disabled={currentPage >= pageCount - 1}
                                testId="translation-library-next"
                            >
                                {t('lyricsTranslation.selectPageNext')}
                                <ChevronRight className="h-3.5 w-3.5" />
                            </Btn>
                        </div>
                    </div>
                </div>
            ) : entries ? (
                <Hint>
                    {worth.length === 0
                        ? t('lyricsTranslation.scanLibraryEmpty', { threshold: thresholdPercent, total: entries.length })
                        : t('lyricsTranslation.selectFilteredEmpty')}
                </Hint>
            ) : null}
        </div>
    );
};

export default TranslationLibraryList;
