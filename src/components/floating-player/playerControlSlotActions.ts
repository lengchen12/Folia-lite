import { NotebookPen, Star } from 'lucide-react';
import { AudioLines, AudioWaveform, Captions, Crosshair, Heart, Info, LayoutGrid, ListMusic, PanelsTopLeft, Repeat, SkipBack, SkipForward, SlidersHorizontal, Sparkles, ThumbsDown, ThumbsUp, Timer, Volume2 } from 'lucide-react';
import type { LucideIcon } from 'lucide-react';
import type { PlayerControlSlotActionId } from '../../types/playerControlSlots';
import { playModeIcon, playModeIsActive, playModeLabelName } from '../shared/loopModeDisplay';
import type { PlayMode } from '../../player/sequencing';

// src/components/floating-player/playerControlSlotActions.ts
// 进度条胶囊右侧两个可自定义槽位的动作清单。
//
// 仓库里没有中心化的播放动作注册表，最接近的是 command palette 的 playbackCommands；
// 这里只登记「已有图标 + 已有 handler」的播放相关动作，图标沿用那些命令自己声明的那一个。
// 会打开界面的动作不去碰侧边面板 tab，而是复用命令面板的 surface（音量滑块、队列列表等）。
// id 和默认值本身是跨层合同，放在 src/types/playerControlSlots.ts。

export type { PlayerControlSlotActionId };

import type { SongRating } from '../../services/ratingNames';

/** 槽位渲染所需的全部输入；由 buildAppOverlaysModel 组装，全部来自已有 handler。 */
export type PlayerControlSlotContext = {
    /** The five-way playback mode the transport is in; the mode slot draws itself from it. */
    playMode: PlayMode;
    onToggleLoop: () => void;
    onPrev: () => void;
    onNext: () => void;
    canPrev: boolean;
    canNext: boolean;
    onLike: () => void;
    isLiked: boolean;
    /** 这首歌现在几颗心（null = 未评级）：'like' 槽位画评级，而不是只画有没有收藏。 */
    songRating: SongRating | null;
    likeDisabled: boolean;
    /**
     * 喜爱度引擎的手动表态（点赞 / 点踩）。只有库里有本地行的歌才有票可投：
     * 引擎按 songId 记账，流媒体或外部播放器接管时没有这一行，按钮就灰掉。
     */
    onTasteVote: (vote: 'like' | 'dislike') => void;
    canVoteTaste: boolean;
    /** 当前这首能不能进「添加到歌单」的选择器（本地歌才行）。 */
    canAddToPlaylist: boolean;
    /**
     * 打开「歌曲信息」（面板的封面页）。槽位不再问命令注册表：那条命令带 player-surface 作用域，
     * 在墙、首页、探索页都不注册，于是同一颗按钮在那些场景里是灰的——用户要的是任何场景都能点。
     */
    openSongInfo: () => void;
    onAddToPlaylist: () => void;
    /**
     * 命令面板的 invokeCommandById：带 surface 的打开面板，不带的直接执行。
     * 打开界面的槽位全部走它，而不是自己去开侧边面板 tab。
     */
    invokeCommandById: (commandId: string) => void;
    /**
     * 该命令此刻能不能用。必须和命令面板同一套判断 —— 否则 Personal FM 里
     * 面板已经把队列命令藏起来了，槽位却还能点开它。
     */
    canInvokeCommandById: (commandId: string) => boolean;
};

/** 单个槽位算出来的渲染结果。 */
export type ResolvedPlayerControlSlot = {
    icon: LucideIcon;
    /** 图标是否填充（目前只有「喜爱」用得上）。 */
    filled: boolean;
    /** 有值时这个槽位画「数字心」（'like'）；undefined = 画普通图标。 */
    rating?: SongRating | null;
    /** 是否处于「已开启」的高亮态（循环非 off、已喜爱）。 */
    active: boolean;
    disabled: boolean;
    onActivate: () => void;
    labelKey: string;
};

/** 设置下拉里的静态展示项：图标固定取一个代表态，不需要运行时状态。 */
export const PLAYER_CONTROL_SLOT_OPTIONS: readonly { id: PlayerControlSlotActionId; icon: LucideIcon; labelKey: string; }[] = [
    { id: 'loop', icon: Repeat, labelKey: 'options.playerControlSlotAction_loop' },
    { id: 'prev', icon: SkipBack, labelKey: 'options.playerControlSlotAction_prev' },
    { id: 'next', icon: SkipForward, labelKey: 'options.playerControlSlotAction_next' },
    { id: 'like', icon: Heart, labelKey: 'options.playerControlSlotAction_like' },
    // 2026-11-26：喜爱度引擎的「点赞 / 点踩」从播放面板参数页搬上一等入口。
    // 原来只有 AffinityRow 那一处，用户找不到；这里复用引擎现成的文案键，不新造词。
    { id: 'taste-like', icon: ThumbsUp, labelKey: 'options.tasteLike' },
    { id: 'taste-dislike', icon: ThumbsDown, labelKey: 'options.tasteDislike' },
    { id: 'add-to-playlist', icon: Star, labelKey: 'options.playerControlSlotAction_addToPlaylist' },
    { id: 'volume', icon: Volume2, labelKey: 'options.playerControlSlotAction_volume' },
    { id: 'queue', icon: ListMusic, labelKey: 'options.playerControlSlotAction_queue' },
    // 2026-11-21：播放面板不再是「什么都有」的那一面，队列搬去悬浮面板后，它成了「歌曲信息」。
    { id: 'song-info', icon: Info, labelKey: 'options.playerControlSlotAction_songInfo' },
    // 歌词可视化：场景、歌词样式、背景类型与声音链路，从歌曲信息面板里搬出来单开一只壳。
    { id: 'effects', icon: Sparkles, labelKey: 'options.playerControlSlotAction_effects' },
    { id: 'song-wall', icon: PanelsTopLeft, labelKey: 'options.playerControlSlotAction_songWall' },
    { id: 'sleep-timer', icon: Timer, labelKey: 'options.playerControlSlotAction_sleepTimer' },
    { id: 'locate', icon: Crosshair, labelKey: 'options.playerControlSlotAction_locate' },
    // 2026-11-18 之后这两颗由用户自己挑进槽位：上面两个齿轮面板删掉时，它们的入口收进了命令面板，
    // 槽位是「常用入口」的另一种摆法。
    { id: 'subtitles', icon: Captions, labelKey: 'options.playerControlSlotAction_subtitles' },
    { id: 'visualizer', icon: LayoutGrid, labelKey: 'options.playerControlSlotAction_visualizer' },
    // 2026-11-24：音频处理工作台与分轨调音台各占一格。工作台是「音频这件事」的总入口，
    // 分轨调音台是它其中一个分区最常用的动作，所以两个都列出来，让用户自己摆。
    { id: 'audio-panel', icon: AudioLines, labelKey: 'options.playerControlSlotAction_audioPanel' },
    { id: 'audio-remix', icon: AudioWaveform, labelKey: 'options.playerControlSlotAction_audioRemix' },
    { id: 'stem-mixer', icon: SlidersHorizontal, labelKey: 'options.playerControlSlotAction_stemMixer' },
    { id: 'lyrics-workspace', icon: NotebookPen, labelKey: 'options.playerControlSlotAction_lyricsWorkspace' },
];

/**
 * 槽位动作和命令面板里做同一件事的那条命令。没有对应命令的动作不在表里：
 * 喜爱度表态（引擎没有命令入口）。
 * 用来判断「面板里常用的这条命令能不能放进槽位」。
 */
export const PLAYER_CONTROL_SLOT_COMMAND_IDS: Readonly<Record<Exclude<PlayerControlSlotActionId, 'taste-like' | 'taste-dislike'>, string>> = {
    loop: 'playback-loop',
    prev: 'playback-prev',
    next: 'playback-next',
    like: 'playback-like',
    'add-to-playlist': 'playback-add-to-playlist',
    volume: 'playback-volume',
    queue: 'queue',
    'song-info': 'panel-song-info',
    effects: 'panel-effects',
    'song-wall': 'navigate-lattice',
    'sleep-timer': 'sleep-timer',
    locate: 'locate-playing-song',
    subtitles: 'settings-subtitles',
    visualizer: 'visualizer-picker',
    'audio-panel': 'audio-open',
    'audio-remix': 'audio-open-remix',
    'stem-mixer': 'stem-mixer-toggle',
    'lyrics-workspace': 'lyrics-open',
};

/**
 * 某个槽位动作对应的命令 id，没有就返回 null。
 * 按钮上的 `data-capsule-action` 用它：直接查表会让「没有命令的槽位」在类型层报错，
 * 运行时也会读到 undefined。
 */
export const playerControlSlotCommandFor = (actionId: PlayerControlSlotActionId): string | null => (
    (PLAYER_CONTROL_SLOT_COMMAND_IDS as Readonly<Record<string, string>>)[actionId] ?? null
);

/** 命令 id 反查槽位动作；不是任何槽位动作的命令返回 null。 */
export const playerControlSlotActionForCommand = (commandId: string): PlayerControlSlotActionId | null => {
    const entry = Object.entries(PLAYER_CONTROL_SLOT_COMMAND_IDS).find(([, id]) => id === commandId);
    return entry ? entry[0] as PlayerControlSlotActionId : null;
};

/**
 * 把一个槽位 id 和当前播放上下文解析成可直接渲染的按钮描述。
 * 打开界面的四个动作统一转成 openCommandById，复用命令面板已经做好的 surface。
 */
export const resolvePlayerControlSlot = (
    id: PlayerControlSlotActionId,
    context: PlayerControlSlotContext,
): ResolvedPlayerControlSlot => {
    switch (id) {
        case 'loop':
            return {
                // 这颗按钮的图标和提示文本反映当前模式：五档里每一档都有自己的脸。
                icon: playModeIcon(context.playMode),
                filled: false,
                active: playModeIsActive(context.playMode),
                disabled: false,
                onActivate: () => {
                    // 切模式本身会弹一条模式提示，这一条要在它之后才盖得住。
                    context.onToggleLoop();
                },
                labelKey: `player.${playModeLabelName(context.playMode)}`,
            };
        case 'prev':
            return {
                icon: SkipBack,
                filled: false,
                active: false,
                disabled: !context.canPrev,
                onActivate: context.onPrev,
                labelKey: 'options.playerControlSlotAction_prev',
            };
        case 'next':
            return {
                icon: SkipForward,
                filled: false,
                active: false,
                disabled: !context.canNext,
                onActivate: context.onNext,
                labelKey: 'options.playerControlSlotAction_next',
            };
        case 'like':
            return {
                icon: Heart,
                rating: context.songRating,
                filled: context.isLiked,
                active: context.isLiked,
                disabled: context.likeDisabled,
                onActivate: context.onLike,
                labelKey: 'options.playerControlSlotAction_like',
            };
        case 'taste-like':
            return {
                icon: ThumbsUp,
                filled: false,
                active: false,
                disabled: !context.canVoteTaste,
                onActivate: () => context.onTasteVote('like'),
                labelKey: 'options.tasteLike',
            };
        case 'taste-dislike':
            return {
                icon: ThumbsDown,
                filled: false,
                active: false,
                disabled: !context.canVoteTaste,
                onActivate: () => context.onTasteVote('dislike'),
                labelKey: 'options.tasteDislike',
            };
        case 'add-to-playlist':
            return {
                icon: Star,
                filled: false,
                active: false,
                disabled: !context.canAddToPlaylist,
                onActivate: context.onAddToPlaylist,
                labelKey: 'options.playerControlSlotAction_addToPlaylist',
            };
        case 'volume':
            return {
                icon: Volume2,
                filled: false,
                active: false,
                disabled: !context.canInvokeCommandById(PLAYER_CONTROL_SLOT_COMMAND_IDS.volume),
                onActivate: () => context.invokeCommandById(PLAYER_CONTROL_SLOT_COMMAND_IDS.volume),
                labelKey: 'options.playerControlSlotAction_volume',
            };
        case 'queue':
            return {
                icon: ListMusic,
                filled: false,
                active: false,
                disabled: !context.canInvokeCommandById(PLAYER_CONTROL_SLOT_COMMAND_IDS.queue),
                onActivate: () => context.invokeCommandById(PLAYER_CONTROL_SLOT_COMMAND_IDS.queue),
                labelKey: 'options.playerControlSlotAction_queue',
            };
        case 'song-info':
            // 任何场景都可点：面板是全局的，先落到播放页再打开它，历史由导航层处理。
            return {
                icon: Info,
                filled: false,
                active: false,
                disabled: false,
                onActivate: context.openSongInfo,
                labelKey: 'options.playerControlSlotAction_songInfo',
            };
        case 'song-wall':
            return {
                icon: PanelsTopLeft,
                filled: false,
                active: false,
                // The command hides itself on the wall, so the slot greys out there instead of
                // offering a trip to the surface the user is already looking at.
                disabled: !context.canInvokeCommandById(PLAYER_CONTROL_SLOT_COMMAND_IDS['song-wall']),
                onActivate: () => context.invokeCommandById(PLAYER_CONTROL_SLOT_COMMAND_IDS['song-wall']),
                labelKey: 'options.playerControlSlotAction_songWall',
            };
        case 'sleep-timer':
            return {
                icon: Timer,
                filled: false,
                active: false,
                disabled: !context.canInvokeCommandById(PLAYER_CONTROL_SLOT_COMMAND_IDS['sleep-timer']),
                onActivate: () => context.invokeCommandById(PLAYER_CONTROL_SLOT_COMMAND_IDS['sleep-timer']),
                labelKey: 'options.playerControlSlotAction_sleepTimer',
            };
        case 'locate':
            return {
                icon: Crosshair,
                filled: false,
                active: false,
                disabled: !context.canInvokeCommandById(PLAYER_CONTROL_SLOT_COMMAND_IDS.locate),
                onActivate: () => context.invokeCommandById(PLAYER_CONTROL_SLOT_COMMAND_IDS.locate),
                labelKey: 'options.playerControlSlotAction_locate',
            };
        case 'subtitles':
            return {
                icon: Captions,
                filled: false,
                active: false,
                // 字幕设置是一次导航，命令自己会判断有没有歌词可设；这里只跟命令的可用性。
                disabled: !context.canInvokeCommandById(PLAYER_CONTROL_SLOT_COMMAND_IDS.subtitles),
                onActivate: () => context.invokeCommandById(PLAYER_CONTROL_SLOT_COMMAND_IDS.subtitles),
                labelKey: 'options.playerControlSlotAction_subtitles',
            };
        case 'visualizer':
            return {
                icon: LayoutGrid,
                filled: false,
                active: false,
                disabled: !context.canInvokeCommandById(PLAYER_CONTROL_SLOT_COMMAND_IDS.visualizer),
                onActivate: () => context.invokeCommandById(PLAYER_CONTROL_SLOT_COMMAND_IDS.visualizer),
                labelKey: 'options.playerControlSlotAction_visualizer',
            };
        case 'audio-panel':
            return {
                icon: AudioLines,
                filled: false,
                active: false,
                disabled: !context.canInvokeCommandById(PLAYER_CONTROL_SLOT_COMMAND_IDS['audio-panel']),
                onActivate: () => context.invokeCommandById(PLAYER_CONTROL_SLOT_COMMAND_IDS['audio-panel']),
                labelKey: 'options.playerControlSlotAction_audioPanel',
            };
        case 'audio-remix':
            return {
                icon: AudioWaveform,
                filled: false,
                active: false,
                disabled: !context.canInvokeCommandById(PLAYER_CONTROL_SLOT_COMMAND_IDS['audio-remix']),
                onActivate: () => context.invokeCommandById(PLAYER_CONTROL_SLOT_COMMAND_IDS['audio-remix']),
                labelKey: 'options.playerControlSlotAction_audioRemix',
            };
        case 'stem-mixer':
            return {
                icon: SlidersHorizontal,
                filled: false,
                active: false,
                disabled: !context.canInvokeCommandById(PLAYER_CONTROL_SLOT_COMMAND_IDS['stem-mixer']),
                onActivate: () => context.invokeCommandById(PLAYER_CONTROL_SLOT_COMMAND_IDS['stem-mixer']),
                labelKey: 'options.playerControlSlotAction_stemMixer',
            };
        case 'lyrics-workspace':
            return {
                icon: NotebookPen,
                filled: false,
                active: false,
                disabled: !context.canInvokeCommandById(PLAYER_CONTROL_SLOT_COMMAND_IDS['lyrics-workspace']),
                onActivate: () => context.invokeCommandById(PLAYER_CONTROL_SLOT_COMMAND_IDS['lyrics-workspace']),
                labelKey: 'options.playerControlSlotAction_lyricsWorkspace',
            };
        case 'effects':
            return {
                icon: Sparkles,
                filled: false,
                active: false,
                disabled: !context.canInvokeCommandById(PLAYER_CONTROL_SLOT_COMMAND_IDS.effects),
                onActivate: () => context.invokeCommandById(PLAYER_CONTROL_SLOT_COMMAND_IDS.effects),
                labelKey: 'options.playerControlSlotAction_effects',
            };
    }
};
