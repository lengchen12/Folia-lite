import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { DEFAULT_PLAYER_CONTROL_SLOTS, DEFAULT_PLAYER_CONTROL_TITLE_SLOTS } from '@/types/playerControlSlots';

// test/unit/playerControlSlots/migration.test.ts
// 旧合同只有两颗槽位（player_control_slot_primary / _secondary）。它们现在归标题旁那两颗：
// 多格是后来长出来的东西，没有旧存档可言。迁移只读不写——没动过设置的人不该被写一次存档。

describe('slot migration from the two-slot contract', () => {
    let values: Map<string, string>;

    const loadStore = async () => {
        const module = await import('@/stores/usePlayerChromeSettingsStore');
        return module.usePlayerChromeSettingsStore;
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

    it('starts a fresh install on both defaults', async () => {
        const store = await loadStore();

        expect(store.getState().playerControlSlots).toEqual(DEFAULT_PLAYER_CONTROL_SLOTS);
        expect(store.getState().playerControlTitleSlots).toEqual(DEFAULT_PLAYER_CONTROL_TITLE_SLOTS);
    });

    it('moves the legacy pair beside the title', async () => {
        values.set('player_control_slot_primary', 'locate');
        values.set('player_control_slot_secondary', 'sleep-timer');
        const store = await loadStore();

        expect(store.getState().playerControlTitleSlots).toEqual(['locate', 'sleep-timer', 'taste-dislike', 'locate']);
        // 六格不继承旧合同：它们是新位置，默认值不动。
        expect(store.getState().playerControlSlots).toEqual(DEFAULT_PLAYER_CONTROL_SLOTS);
    });

    it('migrates one legacy half and keeps the default for the other', async () => {
        values.set('player_control_slot_primary', 'volume');
        const store = await loadStore();

        expect(store.getState().playerControlTitleSlots).toEqual(['volume', 'taste-like', 'taste-dislike', 'locate']);
    });

    it('leaves the legacy keys in place so a downgrade still reads them', async () => {
        values.set('player_control_slot_primary', 'locate');
        await loadStore();

        expect(values.get('player_control_slot_primary')).toBe('locate');
        expect(values.has('player_control_title_slots_v1')).toBe(false);
    });

    it('pads a saved two-slot title row into the four-slot contract', async () => {
        values.set('player_control_slot_primary', 'locate');
        values.set('player_control_title_slots_v1', JSON.stringify(['queue', 'song-wall']));
        const store = await loadStore();

        // v1 里只有 2 颗：补上「点赞 / 点踩」，不把用户原来的两颗丢掉。
        expect(store.getState().playerControlTitleSlots).toEqual(['queue', 'song-wall', 'taste-dislike', 'locate']);
    });

    it('falls back to the defaults when the saved pair is unreadable', async () => {
        values.set('player_control_title_slots_v2', '{not json');
        values.set('player_control_title_slots_v1', '{not json');
        values.set('player_control_slots_v2', '{not json');
        const store = await loadStore();

        expect(store.getState().playerControlTitleSlots).toEqual(DEFAULT_PLAYER_CONTROL_TITLE_SLOTS);
        expect(store.getState().playerControlSlots).toEqual(DEFAULT_PLAYER_CONTROL_SLOTS);
    });

    it('pads a saved row that predates the eight-slot contract', async () => {
        // 六格年代存下来的那一行不该整份丢掉：合法动作留在原位，缺的格子用默认值补齐。
        values.set('player_control_slots_v2', JSON.stringify(['locate', 'loop', 'queue', 'shuffle', 'subtitles', 'visualizer']));
        const store = await loadStore();

        const slots = store.getState().playerControlSlots;
        expect(slots).toHaveLength(8);
        expect(slots.slice(0, 3)).toEqual(['locate', 'loop', 'queue']);
        // 「打乱队列」已经不在了，那一格用没被占用的默认动作补上，不重复。
        expect(slots).not.toContain('shuffle');
        expect(new Set(slots).size).toBe(8);
    });

    it('ignores an unknown action in the legacy keys', async () => {
        values.set('player_control_slot_primary', 'nope');
        values.set('player_control_slot_secondary', 'queue');
        const store = await loadStore();

        expect(store.getState().playerControlTitleSlots).toEqual(['like', 'queue', 'taste-dislike', 'locate']);
    });

    it('prefers the four-slot key over the two-slot one', async () => {
        values.set('player_control_title_slots_v2', JSON.stringify(['queue', 'locate', 'like', 'locate']));
        values.set('player_control_title_slots_v1', JSON.stringify(['volume', 'song-wall']));
        const store = await loadStore();

        expect(store.getState().playerControlTitleSlots).toEqual(['queue', 'locate', 'like', 'locate']);
    });

    it('restores a saved eight-slot row', async () => {
        values.set('player_control_slots_v2', JSON.stringify(['locate', 'loop', 'queue', 'shuffle', 'subtitles', 'visualizer', 'song-info', 'add-to-playlist']));
        const store = await loadStore();

        const slots = store.getState().playerControlSlots;
        expect(slots).toHaveLength(8);
        expect(slots.slice(0, 3)).toEqual(['locate', 'loop', 'queue']);
        expect(slots).not.toContain('shuffle');
        expect(new Set(slots).size).toBe(8);
    });
});
