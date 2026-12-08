// src/library/suites/bravais/middleBar/useDailyLine.ts
//
// 让问候/一言跟着时间走：每 10 分钟换一条，跨时段立刻换，回到前台立刻对一次。
//
// 为什么要有这个 hook：resolveDailyLine 是纯函数，只有它自己不会重渲染。
// 这里用 20 秒的粗粒度轮询「桶号」，桶没变就**返回同一个对象**（引用不变，
// 上层不会白重渲染）——按仓库第 3 条规矩，逐帧值不进 state，10 分钟级的文案可以。
//
// 不用 localStorage：会话种子在 dailyLines.ts 里，重启进程自然就是新的一场。

import { useEffect, useState } from 'react';
import { resolveDailyLine } from './dailyLines';
import type { DailyLine } from './dailyLines';

/** 20 秒查一次就够（桶是 10 分钟），WiFi 休眠回来最多慢 20 秒。 */
const CHECK_MS = 20_000;

export function useDailyLine(now?: Date): DailyLine {
    const [line, setLine] = useState<DailyLine>(() => resolveDailyLine(now));

    useEffect(() => {
        let stopped = false;

        const tick = () => {
            if (stopped) return;
            setLine((prev) => {
                const next = resolveDailyLine();
                const sameSlot = next.bucket === prev.bucket && next.period.id === prev.period.id;
                return sameSlot ? prev : next;
            });
        };

        const onVisible = () => {
            if (document.visibilityState === 'visible') tick();
        };

        const id = window.setInterval(tick, CHECK_MS);
        document.addEventListener('visibilitychange', onVisible);
        return () => {
            stopped = true;
            window.clearInterval(id);
            document.removeEventListener('visibilitychange', onVisible);
        };
        // 只在挂载时开一次表；`now` 只用于首帧（测试）。
    }, []);

    return line;
}
