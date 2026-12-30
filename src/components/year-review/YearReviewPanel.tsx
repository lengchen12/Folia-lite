import React, { useCallback, useEffect, useMemo, useState } from 'react';
import type { CSSProperties } from 'react';
import { useTranslation } from 'react-i18next';
import { ChevronLeft, ChevronRight, RefreshCw, X } from 'lucide-react';
import { FloatingPanelFrame } from '../floating-base/FloatingPanelFrame';
import { SettingsKitThemeContext, settingsTokens } from '../modal/settings/kit/kitTheme';
import { RatingHearts } from '../ui/RatingHeart';
import { CustomSelect } from '../shared/CustomSelect';
import type { CustomSelectOption } from '../shared/CustomSelectMenu';
import { useThemeSettingsStore } from '../../stores/useThemeSettingsStore';
import { useYearReviewStore, type YearReviewStatus } from '../../stores/useYearReviewStore';
import type { Theme } from '../../types';
import type {
    YearReviewCreditsPage,
    YearReviewDecadeKey,
    YearReviewPage,
    YearReviewRecord,
    YearReviewScope,
    YearReviewSongSnapshot,
    YearReviewStats,
} from '../../types/yearReview';
import { dayToDate, reviewYearOf } from '../../services/yearReview/buildYearReview';
import { isYearReviewAiAvailable } from '../../services/yearReview/yearReviewAi';
import { getLocalCoverAssetUrl } from '../../services/localCoverAssetUrl';
import './yearReview.css';

// src/components/year-review/YearReviewPanel.tsx
// 年度总结浮层：一页一张卡，左右翻。
//
// 两种形态：
//   - 开场页（idle / quiet / generating）：选年份、大图标、「开始回顾」；
//     生成时图标转起来，页面不跳，避免用户对着一张白卡干等；
//   - 阅读态（ready）：页面直接来自记录里冻结的数据，不再查库、不再算。
//
// 版式只有一条规矩：**内容、评语、翻页器各占一行**。上一版把评语绝对定位在页底，
// 于是长页面的图表和评语叠在一起；现在阅读态是 header / body / comment / nav 四行 flex，
// body 的 min-h-0 保证图表吃剩下的高度，评语永远在图表下面而不是压在上面。
type YearReviewPanelProps = {
    isDaylight?: boolean;
    theme?: Theme;
};

const FALLBACK_PRIMARY = { light: '#18181b', dark: '#f4f4f5' };

const percentOf = (part: number, total: number): string => {
    if (total <= 0) return '0';
    return String(Math.round((part / total) * 100));
};

/** 唱片：外圈纹路 + 内标，内标里一颗心。开场页与载入动画共用。 */
const RecordDisc: React.FC<{ spinning?: boolean; size?: number }> = ({ spinning = false, size = 128 }) => (
    <svg
        viewBox="0 0 120 120"
        width={size}
        height={size}
        role="presentation"
        aria-hidden="true"
        className={spinning ? 'yr-disc yr-disc--spinning' : 'yr-disc'}
        data-year-review-disc={spinning ? 'spinning' : 'still'}
    >
        <defs>
            <radialGradient id="yr-disc" cx="38%" cy="30%" r="78%">
                <stop offset="0%" stopColor="var(--st-accent)" stopOpacity="0.55" />
                <stop offset="58%" stopColor="var(--st-accent)" stopOpacity="0.16" />
                <stop offset="100%" stopColor="var(--st-accent)" stopOpacity="0.04" />
            </radialGradient>
        </defs>
        <circle cx="60" cy="60" r="58" fill="url(#yr-disc)" stroke="currentColor" strokeOpacity="0.18" />
        {[46, 38, 30].map(radius => (
            <circle key={radius} cx="60" cy="60" r={radius} fill="none" stroke="currentColor" strokeOpacity="0.12" />
        ))}
        <circle cx="60" cy="60" r="15" fill="var(--st-menu, #1c1c1f)" stroke="currentColor" strokeOpacity="0.28" />
        <path
            d="M60 66.5c-4.2-3.4-7-6.1-7-8.9 0-2.2 1.8-3.9 3.9-3.9 1.2 0 2.3.6 3.1 1.6.8-1 1.9-1.6 3.1-1.6 2.1 0 3.9 1.7 3.9 3.9 0 2.8-2.8 5.5-7 8.9Z"
            fill="var(--st-accent)"
        />
    </svg>
);

const formatHours = (heardMs: number): string => {
    const hours = heardMs / 3_600_000;
    if (hours >= 100) return String(Math.round(hours));
    if (hours >= 10) return String(Math.round(hours * 10) / 10);
    return hours.toFixed(1);
};

const formatDuration = (ms: number): string => {
    const totalSeconds = Math.max(0, Math.round(ms / 1000));
    const minutes = Math.floor(totalSeconds / 60);
    const seconds = totalSeconds % 60;
    return `${minutes}:${String(seconds).padStart(2, '0')}`;
};

/** 页眉一行小字。 */
const Kicker: React.FC<{ children: React.ReactNode }> = ({ children }) => (
    <span className="yr-kicker">{children}</span>
);

/** 大数字 + 小标签。整个浮层只有这一种数字排版，避免字号各自为政。 */
const Figure: React.FC<{ value: React.ReactNode; label: React.ReactNode; unit?: React.ReactNode }> = ({
    value,
    label,
    unit,
}) => (
    <div className="yr-figure">
        <span className="yr-figure__value">
            {value}
            {unit ? <span className="yr-figure__unit">{unit}</span> : null}
        </span>
        <span className="yr-figure__label">{label}</span>
    </div>
);

/** 页面骨架：每页同一套内边距、同一套行距，翻页时不跳。 */
const SheetPage: React.FC<{ kind: string; children: React.ReactNode }> = ({ kind, children }) => (
    <div className="yr-page" data-year-review-page={kind}>
        {children}
    </div>
);

/** 一根竖直小柱：柱高按占峰值的比例，零值留一条淡线而不是消失。 */
const VBar: React.FC<{
    ratio: number;
    title: string;
    dataKey?: string;
    dataValue?: number;
}> = ({ ratio, title, dataKey, dataValue }) => (
    <div className="yr-bar-slot" title={title} data-year-review-bar={dataKey} data-plays={dataValue}>
        <span
            className="yr-bar"
            style={{ height: ratio > 0 ? `${Math.max(4, Math.round(ratio * 100))}%` : '3px' }}
            data-empty={ratio > 0 ? 'no' : 'yes'}
        />
    </div>
);

/** 横条：年代、评级、占比都用它，语义一致。 */
const HBar: React.FC<{ ratio: number; tone?: 'accent' | 'muted' }> = ({ ratio, tone = 'accent' }) => (
    <span className="yr-track" data-tone={tone}>
        <span className="yr-track__fill" style={{ width: `${Math.max(2, Math.round(ratio * 100))}%` }} />
    </span>
);

const SongCover: React.FC<{ song: YearReviewSongSnapshot; size: number }> = ({ song, size }) => {
    const url = song.coverAssetId ? getLocalCoverAssetUrl(song.coverAssetId, size) : null;
    return (
        <div
            className="yr-cover"
            style={{ width: size, height: size }}
            data-year-review-cover={url ? 'yes' : 'none'}
        >
            {url ? <img src={url} alt="" className="h-full w-full object-cover" /> : null}
        </div>
    );
};

const EncounterPageView: React.FC<{ page: Extract<YearReviewPage, { kind: 'encounter' }> }> = ({ page }) => {
    const { t, i18n } = useTranslation();
    const date = useMemo(
        () => new Intl.DateTimeFormat(i18n.language, { year: 'numeric', month: 'long', day: 'numeric' }).format(dayToDate(page.firstDay)),
        [i18n.language, page.firstDay],
    );
    return (
        <SheetPage kind="encounter">
            <Kicker>{t('yearReview.encounterKicker')}</Kicker>
            <div className="yr-hero">
                <h2 className="yr-hero__line">{t('yearReview.encounterLine', { date })}</h2>
                <span className="yr-hero__rule" />
            </div>
            <div className="yr-figure-row">
                <Figure value={page.daysSinceFirstDay} label={t('yearReview.encounterDaysSince')} />
                <Figure value={page.daysListened} label={t('yearReview.encounterDaysListened')} />
            </div>
        </SheetPage>
    );
};

const MONTHS = Array.from({ length: 12 }, (_, index) => index + 1);

const SpanPageView: React.FC<{
    page: Extract<YearReviewPage, { kind: 'span' }>;
    locale: string;
    scope: YearReviewScope;
}> = ({ page, locale, scope }) => {
    const { t } = useTranslation();
    const monthLabels = useMemo(
        () => MONTHS.map(month => new Intl.DateTimeFormat(locale, { month: 'narrow' }).format(new Date(2024, month - 1, 1))),
        [locale],
    );
    const yearBuckets = page.yearBuckets ?? [];
    const useYearBuckets = yearBuckets.length > 0;
    const bars = useYearBuckets
        ? yearBuckets.map(row => ({ key: `y${row.year}`, label: String(row.year), plays: row.plays, axis: String(row.year) }))
        : page.months.map((row, index) => ({ key: row.month, label: row.month, plays: row.plays, axis: monthLabels[index] ?? '' }));
    const peak = Math.max(1, ...bars.map(row => row.plays));
    const averagePlays = page.daysListened > 0 ? Math.round(page.plays / page.daysListened) : 0;
    return (
        <SheetPage kind="span">
            <Kicker>{scope === 'career' ? t('yearReview.spanKickerCareer') : t('yearReview.spanKicker')}</Kicker>
            <div className="yr-headline">
                <span className="yr-headline__value">{formatHours(page.heardMs)}</span>
                <span className="yr-headline__unit">{t('yearReview.spanHoursUnit')}</span>
                <span className="yr-headline__note">
                    {t('yearReview.spanAverage', { plays: averagePlays, hours: formatHours(page.heardMs / Math.max(1, page.daysListened)) })}
                </span>
            </div>
            <div className="yr-figure-row">
                <Figure value={page.plays} label={t('yearReview.spanPlays')} />
                <Figure value={page.songs} label={t('yearReview.spanSongs')} />
                <Figure value={page.daysListened} label={t('yearReview.spanDays')} />
                <Figure value={page.longestStreak} label={t('yearReview.spanStreak')} />
            </div>
            <div className="yr-chart-block">
                <p className="yr-chart-title">{useYearBuckets ? t('yearReview.spanYears') : t('yearReview.spanMonths')}</p>
                <div
                    className="yr-chart"
                    data-year-review-months={useYearBuckets ? undefined : ''}
                    data-year-review-years={useYearBuckets ? '' : undefined}
                >
                    {bars.map(row => (
                        <VBar
                            key={row.key}
                            ratio={row.plays / peak}
                            title={`${row.label} · ${row.plays}`}
                            dataKey={row.key}
                            dataValue={row.plays}
                        />
                    ))}
                </div>
                <div className="yr-axis">
                    {bars.map((row, index) => (
                        <span key={index} className="yr-axis__tick">{row.axis}</span>
                    ))}
                </div>
                {scope === 'career' ? <p className="yr-note">{t('yearReview.careerDetailNote')}</p> : null}
            </div>
        </SheetPage>
    );
};

const RhythmPageView: React.FC<{
    page: Extract<YearReviewPage, { kind: 'rhythm' }>;
    locale: string;
    scope: YearReviewScope;
}> = ({ page, locale, scope }) => {
    const { t } = useTranslation();
    const hourPeak = Math.max(1, ...page.hours);
    const weekdayPeak = Math.max(1, ...page.weekdays);
    // 周一在最前，用 2024-01-01（周一）往后数，避免各语言的「周首」分歧。
    const weekdayFormat = useMemo(() => new Intl.DateTimeFormat(locale, { weekday: 'narrow' }), [locale]);
    const weekdayLabels = useMemo(
        () => Array.from({ length: 7 }, (_, index) => weekdayFormat.format(new Date(2024, 0, 1 + index))),
        [weekdayFormat],
    );
    const peakLabel = page.peakHour === null ? t('yearReview.rhythmNoData') : String(page.peakHour).padStart(2, '0') + ':00';
    const peakWeekday = page.peakWeekday === null ? t('yearReview.rhythmNoData') : weekdayLabels[page.peakWeekday];
    const bands = useMemo(() => {
        const sums = [0, 0, 0, 0];
        page.hours.forEach((count, hour) => {
            const band = hour < 6 ? 0 : hour < 12 ? 1 : hour < 18 ? 2 : 3;
            sums[band] += count;
        });
        const total = sums.reduce((sum, value) => sum + value, 0);
        return {
            total,
            rows: [
                { key: 'dawn', value: sums[0], label: t('yearReview.rhythmDawn') },
                { key: 'morning', value: sums[1], label: t('yearReview.rhythmMorning') },
                { key: 'afternoon', value: sums[2], label: t('yearReview.rhythmAfternoon') },
                { key: 'evening', value: sums[3], label: t('yearReview.rhythmEvening') },
            ],
        };
    }, [page.hours, t]);
    return (
        <SheetPage kind="rhythm">
            <Kicker>{t('yearReview.rhythmKicker')}</Kicker>
            <div className="yr-figure-row">
                <Figure value={page.lateNightPlays} label={t('yearReview.rhythmLateNight')} />
                <Figure value={peakLabel} label={t('yearReview.rhythmPeakHour')} />
                <Figure value={peakWeekday} label={t('yearReview.rhythmPeakWeekday')} />
            </div>
            <div className="yr-chart-block">
                <p className="yr-chart-title">{t('yearReview.rhythmHours')}</p>
                <div className="yr-chart yr-chart--hours" data-year-review-hours="">
                    {page.hours.map((count, hour) => (
                        <VBar
                            key={hour}
                            ratio={count / hourPeak}
                            title={`${String(hour).padStart(2, '0')}:00 · ${count}`}
                            dataKey={`h${hour}`}
                            dataValue={count}
                        />
                    ))}
                </div>
                <div className="yr-axis yr-axis--hours">
                    {[0, 6, 12, 18, 23].map(hour => (
                        <span key={hour} className="yr-axis__tick" data-align={hour === 23 ? 'last' : hour === 0 ? 'first' : 'mid'}>
                            {String(hour).padStart(2, '0')}
                        </span>
                    ))}
                </div>
            </div>
            <div className="yr-chart-block">
                <p className="yr-chart-title">{t('yearReview.rhythmWeekdays')}</p>
                <div className="yr-chart yr-chart--week" data-year-review-weekdays="">
                    {page.weekdays.map((count, index) => (
                        <VBar
                            key={index}
                            ratio={count / weekdayPeak}
                            title={`${weekdayLabels[index]} · ${count}`}
                            dataKey={`d${index}`}
                            dataValue={count}
                        />
                    ))}
                </div>
                <div className="yr-axis yr-axis--week">
                    {weekdayLabels.map((label, index) => (
                        <span key={index} className="yr-axis__tick">{label}</span>
                    ))}
                </div>
            </div>
            <div className="yr-band-row" data-year-review-bands={String(bands.total)}>
                {bands.rows.map(row => (
                    <div key={row.key} className="yr-band" data-year-review-band={row.key}>
                        <span className="yr-band__value">{percentOf(row.value, bands.total)}%</span>
                        <span className="yr-band__label">{row.label}</span>
                    </div>
                ))}
            </div>
            {scope === 'career' ? <p className="yr-note">{t('yearReview.careerDetailNote')}</p> : null}
        </SheetPage>
    );
};

const AnthemPageView: React.FC<{
    page: Extract<YearReviewPage, { kind: 'anthem' }>;
    locale: string;
    essay?: string;
    scope: YearReviewScope;
}> = ({ page, locale, essay, scope }) => {
    const { t } = useTranslation();
    const dateFormat = useMemo(
        () => new Intl.DateTimeFormat(locale, { month: 'long', day: 'numeric' }),
        [locale],
    );
    const firstDate = typeof page.firstPlayedDay === 'number'
        ? dayToDate(page.firstPlayedDay)
        : (page.firstPlayedAt === null ? null : new Date(page.firstPlayedAt));
    const lastDate = typeof page.lastPlayedDay === 'number'
        ? dayToDate(page.lastPlayedDay)
        : (page.lastPlayedAt === null ? null : new Date(page.lastPlayedAt));
    const first = firstDate === null ? null : dateFormat.format(firstDate);
    const last = lastDate === null ? null : dateFormat.format(lastDate);
    return (
        <SheetPage kind="anthem">
            <Kicker>{scope === 'career' ? t('yearReview.anthemKickerCareer') : t('yearReview.anthemKicker')}</Kicker>
            <div className="yr-anthem">
                <div className="yr-anthem__side">
                    <SongCover song={page.song} size={188} />
                    <div className="yr-anthem__meta">
                        <h3 className="yr-anthem__title" data-year-review-song="">{page.song.title}</h3>
                        <p className="yr-anthem__artist">{page.song.artist}</p>
                        <p className="yr-anthem__line">
                            {formatDuration(page.song.durationMs)} · {t('yearReview.anthemPlays', { n: page.song.plays })}
                        </p>
                    </div>
                </div>
                <div
                    className="yr-anthem__essay"
                    data-year-review-anthem-essay={essay ? 'ai' : 'pending'}
                >
                    {essay ? (
                        essay.split(/\n{2,}/).map((paragraph, index) => (
                            <p key={index}>{paragraph}</p>
                        ))
                    ) : (
                        <p className="yr-note">{t('yearReview.anthemEssayPending')}</p>
                    )}
                </div>
            </div>
            <div className="yr-figure-row">
                <Figure value={formatHours(page.song.heardMs)} label={t('yearReview.spanHoursUnit')} />
                {first ? <Figure value={first} label={t('yearReview.anthemFirst')} /> : null}
                {last ? <Figure value={last} label={t('yearReview.anthemLast')} /> : null}
            </div>
        </SheetPage>
    );
};

const TopSongsPageView: React.FC<{ page: Extract<YearReviewPage, { kind: 'top-songs' }>; totalPlays: number }> = ({
    page,
    totalPlays,
}) => {
    const { t } = useTranslation();
    return (
        <SheetPage kind="top-songs">
            <Kicker>{t('yearReview.topKicker')}</Kicker>
            <ol className="yr-ranks" data-year-review-top="">
                {page.songs.map((song, index) => (
                    <li key={song.id} className="yr-rank" data-year-review-rank={index + 1}>
                        <span className="yr-rank__index">{String(index + 1).padStart(2, '0')}</span>
                        <SongCover song={song} size={26} />
                        <span className="yr-rank__title">{song.title}</span>
                        <span className="yr-rank__artist">{song.artist}</span>
                        <span className="yr-rank__share">{percentOf(song.plays, totalPlays)}%</span>
                        <span className="yr-rank__plays">{t('yearReview.topPlays', { n: song.plays })}</span>
                    </li>
                ))}
            </ol>
        </SheetPage>
    );
};

const CreditList: React.FC<{ title: string; rows: Array<{ name: string; plays: number }>; testId: string }> = ({ title, rows, testId }) => {
    const peak = Math.max(1, ...rows.map(row => row.plays));
    return (
        <div className="yr-credit" data-year-review-credits={testId}>
            <p className="yr-chart-title">{title}</p>
            <ol className="yr-credit__list">
                {rows.length === 0 ? <li className="yr-credit__empty">—</li> : rows.map((row, index) => (
                    <li key={row.name} className="yr-credit__row">
                        <span className="yr-credit__index">{index + 1}</span>
                        <span className="yr-credit__name">{row.name}</span>
                        <HBar ratio={row.plays / peak} />
                        <span className="yr-credit__plays">{row.plays}</span>
                    </li>
                ))}
            </ol>
        </div>
    );
};

const DECADE_KEYS: YearReviewDecadeKey[] = ['pre-1980', '1980s', '1990s', '2000s', '2010s', '2020s', 'unknown'];

const CreditsPageView: React.FC<{ page: YearReviewCreditsPage }> = ({ page }) => {
    const { t } = useTranslation();
    const peak = Math.max(1, ...page.decades.map(row => row.plays));
    const total = page.decades.reduce((sum, row) => sum + row.plays, 0);
    return (
        <SheetPage kind="credits">
            <Kicker>{t('yearReview.creditsKicker')}</Kicker>
            <div className="yr-credits">
                <CreditList title={t('yearReview.creditsArtists')} rows={page.artists} testId="artists" />
                <CreditList
                    title={t('yearReview.creditsAlbums')}
                    rows={page.albums.map(row => ({ name: row.name + (row.artist ? ' · ' + row.artist : ''), plays: row.plays }))}
                    testId="albums"
                />
            </div>
            <div className="yr-chart-block">
                <p className="yr-chart-title">{t('yearReview.creditsDecades')}</p>
                <div className="yr-decades" data-year-review-decades="">
                    {DECADE_KEYS.map(key => {
                        const plays = page.decades.find(item => item.key === key)?.plays ?? 0;
                        return (
                            <div key={key} className="yr-decade" data-year-review-decade={key}>
                                <span className="yr-decade__label">{t('yearReview.decade-' + key)}</span>
                                <HBar ratio={plays / peak} tone={plays === 0 ? 'muted' : 'accent'} />
                                <span className="yr-decade__plays">{percentOf(plays, total)}%</span>
                            </div>
                        );
                    })}
                </div>
            </div>
        </SheetPage>
    );
};

const RatingsPageView: React.FC<{
    page: Extract<YearReviewPage, { kind: 'ratings' }>;
    scope: YearReviewScope;
}> = ({ page, scope }) => {
    const { t } = useTranslation();
    const peak = Math.max(1, ...page.counts.map(row => row.songs));
    const total = page.counts.reduce((sum, row) => sum + row.songs, 0);
    return (
        <SheetPage kind="ratings">
            <Kicker>{t('yearReview.ratingsKicker')}</Kicker>
            <p className="yr-serif-line">
                {t(scope === 'career' ? 'yearReview.ratingsCareerLine' : 'yearReview.ratingsLine', { n: page.newPlaylists })}
            </p>
            <div className="yr-rating-rows" data-year-review-rating-rows="">
                {page.counts.map(row => (
                    <div key={row.rating} className="yr-rating-row" data-year-review-rating={row.rating}>
                        <span className="yr-rating-row__hearts">
                            <RatingHearts count={row.rating} size={13} />
                        </span>
                        <HBar ratio={row.songs / peak} />
                        <span className="yr-rating-row__count">{row.songs}</span>
                        <span className="yr-rating-row__share">{percentOf(row.songs, total)}%</span>
                    </div>
                ))}
            </div>
            <p className="yr-note" data-year-review-ratings-total="">{t('yearReview.ratingsTotal', { n: total })}</p>
        </SheetPage>
    );
};

const UnheardPageView: React.FC<{
    page: Extract<YearReviewPage, { kind: 'unheard' }>;
    essay?: string;
}> = ({ page, essay }) => {
    const { t } = useTranslation();
    // 旧快照没有 groups（是平铺的 unheard）：退回旧版画法，别让老记录打不开。
    const groups = Array.isArray(page.groups) ? page.groups : [];
    const legacy = groups.length === 0 ? (page.unheard ?? []) : [];
    const shown = groups.length > 0
        ? groups.reduce((total, group) => total + group.songs.length, 0)
        : legacy.length;
    return (
        <SheetPage kind="unheard">
            <Kicker>{t('yearReview.unheardKicker')}</Kicker>
            <div className="yr-figure-row">
                <Figure value={page.familiarArtists ?? 0} label={t('yearReview.unheardArtists')} />
                <Figure value={page.unheardTotal ?? 0} label={t('yearReview.unheardTotal')} />
                <Figure value={shown} label={t('yearReview.unheardPicks')} />
            </div>
            <div className="yr-unheard">
                <div className="yr-unheard__groups" data-year-review-unheard="">
                    {groups.length > 0 ? groups.map(group => (
                        <div key={group.artist} className="yr-unheard__group" data-year-review-unheard-artist={group.artist}>
                            <p className="yr-unheard__group-head">
                                <span className="yr-unheard__group-name">{group.artist}</span>
                                <span className="yr-unheard__group-plays">
                                    {t('yearReview.unheardArtistPlays', { n: group.plays })}
                                </span>
                            </p>
                            <ul className="yr-unheard__list">
                                {group.songs.map(song => (
                                    <li key={song.id} className="yr-unheard__row">
                                        <SongCover song={song} size={22} />
                                        <span className="yr-unheard__title">{song.title}</span>
                                    </li>
                                ))}
                            </ul>
                        </div>
                    )) : (
                        <ul className="yr-unheard__list" data-year-review-unheard-legacy="">
                            {legacy.map(song => (
                                <li key={song.id} className="yr-unheard__row">
                                    <SongCover song={song} size={22} />
                                    <span className="yr-unheard__title">{song.title}</span>
                                </li>
                            ))}
                        </ul>
                    )}
                </div>
                <div
                    className="yr-unheard__essay"
                    data-year-review-unheard-essay={essay ? 'ai' : 'pending'}
                >
                    {essay ? (
                        essay.split(/\n{2,}/).map((paragraph, index) => (
                            <p key={index}>{paragraph}</p>
                        ))
                    ) : (
                        <p className="yr-note">{t('yearReview.unheardEssayPending')}</p>
                    )}
                </div>
            </div>
        </SheetPage>
    );
};

/** 信件页：不冻文案，t() 现场拼句——改措辞不需要重算记录。 */
const LetterPageView: React.FC<{
    stats: YearReviewStats;
    essay?: string;
    scope: YearReviewScope;
}> = ({ stats, essay, scope }) => {
    const { t } = useTranslation();
    const body = essay && essay.trim()
        ? essay.trim()
        : (scope === 'career'
            ? t('yearReview.letterBodyCareer', {
                hours: formatHours(stats.heardMs),
                plays: stats.plays,
                songs: stats.songs,
                days: stats.daysListened,
            })
            : t('yearReview.letterBody', {
                year: stats.year,
                hours: formatHours(stats.heardMs),
                plays: stats.plays,
                songs: stats.songs,
                days: stats.daysListened,
            }));
    return (
        <SheetPage kind="letter">
            <Kicker>{t('yearReview.letterKicker')}</Kicker>
            <div className="yr-letter">
                <p className="yr-letter__body">{body}</p>
                <p className="yr-letter__sign">{t('yearReview.letterSign')}</p>
            </div>
        </SheetPage>
    );
};

const PageView: React.FC<{
    page: YearReviewPage;
    locale: string;
    stats: YearReviewStats;
    scope: YearReviewScope;
    essay?: string;
    anthemEssay?: string;
    unheardEssay?: string;
}> = ({
    page,
    locale,
    stats,
    scope,
    essay,
    anthemEssay,
    unheardEssay,
}) => {
    const { t } = useTranslation();
    if (page.kind === 'encounter') return <EncounterPageView page={page} />;
    if (page.kind === 'span') return <SpanPageView page={page} locale={locale} scope={scope} />;
    if (page.kind === 'rhythm') return <RhythmPageView page={page} locale={locale} scope={scope} />;
    if (page.kind === 'anthem') return <AnthemPageView page={page} locale={locale} essay={anthemEssay} scope={scope} />;
    if (page.kind === 'top-songs') return <TopSongsPageView page={page} totalPlays={stats.plays} />;
    switch (page.kind) {
        case 'credits': return <CreditsPageView page={page} />;
        case 'ratings': return <RatingsPageView page={page} scope={scope} />;
        case 'unheard': return <UnheardPageView page={page} essay={unheardEssay} />;
        case 'letter': return <LetterPageView stats={stats} essay={essay} scope={scope} />;
        default: return <p className="yr-note">{t('yearReview.unknownPage')}</p>;
    }
};

const OpeningView: React.FC<{
    status: Exclude<YearReviewStatus, 'ready'>;
    scope: YearReviewScope;
    year: number;
    years: number[];
    onPickYear: (year: number) => void;
    onPickCareer: () => void;
    onStart: () => void;
}> = ({ status, scope, year, years, onPickYear, onPickCareer, onStart }) => {
    const { t } = useTranslation();
    const generating = status === 'generating';
    const career = scope === 'career';
    return (
        <div className="yr-opening" data-year-review-opening={status}>
            <RecordDisc spinning={generating} />
            <div className="yr-opening__copy">
                <h2 className="yr-opening__line">
                    {t(career ? 'yearReview.careerOpeningLine' : 'yearReview.openingLine')}
                </h2>
                <p className="yr-opening__sub">
                    {generating
                        ? t('yearReview.generating')
                        : t(career ? 'yearReview.careerOpeningSub' : 'yearReview.openingSub')}
                </p>
            </div>

            <div className="yr-years" data-year-review-years="">
                {years.map(candidate => (
                    <button
                        key={candidate}
                        type="button"
                        data-year-review-year={candidate}
                        data-active={!career && candidate === year ? 'true' : 'false'}
                        disabled={generating}
                        onClick={() => onPickYear(candidate)}
                        className="yr-year"
                    >
                        {candidate}
                    </button>
                ))}
                <button
                    type="button"
                    data-year-review-career=""
                    data-active={career ? 'true' : 'false'}
                    disabled={generating}
                    onClick={onPickCareer}
                    className="yr-year"
                >
                    {t('yearReview.careerLabel')}
                </button>
                {years.length === 0 ? (
                    <span className="yr-note">{t('yearReview.noYears')}</span>
                ) : null}
            </div>

            {status === 'quiet' ? (
                <p className="yr-quiet" data-year-review-quiet="">
                    {t(career ? 'yearReview.careerQuiet' : 'yearReview.quiet', { n: 50 })}
                </p>
            ) : (
                <button
                    type="button"
                    data-year-review-start=""
                    disabled={generating || (!career && years.length === 0)}
                    onClick={onStart}
                    className="yr-start"
                >
                    {generating ? t('yearReview.generatingShort') : t('yearReview.start')}
                </button>
            )}
        </div>
    );
};

const ReadingView: React.FC<{
    record: YearReviewRecord;
    pageIndex: number;
    stale: boolean;
    aiPending: boolean;
    refreshPending: boolean;
    canRebuild: boolean;
    years: number[];
    onGo: (delta: number) => void;
    onSetPage: (index: number) => void;
    onUpdate: () => void;
    onRefresh: () => void;
    onChooseTarget: (scope: YearReviewScope, year?: number | null) => void;
    onClose: () => void;
}> = ({
    record,
    pageIndex,
    stale,
    aiPending,
    refreshPending,
    canRebuild,
    years,
    onGo,
    onSetPage,
    onUpdate,
    onRefresh,
    onChooseTarget,
    onClose,
}) => {
    const { t, i18n } = useTranslation();
    const [confirmUpdate, setConfirmUpdate] = useState(false);
    const scope: YearReviewScope = record.scope === 'career' || record.id === 'career' ? 'career' : 'year';
    const pages = record.pages;
    const total = pages.length;
    const page = pages[Math.min(pageIndex, total - 1)];
    const comment = record.prose.pages[page.key] ?? '';
    const anthemEssay = record.prose.pages['anthem-essay'] ?? '';
    const unheardEssay = record.prose.pages['unheard-essay'] ?? '';
    const targetYears = useMemo(() => {
        const merged = new Set(years);
        if (scope === 'year') merged.add(record.year);
        return [...merged].sort((left, right) => right - left);
    }, [years, scope, record.year]);
    const targetValue = scope === 'career' ? 'career' : String(record.year);
    const targetOptions = useMemo<CustomSelectOption[]>(() => [
        ...targetYears.map(candidate => ({ value: String(candidate), label: String(candidate) })),
        { value: 'career', label: t('yearReview.careerLabel') },
    ], [targetYears, t]);
    const canRefresh = isYearReviewAiAvailable();
    const busy = aiPending || refreshPending;
    useEffect(() => {
        setConfirmUpdate(false);
    }, [record.id, scope]);
    // 三年外没有明细：这一年只剩汇总。不是错误，也不该藏着。
    const detailKept = pages.some(item => item.kind === 'rhythm' || item.kind === 'top-songs');
    const opening = pageIndex === 0 ? record.prose.opening : '';
    return (
        <div className="yr-reading">
            <div className="yr-reading__head">
                <div
                    className="yr-reading__target"
                    data-year-review-target-select=""
                    data-target-value={targetValue}
                >
                    <CustomSelect
                        ariaLabel={t('yearReview.targetLabel')}
                        value={targetValue}
                        onChange={value => {
                            if (value === 'career') onChooseTarget('career');
                            else {
                                const next = Number(value);
                                if (Number.isFinite(next)) onChooseTarget('year', next);
                            }
                        }}
                        options={targetOptions}
                        triggerClassName="yr-target-select"
                    />
                </div>
                <span className="yr-reading__tools">
                    {busy ? (
                        <span className="yr-inline-busy" data-year-review-ai-pending="">
                            <span className="yr-inline-spinner" aria-hidden="true" />
                            <span>{t('yearReview.aiWriting')}</span>
                        </span>
                    ) : null}
                    {stale ? <span className="yr-note" data-year-review-stale="">{t('yearReview.staleHint')}</span> : null}
                    {!canRebuild ? (
                        <span className="yr-note" data-year-review-snapshot-only="">{t('yearReview.snapshotOnly')}</span>
                    ) : null}
                    {!canRefresh ? (
                        <span className="yr-note" data-year-review-refresh-unavailable="">{t('yearReview.refreshUnavailable')}</span>
                    ) : null}
                    <button
                        type="button"
                        data-year-review-refresh=""
                        onClick={onRefresh}
                        disabled={!canRefresh || busy}
                        title={canRefresh ? t('yearReview.refreshProse') : t('yearReview.refreshUnavailable')}
                        className="yr-update"
                    >
                        {refreshPending ? <RefreshCw size={11} className="yr-refresh-spin" aria-hidden="true" /> : null}
                        {t('yearReview.refreshProse')}
                    </button>
                    <button
                        type="button"
                        data-year-review-update=""
                        disabled={!canRebuild}
                        title={!canRebuild ? t('yearReview.snapshotOnly') : undefined}
                        onClick={() => setConfirmUpdate(true)}
                        className="yr-update"
                    >
                        {t('yearReview.update')}
                    </button>
                    <button
                        type="button"
                        className="yr-close"
                        data-year-review-close=""
                        aria-label={t('ui.close')}
                        title={t('ui.close')}
                        onClick={onClose}
                    >
                        <X size={15} />
                    </button>
                </span>
            </div>
            {confirmUpdate ? (
                <div className="yr-confirm" data-year-review-confirm="">
                    <span>{t('yearReview.updateConfirm')}</span>
                    <span className="yr-confirm__actions">
                        <button
                            type="button"
                            data-year-review-update-confirm=""
                            className="yr-update"
                            onClick={() => { setConfirmUpdate(false); onUpdate(); }}
                        >
                            {t('yearReview.confirm')}
                        </button>
                        <button
                            type="button"
                            data-year-review-update-cancel=""
                            className="yr-update"
                            onClick={() => setConfirmUpdate(false)}
                        >
                            {t('yearReview.cancel')}
                        </button>
                    </span>
                </div>
            ) : null}

            <div className="yr-reading__body">
                {opening ? <p className="yr-reading__opening" data-year-review-ai-opening="">{opening}</p> : null}
                <div key={page.key} className="yr-reading__page" data-year-review-page-key={page.key}>
                    <PageView
                        page={page}
                        locale={i18n.language}
                        stats={record.stats}
                        scope={scope}
                        essay={record.prose.essay}
                        anthemEssay={anthemEssay}
                        unheardEssay={unheardEssay}
                    />
                </div>
            </div>

            <div className="yr-reading__comment">
                {comment ? <p data-year-review-comment="">{comment}</p> : null}
                {detailKept ? null : <p className="yr-reading__note" data-year-review-note="">{t('yearReview.noEventDetail')}</p>}
            </div>

            <div className="yr-reading__nav">
                <button
                    type="button"
                    data-year-review-prev=""
                    aria-label={t('yearReview.prev')}
                    disabled={pageIndex === 0}
                    onClick={() => onGo(-1)}
                    className="yr-nav-button"
                >
                    <ChevronLeft size={18} />
                </button>
                <div className="yr-dots">
                    {pages.map((item, index) => (
                        <button
                            key={item.key}
                            type="button"
                            aria-label={t('yearReview.goToPage', { index: index + 1 })}
                            data-year-review-dot={item.key}
                            data-active={index === pageIndex ? 'true' : 'false'}
                            onClick={() => onSetPage(index)}
                            className="yr-dot"
                        />
                    ))}
                </div>
                <button
                    type="button"
                    data-year-review-next=""
                    aria-label={t('yearReview.next')}
                    disabled={pageIndex >= total - 1}
                    onClick={() => onGo(1)}
                    className="yr-nav-button"
                >
                    <ChevronRight size={18} />
                </button>
            </div>
        </div>
    );
};

const YearReviewPanel: React.FC<YearReviewPanelProps> = ({ isDaylight: daylightProp, theme }) => {
    const { t, i18n } = useTranslation();
    // 面板挂在 AppOverlays 上（不再依赖播放胶囊），所以主题自己读，父层不用传。
    // 钩子必须先于判断调用：`??` 会短路，写成 `daylightProp ?? useThemeSettingsStore(...)` 就是条件调用。
    const storedDaylight = useThemeSettingsStore(state => state.isDaylight);
    const isDaylight = daylightProp ?? storedDaylight;
    const open = useYearReviewStore(state => state.open);
    const status = useYearReviewStore(state => state.status);
    const year = useYearReviewStore(state => state.year);
    const years = useYearReviewStore(state => state.years);
    const scope = useYearReviewStore(state => state.scope);
    const record = useYearReviewStore(state => state.record);
    const stale = useYearReviewStore(state => state.stale);
    const canRebuild = useYearReviewStore(state => state.canRebuild);
    const aiPending = useYearReviewStore(state => state.aiPending);
    const refreshPending = useYearReviewStore(state => state.refreshPending);
    const pageIndex = useYearReviewStore(state => state.pageIndex);
    const close = useYearReviewStore(state => state.closeYearReview);
    const chooseYear = useYearReviewStore(state => state.chooseYear);
    const chooseTarget = useYearReviewStore(state => state.chooseTarget);
    const startReview = useYearReviewStore(state => state.startReview);
    const refreshReviewProse = useYearReviewStore(state => state.refreshReviewProse);
    const setPage = useYearReviewStore(state => state.setPage);
    const goToPage = useYearReviewStore(state => state.goToPage);

    const handleStart = useCallback(() => { void startReview(i18n.language); }, [startReview, i18n.language]);
    const handlePickYear = useCallback((next: number) => { void chooseYear(next); }, [chooseYear]);
    const handlePickCareer = useCallback(() => { void chooseTarget('career'); }, [chooseTarget]);
    const handleRefresh = useCallback(() => { void refreshReviewProse(i18n.language); }, [refreshReviewProse, i18n.language]);
    const handleChooseTarget = useCallback((nextScope: YearReviewScope, nextYear?: number | null) => {
        void chooseTarget(nextScope, nextYear);
    }, [chooseTarget]);

    // 左右键翻页：只在阅读态、且焦点不在输入框里时接管。
    useEffect(() => {
        if (!open || status !== 'ready') return undefined;
        const onKeyDown = (event: KeyboardEvent) => {
            const target = event.target as HTMLElement | null;
            if (target && (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA' || target.isContentEditable)) return;
            if (event.key === 'ArrowLeft') {
                event.preventDefault();
                goToPage(-1);
            } else if (event.key === 'ArrowRight') {
                event.preventDefault();
                goToPage(1);
            }
        };
        window.addEventListener('keydown', onKeyDown);
        return () => window.removeEventListener('keydown', onKeyDown);
    }, [open, status, goToPage]);

    const title = t('yearReview.title');
    const kitTheme = useMemo(() => ({ isDaylight, theme }), [isDaylight, theme]);
    const style = useMemo<CSSProperties>(() => ({
        '--text-primary': theme?.primaryColor ?? (isDaylight ? FALLBACK_PRIMARY.light : FALLBACK_PRIMARY.dark),
        ...settingsTokens(isDaylight, theme),
    } as CSSProperties), [isDaylight, theme]);

    return (
        <FloatingPanelFrame
            id="year-review"
            open={open}
            onClose={close}
            isDaylight={isDaylight}
            label={title}
            testId="year-review-panel"
            scrim="dim"
            glassPreset="work-window"
            className="w-[1080px] max-w-[96vw] h-[720px] max-h-[92vh]"
        >
            <div className="yr-surface" style={style} data-year-review-surface="">
                <SettingsKitThemeContext.Provider value={kitTheme}>
                    <div className="yr-body">
                        {status === 'ready' && record ? (
                            <ReadingView
                                record={record}
                                pageIndex={pageIndex}
                                stale={stale}
                                aiPending={aiPending}
                                refreshPending={refreshPending}
                                canRebuild={canRebuild}
                                years={years}
                                onGo={goToPage}
                                onSetPage={setPage}
                                onUpdate={handleStart}
                                onRefresh={handleRefresh}
                                onChooseTarget={handleChooseTarget}
                                onClose={close}
                            />
                        ) : (
                            <>
                                <button
                                    type="button"
                                    className="yr-close yr-close--floating"
                                    data-year-review-close=""
                                    aria-label={t('ui.close')}
                                    title={t('ui.close')}
                                    onClick={close}
                                >
                                    <X size={15} />
                                </button>
                                <OpeningView
                                    status={status === 'ready' ? 'generating' : status}
                                    scope={scope}
                                    year={year ?? reviewYearOf(Date.now())}
                                    years={years}
                                    onPickYear={handlePickYear}
                                    onPickCareer={handlePickCareer}
                                    onStart={handleStart}
                                />
                            </>
                        )}
                    </div>
                </SettingsKitThemeContext.Provider>
            </div>
        </FloatingPanelFrame>
    );
};

export default YearReviewPanel;
