import { useEffect, useState } from 'react';

// 玻璃诊断徽标：默认关闭。控制台里 `setGlassBadge(true)` 打开，
// 每块接了玻璃的面板右上角会写出「preset:reason 宽x高」。
let enabled = false;
const listeners = new Set<(value: boolean) => void>();

export const setGlassBadge = (value: boolean): void => {
    enabled = value;
    listeners.forEach((listener) => listener(value));
};

export function useGlassBadge(): boolean {
    const [on, setOn] = useState(enabled);
    useEffect(() => {
        const listener = (value: boolean): void => setOn(value);
        listeners.add(listener);
        setOn(enabled);
        return () => {
            listeners.delete(listener);
        };
    }, []);
    return on;
}

if (import.meta.env.DEV && typeof window !== 'undefined') {
    (window as unknown as { setGlassBadge?: typeof setGlassBadge }).setGlassBadge = setGlassBadge;
}
