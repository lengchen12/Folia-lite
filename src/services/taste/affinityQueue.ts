// src/services/taste/affinityQueue.ts
// 把喜爱度接到队列生成上（S4）。默认关闭：总开关关着、或这个队列开关关着，都返回 null，
// 调用方照旧走 playCount 那条老路，听感与今天完全一致。
//
// 抽哪几首由 `sampleQueue`（S1 的纯函数）决定：探索比例取自设置页的「探索比例」（默认 15%），
// 「熟悉」按喜爱度权重抽，「陌生」把权重反过来（越不喜欢越容易被抽到）并且不会低于 60% 的探索下限。
// 随机模式不走这里 —— 它的定义就是「无视分数、全库均匀」，返回 null 交给旧路径。

import type { LocalSong } from '../../types';
import type { MachineQueueMode } from '../../types/playback';
import type { QueueCandidate } from './affinityModel';
import { dayOf } from '../history/historyDay';
import { loadPlayCounts } from '../history/historyStats';
import { neutralAffinity, affinityWeight, sampleQueue } from './affinityModel';
import { readAffinityMap } from './affinityStore';
import { affinityQueueEnabled, readAffinityOptions, useAffinitySettingsStore } from '../../stores/useAffinitySettingsStore';

/** 每种模式的探索比例下限：「熟悉」听设置（0 = 不设下限），「陌生」60%。 */
export const AFFINITY_EXPLORATION_FLOOR: Record<'familiar' | 'stranger', number> = {
    familiar: 0,
    stranger: 0.6,
};

/**
 * 这一次抽队留多少比例给探索池（没听过 / 很久没听 / 曝光不足的歌）。
 *
 * 设置页那个「探索比例」（5% / 15% / 30%）只对「熟悉」生效：「陌生」这个模式的全部意义就是抽不熟的歌，
 * 把滑杆调到 5% 会让它退化成「把听过的歌再抽一遍」，所以它有自己的 60% 下限。
 * 随机模式不到这里（见 `drawAffinityQueue` 的第一行）。
 */
export const explorationFor = (mode: 'familiar' | 'stranger', share: number): number => {
    const base = Number.isFinite(share) ? Math.min(1, Math.max(0, share)) : 0;
    return Math.max(base, AFFINITY_EXPLORATION_FLOOR[mode]);
};

export interface AffinityQueueInput {
    mode: MachineQueueMode;
    library: readonly LocalSong[];
    size: number;
    /**
     * 只在这些歌里抽。调用方传的是 `poolForMode` 的结果，所以「熟悉」不会因为开着喜爱度队列就
     * 从全库抽到陌生歌——池子的定义只有一处，两条抽取路径都读它。
     */
    pool?: readonly LocalSong[];
    /** 测试用：固定随机种子，便于断言抽到了谁。 */
    seed?: number;
    now?: number;
}

const artistOf = (song: LocalSong): string =>
    song.importedMetadata.artistNames.at(0)?.trim() ?? '';

/**
 * 按喜爱度抽 `size` 首。`null` 表示「这次不该我管」——开关关着、随机模式、或抽不出东西，
 * 调用方据此落回原来的 `drawQueue`。
 */
export const drawAffinityQueue = async ({
    mode,
    library,
    size,
    pool,
    seed,
    now = Date.now(),
}: AffinityQueueInput): Promise<LocalSong[] | null> => {
    if (mode === 'shuffle') return null;
    if (!affinityQueueEnabled()) return null;
    const source = pool && pool.length > 0 ? pool : library;
    if (size <= 0 || source.length === 0) return null;

    const settings = useAffinitySettingsStore.getState();
    if (!settings.enabled) return null;

    const [counts, rows] = await Promise.all([loadPlayCounts(), readAffinityMap()]);
    const opts = readAffinityOptions();
    const today = dayOf(now);
    const basis = Math.min(1, Math.max(0, settings.tasteBasis / 100));

    const candidates: QueueCandidate[] = source.map((song) => {
        const row = rows.get(song.id) ?? neutralAffinity(song.id, today);
        const weight = affinityWeight(row, today, opts, basis);
        return {
            songId: song.id,
            artist: artistOf(song),
            // 陌生模式把权重翻过来：越不熟/越不喜欢，越容易被抽到。
            weight: mode === 'stranger' ? Math.max(0.02, 1 - weight) : weight,
            plays: counts.get(song.id)?.plays ?? 0,
            lastPlayedAt: counts.get(song.id)?.lastPlayedAt ?? 0,
        };
    });

    const sampled = sampleQueue(candidates, {
        size,
        exploration: explorationFor(mode, settings.exploration),
        tasteBasis: basis,
        seed: seed ?? now,
        maxArtistStreak: 2,
        today,
    });
    if (sampled.length === 0) return null;

    const byId = new Map(source.map(song => [song.id, song]));
    const picked: LocalSong[] = [];
    for (const candidate of sampled) {
        const song = byId.get(candidate.songId);
        if (song) picked.push(song);
    }
    return picked.length > 0 ? picked : null;
};
