import { describe, expect, it, vi } from 'vitest';
import {
    DEFAULT_PLAYER_CONTROL_SLOTS,
    DEFAULT_PLAYER_CONTROL_TITLE_SLOTS,
    PLAYER_CONTROL_SLOT_ACTION_IDS,
    PLAYER_CONTROL_SLOT_COUNT,
    isPlayerControlSlotActionId,
    isPlayerControlSlots,
    isPlayerControlTitleSlots,
    normalizePlayerControlSlots,
    type PlayerControlSlotActionId,
} from '@/types/playerControlSlots';
import {
    PLAYER_CONTROL_SLOT_COMMAND_IDS,
    PLAYER_CONTROL_SLOT_OPTIONS,
    playerControlSlotActionForCommand,
    resolvePlayerControlSlot,
    type PlayerControlSlotContext,
} from '@/components/floating-player/playerControlSlotActions';

// test/unit/components/playerControlSlots.test.ts
// 进度条胶囊右侧那一条的合同（2026-11-18 把「两颗可换」改成「六颗都能换」，老的两个测试文件随之删除）。
// 两份东西要一起锁：
// - src/types/playerControlSlots.ts：id 清单、6 格默认值、存档校验（跨层，跨进程重建后要能读回来）；
// - playerControlSlotActions.ts：每个 id 解析成什么按钮（可用性、高亮、填充、点了调谁），
//   以及「槽位动作 ↔ 命令面板命令」的对应表——两边错开就会出现「命令面板里隐藏、槽位却还能点」。
// 图标本身不比（lucide 的组件身份不是合同），只比行为字段。

const ALL: readonly PlayerControlSlotActionId[] = PLAYER_CONTROL_SLOT_ACTION_IDS;

const context = (overrides: Partial<PlayerControlSlotContext> = {}): PlayerControlSlotContext => ({
    playMode: 'list-loop',
    onToggleLoop: vi.fn(),
    onPrev: vi.fn(),
    onNext: vi.fn(),
    canPrev: true,
    canNext: true,
    onLike: vi.fn(),
    isLiked: false,
    songRating: null,
    likeDisabled: false,
    onTasteVote: vi.fn(),
    canVoteTaste: true,
    canAddToPlaylist: true,
    onAddToPlaylist: vi.fn(),
    openSongInfo: vi.fn(),
    invokeCommandById: vi.fn(),
    canInvokeCommandById: () => true,
    ...overrides,
});

describe('the slot contract', () => {
    it('keeps every action id once, in the order the options list uses', () => {
        expect(new Set(ALL).size).toBe(ALL.length);
        expect(ALL).toEqual([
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
        ]);
    });

    it('starts a new user with eight known slots and four title slots', () => {
        expect(DEFAULT_PLAYER_CONTROL_SLOTS).toHaveLength(PLAYER_CONTROL_SLOT_COUNT);
        expect(DEFAULT_PLAYER_CONTROL_SLOTS.every(isPlayerControlSlotActionId)).toBe(true);
        expect(DEFAULT_PLAYER_CONTROL_SLOTS).toEqual(['volume', 'loop', 'queue', 'effects', 'subtitles', 'visualizer', 'song-info', 'add-to-playlist']);
        expect(DEFAULT_PLAYER_CONTROL_TITLE_SLOTS).toEqual(['like', 'taste-like', 'taste-dislike', 'locate']);
        expect(DEFAULT_PLAYER_CONTROL_TITLE_SLOTS).toHaveLength(4);
    });

    it('recognises an action id and nothing else', () => {
        expect(isPlayerControlSlotActionId('song-wall')).toBe(true);
        expect(isPlayerControlSlotActionId('songwall')).toBe(false);
        expect(isPlayerControlSlotActionId(undefined)).toBe(false);
        expect(isPlayerControlSlotActionId(3)).toBe(false);
    });

    it('reads a stored eight-slot row back only when it is exactly eight known actions', () => {
        const eight = ['like', 'loop', 'prev', 'next', 'effects', 'queue', 'song-info', 'volume'];
        expect(isPlayerControlSlots(eight)).toBe(true);
        // 少一格、多一格、有一格不认识，都不该被当成存档。
        expect(isPlayerControlSlots(eight.slice(0, 7))).toBe(false);
        expect(isPlayerControlSlots([...eight, 'locate'])).toBe(false);
        expect(isPlayerControlSlots(['like', 'loop', 'prev', 'next', 'effects', 'queue', 'song-info', 'gear'])).toBe(false);
        expect(isPlayerControlSlots('like')).toBe(false);
        expect(isPlayerControlSlots(null)).toBe(false);
        // 早先存的六格不该被当成存档丢掉：normalize 会补上新增两格的默认值。
        expect(normalizePlayerControlSlots(['like', 'loop', 'prev', 'next', 'effects', 'queue'])).toEqual([
            'like', 'loop', 'prev', 'next', 'effects', 'queue', 'song-info', 'add-to-playlist',
        ]);
    });

    it('leaves a duplicated action to the store, so the type guard does not reject it', () => {
        expect(isPlayerControlSlots(['like', 'like', 'prev', 'next', 'effects', 'queue', 'song-info', 'volume'])).toBe(true);
    });

    it('reads the four title slots back only when it is exactly four known actions', () => {
        expect(isPlayerControlTitleSlots(['like', 'volume', 'taste-like', 'queue'])).toBe(true);
        expect(isPlayerControlTitleSlots(['like', 'volume'])).toBe(false);
        expect(isPlayerControlTitleSlots(['like', 'volume', 'queue', 'gear'])).toBe(false);
    });
});

describe('the slot catalogue', () => {
    it('offers a choice for every action, and no action twice', () => {
        expect(PLAYER_CONTROL_SLOT_OPTIONS.map(option => option.id)).toEqual([...ALL]);
        expect(new Set(PLAYER_CONTROL_SLOT_OPTIONS.map(option => option.labelKey)).size).toBe(ALL.length);
        for (const option of PLAYER_CONTROL_SLOT_OPTIONS) {
            // 喜爱度那两颗复用引擎现成的文案键（options.tasteLike / tasteDislike），不新造词。
            expect(option.labelKey).toMatch(/^options\.(playerControlSlotAction_[a-z][A-Za-z]*|tasteLike|tasteDislike)$/);
            expect(option.icon).toBeTruthy();
        }
    });

    it('maps every action but the two taste votes to a palette command', () => {
        const mapped = Object.keys(PLAYER_CONTROL_SLOT_COMMAND_IDS).sort();
        const withoutCommand = new Set(['taste-like', 'taste-dislike']);
        expect(mapped).toEqual(ALL.filter(id => !withoutCommand.has(id)).sort());
        // 一条命令只服务一个槽位动作，否则反查就是二义的。
        const commands = Object.values(PLAYER_CONTROL_SLOT_COMMAND_IDS);
        expect(new Set(commands).size).toBe(commands.length);
    });

    it('walks from a command back to its slot action', () => {
        expect(playerControlSlotActionForCommand('playback-loop')).toBe('loop');
        expect(playerControlSlotActionForCommand('navigate-lattice')).toBe('song-wall');
        expect(playerControlSlotActionForCommand('visualizer-picker')).toBe('visualizer');
        expect(playerControlSlotActionForCommand('settings-subtitles')).toBe('subtitles');
    });

    it('returns null for a command that is not a slot action', () => {
        expect(playerControlSlotActionForCommand('settings-open')).toBeNull();
        expect(playerControlSlotActionForCommand('')).toBeNull();
    });
});

describe('resolving one slot', () => {
    it('walks the loop button through the five play modes', () => {
        const listPlay = resolvePlayerControlSlot('loop', context({ playMode: 'list-play' }));
        expect(listPlay).toMatchObject({ active: false, disabled: false, labelKey: 'player.loopListPlay' });
        const listLoop = resolvePlayerControlSlot('loop', context({ playMode: 'list-loop' }));
        expect(listLoop).toMatchObject({ active: true, labelKey: 'player.loopAll' });
        const shuffle = resolvePlayerControlSlot('loop', context({ playMode: 'shuffle' }));
        expect(shuffle).toMatchObject({ active: true, labelKey: 'player.loopShuffle' });
        const oneLoop = resolvePlayerControlSlot('loop', context({ playMode: 'one-loop' }));
        expect(oneLoop).toMatchObject({ active: true, labelKey: 'player.loopOne' });
        const onePlay = resolvePlayerControlSlot('loop', context({ playMode: 'one-play' }));
        expect(onePlay).toMatchObject({ active: false, labelKey: 'player.loopOnePlay' });
        // 五种模式的图标互不相同：状态靠图标区分，不只靠高亮。
        expect(new Set([listPlay, listLoop, shuffle, oneLoop, onePlay].map(slot => slot.icon)).size).toBe(5);
    });

    it('follows the queue for prev and next', () => {
        const onPrev = vi.fn();
        const onNext = vi.fn();
        const head = resolvePlayerControlSlot('prev', context({ canPrev: false, onPrev }));
        const tail = resolvePlayerControlSlot('next', context({ canNext: false, onNext }));
        expect(head.disabled).toBe(true);
        expect(tail.disabled).toBe(true);
        head.onActivate();
        tail.onActivate();
        expect(onPrev).toHaveBeenCalledTimes(1);
        expect(onNext).toHaveBeenCalledTimes(1);
        expect(resolvePlayerControlSlot('prev', context({ canPrev: true })).disabled).toBe(false);
    });

    it('cycles the play mode from the loop button', () => {
        const onToggleLoop = vi.fn();
        const slot = resolvePlayerControlSlot('loop', context({ playMode: 'shuffle', onToggleLoop }));
        slot.onActivate();
        expect(onToggleLoop).toHaveBeenCalledTimes(1);
    });

    it('fills the heart only when the song is liked', () => {
        const liked = resolvePlayerControlSlot('like', context({ isLiked: true }));
        const plain = resolvePlayerControlSlot('like', context({ isLiked: false }));
        expect(liked).toMatchObject({ filled: true, active: true, disabled: false });
        expect(plain).toMatchObject({ filled: false, active: false });
        expect(resolvePlayerControlSlot('like', context({ likeDisabled: true })).disabled).toBe(true);
        // 只有喜爱会填满图标；其余动作的 filled 恒为 false，与喜爱是否点亮无关。
        expect(ALL.filter(id => resolvePlayerControlSlot(id, context({ isLiked: true })).filled)).toEqual(['like']);
    });

    it('votes through the taste engine, and greys out when the song has no local row', () => {
        const onTasteVote = vi.fn();
        const like = resolvePlayerControlSlot('taste-like', context({ onTasteVote }));
        const dislike = resolvePlayerControlSlot('taste-dislike', context({ onTasteVote }));
        expect(like.labelKey).toBe('options.tasteLike');
        expect(dislike.labelKey).toBe('options.tasteDislike');
        expect(like).toMatchObject({ filled: false, active: false, disabled: false });
        like.onActivate();
        dislike.onActivate();
        expect(onTasteVote.mock.calls).toEqual([['like'], ['dislike']]);
        expect(resolvePlayerControlSlot('taste-like', context({ canVoteTaste: false })).disabled).toBe(true);
        expect(resolvePlayerControlSlot('taste-dislike', context({ canVoteTaste: false })).disabled).toBe(true);
    });

    it('opens the surfaces through the palette command instead of the panel tab', () => {
        const invoke = vi.fn();
        const ids: PlayerControlSlotActionId[] = ['volume', 'queue', 'effects', 'song-wall', 'sleep-timer', 'locate', 'subtitles', 'visualizer'];
        for (const id of ids) {
            resolvePlayerControlSlot(id, context({ invokeCommandById: invoke })).onActivate();
        }
        expect(invoke.mock.calls.map(([commandId]) => commandId)).toEqual([
            'playback-volume',
            'queue',
            'panel-effects',
            'navigate-lattice',
            'sleep-timer',
            'locate-playing-song',
            'settings-subtitles',
            'visualizer-picker',
        ]);
    });

    it('keeps song info clickable in every scene, whatever the palette says', () => {
        // 这条命令带 player-surface 作用域：墙、首页、探索页都不注册它，槽位以前就跟着灰掉。
        // 面板本身是全局的，所以槽位改成自己开面板，不再问注册表。
        const hideEverything = () => false;
        const openSongInfo = vi.fn();
        const slot = resolvePlayerControlSlot('song-info', context({ canInvokeCommandById: hideEverything, openSongInfo }));
        expect(slot.disabled).toBe(false);
        slot.onActivate();
        expect(openSongInfo).toHaveBeenCalledTimes(1);
    });

    it('greys a surface out when the palette hides that command', () => {
        const hidden = (commandId: string) => commandId !== 'queue';
        const slot = resolvePlayerControlSlot('queue', context({ canInvokeCommandById: hidden }));
        expect(slot.disabled).toBe(true);
        expect(resolvePlayerControlSlot('volume', context({ canInvokeCommandById: hidden })).disabled).toBe(false);
    });

    it('resolves every action without throwing, and every one has a label', () => {
        for (const id of ALL) {
            const slot = resolvePlayerControlSlot(id, context());
            expect(slot.labelKey, id).toMatch(/^(player|options)\./);
            expect(typeof slot.onActivate, id).toBe('function');
            expect(slot.disabled, id).toBe(false);
        }
    });
});
