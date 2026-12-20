// src/types/playerControlSlots.ts
// 进度条胶囊的工具条合同：8 个工具槽位 + 4 个标题槽位。
//
// 只放 id、默认值和校验：store 需要它们来持久化，但不该为此依赖组件层的图标模块。
// 图标和 handler 解析在 src/components/floating-player/playerControlSlotActions.ts。
//
// 2026-11-18 之前这里是「两个槽位（primary/secondary）+ 一排按使用频次自动挑的命令」。
// 那 6 颗按钮看起来一样，实际上只有两颗能换位置，用户要求「6 个 icon 都可替换」，于是改成
// 固定槽位、顺序由用户决定；频次挑选那一套随之退役。2026-11-21 用户要求「6 格变 8 格」，
// 队列与「歌曲信息」各自占一格。2026-11-24 「打乱队列」整条功能退场（播放模式里的随机循环取代它），
// 槽位里的 `shuffle` 动作随之删除，默认八格把那一格换成「歌词可视化」。
// 2026-11-26 喜爱度引擎的「点赞 / 点踩」摆进可选项（`taste-like` / `taste-dislike`），
// 同时标题旁那一排从 2 颗扩到 4 颗——这两件事是同一个要求：把表态做成胶囊上的一等按钮。

export type PlayerControlSlotActionId =
    | 'loop'
    | 'prev'
    | 'next'
    | 'like'
    | 'taste-like'
    | 'taste-dislike'
    | 'add-to-playlist'
    | 'volume'
    | 'queue'
    | 'song-info'
    | 'effects'
    | 'song-wall'
    | 'sleep-timer'
    | 'locate'
    | 'subtitles'
    | 'visualizer'
    | 'audio-panel'
    | 'audio-remix'
    | 'stem-mixer'
    | 'lyrics-workspace';

export const PLAYER_CONTROL_SLOT_ACTION_IDS: readonly PlayerControlSlotActionId[] = [
    'loop',
    'prev',
    'next',
    'like',
    'taste-like',
    'taste-dislike',
    'add-to-playlist',
    'volume',
    'queue',
    'song-info',
    'effects',
    'song-wall',
    'sleep-timer',
    'locate',
    'subtitles',
    'visualizer',
    'audio-panel',
    'audio-remix',
    'stem-mixer',
    'lyrics-workspace',
];

/** 工具条固定 8 格。改这个数就要同时改 `PlayerControlSlots` 的元组长度与设置页的网格。 */
export const PLAYER_CONTROL_SLOT_COUNT = 8;

/** 8 个槽位，顺序即显示顺序。用元组而不是数组，让「少格/多格」在类型层就报错。 */
export type PlayerControlSlots = readonly [
    PlayerControlSlotActionId,
    PlayerControlSlotActionId,
    PlayerControlSlotActionId,
    PlayerControlSlotActionId,
    PlayerControlSlotActionId,
    PlayerControlSlotActionId,
    PlayerControlSlotActionId,
    PlayerControlSlotActionId,
];

/** 旧合同：两个可换的槽位，只在迁移里读一次。 */
export const DEFAULT_PLAYER_CONTROL_SLOT_PRIMARY: PlayerControlSlotActionId = 'like';

/** 新用户与迁移的起点：左边音量、模式，中间队列、歌词可视化，右边字幕、可视化、歌曲信息、添加到歌单。 */
export const DEFAULT_PLAYER_CONTROL_SLOTS: PlayerControlSlots = [
    'volume',
    'loop',
    'queue',
    'effects',
    'subtitles',
    'visualizer',
    'song-info',
    'add-to-playlist',
];

export const isPlayerControlSlotActionId = (value: unknown): value is PlayerControlSlotActionId => (
    typeof value === 'string' && (PLAYER_CONTROL_SLOT_ACTION_IDS as readonly string[]).includes(value)
);

/** 存档校验：正好 8 格、每格都是已知动作。重复留给 store 归一（重复的动作只让第一颗生效）。 */
export const isPlayerControlSlots = (value: unknown): value is PlayerControlSlots => (
    Array.isArray(value)
    && value.length === PLAYER_CONTROL_SLOT_COUNT
    && value.every(isPlayerControlSlotActionId)
);

/**
 * 标题旁那 4 颗（展开胶囊里歌名旁边）。它们与下面那 8 格是两套位置：
 * 8 格在悬停浮出的那一行，这里这 4 颗一直在标题右边。
 *
 * 2026-11-26 从 2 颗扩到 4 颗：前两颗沿用改版前那两颗，后两颗默认给「点赞 / 点踩」，
 * 老存档（v1 键里只有 2 个）读出后按下面的归一补上默认值，不整份丢掉。
 */
export const PLAYER_CONTROL_TITLE_SLOT_COUNT = 4;

export type PlayerControlTitleSlots = readonly [
    PlayerControlSlotActionId,
    PlayerControlSlotActionId,
    PlayerControlSlotActionId,
    PlayerControlSlotActionId,
];

export const DEFAULT_PLAYER_CONTROL_TITLE_SLOTS: PlayerControlTitleSlots = [
    'like',
    'taste-like',
    'taste-dislike',
    'locate',
];

/**
 * 把任意长度的存档补齐到 `count` 格：早先存的是 6 格（工具条 v2 键）或 2 格（标题 v1 键），
 * 补上新增的默认值即可，不要整份丢掉。多出来的格与未知动作一律丢弃，重复用默认池里没人用的补。
 */
const padSlots = <T extends readonly PlayerControlSlotActionId[]>(
    value: unknown,
    count: number,
    defaults: T,
): T => {
    if (!Array.isArray(value)) return defaults;
    const actions = value.filter(isPlayerControlSlotActionId);
    if (actions.length === 0) return defaults;
    const next = [...actions];
    const used = new Set(next);
    for (let index = next.length; index < count; index += 1) {
        const preferred = defaults[index];
        // A retired action leaves a hole, and the slot's own default may already sit elsewhere:
        // take the first default nobody uses so a padding never shows the same icon twice.
        const fallback = used.has(preferred)
            ? defaults.find(action => !used.has(action)) ?? preferred
            : preferred;
        next.push(fallback);
        used.add(fallback);
    }
    return next.slice(0, count) as unknown as T;
};

/** 把存档读成 8 格工具条。 */
export const normalizePlayerControlSlots = (value: unknown): PlayerControlSlots => (
    padSlots(value, PLAYER_CONTROL_SLOT_COUNT, DEFAULT_PLAYER_CONTROL_SLOTS)
);

/** 把存档读成 4 格标题槽位（v1 键里的 2 格会补成 4 格）。 */
export const normalizePlayerControlTitleSlots = (value: unknown): PlayerControlTitleSlots => (
    padSlots(value, PLAYER_CONTROL_TITLE_SLOT_COUNT, DEFAULT_PLAYER_CONTROL_TITLE_SLOTS)
);

export const isPlayerControlTitleSlots = (value: unknown): value is PlayerControlTitleSlots => (
    Array.isArray(value)
    && value.length === PLAYER_CONTROL_TITLE_SLOT_COUNT
    && value.every(isPlayerControlSlotActionId)
);
