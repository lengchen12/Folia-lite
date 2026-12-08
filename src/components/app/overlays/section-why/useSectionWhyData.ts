import { useEffect, useState } from 'react';
import { appDatabase } from '../../../../services/appDatabase';
import { affinityWeight } from '../../../../services/taste/affinityModel';
import { readAffinityMap } from '../../../../services/taste/affinityStore';
import { familiarityOf } from '../../../../services/discover/familiarity';
import { dayOf } from '../../../../services/history/historyDay';
import { readAffinityOptions, useAffinitySettingsStore } from '../../../../stores/useAffinitySettingsStore';
import type { LocalSong, SongResult } from '../../../../types';
import { getPlaybackSourceRef } from '../../../../utils/appPlaybackGuards';

// src/components/app/overlays/section-why/useSectionWhyData.ts
// 一组歌的「为什么在这里」：每行一首歌，打分与计数都现读，不缓存 —— 这个面板是问句，
// 不是列表，读完就关，下一次打开应当是新数字。
//
// 打分优先用口味模型（song_affinity 的衰减权重，与队列抽样同一函数），没有模型行时退回
// 熟悉度公式（familiarity.ts），这样没开过口味模型的人也看得到一个说得通的数。

export type SectionWhyRow = {
    id: string;
    title: string;
    artist: string;
    /** 0–100, from the taste model when the song has a row there, otherwise familiarity. */
    score: number;
    /** Which of the two the score is: the panel says so, so a number is never unexplained. */
    scoreSource: 'taste' | 'familiarity' | 'none';
    plays: number;
    completed: number;
    heardMs: number;
    lastPlayedAt: number;
    addedAt: number;
};

const artistOf = (song: LocalSong | undefined, fallback: SongResult) => {
    const names = song?.importedMetadata.artistNames;
    if (names && names.length > 0) return names.join(', ');
    return fallback.artists.map(artist => artist.name).join(', ');
};

export const useSectionWhyData = (songs: SongResult[] | null): { loading: boolean; rows: SectionWhyRow[] } => {
    const [loading, setLoading] = useState(false);
    const [rows, setRows] = useState<SectionWhyRow[]>([]);

    useEffect(() => {
        if (!songs || songs.length === 0) {
            setRows([]);
            setLoading(false);
            return;
        }

        // 卸载后别再 setState：用对象包着存，TS 不会把裸的 let 布尔收窄成字面量 true。
        const alive = { current: true };
        setLoading(true);

        void (async () => {
            // `local_music` 的主键是曲库里的 mediaId，不是播放用的 `local:<mediaId>` 键：
            // 拿后者去 bulkGet 会一首也读不到，整个面板只剩破折号。
            const ids = songs.map(song => getPlaybackSourceRef(song).mediaId);
            const settings = useAffinitySettingsStore.getState();
            const [records, affinity] = await Promise.all([
                appDatabase.local_music.bulkGet(ids).catch(() => []),
                settings.enabled ? readAffinityMap().catch(() => null) : Promise.resolve(null),
            ]);
            if (!alive.current) return;

            const now = Date.now();
            const today = dayOf(now);
            const options = readAffinityOptions();
            const basis = settings.tasteBasis / 100;
            const byId = new Map<string, LocalSong>();
            for (const record of records) {
                if (record) byId.set(record.id, record);
            }

            setRows(songs.map((song, index) => {
                const id = ids[index];
                const record = byId.get(id);
                const tasteRow = affinity?.get(id);
                const familiarity = record ? familiarityOf(record, now) : 0;
                // 两个数要能放在同一列：`affinityWeight` 是 0..1 的抽样权重，`familiarityOf` 是
                // 0..100 的分数，乘一百之后这条列才是「越高越靠前」的意思。
                const score = tasteRow
                    ? Math.round(affinityWeight(tasteRow, today, options, basis) * 100)
                    : Math.round(familiarity);
                return {
                    id,
                    title: record?.title || song.name || id,
                    artist: artistOf(record, song),
                    score,
                    scoreSource: tasteRow ? 'taste' : record ? 'familiarity' : 'none',
                    plays: record?.playCount ?? 0,
                    completed: record?.completedCount ?? 0,
                    heardMs: record?.totalHeardMs ?? 0,
                    lastPlayedAt: record?.lastPlayedAt ?? 0,
                    addedAt: record?.addedAt ?? 0,
                };
            }));
            setLoading(false);
        })();

        return () => { alive.current = false; };
    }, [songs]);

    return { loading, rows };
};
