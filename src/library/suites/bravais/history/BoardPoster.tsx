import { Fragment, useCallback, useEffect, useState } from 'react';
import type { CSSProperties, PointerEvent } from 'react';
import { useTranslation } from 'react-i18next';
import { ArrowRightLeft, CircleCheck, Headphones, Sunrise, Sunset } from 'lucide-react';
import type { HistoryBoardSnapshot } from '../../../../services/history/historyBoard';
import { useCoverTheme } from '../middleBar/useCoverTheme';
import ListeningHeatmap from './ListeningHeatmap';
import TopCloudCard from './TopCloudCard';
import { ErrorBoundary } from '../../../../components/system/ErrorBoundary';
import './historyBoard.css';

// src/library/suites/bravais/history/BoardPoster.tsx
// 看板海报（docs/plans/history-board-poster-design.md）。
//
// 一条自下而上的阅读序列，八块固定顺序：
//   抬头 → 陪伴行（时长 / 播完曲目数）→ 轮播卡（年度热力图 + 三项全历史统计 / 上午下午两个 12 小时表盘）→ 总计行 → TOP5。
//
// 三条硬约束（与需求书一致）：
// 1) 纯展示：整张海报没有可点区域，没有播放键，没有 hover 反馈；
// 2) 不依赖位图：除 TOP5 的封面外，极光/光晕/柱条/表盘全部是 CSS 与内联 SVG；
// 3) 不引入图表库：柱与环都是 div / line，数据一改就是重算 height 与 length。
//
// 柱条只在各自一张图里归一化（热力图的强度是全天分位数，与 24 小时的最大值无关），
// 空窗口不是一张全是零的海报，而是「这段时间还没有收听」一句话。

/** 柱条最矮的「桩」：非零但没有高度时也要看得见一根线。 */

const DIAL_SIZE = 100;
const DIAL_CENTER = 50;
const DIAL_INNER = 33;
const DIAL_MAX_LEN = 15;

/** 12 点整拆成两个表盘：0–11 点戴在上午，12–23 点戴在下午。 */
/** 悬停命中半径（相对表盘外接圆）：圈内留一角给中心图标，外沿到最长柱之外一点。 */
const CLOCK_HIT_MIN = 0.3;
const CLOCK_HIT_MAX = 0.98;

const hourText = (hour: number): string => `${String(hour).padStart(2, '0')}:00`;

/**
 * 一具十二格的钟：外圈是表盘，十二根刻度常驻，柱从刻度外沿按播放次数往外长。
 *
 * 刻度常驻是为了「十二格一目了然」——早先只画有数据的柱，空位是几乎看不见的短桩，
 * 整张表盘看着只有七八根，像漏画了。12 / 3 / 6 / 9 点用长刻度，读起来才像钟面。
 */
const HourDial = ({
    from,
    labelKey,
    Icon,
    values,
    max,
}: {
    from: number;
    labelKey: string;
    Icon: typeof Sunrise;
    values: readonly number[];
    max: number;
}) => {
    const { t } = useTranslation();
    const [hovered, setHovered] = useState<number | null>(null);

    const handleMove = (event: PointerEvent<HTMLDivElement>): void => {
        const rect = event.currentTarget.getBoundingClientRect();
        const dx = event.clientX - rect.left - rect.width / 2;
        const dy = event.clientY - rect.top - rect.height / 2;
        const radius = Math.hypot(dx, dy) / (rect.width / 2);
        if (radius < CLOCK_HIT_MIN || radius > CLOCK_HIT_MAX) {
            setHovered(null);
            return;
        }
        // atan2(dx, -dy)：0 在正上方、顺时针为正，正好对上十二格的排法。
        const turn = Math.atan2(dx, -dy) / (Math.PI * 2);
        const slot = ((Math.round(turn * 12) % 12) + 12) % 12;
        setHovered(slot);
    };

    const gradientId = `hb-dial-grad-${labelKey}`;
    const tipAngle = ((hovered ?? 0) / 12) * Math.PI * 2;

    return (
        <div
            className="hb-clock"
            onPointerMove={handleMove}
            onPointerLeave={() => setHovered(null)}
            data-hovered={hovered === null ? 'false' : 'true'}
        >
            <svg viewBox={`0 0 ${DIAL_SIZE} ${DIAL_SIZE}`} aria-hidden>
                <defs>
                    <linearGradient id={gradientId} x1="0" y1="0" x2="0" y2="1">
                        <stop offset="0%" stopColor="var(--hb-c)" />
                        <stop offset="55%" stopColor="var(--hb-b)" />
                        <stop offset="100%" stopColor="var(--hb-a)" />
                    </linearGradient>
                </defs>
                <circle className="hb-clock__face" cx={DIAL_CENTER} cy={DIAL_CENTER} r={DIAL_INNER} />
                {values.map((value, offset) => {
                    const ratio = max > 0 ? clamp01(value / max) : 0;
                    const length = ratio > 0 ? Math.max(1.6, ratio * DIAL_MAX_LEN) : 0;
                    const angle = (offset / 12) * Math.PI * 2;
                    const sin = Math.sin(angle);
                    const cos = Math.cos(angle);
                    const tickLong = offset % 3 === 0 ? 3.4 : 2.1;
                    // 刻度画在圈内侧，柱从圈外侧往外长：中间那条细线就是表盘边框。
                    const tickInner = DIAL_INNER - 1.2;
                    const tickOuter = tickInner - tickLong;
                    return (
                        <g key={offset} data-active={hovered === offset ? 'true' : undefined}>
                            <line
                                className="hb-clock__tick"
                                x1={DIAL_CENTER + tickOuter * sin}
                                y1={DIAL_CENTER - tickOuter * cos}
                                x2={DIAL_CENTER + tickInner * sin}
                                y2={DIAL_CENTER - tickInner * cos}
                            />
                            {length > 0 ? (
                                <line
                                    x1={DIAL_CENTER + (DIAL_INNER + 1.4) * sin}
                                    y1={DIAL_CENTER - (DIAL_INNER + 1.4) * cos}
                                    x2={DIAL_CENTER + (DIAL_INNER + 1.4 + length) * sin}
                                    y2={DIAL_CENTER - (DIAL_INNER + 1.4 + length) * cos}
                                    stroke={`url(#${gradientId})`}
                                    strokeWidth={2.2}
                                    strokeLinecap="round"
                                    opacity={0.5 + 0.5 * ratio}
                                />
                            ) : null}
                        </g>
                    );
                })}
            </svg>
            <span className="hb-clock__icon" aria-label={t(labelKey)} role="img">
                <Icon aria-hidden />
            </span>
            {hovered === null ? null : (
                <span
                    className="hb-clock__tip"
                    style={{
                        left: `${50 + 58 * Math.sin(tipAngle)}%`,
                        top: `${50 - 58 * Math.cos(tipAngle)}%`,
                    }}
                >
                    {hourText(from + hovered)}
                </span>
            )}
        </div>
    );
};

const HOUR_DIALS = [
    { key: 'am', from: 0, to: 12, labelKey: 'historyBoard.poster.hoursAm', Icon: Sunrise },
    { key: 'pm', from: 12, to: 24, labelKey: 'historyBoard.poster.hoursPm', Icon: Sunset },
] as const;

const clamp01 = (value: number): number => Math.min(1, Math.max(0, value));

const maxOf = (values: readonly number[]): number => values.reduce((best, value) => (value > best ? value : best), 0);

/** 时长：四舍五入到 0.1 小时，整数时不带小数点。 */
const formatHours = (heardMs: number): string => {
    const hours = Math.max(0, heardMs) / 3600000;
    return hours.toFixed(1).replace(/\.0$/u, '');
};

/**
 * 大数字按字符数缩字号：`--hb-len` 进 CSS，长度 3 时是设计稿的 88px，
 * 之后每多一位就按比例缩，单位和图标是 em 相对量，跟着一起缩。
 */
const figureLength = (length: number): CSSProperties => ({ ['--hb-len' as string]: length });

/**
 * 整点写法按语言分开，一律二十四小时制：中文「14 时」、印尼语「jam 14」、
 * 英语「14:00」——不做上午/下午的换算。
 * 拆成前缀 / 数字 / 后缀三段，好让只有数字放大加粗，单位跟正文同一档。
 */
type HourParts = { prefix: string; value: string; suffix: string };

const hourParts = (hour: number, locale: string): HourParts => {
    if (locale.startsWith('zh')) return { prefix: '', value: `${hour}`, suffix: ' 时' };
    if (locale.startsWith('in')) return { prefix: 'jam ', value: `${hour}`, suffix: '' };
    return { prefix: '', value: `${hour}`, suffix: ':00' };
};

/** 年月标签：`2026.11`；窗口跨年时写 `2025.12 – 2026.11`。 */
const windowLabel = (days: number, now: Date): string => {
    const end = `${now.getFullYear()}.${String(now.getMonth() + 1).padStart(2, '0')}`;
    if (days <= 31) return end;
    const start = new Date(now.getTime() - Math.max(1, days) * 86400000);
    if (start.getFullYear() === now.getFullYear()) return end;
    const startLabel = `${start.getFullYear()}.${String(start.getMonth() + 1).padStart(2, '0')}`;
    return `${startLabel} – ${end}`;
};

type PosterProps = {
    snapshot: HistoryBoardSnapshot;
    isDaylight?: boolean;
    /** 注入「今天」只给预览与测试用；运行时省略。 */
    now?: Date;
    /** 热力图点某一天：交给上层决定去哪儿。 */
    onOpenDay?: (day: number) => void;
    /** 热力图容器底部的「年度盘点」入口；不传就不画。 */
    onOpenYearReview?: () => void;
};

const BoardPoster = ({ snapshot, isDaylight = false, now = new Date(), onOpenDay, onOpenYearReview }: PosterProps) => {
    const { t, i18n } = useTranslation();
    const locale = i18n.language || 'zh-CN';
    const hours = formatHours(snapshot.heardMs);
    const empty = snapshot.plays === 0;

    // 图片背景：取榜首那首的封面铺满整张海报，模糊去色后垫在最底层。
    // 有图时海报不画实心底（否则图透不出来），没有封面时退回原来的渐变。
    const backdropUrl = snapshot.topTracks.find(track => track.coverUrl)?.coverUrl ?? null;

    // 整张海报的三支强调色都从这张封面取（与中控条同一套取色：extractColors + 明暗两档），
    // 取不到色才落回 CSS 里那套默认值 —— 所以海报不会永远是「默认紫」。
    const coverTheme = useCoverTheme(backdropUrl);
    const coverAccent = coverTheme ? (isDaylight ? coverTheme.light : coverTheme.dark) : null;
    const accentStyle: CSSProperties | undefined = coverAccent
        ? {
            '--hb-a': coverAccent.deep,
            '--hb-b': coverAccent.accent,
            '--hb-c': coverAccent.arc,
        } as CSSProperties
        : undefined;

    // 热力图与听歌时段共用一张卡：30 秒自动换一次，右上角图标可以手动换。
    const [slide, setSlide] = useState<'heat' | 'hours'>('heat');
    const flipSlide = useCallback(() => {
        setSlide(current => (current === 'heat' ? 'hours' : 'heat'));
    }, []);
    useEffect(() => {
        const timer = window.setInterval(() => {
            setSlide(current => (current === 'heat' ? 'hours' : 'heat'));
        }, 30_000);
        return () => window.clearInterval(timer);
    }, []);

    const hoursBuckets = snapshot.hourBuckets;
    const hoursMax = maxOf(hoursBuckets);

    // 最常听的三个整点：只取真的听过的那几个，同次数按钟点先后排。
    const favoriteHours = hoursBuckets
        .map((value, hour) => ({ hour, value }))
        .filter(entry => entry.value > 0)
        .sort((a, b) => b.value - a.value || a.hour - b.hour)
        .slice(0, 3)
        .map(entry => ({ ...entry, parts: hourParts(entry.hour, locale) }));

    // 库里是「周日在前」（Date#getDay），海报按周一到周日读。
    const weekdayOrder = [1, 2, 3, 4, 5, 6, 0] as const;
    const weekdayValues = weekdayOrder.map(day => snapshot.lifetimeWeekdayPlays[day] ?? 0);
    const weekdayMax = maxOf(weekdayValues);
    const weekdayPeak = weekdayMax > 0 ? weekdayValues.indexOf(weekdayMax) : -1;
    const weekdayLabel = new Intl.DateTimeFormat(locale, { weekday: 'short' });
    const count = (value: number): string => new Intl.NumberFormat(locale).format(value);
    const monday = new Date(2024, 0, 1); // 2024-01-01 是周一：只借它取本地化的星期名。
    const weekdayNames = weekdayOrder.map((_day, index) => weekdayLabel.format(new Date(monday.getTime() + index * 86400000)));
    // 单曲最长没有意义（一首歌就是一首歌那么长），这里要的是「一口气连着听了几首」：
    // 超过一小时换成小时，免得出现「312 分钟」这种读不出量级的数字。
    const longestSessionHours = snapshot.longestSessionMs / 3_600_000;
    const longestListenUsesHours = longestSessionHours >= 1;
    const longestListenValue = longestListenUsesHours
        ? String(Math.round(longestSessionHours * 10) / 10)
        : count(Math.max(0, Math.round(snapshot.longestSessionMs / 60_000)));
    const longestListenUnit = longestListenUsesHours
        ? t('historyBoard.hoursUnit')
        : t('historyBoard.poster.minuteUnit');

    // 「Folia 已经陪伴您」那行的第二格：有史以来播完的总曲目数。
    const completedLabel = count(snapshot.completed);
    // 两格用同一个字号：谁位数多就按谁缩，免得两个数字一大一小。
    const heroLen = Math.max(hours.length, completedLabel.length);

    return (
        <article
            className="hb-poster"
            data-history-board="poster"
            data-daylight={isDaylight ? 'true' : 'false'}
            data-empty={empty ? 'true' : 'false'}
            data-has-backdrop={backdropUrl ? 'true' : 'false'}
            style={accentStyle}
        >
            {backdropUrl ? (
                <div className="hb-backdrop" aria-hidden>
                    <img src={backdropUrl} alt="" />
                </div>
            ) : null}

            <div className="hb-aurora" aria-hidden>
                <span className="hb-aurora__blob hb-aurora__blob--a" />
                <span className="hb-aurora__blob hb-aurora__blob--b" />
                <span className="hb-aurora__blob hb-aurora__blob--c" />
            </div>

            <div className="hb-stack">
                <header className="hb-head">
                    {/* 日期在标题左侧一行，标题仍然贴右缘：抬头因此只占一行的高度，下面的卡片自然上移。 */}
                    <div className="hb-head__window">
                        <span className="hb-head__rule" aria-hidden />
                        <span>{windowLabel(snapshot.days, now)}</span>
                    </div>
                    <div className="hb-head__title">
                        <h2>{t('historyBoard.poster.title')}</h2>
                        <p>{t('historyBoard.poster.subtitle')}</p>
                    </div>
                </header>

                {empty ? (
                    <p className="hb-empty">{t('historyBoard.poster.empty')}</p>
                ) : (
                    <>
                        <section className="hb-hero">
                            <p className="hb-hero__caption">{t('historyBoard.poster.companion')}</p>
                            <p className="hb-hero__value">
                                <span className="hb-hero__figure" style={figureLength(heroLen)}>
                                    <b>{hours}</b>
                                    <span className="hb-hero__unit">{t('historyBoard.hoursUnit')}</span>
                                    <Headphones className="hb-hero__icon" size={20} strokeWidth={1.5} aria-hidden />
                                </span>
                                <span className="hb-hero__divider" aria-hidden />
                                <span className="hb-hero__figure" style={figureLength(heroLen)}>
                                    <b>{completedLabel}</b>
                                    <span className="hb-hero__unit">{t('historyBoard.poster.songUnit')}</span>
                                    <CircleCheck className="hb-hero__icon" size={20} strokeWidth={1.5} aria-hidden />
                                </span>
                            </p>
                        </section>

                        {/* 热力图与听歌时段共用一张卡，30 秒换一次；右上角那颗图标可以手动换。 */}
                        <section className="hb-carousel" data-slide={slide}>
                            <button
                                type="button"
                                className="hb-carousel__switch"
                                onClick={flipSlide}
                                aria-label={t('historyBoard.poster.carouselSwitch')}
                                title={t('historyBoard.poster.carouselSwitch')}
                            >
                                <ArrowRightLeft size={13} strokeWidth={1.6} aria-hidden />
                            </button>
                            <div
                                className="hb-slide"
                                data-active={slide === 'heat' ? 'true' : 'false'}
                                aria-hidden={slide === 'heat' ? undefined : true}
                            >
                                <p className="hb-caption">{t('historyBoard.poster.heatCaption')}</p>
                                <ErrorBoundary
                                    label="history-heatmap"
                                    fallback={<p className="hb-zone__empty">{t('crash.cardUnavailable')}</p>}
                                >
                                    <ListeningHeatmap
                                        heatmap={snapshot.heatmap}
                                        locale={locale}
                                        onOpenDay={onOpenDay}
                                        onOpenYearReview={onOpenYearReview}
                                    />
                                </ErrorBoundary>
                                <div className="hb-heat-foot">
                                    <div className="hb-figure">
                                        <p className="hb-figure__value">
                                            <b>{count(snapshot.streak.longest)}</b>
                                            <span>{t('historyBoard.poster.dayUnit')}</span>
                                        </p>
                                        <p className="hb-figure__caption">{t('historyBoard.poster.longestStreak')}</p>
                                    </div>
                                    <div className="hb-figure">
                                        <p className="hb-figure__value">
                                            <b>{longestListenValue}</b>
                                            <span>{longestListenUnit}</span>
                                        </p>
                                        <p className="hb-figure__caption">{t('historyBoard.poster.longestListen')}</p>
                                    </div>
                                    <div className="hb-weekbars">
                                        {weekdayValues.map((value, index) => (
                                            <span
                                                className="hb-weekbars__row"
                                                key={index}
                                                data-peak={index === weekdayPeak ? 'true' : undefined}
                                            >
                                                {/* 隔一天标一次：七行都写字会挤在一起。 */}
                                                <em>{index % 2 === 0 ? weekdayNames[index] : ''}</em>
                                                <i
                                                    style={{
                                                        width:
                                                            weekdayMax > 0
                                                                ? `${Math.max(3, Math.round((value / weekdayMax) * 100))}%`
                                                                : '0%',
                                                    }}
                                                />
                                            </span>
                                        ))}
                                    </div>
                                </div>
                            </div>
                            <div
                                className="hb-slide"
                                data-active={slide === 'hours' ? 'true' : 'false'}
                                aria-hidden={slide === 'hours' ? undefined : true}
                            >
                                <p className="hb-caption">{t('historyBoard.poster.hoursTitle')}</p>
                                <div className="hb-hours">
                                    <div className="hb-clocks">
                                        {HOUR_DIALS.map((dial) => (
                                            <HourDial
                                                key={dial.key}
                                                from={dial.from}
                                                labelKey={dial.labelKey}
                                                Icon={dial.Icon}
                                                values={hoursBuckets.slice(dial.from, dial.to)}
                                                max={hoursMax}
                                            />
                                        ))}
                                    </div>
                                    {favoriteHours.length === 0 ? null : (
                                        <p className="hb-favorite">
                                            <span>{t('historyBoard.poster.favoritePrefix')}</span>
                                            {favoriteHours.map((entry, index) => (
                                                <Fragment key={entry.hour}>
                                                    {index > 0 ? (
                                                        <span className="hb-favorite__sep">
                                                            {index === favoriteHours.length - 1
                                                                ? t('historyBoard.poster.favoriteLastSeparator')
                                                                : t('historyBoard.poster.favoriteSeparator')}
                                                        </span>
                                                    ) : null}
                                                    <span className="hb-favorite__time">
                                                        {entry.parts.prefix}
                                                        <span className="hb-favorite__value">
                                                            {entry.parts.value}
                                                        </span>
                                                        {entry.parts.suffix}
                                                    </span>
                                                </Fragment>
                                            ))}
                                            <span>{t('historyBoard.poster.favoriteSuffix')}</span>
                                        </p>
                                    )}
                                </div>
                            </div>
                        </section>

                        <ErrorBoundary
                            label="history-wordcloud"
                            fallback={<div className="hb-zone hb-zone--top"><p className="hb-zone__empty">{t('crash.cardUnavailable')}</p></div>}
                        >
                            <TopCloudCard cloud={snapshot.topCloud} />
                        </ErrorBoundary>
                    </>
                )}
            </div>
        </article>
    );
};

/** 还没读完库时：抬头 + 四块 6% 白色占位，不画任何 0 值（免得看起来「有数据但是零」）。 */
export const BoardPosterSkeleton = ({ isDaylight = false }: { isDaylight?: boolean }) => {
    const { t } = useTranslation();
    return (
        <article
            className="hb-poster hb-poster--pending"
            data-history-board="poster"
            data-daylight={isDaylight ? 'true' : 'false'}
            aria-busy="true"
        >
            <div className="hb-aurora" aria-hidden>
                <span className="hb-aurora__blob hb-aurora__blob--a" />
                <span className="hb-aurora__blob hb-aurora__blob--b" />
            </div>
            <div className="hb-stack">
                <header className="hb-head">
                    <div className="hb-head__title">
                        <h2>{t('historyBoard.poster.title')}</h2>
                        <p>{t('historyBoard.poster.subtitle')}</p>
                    </div>
                </header>
                <div className="hb-skeleton hb-skeleton--hero" />
                <div className="hb-skeleton hb-skeleton--chart" />
                <div className="hb-skeleton hb-skeleton--rows" />
            </div>
        </article>
    );
};

export default BoardPoster;
