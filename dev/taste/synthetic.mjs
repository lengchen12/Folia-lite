#!/usr/bin/env node
// 合成一段「像真的」的收听历史，给 S3 的工装一个不依赖用户数据的可重复 fixture。
//
// 它不试图模拟 Folia 的全部行为，只模拟评测关心的三件事：
//   - 口味有长期差异（`quality` 高的歌更容易被听完）；
//   - 听歌是分会话的（30 分钟安静之后算新会话，会话帽才会轮换）；
//   - 偶尔随机探索（否则历史里只有喜欢的歌，评测没有对照组）。
//
// 同一个 seed 必须给出同一段历史——报告里的数字才可比。

/** mulberry32：与 affinityModel 里同一个算法，保证这套工装不引任何依赖。 */
const seededRandom = (seed) => {
    let state = seed >>> 0;
    return () => {
        state = (state + 0x6d2b79f5) >>> 0;
        let t = state;
        t = Math.imul(t ^ (t >>> 15), t | 1);
        t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
        return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
};

const DAY = 86_400_000;
const MINUTE = 60_000;

const pick = (random, list) => list[Math.floor(random() * list.length)];
const between = (random, min, max) => min + random() * (max - min);

const clamp01 = (value) => Math.min(1, Math.max(0, value));

/**
 * 三档「听歌方式」。这是 fixture 的**假设**，不是真实分布；报告里必须原样印出来。
 *
 * - `normal`：坐下来听歌，多数能听完（完成率 ~55–75%），跳过时常用「下一首」按钮。
 * - `sampler`：按 2026-11-22 那份三天调试数据的形状校准的——完成率 ~20%、
 *   中位听到比例 ~12%、绝大多数以 `replaced` 结束（Vite 热重载、换队列、点别的歌）。
 * - `mixed`：一半一半，用来看两档之间结论有没有翻转。
 *
 * `finishRate` 是 quality=0.5 时的听完概率，`finishBias` 是 quality 每偏 0.5 带来的增量。
 */
export const SYNTHETIC_PROFILES = {
    normal: {
        label: '正常听歌',
        finishRate: 0.4,
        finishBias: 0.5,
        quickOfSkips: 0.45,
        quickSpan: [0.01, 0.12],
        midSpan: [0.12, 0.9],
        quickReason: 'skipped',
        skipReason: 'skipped',
    },
    mixed: {
        label: '混合（一半正常、一半扫歌）',
        finishRate: 0.26,
        finishBias: 0.4,
        quickOfSkips: 0.62,
        quickSpan: [0.01, 0.16],
        midSpan: [0.16, 0.8],
        quickReason: 'skipped',
        skipReason: 'replaced',
    },
    sampler: {
        label: '扫歌/调试（按真实调试数据校准）',
        finishRate: 0.1,
        finishBias: 0.24,
        quickOfSkips: 0.78,
        quickSpan: [0.02, 0.2],
        midSpan: [0.2, 0.55],
        // 真实调试数据里 96.6% 以 replaced 结束（热重载、换队列、点别的歌），连秒切也是。
        quickReason: 'replaced',
        skipReason: 'replaced',
    },
};

const profileOf = (name) => SYNTHETIC_PROFILES[name] ?? SYNTHETIC_PROFILES.normal;

/**
 * @param {object} [options]
 * @param {number} [options.songs] 曲库大小
 * @param {number} [options.days] 历史跨多少天
 * @param {number} [options.seed] 随机种子
 * @param {number} [options.sessionsPerDay] 每天最多几个会话
 * @param {number} [options.exploreShare] 每个会话里随机点歌的比例
 * @param {string} [options.profile] 听歌方式：`normal` | `mixed` | `sampler`（默认 normal）
 * @param {number} [options.now] 生成到哪个时刻（默认本地今天 23:00）
 */
export const buildSyntheticHistory = (options = {}) => {
    const songCount = options.songs ?? 140;
    const dayCount = options.days ?? 90;
    const seed = options.seed ?? 20261122;
    const sessionsPerDay = options.sessionsPerDay ?? 2;
    const exploreShare = options.exploreShare ?? 0.15;
    const profileName = options.profile ?? 'normal';
    const profile = profileOf(profileName);
    const random = seededRandom(seed);

    const songs = Array.from({ length: songCount }, (_, index) => {
        // 三段口味：一小撮很爱、一大截中等、一小撮不喜欢。
        const roll = random();
        const quality = roll < 0.15 ? between(random, 0.72, 0.95)
            : roll < 0.85 ? between(random, 0.35, 0.7)
                : between(random, 0.05, 0.3);
        return {
            id: `song-${String(index).padStart(3, '0')}`,
            name: `Synthetic track ${index + 1}`,
            artist: `artist-${index % 17}`,
            durationMs: Math.round(between(random, 140_000, 330_000)),
            quality,
        };
    });

    const loved = songs.filter(song => song.quality >= 0.7);
    const pool = songs.filter(song => song.quality >= 0.35);

    const base = options.now ?? (() => {
        const now = new Date();
        now.setHours(23, 0, 0, 0);
        return now.getTime();
    })();
    const start = base - dayCount * DAY;

    const events = [];
    let sequence = 0;

    for (let dayIndex = 0; dayIndex < dayCount; dayIndex += 1) {
        const sessions = 1 + Math.floor(random() * sessionsPerDay);
        let cursor = start + dayIndex * DAY + Math.round(between(random, 8, 11)) * 60 * MINUTE;
        for (let session = 0; session < sessions; session += 1) {
            const plays = 4 + Math.floor(random() * 9);
            for (let index = 0; index < plays; index += 1) {
                const explore = random() < exploreShare;
                const song = explore
                    ? pick(random, songs)
                    : pick(random, random() < 0.7 ? loved : pool);

                const durationMs = song.durationMs;
                // quality 决定「听完的概率」；同一个 quality 也有一点噪声，别让数据过于干净。
                // 概率按档位校准，不再写死 0.92——那是上一版把完成率抬到 76% 的原因。
                const finishChance = clamp01(profile.finishRate + (song.quality - 0.5) * profile.finishBias * 2);
                const willFinish = random() < finishChance;
                const quickSkip = !willFinish && random() < profile.quickOfSkips;
                const heardShare = willFinish
                    ? 1
                    : quickSkip
                        ? between(random, profile.quickSpan[0], profile.quickSpan[1])
                        : between(random, profile.midSpan[0], profile.midSpan[1]);
                const heardMs = Math.round(durationMs * heardShare);
                const endedAt = cursor + heardMs;
                const completed = heardShare >= 0.95 ? 1 : 0;

                events.push({
                    id: `synth-${String(sequence).padStart(5, '0')}`,
                    songId: song.id,
                    startedAt: cursor,
                    endedAt,
                    heardMs,
                    durationMs,
                    completed,
                    endReason: completed === 1 ? 'ended' : (quickSkip ? profile.quickReason : profile.skipReason),
                    seekCount: 0,
                    day: Math.floor((cursor - new Date(cursor).getTimezoneOffset() * MINUTE - 4 * 3_600_000) / DAY),
                });
                sequence += 1;
                // 听完就紧接着下一首；跳过则留一点空隙（用户切歌、找下一首）。
                cursor = endedAt + (completed === 1 ? 1_000 : Math.round(between(random, 2_000, 20_000)));
            }
            // 会话之间隔一段（喝口水、开会），保证 30 分钟的空档真的存在。
            cursor += Math.round(between(random, 40, 260)) * MINUTE;
        }
    }

    return {
        exportedAt: base,
        source: 'synthetic',
        generator: { seed, songs: songCount, days: dayCount, sessionsPerDay, exploreShare, profile: profileName },
        songs: songs.map(({ id, name, artist }) => ({ id, name, artist })),
        events,
    };
};
