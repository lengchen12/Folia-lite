// 这个 Chromium 认不认「在 backdrop-filter 里引 SVG 滤镜」。
// 结果缓存：探测只需要一次，之后每块玻璃都问同一个答案。

let cached: boolean | null = null;

export function supportsBackdropRefraction(): boolean {
    if (cached === null) {
        cached = typeof CSS !== 'undefined'
            && typeof CSS.supports === 'function'
            && CSS.supports('backdrop-filter', 'url(#glass-probe)');
    }
    return cached;
}

/** useId 里带冒号，不能直接当 SVG id。 */
export function glassFilterId(reactId: string): string {
    return `glass-${reactId.replace(/[^a-zA-Z0-9_-]/g, '')}`;
}
