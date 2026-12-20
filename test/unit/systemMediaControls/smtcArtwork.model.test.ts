import { createRequire } from 'node:module';
import { describe, expect, it, vi } from 'vitest';
import { explore, type FormalAction } from './explorer';

// test/formal/smtcArtwork.model.test.ts
// Windows 主进程自己登记的 SMTC（electron/systemMediaControls/smtcIpc.cjs 的 createSmtcController，#1506）的有界穷举模型。
// 页面推曲目（A、B 两首，或推「没在放」），交封面：只交页面读得到的字节，交下去立刻生效（校验不过就是没有封面）；
// 页面也可能为不是当前的那首交封面（换歌时晚到）。这些动作的所有交错。
// 要保证的是：
//   - 系统里显示的缩略图总是当前这首的（换歌时清掉，别的歌的封面晚到也不写）；没在放时会话是关着的，在放时标题是当前这首；
//   - 同一首歌放着时，显示的缩略图不倒退回更早交的那张（artworkSeq）；
//   - 放着时，当前这首在变成当前之后交过封面的话，显示的就是最后交的那张。
// WinRT 那层换成记账的替身：只看最后一次写进去的标题和缩略图、会话开没开。观察值有限，模型穷尽全部状态。

const require = createRequire(import.meta.url);
type Controller = {
    update: (state: unknown) => void;
    setArtwork: (trackKey: string, artwork: unknown) => Promise<void>;
};
const { createSmtcController } = require('../../../electron/systemMediaControls/smtcIpc.cjs') as {
    createSmtcController: (options: Record<string, unknown>) => Controller;
};

const TRACKS = ['A', 'B'] as const;
type Track = typeof TRACKS[number];
const MAX_REQUESTS = 3;
// 文件头要认得出是 JPEG（validateSmtcArtwork 按文件头认图，至少 12 字节）；最后一个字节是第几次交的。
const JPEG_HEAD = [0xff, 0xd8, 0xff, 0xe0, 0, 0, 0, 0, 0, 0, 0, 0];

interface Request {
    track: Track;
    /** 交的时候这首正是当前在放的（不是的话控制器不理）。 */
    accepted: boolean;
    /** 交在这首最近一次变成当前之后，而且这首到现在还是当前。 */
    sinceCurrent: boolean;
}

interface System {
    controller: Controller;
    current: Track | null;
    requests: Request[];
    shown: { enabled: boolean; title: string | null; thumbnail: number | null };
}

const bytesOf = (index: number) => Buffer.from([...JPEG_HEAD, index]);
const indexOf = (thumbnail: Buffer | null | undefined) => (thumbnail ? thumbnail[thumbnail.length - 1] : null);

const flush = async () => {
    for (let i = 0; i < 10; i += 1) await Promise.resolve();
};

const push = (system: System, track: Track | null) => {
    if (track !== system.current) system.requests.forEach((request) => { request.sinceCurrent = false; });
    system.current = track;
    system.controller.update(track === null ? { active: false } : {
        active: true, trackKey: track, title: track, artists: ['X'], album: '', durationSec: 100, status: 'Playing', positionSec: 0, atMs: 0,
    });
};

const ask = (system: System, track: Track) => {
    const index = system.requests.length;
    const request: Request = {
        track,
        accepted: system.current === track,
        sinceCurrent: system.current === track,
    };
    system.requests.push(request);
    void system.controller.setArtwork(track, { bytes: new Uint8Array(bytesOf(index)), mimeType: 'image/jpeg' });
};

const observe = (system: System) => ({
    current: system.current,
    requests: system.requests.map(request => `${request.track}:${request.accepted ? 'a' : '-'}${request.sinceCurrent ? 's' : '-'}`),
    shown: system.shown,
});

/** 这首变成当前之后交的、控制器收下的最后一张；没有时为 undefined。 */
const latestSinceCurrent = (system: System) => {
    for (let index = system.requests.length - 1; index >= 0; index -= 1) {
        const request = system.requests[index];
        if (request.accepted && request.sinceCurrent) return index;
    }
    return undefined;
};

describe('smtcArtwork model', () => {
    it('explores every order of track pushes and covers', async () => {
        vi.spyOn(console, 'info').mockImplementation(() => {});
        vi.spyOn(console, 'warn').mockImplementation(() => {});
        const result = await explore<System, ReturnType<typeof observe>>({
            name: 'smtcArtwork',
            setup: () => {
                const shown: System['shown'] = { enabled: false, title: null, thumbnail: null };
                const binding = {
                    setEnabled: (value: boolean) => { shown.enabled = value; },
                    setPlaybackStatus: () => {},
                    setTimeline: () => {},
                    setMetadata: ({ title, thumbnail }: { title: string; thumbnail: Buffer | null }) => {
                        shown.title = title;
                        shown.thumbnail = indexOf(thumbnail);
                    },
                    dispose: () => {},
                };
                const controller = createSmtcController({
                    createBinding: () => binding,
                    onCommand: () => {},
                    onRegistered: () => {},
                    now: () => 0,
                });
                return { controller, current: null, requests: [], shown };
            },
            actions: (system) => {
                const actions: FormalAction<System>[] = [];
                for (const track of [...TRACKS, null]) {
                    if (track === system.current) continue;
                    actions.push({ label: `push-${track ?? 'off'}`, run: async (s) => { push(s, track); await flush(); } });
                }
                // 页面为当前这首或另一首交字节；为另一首交的只会是换歌时晚到的。
                if (system.requests.length < MAX_REQUESTS && system.current !== null) {
                    const current = system.current;
                    const other = TRACKS.find(track => track !== current)!;
                    actions.push({ label: 'bytes-current', run: async (s) => { ask(s, current); await flush(); } });
                    actions.push({ label: 'bytes-other', run: async (s) => { ask(s, other); await flush(); } });
                }
                return actions;
            },
            observe,
            invariants: {
                '没在放时会话关着，在放时标题是当前这首': (observed) => {
                    if (observed.current === null) return observed.shown.enabled ? '没在放，会话还开着' : null;
                    if (!observed.shown.enabled) return '在放，会话却关着';
                    return observed.shown.title === observed.current ? null : `标题是 ${observed.shown.title}，当前是 ${observed.current}`;
                },
                '显示的缩略图是当前这首的': (observed, system) => {
                    if (observed.current === null || observed.shown.thumbnail === null) return null;
                    const request = system.requests[observed.shown.thumbnail];
                    return request.track === observed.current ? null : `当前是 ${observed.current}，显示的是 ${request.track} 的封面（第 ${observed.shown.thumbnail} 次）`;
                },
                '当前这首显示的是最近一次收下的封面': (observed, system) => {
                    if (observed.current === null) return null;
                    const latest = latestSinceCurrent(system);
                    if (latest === undefined) return null;
                    return observed.shown.thumbnail === latest ? null : `应显示第 ${latest} 次交的封面，显示的是 ${observed.shown.thumbnail}`;
                },
            },
            transitions: {
                '同一首放着时不倒退回更早交的封面': (before, _label, after) => {
                    if (before.current === null || before.current !== after.current) return null;
                    if (before.shown.thumbnail === null || after.shown.thumbnail === null) return null;
                    return after.shown.thumbnail >= before.shown.thumbnail ? null : `从第 ${before.shown.thumbnail} 次退回到第 ${after.shown.thumbnail} 次`;
                },
            },
            eventually: {
                '封面交下去立刻生效': {
                    drive: async () => {
                        await flush();
                    },
                    holds: (observed, system) => {
                        if (observed.current === null) return null;
                        const latest = latestSinceCurrent(system);
                        if (latest === undefined) return null;
                        return observed.shown.thumbnail === latest ? null : `应显示第 ${latest} 次交的封面，显示的是 ${observed.shown.thumbnail}`;
                    },
                },
            },
            // 观察值是有限的（当前曲目、至多 3 次交封面各自的归属、显示的那张）：深度 12 以内走到全部状态，不再有新状态，
            // 所以 exhausted 为真：结论对交封面至多 3 次、其余动作（推曲目等）次数不限的序列都成立。
            maxDepth: 12,
            maxStates: 40000,
        });
        expect(result.exhausted).toBe(true);
    }, 120_000);
});
