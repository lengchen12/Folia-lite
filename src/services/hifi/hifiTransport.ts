import { hifiEngine } from './hifiEngine';
import { hifiMediaShim } from './hifiMediaShim';
import { isHifiRoute } from './hifiRouteGuard';
import { hifiPlaybackClock, useHifiTrackStore } from './hifiTrackStore';

// src/services/hifi/hifiTransport.ts
// HiFi 路线的播放、暂停、跳转：发 IPC，同时先把 shim 和时钟改成预期的样子，主进程的推送随后校正。不在 HiFi 路线上时什么都不做。

const hasHifiTrack = () => isHifiRoute() && useHifiTrackStore.getState().current !== null;
const currentTrackKey = () => useHifiTrackStore.getState().current?.trackKey ?? null;

type PendingSeek = { target: number; trackKey: string | null };

// 拖进度条时每个 pointermove 都会换来一次 seek：mpv 每次都要重新定位，前一次还没回来又来一次只会更慢，
// 中间那些位置也没人听得出来。这里只留「正在飞的那一次」和「最后一个目标」，飞回来再把最后那个补上。
let seekInFlight = false;
let pendingSeek: PendingSeek | null = null;

const runSeek = async (target: number) => {
    seekInFlight = true;
    let next: PendingSeek | null = { target, trackKey: currentTrackKey() };
    try {
        while (next !== null) {
            pendingSeek = null;
            // 飞回来之前换歌了：这个目标是上一首的，丢掉，别把新歌跳到旧位置上。
            if (next.trackKey !== currentTrackKey()) break;
            await hifiEngine.seek(next.target);
            next = pendingSeek;
        }
    } finally {
        seekInFlight = false;
        pendingSeek = null;
    }
};

export const hifiTransport = {
    resume: () => {
        if (!hasHifiTrack()) return Promise.resolve();
        // 时钟不先走：等主进程的 resume 推送带着真实位置再走，歌词不会抢在声音前面。
        if (hifiMediaShim.paused) hifiMediaShim.markPlaying();
        return hifiEngine.play();
    },
    pause: () => {
        if (!hasHifiTrack()) return Promise.resolve();
        hifiPlaybackClock.sync({ positionSec: hifiPlaybackClock.read(), paused: true });
        hifiMediaShim.markPaused();
        return hifiEngine.pause();
    },
    /**
     * 时钟先停在目标位置，等主进程跳完推 resume 再走；进度条的 motion value 由调用方自己设。
     * 上一次 seek 还没回来时只记下最后的目标，回来后接着发（拖动时能省掉绝大多数 IPC 往返）。
     */
    seek: (positionSec: number) => {
        if (!hasHifiTrack() || !Number.isFinite(positionSec)) return Promise.resolve();
        const target = Math.max(0, positionSec);
        hifiPlaybackClock.sync({ positionSec: target, paused: true });
        if (seekInFlight) {
            pendingSeek = { target, trackKey: currentTrackKey() };
            return Promise.resolve();
        }
        return runSeek(target);
    },
    /**
     * 跳转前的准备：独占输出一跳就崩，先让主进程把输出换成共享；真跳时就不用再断一次声。
     * 已经在共享、没有当前曲目时是空操作。
     */
    prepareSeek: () => {
        if (!hasHifiTrack()) return Promise.resolve();
        return hifiEngine.prepareSeek();
    },
    /** 没有当前曲目、暂停着或已放完时为 true。 */
    isPaused: () => !useHifiTrackStore.getState().current || hifiMediaShim.paused,
};
