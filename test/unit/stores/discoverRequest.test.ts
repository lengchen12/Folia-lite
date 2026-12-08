import { describe, expect, it, vi } from 'vitest';
import {
    requestDiscoverOpen,
    requestSmartPlaylistsOpen,
    subscribeDiscoverOpen,
    takePendingDiscoverOpen,
} from '../../../src/stores/discoverRequest';

// src/stores/discoverRequest.ts 的行为契约：
// 长按模式节点（或右键 / Shift+Enter）要打开「智能歌单」页并切到那份歌单，
// 长按中间栏「歌单」节点则只打开、沿用上次那一份。
// 那个手势长在中间控制栏里，那里没有导航 hook。所以这里只是一个「待办 + 订阅」：
// 控制栏投递，始终挂着的 App 取走。
//
// 两条容易写坏的语义：取走要清空（否则以后每次挂载都被拖到同一份歌单），退订之后不再收。
describe('smart playlist open requests', () => {
    it('hands the playlist over once, then forgets it', () => {
        requestDiscoverOpen('familiar');
        expect(takePendingDiscoverOpen()).toEqual({ playlist: 'familiar' });
        expect(takePendingDiscoverOpen()).toBeNull();
    });

    it('keeps the latest request when two arrive before the App takes one', () => {
        requestDiscoverOpen('familiar');
        requestDiscoverOpen('stranger');
        expect(takePendingDiscoverOpen()).toEqual({ playlist: 'stranger' });
    });

    it('asks for no particular playlist when the playlists node is held', () => {
        requestSmartPlaylistsOpen();
        expect(takePendingDiscoverOpen()).toEqual({ playlist: null });
    });

    it('tells the mounted App right away, before it takes the request', () => {
        const heard: Array<{ playlist: string | null }> = [];
        const unsubscribe = subscribeDiscoverOpen(request => heard.push(request));
        requestDiscoverOpen('loved');
        expect(heard).toEqual([{ playlist: 'loved' }]);
        // 订阅回调本身不消费：App 仍然能取到这一条。
        expect(takePendingDiscoverOpen()).toEqual({ playlist: 'loved' });
        unsubscribe();
    });

    it('stops telling a listener that unsubscribed', () => {
        const listener = vi.fn();
        const unsubscribe = subscribeDiscoverOpen(listener);
        unsubscribe();
        requestDiscoverOpen('familiar');
        expect(listener).not.toHaveBeenCalled();
        takePendingDiscoverOpen();
    });
});
