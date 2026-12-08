// src/services/lyrics/wordDistributionPreference.ts
// 行内逐字时间的分配偏好：`proportional` = 每行的词起点按词的字数在行窗内均摊（默认），
// `aligned` = 保留对齐器自己给出的词起点（历史行为）。
//
// 为什么默认改成 `proportional`：八首、4560 词、同一份 LDDC 参照下，行内误差从 0.445 s
// 降到 0.337 s（-24.5%），行级窗口不动（行首误差两边都是 0.01 s 量级）。用户已拍板把这份
// 参照当作可信依据，所以比例切分从实验臂转成默认行为（实验与复现见
// docs/plans/word-reference-experiment.md §11、§12）。
//
// 为什么还要留开关：同一份实验的人声起音裁判给出了相反证据（对齐器更贴真实发声的起音，
// 49.0% vs 46.5%，配对平均差 +9.6 ms），而且参照本身是算法产物、可能自带等比例先验。
// 保留 `aligned` 就是保留「不起作用时能回退」的那条路；批量处理不单独存一个键，自动继承这里。
//
// 读法照 transcriptWindowPreference.ts：localStorage 里一个字符串，坏值/无 localStorage 回落默认。

import { readStoredString, setStoredString } from '../../stores/storagePrimitives';

export type WordDistribution = 'proportional' | 'aligned';

export const DEFAULT_WORD_DISTRIBUTION: WordDistribution = 'proportional';

const WORD_DISTRIBUTION_KEY = 'lyrics_word_distribution_v1';

// The panel is a browser window; unit tests and the analysis process run without one.
export const isWordDistribution = (value: unknown): value is WordDistribution => (
    value === 'proportional' || value === 'aligned'
);

/**
 * 行内逐字时间的分配方式；默认 `proportional`。坏值（手改、旧版本、被清掉一半）回落到默认，不猜。
 */
export const readWordDistribution = (): WordDistribution => {
    try {
        const stored = readStoredString(WORD_DISTRIBUTION_KEY);
        return isWordDistribution(stored) ? stored : DEFAULT_WORD_DISTRIBUTION;
    } catch {
        // localStorage 在隐私模式/配额满时可能直接抛；偏好读不到不能挡住生成。
        return DEFAULT_WORD_DISTRIBUTION;
    }
};

export const saveWordDistribution = (value: WordDistribution): void => {
    try {
        setStoredString(WORD_DISTRIBUTION_KEY, value);
    } catch {
        // 同上：存不下只是下次回到默认，不影响这次运行。
    }
};
