import { describe, expect, it } from 'vitest';
import {
    DEFAULT_PLAYER_CONTROL_SLOTS,
    DEFAULT_PLAYER_CONTROL_TITLE_SLOTS,
    PLAYER_CONTROL_SLOT_COUNT,
    PLAYER_CONTROL_SLOT_ACTION_IDS,
    PLAYER_CONTROL_TITLE_SLOT_COUNT,
    isPlayerControlSlotActionId,
    isPlayerControlSlots,
    isPlayerControlTitleSlots,
} from '@/types/playerControlSlots';

// test/unit/playerControlSlots/defaults.test.ts
// 两套位置（悬停那六格 / 标题旁那两颗）的默认值与存档校验。默认值是「没存档时用户看到的那一排」，
// 所以除了形状，还要钉住「同一排里不出现重复动作」——重复的按钮在胶囊上看起来就是坏的。

describe('player control slot defaults', () => {
    it('fills six slots, each of them a known action', () => {
        expect(DEFAULT_PLAYER_CONTROL_SLOTS).toHaveLength(PLAYER_CONTROL_SLOT_COUNT);
        expect(DEFAULT_PLAYER_CONTROL_SLOTS.every(isPlayerControlSlotActionId)).toBe(true);
    });

    it('puts no action twice in the six slots', () => {
        expect(new Set(DEFAULT_PLAYER_CONTROL_SLOTS).size).toBe(DEFAULT_PLAYER_CONTROL_SLOTS.length);
    });

    it('keeps the previous pair beside the title, with the two taste votes after it', () => {
        expect(DEFAULT_PLAYER_CONTROL_TITLE_SLOTS).toEqual(['like', 'taste-like', 'taste-dislike', 'locate']);
        expect(DEFAULT_PLAYER_CONTROL_TITLE_SLOTS).toHaveLength(PLAYER_CONTROL_TITLE_SLOT_COUNT);
    });

    // 六格默认原先是 'like'，被标题旁那两颗占了之后换成了 'queue'：两套位置默认不重叠。
    it('does not repeat the title pair inside the six slots', () => {
        for (const actionId of DEFAULT_PLAYER_CONTROL_TITLE_SLOTS) {
            expect(DEFAULT_PLAYER_CONTROL_SLOTS).not.toContain(actionId);
        }
    });
});

describe('slot payload validation', () => {
    it('accepts a full row of known actions', () => {
        expect(isPlayerControlSlots([...DEFAULT_PLAYER_CONTROL_SLOTS])).toBe(true);
        expect(isPlayerControlTitleSlots([...DEFAULT_PLAYER_CONTROL_TITLE_SLOTS])).toBe(true);
    });

    it('rejects the wrong length', () => {
        expect(isPlayerControlSlots(DEFAULT_PLAYER_CONTROL_SLOTS.slice(0, 5))).toBe(false);
        expect(isPlayerControlSlots([...DEFAULT_PLAYER_CONTROL_SLOTS, 'queue'])).toBe(false);
        expect(isPlayerControlTitleSlots(['like'])).toBe(false);
        expect(isPlayerControlTitleSlots(['like', 'locate', 'queue'])).toBe(false);
        expect(isPlayerControlTitleSlots(['like', 'taste-like', 'taste-dislike', 'locate', 'queue'])).toBe(false);
    });

    it('rejects an unknown action, a non-array and the legacy pair shape', () => {
        expect(isPlayerControlSlotActionId('nope')).toBe(false);
        expect(isPlayerControlSlots({ primary: 'like', secondary: 'queue' })).toBe(false);
        expect(isPlayerControlTitleSlots(['like', 'not-an-action'])).toBe(false);
        expect(isPlayerControlSlots(null)).toBe(false);
    });

    it('knows every action id the capsule can draw', () => {
        // 11 个动作是本轮之前就有的，subtitles / visualizer 是本轮新加的两颗。
        // 2026-11-21：先是卡片角上加了「加入歌单」（13 → 14），随后槽位从六格扩到八格，
        // 面板那一条改叫「歌曲信息」（14 → 15），接着补了「歌词可视化」（15 → 16）。
        // 2026-11-24：「打乱队列」退场，随机循环接管，动作回到 15 个；
        // 同一天音频处理工作台与分轨调音台各占一格，动作 15 → 17。
        // 2026-11-26：喜爱度引擎的「点赞 / 点踩」进槽位目录，动作 17 → 19。
        // 2026-11-27: the lyrics workspace joins the slot catalogue, 19 -> 20.
        // 2026-12-01: the audio workspace's stem-separation shortcut becomes its own action too.
        expect(PLAYER_CONTROL_SLOT_ACTION_IDS).toHaveLength(20);
        expect(PLAYER_CONTROL_SLOT_ACTION_IDS).not.toContain('shuffle');
        expect(PLAYER_CONTROL_SLOT_ACTION_IDS).toEqual(
            expect.arrayContaining(['subtitles', 'visualizer', 'audio-panel', 'audio-remix', 'stem-mixer', 'taste-like', 'taste-dislike', 'lyrics-workspace']),
        );
    });
});
