import { useEffect, useState } from 'react';
import { loadPlayCounts, loadPlayEventsForDay } from '../../../../services/history/historyStats';
import { buildHistoryDayView, type HistoryDayView } from '../../../../services/history/historyRows';
import { readLocalSong } from '../../../../services/repositories/localSongRepository';
import { buildUnifiedLocalSong } from '../../../../services/playbackAdapters';
import { getPreferredLocalSongCoverUrl } from '../../../../services/localCoverAssetUrl';
import type { SongResult } from '../../../../types';

// src/components/app/overlays/history-day/useHistoryDay.ts
//
// 一天的历史：热力图点了一格之后，这个悬浮面板只读那一天的明细行。
//
// 与「一首歌的历史」分开取数是有意的：那边只读一首歌的二十行，这边读一整天；
// 两边都不该为对方的画多读一次表。`day` 变了才重读，null 时什么都不读。
//
// 行上的三个动作（喜欢 / 收藏到歌单 / 下一首播放）都要一条真的 SongResult，
// 而历史表只存 songId；所以这里顺手把出现过的歌从本地曲库读回来（按 id 逐条读，不整库扫描）。
export type HistoryDayState = {
    loading: boolean;
    data: HistoryDayView | null;
    /** 那天出现过的歌，键是 songId；曲目已离开曲库时没有这一项，行上的动作随之隐藏。 */
    songs: Map<string, SongResult>;
};

const NO_SONGS: Map<string, SongResult> = new Map();

const IDLE: HistoryDayState = { loading: false, data: null, songs: NO_SONGS };

const resolveSongs = async (songIds: readonly string[]): Promise<Map<string, SongResult>> => {
    if (songIds.length === 0) return NO_SONGS;
    const resolved = await Promise.all(songIds.map(async (songId) => {
        try {
            const localSong = await readLocalSong(songId);
            if (!localSong) return null;
            const song = buildUnifiedLocalSong({
                localSong,
                matchedSong: null,
                coverUrl: getPreferredLocalSongCoverUrl(localSong),
                preferOnlineMetadata: false,
            });
            return [songId, song] as const;
        } catch (error) {
            console.error('[History] that song could not be resolved:', error);
            return null;
        }
    }));
    const songs = new Map<string, SongResult>();
    resolved.forEach((entry) => {
        if (entry) songs.set(entry[0], entry[1]);
    });
    return songs;
};

export const useHistoryDay = (day: number | null): HistoryDayState => {
    const [state, setState] = useState<HistoryDayState>(IDLE);

    useEffect(() => {
        if (day === null) {
            setState(IDLE);
            return undefined;
        }
        let cancelled = false;
        setState({ loading: true, data: null, songs: NO_SONGS });
        const read = async () => {
            try {
                const [events, counts] = await Promise.all([loadPlayEventsForDay(day), loadPlayCounts()]);
                const view = buildHistoryDayView({ day, events, counts });
                const songs = await resolveSongs([...new Set(events.map(event => event.songId))]);
                if (cancelled) return;
                setState({ loading: false, data: view, songs });
            } catch (error) {
                console.error('[History] that day could not be read:', error);
                if (!cancelled) setState({ loading: false, data: null, songs: NO_SONGS });
            }
        };
        void read();
        return () => {
            cancelled = true;
        };
    }, [day]);

    return state;
};
