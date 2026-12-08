// src/motion/timeline.ts
// 一条能排期的时钟：把「先压暗 100ms、换内容、再亮回来 180ms」这种串起来的阶段写成一张显式的时间表，
// 而不是几个 setTimeout 各自数着自己的数。时间表替掉的是「靠时长的巧合对齐」——改动其中一个数字时，
// 后面的阶段会跟着走，不需要在别处再找一个魔法数。
// 时钟走的是虚拟毫秒：pause 之后一格都不走，resume 从停下的地方接着走；setSpeed(0.5) 让它走一半慢。
// 底下还是 setTimeout（不是 rAF），所以窗口最小化、rAF 停摆时它照旧到点——协调视图挂载的排期不能靠 rAF。

export type Stage = {
    /** 取消这一段：已经放过的没法收回，没放过的不会放。 */
    cancel(): void;
};

export type Timeline = {
    /** 排一段：从「现在」起 ms 毫秒之后放 run。返回的 Stage 用来取消它。 */
    at(ms: number, run: () => void): Stage;
    /** 取消全部还没放的。 */
    cancelAll(): void;
    /** 停下：虚拟时间不再前进。 */
    pause(): void;
    /** 接着走：从停下的地方。 */
    resume(): void;
    /** 走多快：1 是正常，0.5 是一半，0 等于 pause。 */
    setSpeed(rate: number): void;
    /** 还有几段没放。 */
    pending(): number;
};

type Entry = { at: number; run: () => void; done: boolean };

const now = () => (typeof performance === 'undefined' ? Date.now() : performance.now());

export const createTimeline = (): Timeline => {
    const entries: Entry[] = [];
    let virtual = 0;
    let lastReal = now();
    let rate = 1;
    let isPaused = false;
    let timer: ReturnType<typeof setTimeout> | undefined;

    const advance = () => {
        const real = now();
        if (!isPaused) virtual += (real - lastReal) * rate;
        lastReal = real;
    };

    const stopTimer = () => {
        if (timer !== undefined) {
            clearTimeout(timer);
            timer = undefined;
        }
    };

    const prune = () => {
        for (let index = entries.length - 1; index >= 0; index -= 1) {
            if (entries[index].done) entries.splice(index, 1);
        }
    };

    const soonest = () => entries.reduce<Entry | undefined>(
        (best, entry) => (!entry.done && (!best || entry.at < best.at) ? entry : best),
        undefined,
    );

    function arm(): void {
        stopTimer();
        if (isPaused) return;
        advance();
        // 到点的先放掉。run 里可能又排新的一段，所以每一轮都重新找最近的，而不是遍历一次就结束。
        for (let guard = 0; guard < 10000; guard += 1) {
            const next = soonest();
            if (!next || next.at > virtual) break;
            next.done = true;
            next.run();
            prune();
        }
        const next = soonest();
        if (!next) return;
        timer = setTimeout(() => {
            timer = undefined;
            arm();
        }, Math.max(0, (next.at - virtual) / rate));
    }

    return {
        at(ms, run) {
            advance();
            const entry: Entry = { at: virtual + Math.max(0, ms), run, done: false };
            entries.push(entry);
            arm();
            return {
                cancel: () => {
                    entry.done = true;
                    prune();
                    arm();
                },
            };
        },
        cancelAll() {
            for (const entry of entries) entry.done = true;
            prune();
            stopTimer();
        },
        pause() {
            advance();
            isPaused = true;
            stopTimer();
        },
        resume() {
            if (!isPaused) return;
            isPaused = false;
            lastReal = now();
            arm();
        },
        setSpeed(nextRate) {
            advance();
            rate = Math.max(0, nextRate);
            arm();
        },
        pending() {
            return entries.reduce((count, entry) => (entry.done ? count : count + 1), 0);
        },
    };
};
