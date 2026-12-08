import { useEffect, useState } from 'react';
import { loadPlayEventsForSong } from '../../../services/history/historyStats';
import { buildHistorySongView, type HistorySongView } from '../../../services/history/historyRows';

// src/components/panelTab/history/useSongHistory.ts
// 一首歌自己的播放历史：面板的「历史」页签默认就画这个，最多 20 条。
//
// 取数走 `[songId+startedAt]` 复合索引，所以切歌只是换一次主键区间读；songId 为 null 时什么都不读。

export type SongHistoryState = {
    loading: boolean;
    data: HistorySongView | null;
};

const IDLE: SongHistoryState = { loading: false, data: null };

export const SONG_HISTORY_LIMIT = 20;

export const useSongHistory = (songId: string | null): SongHistoryState => {
    const [state, setState] = useState<SongHistoryState>(IDLE);

    useEffect(() => {
        if (!songId) {
            setState(IDLE);
            return undefined;
        }
        let cancelled = false;
        setState({ loading: true, data: null });
        const read = async () => {
            try {
                const events = await loadPlayEventsForSong(songId, SONG_HISTORY_LIMIT);
                if (!cancelled) setState({ loading: false, data: buildHistorySongView({ songId, events }) });
            } catch (error) {
                console.error('[History] that song could not be read:', error);
                if (!cancelled) setState({ loading: false, data: null });
            }
        };
        void read();
        return () => {
            cancelled = true;
        };
    }, [songId]);

    return state;
};
