// src/components/song-dockets/SongMatchRows.tsx
// 匹配面板的行与栏。这里只画，不发请求：删/选/认领都是面板传进来的回调。
//
// 行的排版照“标题最大、元信息最小”的次序排；元信息一律换行显示，不用绝对定位，
// 所以窄到 360px 也不会出现日期或播放数压在标题、路径上。
import React from 'react';
import type { LocalSong } from '../../types';
import type { SongDocket } from '../../services/library/songDockets';
import {
    docketDurationMs,
    docketParts,
    formatDay,
    formatDuration,
    playCountOf,
    type Translate,
} from './songMatchText';

export type TFn = Translate;

/** 一栏：标题 + 条数（可选说明），身子由调用方给，自己带滚动的是身子。 */
export const Column: React.FC<{
    title: string;
    count?: number;
    note?: string;
    className?: string;
    testId?: string;
    children: React.ReactNode;
}> = ({ title, count, note, className = '', testId, children }) => (
    <section
        className={`flex min-h-0 flex-col overflow-hidden rounded-lg border border-[color:var(--st-line)] bg-[rgba(10,9,14,0.35)] ${className}`}
        data-song-match-column={testId}
    >
        <header className="shrink-0 border-b border-[color:var(--st-line)] px-3 pt-2 pb-1.5">
            <div className="flex items-baseline gap-1.5">
                <h3 className="text-[11px] font-semibold tracking-wide text-[color:var(--st-t2)]">{title}</h3>
                {typeof count === 'number' ? (
                    <span className="text-[10.5px] tabular-nums text-[color:var(--st-t3)]" data-song-match-count="">
                        {count}
                    </span>
                ) : null}
            </div>
            {note ? <p className="mt-0.5 text-[10px] leading-[14px] text-[color:var(--st-t3)]">{note}</p> : null}
        </header>
        {children}
    </section>
);

/** 栏里的搜索框：只负责把字回传，过滤在面板里做。 */
export const ColumnSearch: React.FC<{
    value: string;
    placeholder: string;
    scope: 'dockets';
    className?: string;
    onChange: (value: string) => void;
}> = ({ value, placeholder, scope, className = '', onChange }) => (
    <div className="shrink-0 px-2 pt-2 pb-1">
        <input
            type="search"
            value={value}
            placeholder={placeholder}
            onChange={event => onChange(event.target.value)}
            className={`${className} w-full`}
            data-song-match-search={scope}
        />
    </div>
);

/** 左栏的一条旧条目：标题、艺人·专辑、播放数/最后播放/删除日，右边“删除档案”。 */
export const DocketRow: React.FC<{
    docket: SongDocket;
    selected: boolean;
    locale: string;
    t: TFn;
    onSelect: (docket: SongDocket) => void;
    onDelete: (docket: SongDocket) => void;
}> = ({ docket, selected, locale, t, onSelect, onDelete }) => {
    const parts = docketParts(docket);
    const deleted = formatDay(docket.deletedAt, locale);
    const lastPlayed = formatDay(docket.lastPlayedAt, locale);

    return (
        <div
            className={`flex items-start gap-1 border-b border-b-[color:var(--st-line)] px-1.5 py-1.5 last:border-b-0 ${
                selected ? 'bg-[var(--st-fill2)]' : 'hover:bg-[var(--st-fill)]'
            }`}
            data-song-match-docket={docket.id}
            data-song-match-selected={selected ? '' : undefined}
        >
            <button
                type="button"
                onClick={() => onSelect(docket)}
                aria-pressed={selected}
                className="min-w-0 flex-1 rounded-md px-1 py-0.5 text-left"
                data-song-match-docket-select=""
            >
                <span className="block truncate text-[12.5px] font-medium text-[color:var(--st-t1)]">
                    {parts.title || t('settings.matchSongs.untitled')}
                </span>
                <span className="mt-0.5 block truncate text-[10.5px] leading-[14px] text-[color:var(--st-t2)]">
                    {parts.artists || t('settings.matchSongs.noArtist')}
                    {parts.album ? ` · ${parts.album}` : ''}
                </span>
                <span className="mt-0.5 flex flex-wrap items-center gap-x-2 gap-y-0.5 text-[10px] leading-[14px] text-[color:var(--st-t3)]">
                    <span className="whitespace-nowrap">{t('settings.matchSongs.plays', { n: playCountOf(docket) })}</span>
                    <span className="whitespace-nowrap">
                        {docket.lastPlayedAt
                            ? t('settings.matchSongs.lastPlayed', { date: lastPlayed })
                            : t('settings.matchSongs.neverPlayed')}
                    </span>
                    <span className="whitespace-nowrap">{t('settings.matchSongs.deletedOn', { date: deleted })}</span>
                </span>
            </button>
            <button
                type="button"
                onClick={() => onDelete(docket)}
                className="mt-0.5 shrink-0 rounded px-1.5 py-1 text-[10px] text-[color:var(--st-t3)] transition-colors hover:bg-[rgba(255,120,120,0.12)] hover:text-[#ff9c9c]"
                aria-label={`${t('settings.matchSongs.deleteDocket')}：${parts.title}`}
                title={t('settings.matchSongs.deleteDocket')}
                data-song-match-delete={docket.id}
            >
                {t('settings.matchSongs.deleteDocket')}
            </button>
        </div>
    );
};

/** 右栏一条候选：标题、相似度、相对路径、到库日与播放数。点整行选中。 */
export const CandidateRow: React.FC<{
    song: LocalSong;
    score: number;
    pinned: boolean;
    selected: boolean;
    locale: string;
    t: TFn;
    onSelect: (songId: string) => void;
}> = ({ song, score, pinned, selected, locale, t, onSelect }) => (
    <button
        type="button"
        onClick={() => onSelect(song.id)}
        aria-pressed={selected}
        className={`flex w-full flex-col gap-0.5 rounded-md border px-2 py-1.5 text-left transition-colors ${
            selected
                ? 'border-[color:var(--st-accent)] bg-[var(--st-fill2)]'
                : 'border-transparent hover:bg-[var(--st-fill)]'
        }`}
        data-song-match-candidate={song.id}
        data-song-match-selected={selected ? '' : undefined}
    >
        <span className="flex items-baseline gap-2">
            <span className="min-w-0 flex-1 truncate text-[12.5px] font-medium text-[color:var(--st-t1)]">{song.title}</span>
            <span
                className="shrink-0 text-[10.5px] tabular-nums text-[color:var(--st-accent)]"
                data-song-match-score={score.toFixed(2)}
            >
                {pinned
                    ? t('settings.matchSongs.candidatePinned')
                    : t('settings.matchSongs.similarity', { percent: Math.round(score * 100) })}
            </span>
        </span>
        <span className="block truncate text-[10.5px] leading-[14px] text-[color:var(--st-t2)]" title={song.filePath}>
            {song.filePath}
        </span>
        <span className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-[10px] leading-[14px] text-[color:var(--st-t3)]">
            <span className="whitespace-nowrap">
                {t('settings.matchSongs.candidateAdded', { date: formatDay(song.addedAt, locale) })}
            </span>
            <span className="whitespace-nowrap">{t('settings.matchSongs.plays', { n: playCountOf(song) })}</span>
        </span>
    </button>
);

/** 右栏顶部：选中旧条目的详情，两列网格。 */
export const DocketDetail: React.FC<{
    docket: SongDocket;
    locale: string;
    t: TFn;
}> = ({ docket, locale, t }) => {
    const parts = docketParts(docket);
    const rows: { key: string; label: string; value: string }[] = [
        { key: 'artist', label: t('settings.matchSongs.detailArtist'), value: parts.artists || t('settings.matchSongs.noArtist') },
        { key: 'album', label: t('settings.matchSongs.detailAlbum'), value: parts.album || '—' },
        { key: 'duration', label: t('settings.matchSongs.detailDuration'), value: formatDuration(docketDurationMs(docket)) },
        { key: 'plays', label: t('settings.matchSongs.detailPlays'), value: String(playCountOf(docket)) },
        {
            key: 'last',
            label: t('settings.matchSongs.detailLastPlayed'),
            value: docket.lastPlayedAt ? formatDay(docket.lastPlayedAt, locale) : t('settings.matchSongs.neverPlayed'),
        },
        {
            key: 'added',
            label: t('settings.matchSongs.detailAddedAt'),
            value: docket.addedAt ? formatDay(docket.addedAt, locale) : '—',
        },
        { key: 'deleted', label: t('settings.matchSongs.detailDeletedAt'), value: formatDay(docket.deletedAt, locale) },
    ];

    return (
        <section
            className="shrink-0 rounded-lg border border-[color:var(--st-line)] px-3 py-2"
            data-song-match-detail={docket.id}
        >
            <div className="truncate text-[14px] font-semibold leading-[20px] text-[color:var(--st-t1)]">
                {parts.title || t('settings.matchSongs.untitled')}
            </div>
            <dl className="mt-1.5 grid grid-cols-2 gap-x-4 gap-y-1 text-[10.5px] leading-[15px]">
                {rows.map(row => (
                    <div key={row.key} className="flex min-w-0 gap-1.5">
                        <dt className="shrink-0 text-[color:var(--st-t3)]">{row.label}</dt>
                        <dd className="min-w-0 truncate text-[color:var(--st-t2)]" title={row.value}>
                            {row.value}
                        </dd>
                    </div>
                ))}
            </dl>
        </section>
    );
};
