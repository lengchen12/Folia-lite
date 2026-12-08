// src/services/queueDraw/drawTrace.ts
// 「为什么抽到这一批」的账本。
//
// 抽取本身只需要池子和随机数，事后没人能解释「熟悉」为什么给了这几首。这里把一次抽取的输入、池子的构成、
// 以及每首被抽中的歌当时的计数与分数留在内存里（最近 20 次），同时写一行到日志：日志进 folia.log，
// 开发时也可以在控制台调用 `__queueDrawTraces()` 拿结构化结果。
//
// 只记录、不参与抽取：本模块从不改变抽取结果。

import { familiarityOf } from '../discover/familiarity';
import type { LocalSong } from '../../types';
import type { MachineQueueMode } from '../../types/playback';
import type { QueueDrawSize, QueueDrawTier } from './sizes';

const TRACE_LIMIT = 20;
const LOGGED_SONGS = 12;
const MINUTE = 60_000;

export type DrawTraceSong = {
    id: string;
    name: string;
    /** 终身播放次数（`local_music.playCount`）。 */
    plays: number;
    completed: number;
    heardMinutes: number;
    /** 距今多少天播放过；从未播过是 null。 */
    daysSincePlayed: number | null;
    /** 与歌单页同一份分数（0..100）。 */
    score: number;
};

export type DrawTrace = {
    id: string;
    at: number;
    mode: MachineQueueMode;
    size: QueueDrawSize;
    targetSongs: number;
    /** 池子里有多少首（上限 8 倍抽取量或下限 9）。 */
    pool: number;
    /** 曲库里过了「熟悉」线的有多少首；别的模式是 null。 */
    familiarQualified: number | null;
    /** 池子的来源：熟悉线之上 / 没有一首够格时退回全库 / 口味队列 / 队列模式不筛。 */
    source: 'familiar-line' | 'whole-library-fallback' | 'taste-queue' | 'not-applicable';
    drawn: number;
    songs: DrawTraceSong[];
};

const traces: DrawTrace[] = (() => {
    // 账本挂在 window 上，而不是模块作用域：dev 里的 HMR 会给同一个文件留下几份模块实例
    // （`?t=` 与被改前的），它们各自的模块变量互不相通，账本就会「抽了但查不到」。挂在 window 上，
    // 无论哪一份实例记账，读出来的都是同一个数组；生产构建里也只有一份，等于原地不动。
    const key = '__foliaQueueDrawTraces';
    const shared = globalThis as unknown as Record<string, unknown>;
    if (!Array.isArray(shared[key])) shared[key] = [];
    return shared[key] as DrawTrace[];
})();
let sequence = 0;

const numberOrZero = (value: number | undefined): number => (
    typeof value === 'number' && Number.isFinite(value) ? value : 0
);

const describeSong = (song: LocalSong, now: number): DrawTraceSong => ({
    id: song.id,
    name: song.title,
    plays: numberOrZero(song.playCount),
    completed: numberOrZero(song.completedCount),
    heardMinutes: Math.round(numberOrZero(song.totalHeardMs) / MINUTE),
    daysSincePlayed: numberOrZero(song.lastPlayedAt) > 0
        ? Math.max(0, Math.round((now - numberOrZero(song.lastPlayedAt)) / (24 * 60 * MINUTE)))
        : null,
    score: Math.round(familiarityOf(song, now)),
});

export type RecordMachineDrawInput = {
    mode: MachineQueueMode;
    size: QueueDrawSize;
    tier: QueueDrawTier;
    /** `startMachineQueue` 拿到的曲库快照：只用来算「有多少首过了熟悉线」，不参与这一次的结果。 */
    library: readonly LocalSong[];
    drawn: readonly LocalSong[];
    /** 这次抽取的池子有多大（熟悉的池就是过线的那些）。 */
    poolSize: number;
    /** 过了「熟悉」线的分数，用来解释池子为什么这么小。 */
    familiarThreshold: number;
    /** 覆盖自动判断的来源（口味队列那条路会传 `'taste-queue'`）。 */
    source?: DrawTrace['source'];
    now?: number;
};

/** 记一次抽取，并写一行到日志。返回这次记账的 id，方便和日志对上。 */
export const recordMachineDraw = ({
    mode,
    size,
    tier,
    library,
    drawn,
    poolSize,
    familiarThreshold,
    source: sourceOverride,
    now = Date.now(),
}: RecordMachineDrawInput): string => {
    sequence += 1;
    const familiarQualified = mode === 'familiar'
        ? library.filter(song => familiarityOf(song, now) >= familiarThreshold).length
        : null;
    const source: DrawTrace['source'] = sourceOverride ?? (mode !== 'familiar'
        ? 'not-applicable'
        : (familiarQualified ?? 0) > 0 ? 'familiar-line' : 'whole-library-fallback');

    const trace: DrawTrace = {
        id: `draw-${sequence}`,
        at: now,
        mode,
        size,
        targetSongs: tier.songs,
        pool: poolSize,
        familiarQualified,
        source,
        drawn: drawn.length,
        songs: drawn.slice(0, LOGGED_SONGS).map(song => describeSong(song, now)),
    };
    traces.push(trace);
    if (traces.length > TRACE_LIMIT) traces.splice(0, traces.length - TRACE_LIMIT);

    const label = mode === 'familiar' ? '熟悉' : mode === 'stranger' ? '陌生' : '随机';
    const poolNote = trace.source === 'familiar-line'
        ? `熟悉线 ${familiarThreshold} 分以上共 ${familiarQualified} 首，池 ${poolSize} 首`
        : trace.source === 'whole-library-fallback'
            ? `没有一首过 ${familiarThreshold} 分，退回全库，池 ${poolSize} 首`
            : trace.source === 'taste-queue' ? `口味队列，${poolSize} 首` : `全库，池 ${poolSize} 首`;
    console.info(
        `[queue-draw] ${trace.id} ${label} · 目标 ${tier.songs} 首 · ${poolNote} · 抽中 ${trace.drawn} 首\n`
        + trace.songs.map(song => (
            `  · ${song.name} — ${song.plays} 次 · 完播 ${song.completed} · `
            + `${song.heardMinutes} 分 · ${song.daysSincePlayed === null ? '没播过' : `${song.daysSincePlayed} 天前`} · `
            + `${song.score} 分`
        )).join('\n'),
    );

    return trace.id;
};

/** 最近的抽取记录，最新的在最后。 */
export const readDrawTraces = (): readonly DrawTrace[] => traces;

// 开发时在控制台敲 `__queueDrawTraces()` 就能看到最近几次抽取的解释；正式包里不挂。
if (import.meta.env.DEV && typeof window !== 'undefined') {
    (window as unknown as { __queueDrawTraces?: typeof readDrawTraces }).__queueDrawTraces = readDrawTraces;
}
