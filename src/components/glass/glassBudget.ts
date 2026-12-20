// src/components/glass/glassBudget.ts
//
// 同一时刻最多四块折射玻璃：胶囊 + 一个常驻侧栏 + 两块临时浮层（队列 / 歌词可视化 / 那一天 / toast）。
// 只留两块时，侧栏和浮层会互相抢位，同一块面板这次开有玻璃、下次没有 —— 观感上就是「不稳定」。
// Chrome 会把每块 backdrop-filter 当成一次整屏采样，四块以上才明显掉帧，所以上限是 4。
//
// 排序：priority 小的要紧（overlay > chrome），同优先级时**面积大的优先**，
// 再同面积就后出现的优先（刚打开的面板应该顶掉先挂着的浮层，而不是被它挡住）。
import { useEffect, useState } from 'react';

export const MAX_GLASS_SURFACES = 4;

interface Slot {
    priority: number;
    area: number;
    sync: (allowed: boolean) => void;
}

const slots = new Map<string, Slot>();
let seq = 0;

const recompute = (): void => {
    const ordered = [...slots.entries()].sort((a, b) => {
        if (a[1].priority !== b[1].priority) return a[1].priority - b[1].priority;
        if (a[1].area !== b[1].area) return b[1].area - a[1].area;
        return Number(b[0].slice(5)) - Number(a[0].slice(5));
    });
    ordered.forEach(([id, slot], index) => {
        const allowed = index < MAX_GLASS_SURFACES;
        if (!allowed && import.meta.env.DEV) {
            // 谁被降级要能查到：面板"这次没玻璃"时先看这条日志，而不是怀疑算法。
             
            console.info(`[Glass] surface ${id} stays on the fallback (priority ${slot.priority}, ${slot.area}px²)`);
        }
        slot.sync(allowed);
    });
};

export function useGlassBudget(priority: number, area = 0): boolean {
    const [allowed, setAllowed] = useState(false);

    useEffect(() => {
        // 还没量出尺寸的面板不占名额：它此刻根本没有玻璃要画，却按 priority 排在
        // 真正要画的那块前面。1080×720 的年度盘点就因为一排 0×0 的浮层输了优先级
        // （priority 3 排在十几个 priority 0 之后），永远拿不到名额。
        if (area <= 0) {
            setAllowed(false);
            return undefined;
        }
        const id = `slot-${seq += 1}`;
        slots.set(id, { priority, area, sync: setAllowed });
        recompute();
        return () => {
            slots.delete(id);
            recompute();
        };
    }, [priority, area]);

    return allowed;
}
