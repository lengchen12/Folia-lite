import React, { useMemo } from 'react';
import { useTranslation } from 'react-i18next';
import { CalendarDays, ListPlus, Star, X } from 'lucide-react';
import { heatmapDayToDate } from '../../../../services/history/historyHeatmap';
import { clockOf } from '../../../../services/history/historyRows';
import { useAppViewStore } from '../../../../stores/useAppViewStore';
import { toggleLocalFavorite } from '../../../../services/localFavorites';
import { RatingHeart } from '../../../ui/RatingHeart';
import { useLocalRatings } from '../../../../hooks/useLocalFavorites';
import { canOpenPlaylistPickerFor, openAddSongsToPlaylist } from '../../../../stores/useAddToPlaylistStore';
import { appendToPlayQueue, playSongNow } from '../../../../player/playerCommands';
import { setStatusMessage } from '../../../../stores/useStatusMessageStore';
import { useHistoryDay } from './useHistoryDay';
import { FloatingPanelFrame } from '../../../floating-base/FloatingPanelFrame';
import './historyDayPanel.css';

// src/components/app/overlays/history-day/HistoryDayPanel.tsx
//
// 热力图点一格之后浮出来的「那一天」面板。
//
// 它曾经寄生在侧边面板的「历史」页签里：点一格要先把面板打开、把页签切过去，读完一天的行，
// 关面板时还要把「哪一天」清掉，免得下次打开历史页停在上次那天。那套状态机只服务一个临时
// 问答，而侧边面板的「历史」页签现在回答的是另一件事（这首歌的历史）。拆成悬浮面板之后，
// 点一格就是点一格：浮出来、看完、Esc 关掉，与侧边面板互不相干。
//
// 结构交给 FloatingPanelFrame（幕布、居中、玻璃、Esc），这里只留内容；
// 「最多开一个」由 frame 里的 useFloatingPanelHost 负责。
// 行样式与「播放队列」同一套（时钟列 + 一行标题歌手 + 右侧动作），见 historyDayPanel.css。
type HistoryDayPanelProps = {
    isDaylight: boolean;
};

const HistoryDayPanel: React.FC<HistoryDayPanelProps> = ({ isDaylight }) => {
    const { t, i18n } = useTranslation();
    const day = useAppViewStore(state => state.historyDay);
    const setHistoryDay = useAppViewStore(state => state.setHistoryDay);
    const { loading, data, songs } = useHistoryDay(day);
    const songRatings = useLocalRatings();

    const title = useMemo(() => {
        if (day === null) return '';
        return new Intl.DateTimeFormat(i18n.language, {
            year: 'numeric',
            month: 'long',
            day: 'numeric',
            timeZone: 'UTC',
        }).format(heatmapDayToDate(day));
    }, [day, i18n.language]);

    return (
        <FloatingPanelFrame
            id="history-day"
            open={day !== null}
            onClose={() => setHistoryDay(null)}
            isDaylight={isDaylight}
            label={title}
            className="hdp"
            testId="history-day-panel"
        >
            <header className="hdp__head">
                <CalendarDays size={15} aria-hidden />
                <span className="hdp__title">
                    {title}
                    {data && <span className="hdp__count">{data.plays}</span>}
                </span>
                <button
                    type="button"
                    className="hdp__button"
                    onClick={() => setHistoryDay(null)}
                    aria-label={t('history.day.close')}
                    title={t('history.day.close')}
                >
                    <X size={15} />
                </button>
            </header>

            {data && (
                <p className="hdp__summary">
                    {t('history.day.summary', {
                        plays: data.plays,
                        minutes: Math.round(data.heardMs / 60000),
                        songs: data.songCount,
                    })}
                </p>
            )}

            <div className="hdp__body">
                {loading && <p className="hdp__note">{t('history.loading')}</p>}
                {!loading && !data && <p className="hdp__note">{t('history.unavailable')}</p>}
                {!loading && data && data.listens.length === 0 && <p className="hdp__note">{t('history.day.empty')}</p>}
                {!loading && data && data.listens.length > 0 && (
                    <ul className="hdp__list">
                        {data.listens.map(row => {
                            const song = songs.get(row.songId);
                            const rating = songRatings.get(row.songId) ?? null;
                            const liked = rating !== null;
                            const canSave = Boolean(song && canOpenPlaylistPickerFor(song));
                            return (
                                <li
                                    key={row.id}
                                    className="hdp__row"
                                    data-playable={song ? 'true' : undefined}
                                    onClick={song ? () => { playSongNow(song); } : undefined}
                                >
                                    <span className="hdp__clock">{clockOf(row.startedAt)}</span>
                                    <span className="hdp__text">
                                        <span className="hdp__label">{row.name}</span>
                                        {row.artist && <span className="hdp__artist">{row.artist}</span>}
                                        {!row.finished && <span className="hdp__tag">{t('history.unfinished')}</span>}
                                    </span>
                                    <span className="hdp__actions">
                                        <button
                                            type="button"
                                            className={`hdp__icon ${liked ? 'is-on' : ''}`}
                                            aria-pressed={liked}
                                            data-tip={t('options.playerControlSlotAction_like')}
                                            aria-label={t('options.playerControlSlotAction_like')}
                                            onClick={(event) => {
                                                event.stopPropagation();
                                                void toggleLocalFavorite(row.songId);
                                            }}
                                        >
                                            <RatingHeart rating={rating} size={18} />
                                        </button>
                                        {canSave && song && (
                                            <button
                                                type="button"
                                                className="hdp__icon"
                                                data-tip={t('options.playerControlSlotAction_addToPlaylist')}
                                                aria-label={t('options.playerControlSlotAction_addToPlaylist')}
                                                onClick={(event) => {
                                                    event.stopPropagation();
                                                    openAddSongsToPlaylist([song]);
                                                }}
                                            >
                                                <Star size={14} />
                                            </button>
                                        )}
                                        {song && (
                                            <button
                                                type="button"
                                                className="hdp__icon hdp__icon--quiet"
                                                data-tip={t('queue.playNext')}
                                                aria-label={t('queue.playNext')}
                                                onClick={(event) => {
                                                    event.stopPropagation();
                                                    if (!appendToPlayQueue([song], { next: true })) return;
                                                    setStatusMessage({
                                                        type: 'success',
                                                        text: t('status.queuePlayNext', { name: row.name }),
                                                        nonce: Date.now(),
                                                        durationMs: 1600,
                                                    });
                                                }}
                                            >
                                                <ListPlus size={14} />
                                            </button>
                                        )}
                                    </span>
                                </li>
                            );
                        })}
                    </ul>
                )}
            </div>
        </FloatingPanelFrame>
    );
};

export default HistoryDayPanel;
