// src/stores/storagePrimitives.ts
// The localStorage read/write primitives every settings store shares.
//
// Moved out of useSettingsUiStore so the domain stores split out of it do not have to import
// from each other just to read a boolean. Behaviour is unchanged, including the SSR guard.

// 同一个 origin 里 window.localStorage 与裸 localStorage 是同一份；先认 window，
// 测试用 window.localStorage 注入假存储时才不会被测试环境的全局顶掉。
const browserStorage = (): Storage | undefined => {
    const fromWindow = typeof window === 'undefined' ? undefined : window.localStorage;
    if (fromWindow) {
        return fromWindow;
    }

    return typeof localStorage === 'undefined' ? undefined : localStorage;
};

export const getStoredBoolean = (key: string, fallback: boolean) => {
    const storage = browserStorage();
    if (!storage) {
        return fallback;
    }

    const saved = storage.getItem(key);
    return saved !== null ? saved === 'true' : fallback;
};

export const setStoredBoolean = (key: string, value: boolean) => {
    browserStorage()?.setItem(key, String(value));
};

export const setStoredString = (key: string, value: string) => {
    browserStorage()?.setItem(key, value);
};

export const getStoredString = (key: string, fallback: string) => {
    const storage = browserStorage();
    if (!storage) {
        return fallback;
    }

    return storage.getItem(key) || fallback;
};

/** 读出原始值（空串也算有值）；没有 localStorage 或键不存在时返回 null。 */
export const readStoredString = (key: string): string | null => {
    const storage = browserStorage();
    if (!storage) {
        return null;
    }

    return storage.getItem(key);
};

/** 当前 localStorage 里的全部键；没有 localStorage 时返回空数组。 */
export const listStoredKeys = (): string[] => {
    const storage = browserStorage();
    if (!storage) {
        return [];
    }

    const keys: string[] = [];
    for (let index = 0; index < storage.length; index += 1) {
        const key = storage.key(index);
        if (key !== null) {
            keys.push(key);
        }
    }
    return keys;
};

/** localStorage 是否可用：调用方用它把「不支持」和「空」区分开。 */
export const isStorageAvailable = () => browserStorage() !== undefined;

export const removeStoredKey = (key: string) => {
    browserStorage()?.removeItem(key);
};

/**
 * 已退役的键：不再有读者，但用户机器上可能还存着旧值。启动时清掉，免得以后有人读到它以为它还生效。
 * 只加不删（新增退役键时把键名追加进来）；这里不是持久化键的登记处，在用的键登记在
 * dev/dedicatus/storageKeys.mjs。
 */
const RETIRED_STORAGE_KEYS = [
    'folia_stem_mixer_enabled',
    'lyrics_transcript_window_v1',
    'lyrics_transcript_window_batch_v1',
];

/** 清掉已退役键的存量值。各 store 在自己模块加载时调一次。 */
export const pruneRetiredStorageKeys = () => {
    for (const key of RETIRED_STORAGE_KEYS) {
        removeStoredKey(key);
    }
};

export const getStoredJson = <T,>(key: string, fallback: T): T => {
    const storage = browserStorage();
    if (!storage) {
        return fallback;
    }

    const saved = storage.getItem(key);
    if (saved === null) {
        return fallback;
    }

    try {
        return JSON.parse(saved) as T;
    } catch {
        return fallback;
    }
};

export const setStoredJson = (key: string, value: unknown) => {
    browserStorage()?.setItem(key, JSON.stringify(value));
};
