import { beforeEach, describe, expect, it, vi } from 'vitest';

// 拖动进度条时每个 pointermove 都会换来一次 seek。这里钉住「正在飞的那一次 + 最后一个目标」的合并规则：
// 中间位置不发 IPC，飞回来补最后那个；换歌则丢掉上一首的目标。

const mocks = vi.hoisted(() => ({
    seek: vi.fn(),
    sync: vi.fn(),
    track: { current: { trackKey: 'track-1' } as { trackKey: string } | null },
}));

vi.mock('../../../src/services/hifi/hifiEngine', () => ({
    hifiEngine: {
        play: vi.fn(async () => {}),
        pause: vi.fn(async () => {}),
        seek: (target: number) => mocks.seek(target),
    },
}));

vi.mock('../../../src/services/hifi/hifiRouteGuard', () => ({
    isHifiRoute: () => true,
}));

vi.mock('../../../src/services/hifi/hifiTrackStore', () => ({
    useHifiTrackStore: { getState: () => ({ current: mocks.track.current }) },
    hifiPlaybackClock: { sync: (patch: unknown) => mocks.sync(patch), read: () => 0 },
}));

vi.mock('../../../src/services/hifi/hifiMediaShim', () => ({
    hifiMediaShim: { paused: false, markPlaying: vi.fn(), markPaused: vi.fn() },
}));

const { hifiTransport } = await import('../../../src/services/hifi/hifiTransport');

const flush = () => new Promise<void>((resolve) => { setTimeout(resolve, 0); });

/** 让 seek 停在「飞出去还没回来」的状态，逐个放行。 */
const deferredSeeks = () => {
    const resolvers: Array<() => void> = [];
    mocks.seek.mockImplementation(() => new Promise<void>((resolve) => { resolvers.push(resolve); }));
    return resolvers;
};

/** 把这次测试造出来的 seek 全部放行，免得「正在飞」的标记漏到下一个用例里。 */
const drain = async (resolvers: Array<() => void>) => {
    for (let round = 0; round < 10 && resolvers.length > 0; round += 1) {
        resolvers.splice(0).forEach((resolve) => resolve());
        await flush();
    }
};

beforeEach(() => {
    mocks.seek.mockReset();
    mocks.seek.mockResolvedValue(undefined);
    mocks.sync.mockReset();
    mocks.track.current = { trackKey: 'track-1' };
});

describe('hifi transport: seeks while dragging', () => {
    it('sends the first target and, when it comes back, only the last one', async () => {
        const resolvers = deferredSeeks();

        void hifiTransport.seek(10);
        expect(mocks.seek).toHaveBeenCalledTimes(1);
        expect(mocks.seek).toHaveBeenLastCalledWith(10);

        // 拖动中的中间位置：不排队、不发 IPC。
        void hifiTransport.seek(20);
        void hifiTransport.seek(30);
        expect(mocks.seek).toHaveBeenCalledTimes(1);

        resolvers.shift()?.();
        await flush();

        expect(mocks.seek).toHaveBeenCalledTimes(2);
        expect(mocks.seek).toHaveBeenLastCalledWith(30);
        await drain(resolvers);
    });

    it('keeps the bar under the finger even when the seek is dropped', async () => {
        const resolvers = deferredSeeks();

        void hifiTransport.seek(10);
        void hifiTransport.seek(20);
        // 时钟先跟着手指走，声音随后才到。
        expect(mocks.sync).toHaveBeenLastCalledWith({ positionSec: 20, paused: true });

        resolvers.shift()?.();
        await flush();
        expect(mocks.sync).toHaveBeenLastCalledWith({ positionSec: 20, paused: true });
        await drain(resolvers);
    });

    it('drops the pending target when the track changed under it', async () => {
        const resolvers = deferredSeeks();

        void hifiTransport.seek(10);
        void hifiTransport.seek(20);
        mocks.track.current = { trackKey: 'track-2' };

        resolvers.shift()?.();
        await flush();

        // 只发过第一次；20 属于上一首，不能被补到新歌上。
        expect(mocks.seek).toHaveBeenCalledTimes(1);
        expect(mocks.seek).toHaveBeenLastCalledWith(10);
        await drain(resolvers);
    });

    it('clamps and ignores nonsense while there is no HiFi track', async () => {
        mocks.seek.mockResolvedValue(undefined);
        void hifiTransport.seek(-5);
        await flush();
        expect(mocks.seek).toHaveBeenLastCalledWith(0);

        mocks.seek.mockClear();
        void hifiTransport.seek(Number.NaN);
        expect(mocks.seek).not.toHaveBeenCalled();

        mocks.track.current = null;
        void hifiTransport.seek(12);
        expect(mocks.seek).not.toHaveBeenCalled();
    });
});
