// src/library/suites/bravais/middleBar/useCoverTone.ts
//
// 封面明暗：问候区的文字永远是白字，撞到一张白底封面（比如那张白「2」）就会糊成一片。
// 这里按封面平均亮度给它判个亮 / 暗，CSS 里对亮封面多压一档亮度，白字就能读。
//
// 三条约束：
// 1. 取色走仓库现成的 loadImagePixels（50×50 canvas），不新开画布、不 new Worker；
// 2. 同一个 url 只算一次（模块级 Map），墙上来回切页签不重复解码；
// 3. 判不出来（CORS / 解码失败）就当暗的，保持原样——宁可不压，也别把暗封面压成黑块。

import { useEffect, useState } from 'react';
import { loadImagePixels } from '../../../../utils/colorExtractor';

export type CoverTone = 'light' | 'dark';

const cache = new Map<string, CoverTone>();
const pending = new Map<string, Promise<CoverTone>>();

/** 平均亮度（0–1）：只算不透明的像素，透明的边缘不算。 */
function averageLuminance(pixels: Uint8ClampedArray): number | null {
    let sum = 0;
    let count = 0;
    for (let i = 0; i < pixels.length; i += 4) {
        const alpha = pixels[i + 3];
        if (alpha < 128) continue;
        // Rec.709 亮度权重：人眼对绿最敏感
        sum += (0.2126 * pixels[i] + 0.7152 * pixels[i + 1] + 0.0722 * pixels[i + 2]) / 255;
        count += 1;
    }
    return count === 0 ? null : sum / count;
}

function resolveTone(url: string): Promise<CoverTone> {
    const cached = cache.get(url);
    if (cached) return Promise.resolve(cached);
    const inflight = pending.get(url);
    if (inflight) return inflight;

    const task = loadImagePixels(url, { silent: true })
        .then((pixels) => {
            const luminance = pixels ? averageLuminance(pixels) : null;
            // 0.62 是试出来的：白底封面（亮度 ~0.9）命中，浅灰封面（~0.6）也命中；
            // 天空 / 雪景这类大面积亮色同样算亮，本来就该压。
            const tone: CoverTone = luminance !== null && luminance > 0.62 ? 'light' : 'dark';
            cache.set(url, tone);
            pending.delete(url);
            return tone;
        })
        .catch((): CoverTone => 'dark');

    pending.set(url, task);
    return task;
}

/** 没有封面 / 还没算出来时返回 null（CSS 里没有对应的 data-cover-tone，等于不额外处理）。 */
export function useCoverTone(url: string | null): CoverTone | null {
    const [tone, setTone] = useState<CoverTone | null>(() => (url ? cache.get(url) ?? null : null));

    useEffect(() => {
        if (!url) {
            setTone(null);
            return undefined;
        }
        const known = cache.get(url);
        if (known) {
            setTone(known);
            return undefined;
        }
        let alive = true;
        void resolveTone(url).then((next) => {
            if (alive) setTone(next);
        });
        return () => {
            alive = false;
        };
    }, [url]);

    return tone;
}
