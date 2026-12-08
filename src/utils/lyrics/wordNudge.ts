// src/utils/lyrics/wordNudge.ts
// 词块推箱：把 `[from, to]` 这段词按同一位移整体搬走，碰到邻居就推着走。
//
// 行级拖动、单字微调、整组平移共用这一套约束，所以「推箱子」只有这一份：
//   · 同一行内相邻两个块至少隔 `gapMs`（行内按词/字的最小间隔）；
//   · 块首不能早于 `headLimit`（上一行最后一个词 + 行间隔），块尾不能晚于 `tailLimit`
//     （下一行第一个词 − 行间隔）。
// 碰壁时不是原地卡住，而是把位移缩到刚好贴边；贴边后连一个步长都走不动就返回 `moved: false`。
//
// 纯函数：不改入参，返回新的起点数组。终点由调用方按既有规则续算（这个词的终点 = 下一个
// 词的起点；最后一个词的终点夹在下一行起点之前）。

export type WordNudgeInput = {
    /** 一行里每个词的当前起点（毫秒）。 */
    starts: ReadonlyArray<number>;
    /** 被搬的词块，闭区间。 `from === to` 就是单个词。 */
    from: number;
    to: number;
    /** 期望位移（毫秒）：正数往后、负数往前。 */
    deltaMs: number;
    /** 同一行内相邻词块的最小起点间隔（毫秒）。 */
    gapMs: number;
    /** 块首允许的最小起点（毫秒）。 */
    headLimit: number;
    /** 整行最后一个词允许的最大起点（毫秒）。 */
    tailLimit: number;
};

export type WordNudgeResult = {
    /** 新的起点数组；`moved` 为 false 时与入参相同。 */
    starts: number[];
    moved: boolean;
    /** 被推走的词下标（不含被搬的块本身）。 */
    pushed: number[];
};

/** 微调步长的最小粒度：与界面上的 0.01 s 对齐。 */
const MIN_STEP_MS = 10;

export const nudgeWordBlock = (input: WordNudgeInput): WordNudgeResult => {
    const { starts, from, to, deltaMs, gapMs, headLimit, tailLimit } = input;
    const count = starts.length;
    const unchanged: WordNudgeResult = { starts: starts.map(value => value), moved: false, pushed: [] };
    const validRange = Number.isInteger(from) && Number.isInteger(to) && from >= 0 && to < count && to >= from;
    if (!validRange || deltaMs === 0) return unchanged;

    const step = Math.max(MIN_STEP_MS, Math.round(Math.abs(deltaMs) / MIN_STEP_MS) * MIN_STEP_MS);
    const forward = deltaMs > 0;
    const startsNow = starts.map(value => value);

    /** 块内刚性平移，块外的邻居只在被碰到时才让开。 */
    const layout = (target: number): number[] => {
        const out = startsNow.slice();
        const shift = target - startsNow[from];
        for (let index = from; index <= to; index += 1) out[index] = startsNow[index] + shift;
        if (forward) {
            for (let index = to + 1; index < count; index += 1) {
                out[index] = Math.max(startsNow[index], out[index - 1] + gapMs);
            }
        } else {
            for (let index = from - 1; index >= 0; index -= 1) {
                out[index] = Math.min(startsNow[index], out[index + 1] - gapMs);
            }
        }
        return out;
    };

    let target = startsNow[from] + (forward ? step : -step);
    let out = layout(target);
    if (forward) {
        const overflow = out[count - 1] - tailLimit;
        if (overflow > 0) {
            target -= overflow;
            out = layout(target);
        }
        if (out[from] <= startsNow[from]) return unchanged;
    } else {
        const overflow = headLimit - out[0];
        if (overflow > 0) {
            target += overflow;
            out = layout(target);
        }
        if (out[from] >= startsNow[from]) return unchanged;
    }

    const pushed: number[] = [];
    for (let index = 0; index < count; index += 1) {
        if (index >= from && index <= to) continue;
        if (out[index] !== startsNow[index]) pushed.push(index);
    }
    return { starts: out, moved: true, pushed };
};
