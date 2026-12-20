import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

// test/unit/stores/trackClickFilteredQueue.test.ts
// 「点歌只播放筛选结果」：默认关，开关写进自己的 key，下次启动读回；也出现在音频设置整体快照里。

let values: Map<string, string>;

const loadStore = async () => {
    vi.resetModules();
    return import('@/stores/useAudioSettingsStore');
};

beforeEach(() => {
    values = new Map();
    const storage = {
        getItem: (key: string) => values.get(key) ?? null,
        setItem: (key: string, value: string) => { values.set(key, String(value)); },
        removeItem: (key: string) => { values.delete(key); },
    };
    vi.stubGlobal('localStorage', storage);
    vi.stubGlobal('window', { localStorage: storage });
});

afterEach(() => {
    vi.unstubAllGlobals();
    vi.resetModules();
});

describe('track click filtered queue setting', () => {
    it('is off when nothing has been stored', async () => {
        const { useAudioSettingsStore } = await loadStore();
        expect(useAudioSettingsStore.getState().trackClickPlaysFilteredOnly).toBe(false);
    });

    it('persists the switch under its own key and reads it back on the next start', async () => {
        const { TRACK_CLICK_FILTERED_QUEUE_KEY, useAudioSettingsStore } = await loadStore();
        expect(TRACK_CLICK_FILTERED_QUEUE_KEY).toBe('folia_track_click_filtered_queue');

        useAudioSettingsStore.getState().handleToggleTrackClickPlaysFilteredOnly(true);
        expect(useAudioSettingsStore.getState().trackClickPlaysFilteredOnly).toBe(true);
        expect(values.get(TRACK_CLICK_FILTERED_QUEUE_KEY)).toBe('true');

        const restarted = await loadStore();
        expect(restarted.useAudioSettingsStore.getState().trackClickPlaysFilteredOnly).toBe(true);

        restarted.useAudioSettingsStore.getState().handleToggleTrackClickPlaysFilteredOnly(false);
        expect(values.get(TRACK_CLICK_FILTERED_QUEUE_KEY)).toBe('false');
        expect(restarted.useAudioSettingsStore.getState().trackClickPlaysFilteredOnly).toBe(false);
    });

    it('is part of the audio settings snapshot with its handler', async () => {
        const { selectAudioSettingsSnapshot, useAudioSettingsStore } = await loadStore();
        const snapshot = selectAudioSettingsSnapshot(useAudioSettingsStore.getState());
        expect(snapshot.trackClickPlaysFilteredOnly).toBe(false);
        expect(snapshot.handleToggleTrackClickPlaysFilteredOnly).toBe(useAudioSettingsStore.getState().handleToggleTrackClickPlaysFilteredOnly);
    });
});
