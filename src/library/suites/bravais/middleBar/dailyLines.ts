// src/library/suites/bravais/middleBar/dailyLines.ts
//
// 「此刻说什么」的取用规则：**纯函数 + 按 [会话 × 时段 × 10 分钟] 做种子**。
//
// - 时段：0–24 按 8 段切，边界 `[start, end)`，正好铺满，没有空洞。
// - 每 10 分钟换一次：种子里的 `bucket` 就是「距 epoch 的第几个 10 分钟」。
// - 重开应用就换：种子里混了模块级的 `SESSION_SEED`（进程启动时随机一次）。
//   同一次运行里重新挂载组件**不会**换（切页签时文字乱跳才是 bug）。
// - 跨段换：时段一变，问候语和一言一起换；组件不重挂载，只换文案。
// - 不用 localStorage、不用定时器（定时器在 useDailyLine 里）、不发请求。
//
// 数据在 dailyLines.data.ts（由 pools/pools.json 生成，不要手改）。
// 三路来源：`pool`（默认，永远可用）/ `ai` / `api`——后两路由调用方注入，本文件不发请求
// （AGENTS.md 的零出网约束：真要走网络必须先过 check-offline 白名单）。

import { DAILY_LINES } from './dailyLines.data';

export type PeriodId = 'dawn' | 'morning' | 'forenoon' | 'noon' | 'afternoon' | 'dusk' | 'evening' | 'night';

export type Period = {
    id: PeriodId;
    label: string;
    /** 含。 */
    start: number;
    /** 不含；night 是 24。 */
    end: number;
};

export const PERIODS: readonly Period[] = [
    { id: 'dawn', label: '凌晨', start: 0, end: 5 },
    { id: 'morning', label: '早上', start: 5, end: 8 },
    { id: 'forenoon', label: '上午', start: 8, end: 11 },
    { id: 'noon', label: '中午', start: 11, end: 13 },
    { id: 'afternoon', label: '下午', start: 13, end: 17 },
    { id: 'dusk', label: '傍晚', start: 17, end: 19 },
    { id: 'evening', label: '晚上', start: 19, end: 22 },
    { id: 'night', label: '夜间', start: 22, end: 24 },
];

/** 文案轮换周期：10 分钟。 */
export const ROTATE_MS = 10 * 60 * 1000;

/**
 * 会话种子：模块加载时随机一次。进程重启 → 新的一场 → 文案跟着换；
 * 同一次运行里反复挂载组件 → 种子不变 → 画面不跳。
 */
const SESSION_SEED: string = Math.random().toString(36).slice(2, 10);

/** 找不到就退回 evening：宁可说「晚上好」，也不要吐一句英文 key 出来。 */
export function periodForHour(hour: number): Period {
    const found = PERIODS.find((period) => hour >= period.start && hour < period.end);
    return found ?? PERIODS[6];
}

/** 本地日期键 `YYYY-MM-DD`（用本地时区，跟用户看到的日期一致）。 */
export function dateKey(date: Date): string {
    const y = date.getFullYear();
    const m = `${date.getMonth() + 1}`.padStart(2, '0');
    const d = `${date.getDate()}`.padStart(2, '0');
    return `${y}-${m}-${d}`;
}

/** 距 epoch 的第几个 10 分钟；跨桶就换文案。 */
export function rotationBucket(date: Date): number {
    return Math.floor(date.getTime() / ROTATE_MS);
}

/** FNV-1a 32 位：同一串种子永远同一结果，跨平台一致。 */
export function hashSeed(seed: string): number {
    let hash = 0x811c9dc5;
    for (let i = 0; i < seed.length; i += 1) {
        hash ^= seed.charCodeAt(i);
        hash = Math.imul(hash, 0x01000193);
    }
    return hash >>> 0;
}

/** 从池子里按种子取一条；空数组返回空串，调用方不必判空。 */
export function pickBySeed<T>(list: readonly T[], seed: string): T | undefined {
    if (list.length === 0) return undefined;
    return list[hashSeed(seed) % list.length];
}

export type DailyLine = {
    period: Period;
    greeting: string;
    quote: string;
    /** 这条文案属于哪个 10 分钟桶；调用方用它判断要不要重新取。 */
    bucket: number;
};

/**
 * 取「此刻这句话」。`now` 可注入，测试里固定时间就能断言。
 * 返回的 quote 可能含 `\n`——渲染端靠 `white-space: pre-line`，不要自己 replace。
 *
 * 同一个 (会话, 时段, 10 分钟桶) 必得同一条：组件重渲染、父级重渲染都不会闪。
 */
export function resolveDailyLine(now: Date = new Date()): DailyLine {
    const period = periodForHour(now.getHours());
    const bucket = rotationBucket(now);
    const pool = DAILY_LINES[period.id];
    const seed = `${SESSION_SEED}|${dateKey(now)}|${period.id}|${bucket}`;
    return {
        period,
        bucket,
        greeting: pickBySeed(pool.greetings, `${seed}|greeting`) ?? '你好',
        quote: pickBySeed(pool.quotes, `${seed}|quote`) ?? '',
    };
}
