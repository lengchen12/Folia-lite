import { useEffect, useState } from 'react';

// 占用总览（M2-07 第 1 组）：数字由主进程量，渲染端只负责显示。
// 主进程那一侧有 300 ms 预算，超了会带 `partial` 回来；这里同样不重试，一次挂载量一次。

export interface CoverStorageUsage {
    total: number;
    original: number;
    thumbnails: Record<string, number>;
    legacy: number;
}

export interface StorageUsage {
    covers: CoverStorageUsage;
    audioCache: number;
    artifacts: number;
    logs: number;
    chromiumCache: number;
    partial: boolean;
    elapsedMs: number;
}

interface StorageUsageBridge {
    getStorageUsage?: () => Promise<StorageUsage | null>;
}

/** 1.4 MB / 820 KB / 12 B：三位有效数字够看，不追求精确。 */
export const formatBytes = (bytes: number): string => {
    if (bytes < 1024) return `${bytes} B`;
    const units = ['KB', 'MB', 'GB'];
    let value = bytes / 1024;
    let unit = 0;
    while (value >= 1024 && unit < units.length - 1) {
        value /= 1024;
        unit += 1;
    }
    return `${value >= 100 ? Math.round(value) : value.toFixed(1)} ${units[unit]}`;
};

export const useStorageUsage = (isElectron: boolean, reloadKey = 0): StorageUsage | null => {
    const [usage, setUsage] = useState<StorageUsage | null>(null);

    useEffect(() => {
        if (!isElectron) return;
        const bridge = (window as unknown as { electron?: StorageUsageBridge }).electron;
        if (!bridge?.getStorageUsage) return;
        let cancelled = false;
        void bridge.getStorageUsage()
            .then(next => {
                if (!cancelled) setUsage(next ?? null);
            })
            .catch((error: unknown) => {
                console.error('[Storage] the usage could not be measured:', error);
            });
        return () => {
            cancelled = true;
        };
    }, [isElectron, reloadKey]);

    return usage;
};
