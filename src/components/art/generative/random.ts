/**
 * seed → 数。没有这一步就没有「同一首歌永远是同一张封面」。
 *
 * hashString 是 FNV-1a 的 32 位变体；createRandom 是 mulberry32。
 * 两者都是纯函数，不读时钟、不读全局状态。
 */

export const hashString = (input: string): number => {
    let hash = 0x811c9dc5;
    for (let index = 0; index < input.length; index += 1) {
        hash ^= input.charCodeAt(index);
        hash = Math.imul(hash, 0x01000193);
    }
    return hash >>> 0;
};

export const createRandom = (seed: string): (() => number) => {
    let state = hashString(seed) || 1;
    return () => {
        state = (state + 0x6d2b79f5) >>> 0;
        let t = state;
        t = Math.imul(t ^ (t >>> 15), t | 1);
        t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
        return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
};

/** 从播种随机里取 [min, max) 的浮点。 */
export const between = (rand: () => number, min: number, max: number): number => min + rand() * (max - min);

/** 从播种随机里取 [min, max] 的整数。 */
export const betweenInt = (rand: () => number, min: number, max: number): number =>
    Math.floor(between(rand, min, max + 1));
