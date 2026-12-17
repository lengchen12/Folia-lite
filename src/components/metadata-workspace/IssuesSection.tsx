import React, { useEffect, useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { ChevronLeft, ChevronRight, Image as ImageIcon, Ruler } from 'lucide-react';
import {
    METADATA_ISSUE_FILTERS,
    METADATA_GROUP_PAGE_SIZE,
    METADATA_PAGE_SIZE,
    clampMetadataPage,
    fileSizeLabel,
    isGroupedIssueFilter,
    metadataIssueCounts,
    metadataPageCount,
    metadataPageRows,
    orderedIssues,
    selectIssueGroups,
    selectIssueRows,
    type MetadataIssueGroup,
    type MetadataIssueFilter,
    type MetadataRow,
} from '../../services/metadata/metadataWorkspace';
import { Bar, Btn, Hint, Select } from './ui';

// src/components/metadata-workspace/IssuesSection.tsx
// 缺失筛查：同一个列表，换个问法——「哪些歌该修」。
//
// 两类判定便宜、一类昂贵：
//   便宜的（无歌词 / 艺术家没拆 / 缺年份…）读库时就算好了；
//   昂贵的（封面到底有没有 512×512）必须解码，所以只在按了「核对封面尺寸」之后才量，
//   而且结果记住，下次只量新的。没量过的封面不会被当成「够大」或「太小」，只是不判定。
//
// 分页和总览完全一致（METADATA_PAGE_SIZE 行一页、页码夹回有效范围、换筛选回第一页）：
// 两个分区说的是同一批歌，翻页的手感不该有两套。
//
// 关系型问题（同一专辑的封面不一致 / 歌手名多种写法 / 疑似重复）按「一组相关的歌」展示，
// 按组翻页（METADATA_GROUP_PAGE_SIZE 组一页）；其余问题是单首歌自己的毛病，逐首列出。
type IssuesSectionProps = {
    rows: MetadataRow[];
    loading: boolean;
    measuring: boolean;
    measured: boolean;
    onMeasureCovers: () => void;
};

const IssuesSection: React.FC<IssuesSectionProps> = ({ rows, loading, measuring, onMeasureCovers }) => {
    const { t } = useTranslation();
    const [filter, setFilter] = useState<MetadataIssueFilter>('all');
    const [page, setPage] = useState(1);

    const counts = useMemo(() => metadataIssueCounts(rows), [rows]);
    // 两个新问题带数量：重复的「另有几首」、写法不一致的「共几种写法」。
    const issueLabel = (kind: MetadataRow['issues'][number], row: MetadataRow): string => {
        if (kind === 'duplicate') return t('metadataWorkspace.issue-duplicate', { n: row.duplicateCount });
        if (kind === 'artist-variant') return t('metadataWorkspace.issue-artist-variant', { n: row.artistVariants.length + 1 });
        return t(`metadataWorkspace.issue-${kind}`);
    };
    // 下拉里的名字不带数量（数量在括号里），插值露出来会更难看。
    const filterLabel = (id: string): string => {
        if (id === 'duplicate' || id === 'artist-variant') return t(`metadataWorkspace.issue-${id}-filter`);
        return t(`metadataWorkspace.issue-${id}`);
    };
    const groupMeta = (group: MetadataIssueGroup): string => {
        if (group.kind === 'album-cover-mismatch') {
            return t('metadataWorkspace.groupMetaAlbumCover', { n: group.rows.length, c: group.distinctCount ?? 0 });
        }
        if (group.kind === 'artist-variant') {
            return t('metadataWorkspace.groupMetaArtistVariant', { n: group.rows.length, c: group.distinctCount ?? 0 });
        }
        return t('metadataWorkspace.groupMetaDuplicate', { n: group.rows.length });
    };
    const grouped = isGroupedIssueFilter(filter);
    const visible = useMemo(() => selectIssueRows(rows, filter, 'issues'), [rows, filter]);
    const groups = useMemo(() => (grouped ? selectIssueGroups(rows, filter, 'issues') : []), [rows, filter, grouped]);

    const pageSize = grouped ? METADATA_GROUP_PAGE_SIZE : METADATA_PAGE_SIZE;
    const itemCount = grouped ? groups.length : visible.length;
    const pageCount = metadataPageCount(itemCount, pageSize);
    const safePage = clampMetadataPage(page, itemCount, pageSize);
    const pageRows = useMemo(() => (grouped ? [] : metadataPageRows(visible, safePage, pageSize)), [grouped, visible, safePage, pageSize]);
    const pageGroups = useMemo(() => (grouped ? metadataPageRows(groups, safePage, pageSize) : []), [grouped, groups, safePage, pageSize]);

    // 换筛选就回第一页；行数/组数变少时把页码夹回有效范围。
    useEffect(() => { setPage(1); }, [filter]);
    useEffect(() => { setPage(current => clampMetadataPage(current, itemCount, pageSize)); }, [itemCount, pageSize]);

    const renderRow = (row: MetadataRow, stretch: boolean) => (
        <div
            key={row.songId}
            data-metadata-issue-row={row.songId}
            className={`flex min-h-[46px] items-center gap-3 rounded-lg px-2 hover:bg-[var(--st-fill1)] ${stretch ? 'flex-1' : 'shrink-0'}`}
        >
            <span className="flex h-[38px] w-[38px] shrink-0 items-center justify-center overflow-hidden rounded-md bg-[var(--st-fill2)]">
                {row.coverUrl ? (
                    <img src={row.coverUrl} alt="" className="h-full w-full object-cover" loading="lazy" decoding="async" />
                ) : (
                    <ImageIcon size={15} className="text-[color:var(--st-t3)]" />
                )}
            </span>
            <span className="flex min-w-0 flex-1 flex-col gap-1">
                <span className="flex min-w-0 items-baseline gap-2">
                    <span className="truncate text-[12.5px] leading-4 text-[color:var(--st-t1)]" title={row.title}>
                        {row.title}
                    </span>
                    <span className="truncate text-[11px] leading-4 text-[color:var(--st-t3)]">
                        {row.artistDisplay || t('metadataWorkspace.noArtist')}
                        {row.album ? ` · ${row.album}` : ''}
                        {row.year ? ` · ${row.year}` : ''}
                        {row.format ? ` · ${row.format}` : ''}
                        {row.bitrateKbps !== null ? ` · ${row.bitrateKbps} kbps` : ''}
                        {row.fileSizeBytes ? ` · ${fileSizeLabel(row.fileSizeBytes)}` : ''}
                        {row.genres.length > 0 ? ` · ${row.genres.join(', ')}` : ''}
                    </span>
                </span>
                <span className="flex flex-wrap gap-1">
                    {row.instrumentalGenre && (
                        <span
                            data-metadata-instrumental={row.instrumentalGenre}
                            title={t('metadataWorkspace.instrumentalGenreHint', { genre: row.instrumentalGenre })}
                            className="rounded-full bg-[var(--st-fill2)] px-1.5 py-[1px] text-[10.5px] leading-4 text-[color:var(--st-t2)]"
                        >
                            {t('metadataWorkspace.instrumentalGenreTag')}
                        </span>
                    )}
                    {orderedIssues(row).map(kind => (
                        <span
                            key={kind}
                            data-metadata-issue={kind}
                            title={kind === 'artist-variant' && row.artistVariants.length > 0 ? [row.artistDisplay, ...row.artistVariants].join(' / ') : undefined}
                            className="rounded-full bg-[var(--st-fill2)] px-1.5 py-[1px] text-[10.5px] leading-4 text-[color:var(--st-warn)]"
                        >
                            {issueLabel(kind, row)}
                        </span>
                    ))}
                </span>
            </span>
        </div>
    );

    return (
        <div className="flex min-h-0 flex-1 flex-col gap-2">
            <Bar testId="issues-bar">
                <div className="flex flex-wrap items-center gap-2">
                    <Select
                        testId="issue-kind"
                        label={t('metadataWorkspace.issueFilterLabel')}
                        value={filter}
                        onChange={value => setFilter(value as MetadataIssueFilter)}
                        options={METADATA_ISSUE_FILTERS.map(id => ({
                            value: id,
                            label: `${filterLabel(id)} (${counts[id]})`,
                        }))}
                    />
                    <Btn testId="measure-covers" onClick={onMeasureCovers} disabled={measuring || rows.length === 0}>
                        <Ruler size={13} />
                        {measuring ? t('metadataWorkspace.measuringShort') : t('metadataWorkspace.measureCovers')}
                    </Btn>
                    <Btn testId="measure-reset" onClick={() => setFilter('all')} disabled={filter === 'all'}>
                        {t('metadataWorkspace.issueReset')}
                    </Btn>
                    <span className="ml-auto text-[11.5px] text-[color:var(--st-t3)]">
                        {t('metadataWorkspace.countShown', { shown: visible.length, total: rows.length })}
                    </span>
                </div>
            </Bar>

            <div
                className={`flex min-h-0 flex-1 flex-col pr-1 ${grouped ? 'gap-2 overflow-y-auto' : ''}`}
                data-metadata-issue-rows={visible.length}
                data-metadata-issue-grouped={grouped ? 'true' : 'false'}
                data-metadata-issue-groups={grouped ? groups.length : 0}
            >
                {itemCount === 0 ? (
                    <div className="flex h-full items-center justify-center">
                        <Hint>{loading ? t('metadataWorkspace.loading') : t('metadataWorkspace.issuesEmpty')}</Hint>
                    </div>
                ) : grouped ? (
                    pageGroups.map(group => (
                        <div
                            key={group.id}
                            data-metadata-issue-group={group.id}
                            data-metadata-issue-group-kind={group.kind}
                            className="flex shrink-0 flex-col gap-0.5 rounded-xl bg-[var(--st-fill)] p-1.5 shadow-[inset_0_0_0_1px_var(--st-line)]"
                        >
                            <div className="flex items-baseline gap-2 px-2 pb-0.5 pt-1">
                                <span className="min-w-0 flex-1 truncate text-[12px] font-medium leading-4 text-[color:var(--st-t1)]" title={group.title}>
                                    {group.title}
                                </span>
                                <span className="shrink-0 text-[11px] leading-4 text-[color:var(--st-t3)]">{groupMeta(group)}</span>
                            </div>
                            <div className="flex flex-col gap-0.5">
                                {group.rows.map(row => renderRow(row, false))}
                            </div>
                        </div>
                    ))
                ) : (
                    <div className="flex min-h-0 flex-1 flex-col gap-1">
                        {pageRows.map(row => renderRow(row, true))}
                    </div>
                )}
            </div>

            <div className="flex shrink-0 items-center gap-2" data-metadata-pager="">
                <Btn
                    testId="issue-page-prev"
                    onClick={() => setPage(current => clampMetadataPage(current - 1, itemCount, pageSize))}
                    disabled={safePage <= 1}
                >
                    <ChevronLeft size={13} />
                    {t('metadataWorkspace.pagePrev')}
                </Btn>
                <span className="tabular-nums text-[11.5px] text-[color:var(--st-t3)]" data-metadata-page-indicator="">
                    {t('metadataWorkspace.pageIndicator', { page: safePage, total: pageCount })}
                </span>
                <Btn
                    testId="issue-page-next"
                    onClick={() => setPage(current => clampMetadataPage(current + 1, itemCount, pageSize))}
                    disabled={safePage >= pageCount}
                >
                    {t('metadataWorkspace.pageNext')}
                    <ChevronRight size={13} />
                </Btn>
                <span className="ml-auto text-[11px] text-[color:var(--st-t3)]">
                    {grouped
                        ? t('metadataWorkspace.groupPageSize', { n: METADATA_GROUP_PAGE_SIZE })
                        : t('metadataWorkspace.pageSize', { n: METADATA_PAGE_SIZE })}
                </span>
            </div>
        </div>
    );
};

export default IssuesSection;
