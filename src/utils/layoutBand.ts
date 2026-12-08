/**
 * 布局档位：窗口宽度的唯一分档来源（docs/plans/window-geometry.md）。
 *
 * 以前散着四套阈值（JS 944/976 迟滞、CSS 1119、容器查询 1040、历史海报 944），
 * 改一处忘一处就会出现「窗口看着够宽但某一块提前折叠」。现在只有这里一处：
 * 写进 `html[data-layout-band]`，JS 和 CSS 都读它。
 *
 * - wide    ≥1280：默认窗口、最大化
 * - mid     1120–1279：只有自由布局模式能到这一段，保持桌面排版
 * - compact <1120：归档（只服务全屏/壁纸/自由布局，不保证好看）
 */
export type LayoutBand = 'wide' | 'mid' | 'compact';

export const LAYOUT_BAND_WIDE_MIN_PX = 1280;
export const LAYOUT_BAND_MID_MIN_PX = 1120;

export const resolveLayoutBand = (widthPx: number): LayoutBand => {
    if (!Number.isFinite(widthPx) || widthPx <= 0) {
    // 还没量到宽度：按最宽的一档来，避免启动瞬间把桌面布局折成紧凑档。
        return 'wide';
    }
    if (widthPx >= LAYOUT_BAND_WIDE_MIN_PX) {
        return 'wide';
    }
    if (widthPx >= LAYOUT_BAND_MID_MIN_PX) {
        return 'mid';
    }
    return 'compact';
};

/** 把档位写到 <html data-layout-band>；返回卸载函数。 */
export const installLayoutBand = (): (() => void) => {
    let frame = 0;
    const apply = () => {
        frame = 0;
        const band = resolveLayoutBand(window.innerWidth);
        if (document.documentElement.dataset.layoutBand !== band) {
            document.documentElement.dataset.layoutBand = band;
        }
    };
    const schedule = () => {
        if (frame) {
            return;
        }
        frame = window.requestAnimationFrame(apply);
    };
    apply();
    window.addEventListener('resize', schedule);
    return () => {
        window.removeEventListener('resize', schedule);
        if (frame) {
            window.cancelAnimationFrame(frame);
        }
    };
};
