import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { DEFAULT_PLAYER_CONTROL_SLOTS, DEFAULT_PLAYER_CONTROL_TITLE_SLOTS } from '@/types/playerControlSlots';

// test/unit/playerControlSlots/editing.test.ts
// 换格子的四条规矩：越界不动、同一动作只放一颗（选中别格在用的就互换）、两套位置各存各的、
// 恢复默认各写各的键。最后一条是 M2-26 的回归点：标题那两颗如果写进多格那份存档，
// 用户看到的就是「设了又还原」。

describe('slot editing', () => {
    let values: Map<string, string>;

    const loadStore = async () => {
        const module = await import('@/stores/usePlayerChromeSettingsStore');
        return module.usePlayerChromeSettingsStore;
    };

    const saved = (key: string) => {
        const raw = values.get(key);
        return raw === undefined ? null : JSON.parse(raw) as unknown;
    };

    beforeEach(() => {
        values = new Map();
        const storage = {
            getItem: (key: string) => values.get(key) ?? null,
            setItem: (key: string, value: string) => values.set(key, value),
            removeItem: (key: string) => values.delete(key),
        };
        vi.stubGlobal('localStorage', storage);
        vi.stubGlobal('window', { localStorage: storage });
        vi.resetModules();
    });

    afterEach(() => {
        vi.unstubAllGlobals();
        vi.resetModules();
    });

    describe('out of range', () => {
        it('ignores an index outside the eight slots', async () => {
            const store = await loadStore();

            store.getState().handleSetPlayerControlSlot(-1, 'queue');
            store.getState().handleSetPlayerControlSlot(8, 'queue');
            store.getState().handleSetPlayerControlSlot(1.5, 'queue');

            expect(store.getState().playerControlSlots).toEqual(DEFAULT_PLAYER_CONTROL_SLOTS);
            expect(saved('player_control_slots_v2')).toBeNull();
        });

        it('ignores an index outside the four title slots', async () => {
            const store = await loadStore();

            store.getState().handleSetPlayerControlTitleSlot(-1, 'queue');
            store.getState().handleSetPlayerControlTitleSlot(4, 'queue');

            expect(store.getState().playerControlTitleSlots).toEqual(DEFAULT_PLAYER_CONTROL_TITLE_SLOTS);
            expect(saved('player_control_title_slots_v2')).toBeNull();
        });
    });

    describe('swap instead of duplicating', () => {
        it('swaps inside the eight slots', async () => {
            const store = await loadStore();

            // 第 0 格换成第 3 格已经在用的 shuffle：两格交换，shuffle 不会出现在两处。
            store.getState().handleSetPlayerControlSlot(0, 'effects');

            expect(store.getState().playerControlSlots).toEqual(['effects', 'loop', 'queue', 'volume', 'subtitles', 'visualizer', 'song-info', 'add-to-playlist']);
            expect(saved('player_control_slots_v2')).toEqual(['effects', 'loop', 'queue', 'volume', 'subtitles', 'visualizer', 'song-info', 'add-to-playlist']);
        });

        it('swaps inside the four title slots', async () => {
            const store = await loadStore();

            // 默认 ['like', 'taste-like', 'taste-dislike', 'locate']：把第 0 格换成第 3 格
            // 已经在用的 locate，两格交换，不会出现两颗一样的按钮。
            store.getState().handleSetPlayerControlTitleSlot(0, 'locate');

            expect(store.getState().playerControlTitleSlots).toEqual(['locate', 'taste-like', 'taste-dislike', 'like']);
            expect(saved('player_control_title_slots_v2')).toEqual(['locate', 'taste-like', 'taste-dislike', 'like']);
        });

        it('does nothing when the action is already there', async () => {
            const store = await loadStore();

            store.getState().handleSetPlayerControlTitleSlot(0, 'like');

            expect(values.has('player_control_title_slots_v2')).toBe(false);
        });
    });

    // M2-26：两份存档互不触碰。标题那两颗写错键，就会表现为「改了、转一圈又变回去」。
    describe('storage stays separate', () => {
        it('does not touch the slot key when the title pair changes', async () => {
            const store = await loadStore();

            store.getState().handleSetPlayerControlTitleSlot(0, 'queue');

            expect(saved('player_control_title_slots_v2')).toEqual(['queue', 'taste-like', 'taste-dislike', 'locate']);
            expect(saved('player_control_slots_v2')).toBeNull();
            expect(store.getState().playerControlSlots).toEqual(DEFAULT_PLAYER_CONTROL_SLOTS);
        });

        it('does not touch the title key when a slot cell changes', async () => {
            const store = await loadStore();

            store.getState().handleSetPlayerControlSlot(5, 'locate');

            expect(saved('player_control_slots_v2')).toEqual(['volume', 'loop', 'queue', 'effects', 'subtitles', 'locate', 'song-info', 'add-to-playlist']);
            expect(saved('player_control_title_slots_v2')).toBeNull();
            expect(store.getState().playerControlTitleSlots).toEqual(DEFAULT_PLAYER_CONTROL_TITLE_SLOTS);
        });
    });

    describe('reset', () => {
        it('writes each row back to its own default', async () => {
            const store = await loadStore();

            store.getState().handleSetPlayerControlSlot(0, 'locate');
            store.getState().handleSetPlayerControlTitleSlot(1, 'queue');
            store.getState().handleResetPlayerControlSlots();

            expect(store.getState().playerControlSlots).toEqual(DEFAULT_PLAYER_CONTROL_SLOTS);
            expect(saved('player_control_slots_v2')).toEqual(DEFAULT_PLAYER_CONTROL_SLOTS);
            expect(store.getState().playerControlTitleSlots).toEqual(['like', 'queue', 'taste-dislike', 'locate']);

            store.getState().handleResetPlayerControlTitleSlots();

            expect(store.getState().playerControlTitleSlots).toEqual(DEFAULT_PLAYER_CONTROL_TITLE_SLOTS);
            expect(saved('player_control_title_slots_v2')).toEqual(DEFAULT_PLAYER_CONTROL_TITLE_SLOTS);
        });
    });
});
