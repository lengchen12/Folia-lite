// src/services/lyrics/singingLanguage.ts
// 演唱语言覆盖：这首歌实际唱的是中文还是英文。
//
// 为什么按曲存而不是做成全局设置：同一个曲库里「中文翻唱 + 英文原词」和「英文原曲 + 中文译文」
// 是混着的，任何全局默认都会在一半的歌上判错。判定逻辑见 `planLyricAlignment`：自动模式按
// 字面投票（汉字字数 vs 拉丁词数×2），但表格里的译文行会把票数拉平甚至拉反——《狼之风暴》
// 是戴韩安妮的中文翻唱，表里英文原词与中文译文交替，自动判定就会选英文。
//
// 存 `{ [songId]: 'zh' | 'en' }`，没有条目 = 自动。读法照 wordDistributionPreference.ts：
// localStorage 里一个 JSON，坏值/无 localStorage 一律当「自动」，不猜。

import { readStoredString, setStoredString } from '../../stores/storagePrimitives';

export type SingingLanguage = 'zh' | 'en';

export const SINGING_LANGUAGE_STORAGE_KEY = 'lyrics_singing_language_v1';

type SingingLanguageMap = Record<string, SingingLanguage>;

const isSingingLanguage = (value: unknown): value is SingingLanguage => value === 'zh' || value === 'en';

const readMap = (): SingingLanguageMap => {
    try {
        const stored = readStoredString(SINGING_LANGUAGE_STORAGE_KEY);
        if (!stored) return {};
        const parsed: unknown = JSON.parse(stored);
        if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return {};
        const next: SingingLanguageMap = {};
        for (const [songId, value] of Object.entries(parsed as Record<string, unknown>)) {
            if (songId && isSingingLanguage(value)) next[songId] = value;
        }
        return next;
    } catch {
        // 手改坏了/配额满：退回自动，不挡住生成。
        return {};
    }
};

const writeMap = (map: SingingLanguageMap): void => {
    try {
        setStoredString(SINGING_LANGUAGE_STORAGE_KEY, JSON.stringify(map));
    } catch {
        // 存不下只是下次回到自动。
    }
};

/** 这首歌用户点名过的演唱语言；`null` 表示「自动」。 */
export const getSingingLanguage = (songId: string | null | undefined): SingingLanguage | null => {
    if (!songId) return null;
    return readMap()[songId] ?? null;
};

/** 设成 `null` 就退回自动（顺手把这个键删掉，避免地图里留一堆空值）。 */
export const setSingingLanguage = (songId: string, language: SingingLanguage | null): void => {
    const map = readMap();
    if (language === null) {
        if (!(songId in map)) return;
        Reflect.deleteProperty(map, songId);
    } else {
        if (map[songId] === language) return;
        map[songId] = language;
    }
    writeMap(map);
};
