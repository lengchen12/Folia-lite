import React, { useEffect, useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { ChevronLeft, ChevronRight, Gauge, Image as ImageIcon, Layers, ListMusic } from 'lucide-react';
import type { LocalPlaylist } from '../../types';
import {
    METADATA_PAGE_SIZE,
    METADATA_SORTS,
    clampMetadataPage,
    metadataFilterOptions,
    metadataPageCount,
    metadataPageRows,
    matchMetadataRows,
    selectMetadataRows,
    type MetadataRow,
    type MetadataSortId,
} from '../../services/metadata/metadataWorkspace';
import {
    analyzeMissingKeyBpm,
    readKeyBpmCache,
    type KeyBpmCache,
} from '../../services/analysis/keyBpmAnalysis';
import { Bar, Btn, Hint, SearchInput, Select } from './ui';
import QualityBadge from '../shared/QualityBadge';
import { LyricsStateIcons } from './LyricsStateIcons';
import { useSettingsKitTheme } from '../modal/settings/kit/kitTheme';

// src/components/metadata-workspace/OverviewSection.tsx
// 总览：曲库里每一行「标签里有什么」。列表是按行读的，所以一列一列摆清楚：
// 封面 / 标题 / 音质 / 歌手 / 专辑 / 年份 / 备注 / 歌词三态 / 已固化的产物 / 问题数。
//
// 一行一列都用同一份 CSS grid 模板（见 ROW_GRID）：表头和数据行各自渲染，但列宽必须完全一致，
// 所以两边都套这一个字符串，别再手工用 flex 比例对齐——1500 行的曲库一次全画会卡，这里按
// METADATA_PAGE_SIZE 分页，表头钉在列表上方、分页器钉在列表下方。
//
// 筛选条件三个（歌单、歌手、年份）之间是 AND，任一为空就是不限——和「我只要这张歌单里、
// 这位歌手、这个年份的歌」这句话的结构一致。排序默认「问题多先出来」，因为工作台的用处
// 不是欣赏，是找该修的。
type OverviewSectionProps = {
    rows: MetadataRow[];
    playlists: LocalPlaylist[];
    loading: boolean;
};

// 列宽顺序：封面 32 / 标题 / 音质 56 / 专辑 / 备注 / BPM+调性 76 / 歌词三态 90（3×30）/ 产物 64（40+24）/ 问题 86。
// 用 minmax(0, Nfr) 而不是固定宽度：窗口变窄时文字列一起缩，不会把面板撑出横向滚动条。
export const ROW_GRID = 'grid grid-cols-[32px_minmax(0,1.9fr)_56px_minmax(0,1.6fr)_minmax(0,1.6fr)_76px_90px_64px_86px] items-center gap-3 px-2';

const ArtifactIcon: React.FC<{ on: boolean; title: string; kind: string; width: number; children: React.ReactNode }> = ({
    on,
    title,
    kind,
    width,
    children,
}) => (
    <span
        data-artifact-kind={kind}
        data-on={on ? 'true' : 'false'}
        title={title}
        className={`flex justify-center ${on ? 'text-[color:var(--st-t2)]' : 'text-[color:var(--st-line)]'}`}
        style={{ width }}
    >
        {children}
    </span>
);

const OverviewSection: React.FC<OverviewSectionProps> = ({ rows, playlists, loading }) => {
    const { t } = useTranslation();
    const { isDaylight } = useSettingsKitTheme();
    const [playlistId, setPlaylistId] = useState('');
    const [artist, setArtist] = useState('');
    const [year, setYear] = useState('');
    const [sort, setSort] = useState<MetadataSortId>('issues');
    const [query, setQuery] = useState('');
    const [page, setPage] = useState(1);
    // BPM/调性是「按需分析」的旁路数据：缓存里没有就显示空格，不自动跑（全库解码代价太大）。
    const [keyBpm, setKeyBpm] = useState<KeyBpmCache>({});
    const [keyBpmRunning, setKeyBpmRunning] = useState<{ done: number; total: number } | null>(null);
    const [keyBpmSummary, setKeyBpmSummary] = useState<{
        processed: number;
        succeeded: number;
        noResult: number;
        failed: number;
        failedTitles: string[];
        allTitles: string[];
    } | null>(null);

    useEffect(() => { setKeyBpm(readKeyBpmCache()); }, [rows]);

    const options = useMemo(() => metadataFilterOptions(rows, playlists), [rows, playlists]);
    const visible = useMemo(() => selectMetadataRows(rows, {
        playlistId: playlistId || null,
        artist: artist || null,
        year: year === '' ? null : Number(year),
    }, sort, playlists), [rows, playlists, playlistId, artist, year, sort]);

    // 搜索只收窄结果，不改变筛选和排序：先筛后搜，和搜索页「先范围后关键词」同一顺序。
    const searched = useMemo(() => matchMetadataRows(visible, query), [visible, query]);

    const pageCount = metadataPageCount(searched.length);
    const safePage = clampMetadataPage(page, searched.length);
    const pageRows = useMemo(() => metadataPageRows(searched, safePage), [searched, safePage]);

    // 换筛选/排序/搜索就回第一页：否则会停在一个新结果集里不存在的页码上。
    useEffect(() => { setPage(1); }, [playlistId, artist, year, sort, query]);
    // 曲库刷新/筛选后行数变少时，把页码夹回有效范围。
    useEffect(() => { setPage(current => clampMetadataPage(current, searched.length)); }, [searched.length]);

    const filtering = playlistId !== '' || artist !== '' || year !== '' || query.trim() !== '';

    // 只补算缓存里没有的前 20 首：不做自动全库扫描（一首歌要整轨解码，1500 首要跑很久）。
    const analyzeKeyBpmBatch = async (): Promise<void> => {
        if (keyBpmRunning) return;
        setKeyBpmRunning({ done: 0, total: 0 });
        setKeyBpmSummary(null);
        try {
            const attempts = await analyzeMissingKeyBpm(20, (done, total) => {
                setKeyBpmRunning({ done, total });
                // Show each processed row as soon as its record is written; waiting until all 20
                // finish made it look like nothing happened.
                setKeyBpm(readKeyBpmCache());
            });
            const failedAttempts = attempts.filter(attempt => !attempt.record);
            const noResult = attempts.filter(attempt => (
                attempt.record !== null && attempt.record.bpm === null && attempt.record.key === null
            )).length;
            setKeyBpmSummary({
                processed: attempts.length,
                succeeded: attempts.length - failedAttempts.length - noResult,
                noResult,
                failed: failedAttempts.length,
                failedTitles: failedAttempts.slice(0, 5).map(attempt => attempt.song.title || attempt.song.fileName),
                allTitles: attempts.map(attempt => attempt.song.title || attempt.song.fileName),
            });
        } finally {
            setKeyBpm(readKeyBpmCache());
            setKeyBpmRunning(null);
        }
    };

    const recordOf = (songId: string) => keyBpm[`local:${songId}`];
    // 置信度低只影响「要不要信」，不影响显示：BPM 给一位小数，调性给 Camelot（DJ 看得懂的颜色记法）。
    const bpmText = (songId: string): string => {
        const record = recordOf(songId);
        if (!record || record.bpm === null) return '—';
        return record.bpm.toFixed(1);
    };
    const keyText = (songId: string): string => {
        const record = recordOf(songId);
        if (!record || record.camelot === null) return '';
        return record.camelot;
    };
    const keyTitle = (songId: string): string => {
        const record = recordOf(songId);
        if (!record || record.key === null) return t('metadataWorkspace.keyBpmHint');
        const confidence = record.keyConfidence ?? 0;
        return `${record.key} · ${t('metadataWorkspace.keyBpmConfidence', { value: (confidence * 100).toFixed(0) })}`;
    };

    return (
        <div className="flex min-h-0 flex-1 flex-col gap-2">
            <Bar testId="overview-bar">
                <div className="flex flex-wrap items-center gap-2">
                    <Select
                        testId="filter-playlist"
                        label={t('metadataWorkspace.filterPlaylist')}
                        value={playlistId}
                        onChange={setPlaylistId}
                        options={[
                            { value: '', label: t('metadataWorkspace.filterAll') },
                            ...options.playlists.map(entry => ({ value: entry.id, label: `${entry.name} (${entry.count})` })),
                        ]}
                    />
                    <Select
                        testId="filter-artist"
                        label={t('metadataWorkspace.filterArtist')}
                        value={artist}
                        onChange={setArtist}
                        options={[
                            { value: '', label: t('metadataWorkspace.filterAll') },
                            ...options.artists.map(entry => ({ value: entry.name, label: `${entry.name} (${entry.count})` })),
                        ]}
                    />
                    <Select
                        testId="filter-year"
                        label={t('metadataWorkspace.filterYear')}
                        value={year}
                        onChange={setYear}
                        options={[
                            { value: '', label: t('metadataWorkspace.filterAll') },
                            ...options.years.map(entry => ({
                                value: String(entry.year),
                                label: entry.year === 0 ? t('metadataWorkspace.filterYearUnknown') : `${entry.year} (${entry.count})`,
                            })),
                        ]}
                    />
                    <Select
                        testId="sort"
                        label={t('metadataWorkspace.sortLabel')}
                        value={sort}
                        onChange={value => setSort(value as MetadataSortId)}
                        options={METADATA_SORTS.map(id => ({ value: id, label: t(`metadataWorkspace.sort-${id}`) }))}
                    />
                    {filtering ? (
                        <Btn testId="filter-clear" onClick={() => { setPlaylistId(''); setArtist(''); setYear(''); setQuery(''); }}>
                            {t('metadataWorkspace.filterClear')}
                        </Btn>
                    ) : null}
                    <div className="ml-auto flex min-w-[200px] max-w-[300px] flex-1 items-center">
                        <SearchInput
                            testId="search"
                            value={query}
                            onChange={setQuery}
                            placeholder={t('metadataWorkspace.searchPlaceholder')}
                        />
                    </div>
                    <Btn
                        testId="analyze-key-bpm"
                        onClick={() => { void analyzeKeyBpmBatch(); }}
                        disabled={keyBpmRunning !== null}
                        title={t('metadataWorkspace.keyBpmHint')}
                    >
                        <Gauge size={13} />
                        {keyBpmRunning
                            ? t('metadataWorkspace.keyBpmProgress', { done: keyBpmRunning.done, total: keyBpmRunning.total })
                            : t('metadataWorkspace.analyzeKeyBpm')}
                    </Btn>
                    <span className="shrink-0 text-[11.5px] text-[color:var(--st-t3)]">
                        {t('metadataWorkspace.countShown', { shown: searched.length, total: rows.length })}
                    </span>
                </div>
            </Bar>
            {keyBpmSummary ? (
                <div
                    data-key-bpm-summary=""
                    className="px-2 text-[11px] leading-4 text-[color:var(--st-t3)]"
                    title={keyBpmSummary.allTitles.join(' · ')}
                >
                    {keyBpmSummary.processed === 0
                        ? t('metadataWorkspace.keyBpmAllDone')
                        : [
                            t('metadataWorkspace.keyBpmSummary', {
                                processed: keyBpmSummary.processed,
                                succeeded: keyBpmSummary.succeeded,
                                noResult: keyBpmSummary.noResult,
                                failed: keyBpmSummary.failed,
                            }),
                            keyBpmSummary.failedTitles.length > 0
                                ? t('metadataWorkspace.keyBpmFailed', { titles: keyBpmSummary.failedTitles.join(' · ') })
                                : '',
                        ].filter(Boolean).join(' · ')}
                </div>
            ) : null}

            {/* 表头：和数据行共用 ROW_GRID，所以列一定对齐。icon 列在这里用缩写写清含义。 */}
            <div
                data-metadata-header=""
                className={`${ROW_GRID} shrink-0 rounded-lg bg-[var(--st-fill)] py-1.5 text-[11px] leading-4 text-[color:var(--st-t3)] shadow-[inset_0_0_0_1px_var(--st-line)]`}
            >
                <span />
                <span className="truncate">{t('metadataWorkspace.headerTitle')}</span>
                <span className="truncate text-center">{t('metadataWorkspace.columnQuality')}</span>
                <span className="truncate">{t('metadataWorkspace.headerAlbum')}</span>
                <span className="truncate">{t('metadataWorkspace.headerComment')}</span>
                <span className="truncate" title={t('metadataWorkspace.keyBpmHint')}>{t('metadataWorkspace.headerKeyBpm')}</span>
                <span className="flex items-center" data-metadata-legend="lyrics">
                    <span className="w-[30px] whitespace-nowrap text-center text-[9px] leading-3" title={t('metadataWorkspace.lyricsLibrary')}>
                        {t('metadataWorkspace.headerLyricsLibrary')}
                    </span>
                    <span className="w-[30px] whitespace-nowrap text-center text-[9px] leading-3" title={t('metadataWorkspace.lyricsEmbedded')}>
                        {t('metadataWorkspace.headerLyricsEmbedded')}
                    </span>
                    <span className="w-[30px] whitespace-nowrap text-center text-[9px] leading-3" title={t('metadataWorkspace.lyricsSidecar')}>
                        {t('metadataWorkspace.headerLyricsSidecar')}
                    </span>
                </span>
                <span className="flex items-center" data-metadata-legend="artifacts">
                    <span className="w-[40px] whitespace-nowrap text-center text-[9px] leading-3" title={t('metadataWorkspace.artifactCover')}>
                        {t('metadataWorkspace.headerArtifactCover')}
                    </span>
                    <span className="w-[24px] whitespace-nowrap text-center text-[9px] leading-3" title={t('metadataWorkspace.artifactStems')}>
                        {t('metadataWorkspace.headerArtifactStems')}
                    </span>
                </span>
                <span className="text-right">{t('metadataWorkspace.headerIssues')}</span>
            </div>

            <div className="flex min-h-0 flex-1 flex-col pr-1" data-metadata-rows={searched.length}>
                {searched.length === 0 ? (
                    <div className="flex h-full items-center justify-center">
                        <Hint>
                            {loading
                                ? t('metadataWorkspace.loading')
                                : query.trim()
                                    ? t('metadataWorkspace.searchNoMatch', { query: query.trim() })
                                    : t('metadataWorkspace.empty')}
                        </Hint>
                    </div>
                ) : (
                    <div className="flex min-h-0 flex-1 flex-col gap-1">
                        {pageRows.map(row => (
                            <div
                                key={row.songId}
                                data-metadata-row={row.songId}
                                data-issues={row.issues.length}
                                className={`${ROW_GRID} min-h-[38px] flex-1 rounded-lg hover:bg-[var(--st-fill1)]`}
                            >
                                <span className="flex h-8 w-8 items-center justify-center overflow-hidden rounded-md bg-[var(--st-fill2)]">
                                    {row.coverUrl ? (
                                        <img
                                            src={row.coverUrl}
                                            alt=""
                                            className="h-full w-full object-cover"
                                            loading="lazy"
                                            decoding="async"
                                        />
                                    ) : (
                                        <ImageIcon size={14} className="text-[color:var(--st-t3)]" />
                                    )}
                                </span>
                                <span className="flex min-w-0 flex-col">
                                    <span className="truncate text-[12px] leading-4 text-[color:var(--st-t1)]" title={row.title}>
                                        {row.title}
                                    </span>
                                    <span className="truncate text-[10.5px] leading-4 text-[color:var(--st-t3)]" title={row.artistDisplay}>
                                        {row.artistDisplay || t('metadataWorkspace.noArtist')}
                                    </span>
                                </span>
                                <span className="flex min-w-0 items-center justify-center" data-metadata-quality={row.qualityTier}>
                                    <QualityBadge tier={row.qualityTier} spec={row.qualitySpec} isDaylight={isDaylight} />
                                </span>
                                <span className="flex min-w-0 flex-col">
                                    <span className="truncate text-[11px] leading-4 text-[color:var(--st-t2)]" title={row.album ?? ''}>
                                        {row.album ?? '—'}
                                    </span>
                                    <span className="text-[10.5px] leading-4 text-[color:var(--st-t3)]">
                                        {row.year ?? t('metadataWorkspace.noYear')}
                                    </span>
                                </span>
                                <span className="min-w-0" data-metadata-comment={row.songId}>
                                    {/* 备注允许多行：长备注不截断、不撑宽，行高自己长。 */}
                                    <span className="block whitespace-pre-wrap break-words text-[11px] leading-[15px] text-[color:var(--st-t3)]">
                                        {row.comment ?? '—'}
                                    </span>
                                </span>
                                <span className="flex min-w-0 flex-col" data-metadata-key-bpm={row.songId} title={keyTitle(row.songId)}>
                                    <span className="truncate text-[11px] leading-4 tabular-nums text-[color:var(--st-t2)]">
                                        {bpmText(row.songId)}
                                    </span>
                                    <span className="truncate text-[10.5px] leading-4 tabular-nums text-[color:var(--st-t3)]">
                                        {keyText(row.songId)}
                                    </span>
                                </span>
                                <span className="flex items-center" data-metadata-lyrics={row.songId}>
                                    <LyricsStateIcons lyrics={row.lyrics} />
                                </span>
                                <span className="flex items-center" data-metadata-artifacts={row.songId}>
                                    <ArtifactIcon kind="cover" on={row.artifacts.cover} width={40} title={t('metadataWorkspace.artifactCover')}>
                                        <ImageIcon size={13} />
                                    </ArtifactIcon>
                                    <ArtifactIcon kind="stems" on={row.artifacts.stems} width={24} title={t('metadataWorkspace.artifactStems')}>
                                        <Layers size={13} />
                                    </ArtifactIcon>
                                </span>
                                <span className="flex justify-end gap-1" data-metadata-issue-badges={row.songId}>
                                    {row.issues.length > 0 ? (
                                        <span className="rounded-full bg-[var(--st-fill2)] px-1.5 py-[1px] text-[10.5px] leading-4 text-[color:var(--st-warn)]">
                                            {t('metadataWorkspace.issueBadge', { n: row.issues.length })}
                                        </span>
                                    ) : (
                                        <ListMusic size={13} className="text-[color:var(--st-ok)]" />
                                    )}
                                </span>
                            </div>
                        ))}
                    </div>
                )}
            </div>

            <div className="flex shrink-0 items-center gap-2" data-metadata-pager="">
                <Btn
                    testId="page-prev"
                    onClick={() => setPage(current => clampMetadataPage(current - 1, visible.length))}
                    disabled={safePage <= 1}
                >
                    <ChevronLeft size={13} />
                    {t('metadataWorkspace.pagePrev')}
                </Btn>
                <span className="tabular-nums text-[11.5px] text-[color:var(--st-t3)]" data-metadata-page-indicator="">
                    {t('metadataWorkspace.pageIndicator', { page: safePage, total: pageCount })}
                </span>
                <Btn
                    testId="page-next"
                    onClick={() => setPage(current => clampMetadataPage(current + 1, visible.length))}
                    disabled={safePage >= pageCount}
                >
                    {t('metadataWorkspace.pageNext')}
                    <ChevronRight size={13} />
                </Btn>
                <span className="ml-auto text-[11px] text-[color:var(--st-t3)]">
                    {t('metadataWorkspace.pageSize', { n: METADATA_PAGE_SIZE })}
                </span>
            </div>
        </div>
    );
};

export default OverviewSection;
