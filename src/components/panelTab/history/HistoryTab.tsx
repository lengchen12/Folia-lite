import React from 'react';
import { useTranslation } from 'react-i18next';
import { ListMusic } from 'lucide-react';
import { EmptyState } from '../shell/EmptyState';
import { usePlaybackStore } from '../../../stores/usePlaybackStore';
import { localHistorySongIdOf } from '../../../services/history/playTracker';
import { clockOf, dayLabelOf, lengthOf } from '../../../services/history/historyRows';
import { useSongHistory } from './useSongHistory';

// src/components/panelTab/history/HistoryTab.tsx
// The panel's history tab: this one song's own listens, newest first, at most twenty.
//
// 这一页曾经是「图书馆的九个块」（月趋势、总计、连续、小时、周几、三张榜、最近播放）。看板上长
// 出海报之后它退休了——同一批行在两个地方折成两种图画，迟早互相矛盾，而海报本来就是给人读的。
// 「某一天的全部历史」也不再属于这里：它变成一个独立悬浮面板（overlays/history-day）。
// 现在这一页只回答一个问题：这首歌我听过几次。
//
// 曲目 id 用 `localHistorySongIdOf`：历史行认的是**曲库 id**（`localRef.songId`），
// 而 `SongResult.id` 是播放用的媒体 id，两者在本地歌上并不相等——用后者查，永远是空列表。

const SongHistory: React.FC<{ songId: string | null }> = ({ songId }) => {
    const { t } = useTranslation();
    const { loading, data } = useSongHistory(songId);

    if (loading) return <p className="text-[11px] leading-4 text-[color:var(--st-t3)]">{t('history.loading')}</p>;
    if (!data) return <p className="text-[11px] leading-4 text-[color:var(--st-t3)]">{t('history.unavailable')}</p>;
    if (data.listens.length === 0) {
        return <EmptyState icon={<ListMusic size={28} />}>{t('history.song.empty')}</EmptyState>;
    }

    return (
        <div className="space-y-3 pb-2">
            <p className="text-[11px] leading-4 text-[color:var(--st-t3)]">
                {t('history.song.summary', {
                    plays: data.plays,
                    minutes: Math.round(data.heardMs / 60000),
                    finished: data.finished,
                })}
            </p>
            <ul className="space-y-1">
                {data.listens.map(row => (
                    <li key={row.id} className="flex items-baseline gap-2">
                        <span className="w-10 shrink-0 text-[10px] leading-4 tabular-nums text-[color:var(--st-t3)]">
                            {dayLabelOf(row.startedAt)}
                        </span>
                        <span className="w-10 shrink-0 text-[10px] leading-4 tabular-nums text-[color:var(--st-t3)]">
                            {clockOf(row.startedAt)}
                        </span>
                        <span className="min-w-0 flex-1 truncate text-[12px] leading-4 tabular-nums text-[color:var(--st-t2)]">
                            {lengthOf(row.heardMs)}
                        </span>
                        {!row.finished && (
                            <span className="shrink-0 rounded-full bg-current/10 px-1.5 text-[10px] leading-4 text-[color:var(--st-t3)]">
                                {t('history.unfinished')}
                            </span>
                        )}
                    </li>
                ))}
            </ul>
        </div>
    );
};

const HistoryTab: React.FC = () => {
    const currentSong = usePlaybackStore(state => state.currentSong);
    return <SongHistory songId={localHistorySongIdOf(currentSong)} />;
};

export default HistoryTab;
