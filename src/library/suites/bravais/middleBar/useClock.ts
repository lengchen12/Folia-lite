import { useEffect, useState } from 'react';

/** 30 秒一跳的墙上时间；跨分钟才更新，避免不必要的重渲染。 */
const readClock = (): string => {
    const now = new Date();
    return `${String(now.getHours()).padStart(2, '0')}:${String(now.getMinutes()).padStart(2, '0')}`;
};

export const useClock = (enabled = true): string => {
    const [clock, setClock] = useState(readClock);

    useEffect(() => {
        if (!enabled) return undefined;
        // 对齐到整分钟：先等掉当前这一分钟的尾巴，之后每 60 秒跳一次。
        let interval = 0;
        const timeout = window.setTimeout(() => {
            setClock(readClock());
            interval = window.setInterval(() => setClock(readClock()), 60_000);
        }, (60 - new Date().getSeconds()) * 1000);

        // 窗口重新可见时补一次，休眠回来不会停在旧时间上。
        const onVisible = () => {
            if (document.visibilityState === 'visible') setClock(readClock());
        };
        document.addEventListener('visibilitychange', onVisible);

        return () => {
            window.clearTimeout(timeout);
            if (interval) window.clearInterval(interval);
            document.removeEventListener('visibilitychange', onVisible);
        };
    }, [enabled]);

    return clock;
};
