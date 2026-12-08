import { beforeEach, describe, expect, it, vi } from 'vitest';

// test/unit/playback/sessionRestoreAutoplay.test.ts
// 仓里的 vitest 跑在 node 环境，没有 jsdom 也没有 testing-library：照着
// test/unit/playback/transcodeAutoplayIntent.test.ts 的做法，就地复刻 useRef/useEffect，
// 直接驱动 useSessionRestoreController 的真实实现，只断言「启动时那一枪」打没打。
const reactHooks = vi.hoisted(() => {
    const refs: { current: unknown }[] = [];
    const effects: Array<() => unknown> = [];
    let cursor = 0;
    return {
        refs,
        effects,
        startRender() {
            cursor = 0;
            effects.length = 0;
        },
        useRef(initial: unknown) {
            refs[cursor] ??= { current: initial };
            return refs[cursor++];
        },
        flush() {
            effects.forEach(effect => { effect(); });
        },
    };
});

vi.mock('react', () => ({
    useEffect: (effect: () => unknown) => { reactHooks.effects.push(effect); },
    useRef: (initial: unknown) => reactHooks.useRef(initial),
}));

// 快照里的歌不带 `isLocal`/`localRef`：那是「本地歌要按当前曲库重建」的分支，这里要的是
// 「原样播种」，好让被测逻辑一路走到起播那一段。
const cachedSong = {
    id: 'song-1',
    name: 'Song One',
    sourceRef: { kind: 'local', mediaId: 'song-1' },
};

const state = vi.hoisted(() => ({
    autoPlayOnLaunch: false,
    startupQueueMode: 'off' as 'off' | 'shuffle' | 'familiar' | 'stranger',
    hasLastSession: true,
}));

const restoreOutcome = vi.hoisted(() => ({ value: 'ok' as 'ok' | 'failed' | 'stale' }));
const calls = vi.hoisted(() => ({
    restore: [] as Array<{ armedAtCall: boolean; name: string }>,
    machineQueue: [] as string[],
    // 被测代码不把 ref 交给 restore，只在自己身上点亮它；这里拿同一个对象读。
    intent: null as { current: boolean } | null,
}));

vi.mock('../../../src/services/db', () => ({
    getFromCache: vi.fn(async (key: string) => {
        if (key === 'last_song') return state.hasLastSession ? { ...cachedSong } : null;
        return state.hasLastSession ? [{ ...cachedSong }] : null;
    }),
    getLocalSongs: vi.fn(async () => []),
}));
vi.mock('../../../src/services/localLibraryEntityRepository', () => ({
    getLocalLibraryCatalogSnapshot: vi.fn(async () => ({ entities: [], assignments: [] })),
}));
vi.mock('../../../src/services/playbackAdapters', () => ({ buildLocalQueue: vi.fn(() => []) }));
vi.mock('../../../src/services/wholeQueueWrites', () => ({
    reportYieldedQueue: vi.fn(),
    wholeQueueWritesSoFar: () => 0,
}));
vi.mock('../../../src/stores/usePlaybackStore', () => ({
    usePlaybackStore: { getState: () => ({ playQueue: [] }) },
    setPlayQueue: vi.fn(),
}));
const askedSongKey = vi.hoisted(() => ({ current: null as string | null }));
vi.mock('../../../src/components/app/playback/currentSong', () => ({
    askedSongKeyRef: askedSongKey,
    keepSongsOfProvidersStanding: (songs: unknown[]) => songs,
    makeSongCurrent: vi.fn(),
    providerDropsSoFar: () => [],
    // 真的 startRestore 会把「现在要的就是这首」写进 askedSongKeyRef；不写的话后面那次
    // 「中途有没有别人点歌」的检查会误判成 stale。
    startRestore: () => {
        askedSongKey.current = 'local:song-1';
        return () => true;
    },
}));
vi.mock('../../../src/stores/useAudioSettingsStore', () => ({
    useAudioSettingsStore: Object.assign(
        (selector: (value: typeof state) => unknown) => selector(state),
        { getState: () => state },
    ),
}));
vi.mock('../../../src/components/app/playback/playableSong', () => ({ isRestoredSongPlayable: () => true }));
vi.mock('../../../src/services/hifi/hifiPlayback', () => ({ releaseUnclaimedHifiTrack: vi.fn() }));
vi.mock('../../../src/player/startQueue', () => ({
    startMachineQueue: vi.fn(async (mode: string) => {
        calls.machineQueue.push(mode);
        return { started: true, count: 3, totalMs: 900_000 };
    }),
}));
vi.mock('../../../src/components/app/playback/restore/restorePlaybackSource', () => ({
    restorePlaybackSourceForSong: vi.fn(async (song: { name: string }) => {
        calls.restore.push({ armedAtCall: Boolean(calls.intent?.current), name: song.name });
        return restoreOutcome.value;
    }),
}));
vi.mock('../../../src/utils/appPlaybackGuards', () => ({
    getPlaybackSongKey: (song: { id: string }) => `local:${song.id}`,
    normalizePlaybackSongSource: (song: unknown) => song,
}));

const { useSessionRestoreController } = await import('../../../src/components/app/playback/restore/useSessionRestoreController');

// 名字带 render 前缀是因为它驱动一个 hook（规则检查认这个形状），不是 React 组件。
const renderRestore = (shouldAutoPlayRef: { current: boolean }) => {
    calls.intent = shouldAutoPlayRef;
    reactHooks.startRender();
    // 规则检查把「在普通函数里调 hook」当错误；这里的 react 是就地复刻的实现，正是要这么调。
    // eslint-disable-next-line react-hooks/rules-of-hooks -- react 是就地复刻的实现，这里就是要在普通函数里驱动它
    useSessionRestoreController({
        userId: undefined,
        blobUrlRef: { current: null },
        currentOnlineAudioUrlFetchedAtRef: { current: null },
        setLyrics: vi.fn(),
        restoreCachedThemeForSong: vi.fn(async () => 'none'),
        persistLastPlaybackCache: vi.fn(async () => undefined),
        loadLocalSongs: vi.fn(async () => undefined),
        loadLocalPlaylists: vi.fn(async () => undefined),
        shouldAutoPlayRef,
    } as never);
};

// 让 effect 里的异步体跑完（它 await 了好几层）。
const settle = async () => {
    for (let round = 0; round < 8; round += 1) await Promise.resolve();
    await new Promise(resolve => setTimeout(resolve, 0));
};

describe('the launch play intent', () => {
    beforeEach(() => {
        reactHooks.refs.length = 0;
        calls.restore.length = 0;
        calls.machineQueue.length = 0;
        restoreOutcome.value = 'ok';
        state.autoPlayOnLaunch = false;
        state.startupQueueMode = 'off';
        state.hasLastSession = true;
        askedSongKey.current = null;
    });

    it('arms the intent before the source lands when the switch is on', async () => {
        state.autoPlayOnLaunch = true;
        const shouldAutoPlayRef = { current: false };

        renderRestore(shouldAutoPlayRef);
        reactHooks.flush();
        await settle();

        expect(calls.restore).toHaveLength(1);
        expect(calls.restore[0].armedAtCall).toBe(true);
        expect(shouldAutoPlayRef.current).toBe(true);
    });

    it('restores the song paused when the switch is off', async () => {
        state.autoPlayOnLaunch = false;
        const shouldAutoPlayRef = { current: false };

        renderRestore(shouldAutoPlayRef);
        reactHooks.flush();
        await settle();

        expect(calls.restore).toHaveLength(1);
        expect(calls.restore[0].armedAtCall).toBe(false);
        expect(shouldAutoPlayRef.current).toBe(false);
    });

    it('takes the intent back when no source ever landed', async () => {
        state.autoPlayOnLaunch = true;
        restoreOutcome.value = 'failed';
        const shouldAutoPlayRef = { current: false };

        renderRestore(shouldAutoPlayRef);
        reactHooks.flush();
        await settle();

        expect(calls.restore[0].armedAtCall).toBe(true);
        // 留着的下一枪会在用户点下一首时莫名响起来。
        expect(shouldAutoPlayRef.current).toBe(false);
    });

    it('draws a queue instead when there is nothing to resume and a startup mode is set', async () => {
        state.hasLastSession = false;
        state.startupQueueMode = 'shuffle';
        state.autoPlayOnLaunch = true;
        const shouldAutoPlayRef = { current: false };

        renderRestore(shouldAutoPlayRef);
        reactHooks.flush();
        await settle();

        expect(calls.restore).toHaveLength(0);
        expect(calls.machineQueue).toEqual(['shuffle']);
        // 建队不等于起播：这里不该自己响。
        expect(shouldAutoPlayRef.current).toBe(false);
    });

    it('does nothing when there is nothing to resume and the startup mode is off', async () => {
        state.hasLastSession = false;
        state.startupQueueMode = 'off';
        const shouldAutoPlayRef = { current: false };

        renderRestore(shouldAutoPlayRef);
        reactHooks.flush();
        await settle();

        expect(calls.restore).toHaveLength(0);
        expect(calls.machineQueue).toEqual([]);
        expect(shouldAutoPlayRef.current).toBe(false);
    });

    it('does not restore twice on the same launch', async () => {
        state.autoPlayOnLaunch = true;
        const shouldAutoPlayRef = { current: false };

        renderRestore(shouldAutoPlayRef);
        reactHooks.flush();
        await settle();
        reactHooks.flush();
        await settle();

        expect(calls.restore).toHaveLength(1);
    });
});
