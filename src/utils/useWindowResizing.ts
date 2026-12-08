import { useEffect } from 'react';

/**
 * 窗口拖动缩放期间在 <html> 上挂 `data-resizing="true"`，松手 160ms 后摘掉。
 *
 * 目的只有一个：让 CSS 能把「拖窗口时最贵的那些效果」临时关掉——
 * `backdrop-filter`（每帧重算模糊半径）、大阴影、遮罩、常驻动画。
 * 这些在静止时几乎免费，但在窗口尺寸连续变化时每帧都要重新栅格化整层。
 */
export const useWindowResizing = (): void => {
    useEffect(() => {
        const root = document.documentElement;
        let timer = 0;

        const onResize = () => {
            if (root.dataset.resizing !== 'true') root.dataset.resizing = 'true';
            window.clearTimeout(timer);
            timer = window.setTimeout(() => {
                delete root.dataset.resizing;
            }, 160);
        };

        window.addEventListener('resize', onResize, { passive: true });
        return () => {
            window.removeEventListener('resize', onResize);
            window.clearTimeout(timer);
            delete root.dataset.resizing;
        };
    }, []);
};
