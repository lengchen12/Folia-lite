// @vitest-environment jsdom
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type * as stemMixerStoreModule from '@/stores/useStemMixerStore';

// test/unit/stemMixer/stemMixerStore.test.ts
// 分轨调音台的设置（stores/useStemMixerStore.ts）：强度夹在 0–2× 并只留两位小数、预设立刻落盘、
// 拖动中只改内存不写盘、开关与强度换歌不复位、状态写成同一个时不惊动订阅者。
//
// Store 在导入时读 localStorage，所以每个用例都先摆好存储、`vi.resetModules()` 再动态导入，
// 用例之间不会互相看见对方的持久化值。

const GAINS_KEY = 'folia_stem_mixer_gains';
type Seed = { gains?: string };

type StoreModule = typeof stemMixerStoreModule;

const load = async (seeded?: Seed): Promise<StoreModule> => {
    localStorage.clear();
    if (seeded?.gains !== undefined) localStorage.setItem(GAINS_KEY, seeded.gains);
    vi.resetModules();
    return import('@/stores/useStemMixerStore');
};

describe('stem mixer store', () => {
    beforeEach(() => {
        localStorage.clear();
    });

    it('clamps a gain into 0–2× at two decimals, and falls back to 1 for a value that is not a number', async () => {
        const { clampStemMixerGain } = await load();

        expect(clampStemMixerGain(-0.4)).toBe(0);
        expect(clampStemMixerGain(0.335)).toBe(0.34);
        expect(clampStemMixerGain(3)).toBe(2);
        expect(clampStemMixerGain(Number.NaN)).toBe(1);
        expect(clampStemMixerGain(Number.POSITIVE_INFINITY)).toBe(1);
    });

    it('starts off at unity when nothing is stored', async () => {
        const { useStemMixerStore } = await load();
        const state = useStemMixerStore.getState();

        expect(state.stemMixerEnabled).toBe(false);
        expect(state.stemMixerGains).toEqual([1, 1, 1, 1]);
        expect(state.stemMixerStatus).toEqual({ phase: 'off' });
    });

    it('reads stored gains back through the clamp, and falls back to defaults for a broken entry', async () => {
        const clamped = await load({ gains: JSON.stringify([0.5, 5, -1, 1.2345]) });
        expect(clamped.useStemMixerStore.getState().stemMixerGains).toEqual([0.5, 2, 0, 1.23]);

        for (const broken of ['not json', JSON.stringify([1, 2, 3]), JSON.stringify(['1', 1, 1, 1])]) {
            const { useStemMixerStore } = await load({ gains: broken });
            expect(useStemMixerStore.getState().stemMixerGains).toEqual([1, 1, 1, 1]);
        }
    });

    it('moves one stem while dragging without writing the disk', async () => {
        const { useStemMixerStore } = await load();
        const store = useStemMixerStore.getState();

        store.handleSetStemMixerGain('vocals', 0.2);
        expect(useStemMixerStore.getState().stemMixerGains).toEqual([1, 1, 1, 0.2]);
        expect(localStorage.getItem(GAINS_KEY)).toBeNull();

        store.handleSetStemMixerGain('vocals', 9);
        expect(useStemMixerStore.getState().stemMixerGains).toEqual([1, 1, 1, 2]);
        expect(localStorage.getItem(GAINS_KEY)).toBeNull();
    });

    it('leaves the gains alone for a stem the desk does not have', async () => {
        const { useStemMixerStore } = await load();
        const before = useStemMixerStore.getState();

        before.handleSetStemMixerGain('banjo' as never, 0.5);

        expect(useStemMixerStore.getState()).toBe(before);
    });

    it('writes the four gains on release', async () => {
        const { useStemMixerStore } = await load();
        const store = useStemMixerStore.getState();

        store.handleSetStemMixerGain('drums', 0.5);
        store.handleSetStemMixerGain('bass', 1.5);
        store.handleCommitStemMixerGains();

        expect(JSON.parse(localStorage.getItem(GAINS_KEY) ?? 'null')).toEqual([0.5, 1.5, 1, 1]);
    });

    it('applies a preset and stores it straight away', async () => {
        const { useStemMixerStore, STEM_MIXER_PRESETS } = await load();

        useStemMixerStore.getState().handleApplyStemMixerPreset('karaoke');
        expect(useStemMixerStore.getState().stemMixerGains).toEqual([1, 1, 1, 0]);
        expect(JSON.parse(localStorage.getItem(GAINS_KEY) ?? 'null')).toEqual([1, 1, 1, 0]);

        useStemMixerStore.getState().handleApplyStemMixerPreset('vocals');
        expect(useStemMixerStore.getState().stemMixerGains).toEqual([0, 0, 0, 1]);
        expect(JSON.parse(localStorage.getItem(GAINS_KEY) ?? 'null')).toEqual([0, 0, 0, 1]);

        useStemMixerStore.getState().handleApplyStemMixerPreset('reset');
        expect(useStemMixerStore.getState().stemMixerGains).toEqual([1, 1, 1, 1]);
        expect(STEM_MIXER_PRESETS.reset).toEqual([1, 1, 1, 1]);
    });

    it('keeps the switch for the session and never writes it to the disk', async () => {
        const { useStemMixerStore } = await load();

        useStemMixerStore.getState().handleToggleStemMixer(true);
        expect(useStemMixerStore.getState().stemMixerEnabled).toBe(true);
        // 开关不落盘：全局 HiFi 时每次启动都要回到关，下一次启动由引擎设置重新决定。
        expect(Object.keys(localStorage).filter(key => key.includes('stem_mixer_enabled'))).toEqual([]);

        useStemMixerStore.getState().handleToggleStemMixer(false);
        expect(useStemMixerStore.getState().stemMixerEnabled).toBe(false);
    });

    it('does not notify the player when the status is set to the same thing', async () => {
        const { useStemMixerStore } = await load();
        const before = useStemMixerStore.getState();

        before.setStemMixerStatus({ phase: 'off' });
        expect(useStemMixerStore.getState()).toBe(before);

        before.setStemMixerStatus({ phase: 'separating' });
        expect(useStemMixerStore.getState().stemMixerStatus).toEqual({ phase: 'separating' });

        before.setStemMixerStatus({ phase: 'blocked', block: 'automix' });
        expect(useStemMixerStore.getState().stemMixerStatus).toEqual({ phase: 'blocked', block: 'automix' });
    });
});
