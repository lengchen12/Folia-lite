import type { LocalLyricsPriority } from '../../types';
import { getStoredString, readStoredString, setStoredBoolean, setStoredString } from '../../stores/storagePrimitives';
import { normalizeLyricsSourceOrder, type LyricsSourceOrder } from '../../utils/lyrics/lyricsStatus';

// src/services/lyrics/lyricsSelectionSettings.ts
// 「播放时用哪一份歌词」的两个设置：来源顺序与逐字优先。
//
// 放在 services 而不是 utils，是因为 `localSongLyrics.ts`（纯变换层）要在解析时读这两个值，
// 而 dedicatus 的 D102 不允许 utils 碰状态层；D508 又不允许在 `storagePrimitives.ts` 之外直读
// localStorage。两者一夹，读写原语只能落在这层——它只做存储适配，不持有任何 UI 状态。

export const LYRICS_SOURCE_ORDER_STORAGE_KEY = 'lyrics_source_order';
export const LYRICS_WORD_FIRST_STORAGE_KEY = 'lyrics_word_first';
export const LOCAL_LYRICS_PRIORITY_STORAGE_KEY = 'local_lyrics_priority';

export const DEFAULT_LYRICS_WORD_FIRST = true;

/** 读回来的顺序；`null` 表示用户从没存过（调用方用固定默认顺序，见 `DEFAULT_LYRICS_SOURCE_ORDER`）。 */
export const readStoredLyricsSourceOrder = (): LyricsSourceOrder | null => {
    const raw = readStoredString(LYRICS_SOURCE_ORDER_STORAGE_KEY);
    if (raw === null) return null;
    try {
        return normalizeLyricsSourceOrder(JSON.parse(raw));
    } catch {
        return normalizeLyricsSourceOrder(null);
    }
};

export const readStoredLyricsWordFirst = (): boolean => {
    const raw = readStoredString(LYRICS_WORD_FIRST_STORAGE_KEY);
    if (raw === null) return DEFAULT_LYRICS_WORD_FIRST;
    return raw !== 'false' && raw !== '0';
};

export const writeStoredLyricsSourceOrder = (order: LyricsSourceOrder): void => {
    setStoredString(LYRICS_SOURCE_ORDER_STORAGE_KEY, JSON.stringify(order));
};

export const writeStoredLyricsWordFirst = (wordFirst: boolean): void => {
    setStoredBoolean(LYRICS_WORD_FIRST_STORAGE_KEY, wordFirst);
};

/** Prefer sidecar lyrics unless an older version saved the retired `online` value (read as embedded). */
export const readStoredLocalLyricsPriority = (): LocalLyricsPriority => (
    getStoredString(LOCAL_LYRICS_PRIORITY_STORAGE_KEY, '') === 'online' ? 'embedded' : 'local'
);

export const writeStoredLocalLyricsPriority = (priority: LocalLyricsPriority): void => {
    setStoredString(LOCAL_LYRICS_PRIORITY_STORAGE_KEY, priority);
};
