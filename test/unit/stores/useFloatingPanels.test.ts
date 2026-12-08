import { describe, expect, it, vi } from 'vitest';
import {
    closeQueuePanel,
    openQueuePanel,
    useQueuePanelStore,
} from '@/stores/useQueuePanelStore';
import {
    closeSearchBox,
    openSearchBox,
    toggleSearchBox,
    useSearchBoxStore,
} from '@/stores/useSearchBoxStore';
import { useFloatingLayerStore } from '@/stores/useFloatingLayerStore';

// 2026-11-21 那次改造把「播放队列」从面板页签里掏出来做成独立浮层：它有自己的 store、
// 从任何视图都能开（以前在首页点它会被「非播放页关面板」的 effect 立刻关掉）。
// 双击 Ctrl 呼出的搜索框同理，只是它的「最多开一个」交给 useFloatingLayerStore 管。
describe('the queue panel, as a layer of its own', () => {
    it('is closed until someone opens it, and closes again', () => {
        useQueuePanelStore.setState({ open: false });
        expect(useQueuePanelStore.getState().open).toBe(false);
        openQueuePanel();
        expect(useQueuePanelStore.getState().open).toBe(true);
        closeQueuePanel();
        expect(useQueuePanelStore.getState().open).toBe(false);
    });

    it('opens from the home page too, which is why it left the panel', () => {
        useQueuePanelStore.setState({ open: false });
        openQueuePanel();
        expect(useQueuePanelStore.getState().open).toBe(true);
        useQueuePanelStore.setState({ open: false });
    });

    it('toggles for the keyboard command', () => {
        useQueuePanelStore.setState({ open: false });
        useQueuePanelStore.getState().toggleQueuePanel();
        expect(useQueuePanelStore.getState().open).toBe(true);
        useQueuePanelStore.getState().toggleQueuePanel();
        expect(useQueuePanelStore.getState().open).toBe(false);
    });
});

describe('the search box', () => {
    it('flips its own open flag through every entry', () => {
        useSearchBoxStore.setState({ open: false });
        openSearchBox();
        expect(useSearchBoxStore.getState().open).toBe(true);
        closeSearchBox();
        expect(useSearchBoxStore.getState().open).toBe(false);
        toggleSearchBox();
        expect(useSearchBoxStore.getState().open).toBe(true);
        toggleSearchBox();
        expect(useSearchBoxStore.getState().open).toBe(false);
    });

    it('yields the single floating slot to whoever claims it last', () => {
        // 「最多开一个」不在 search box 自己的 store 里：claim('search') 会把别的层顶掉，
        // 顶掉时调的是对方注册的 closer（它自己负责动画、清理、focus 归还）。
        useFloatingLayerStore.setState({ active: null, closers: {} });
        const closedQueue: string[] = [];
        const closedEffects: string[] = [];
        useFloatingLayerStore.getState().register('queue', () => closedQueue.push('queue'));
        useFloatingLayerStore.getState().register('effects', () => closedEffects.push('effects'));

        useFloatingLayerStore.getState().claim('search');
        expect(useFloatingLayerStore.getState().active).toBe('search');

        useFloatingLayerStore.getState().claim('queue');
        expect(useFloatingLayerStore.getState().active).toBe('queue');
        expect(closedQueue).toEqual([]);
        expect(closedEffects).toEqual([]);

        useFloatingLayerStore.getState().claim('effects');
        expect(useFloatingLayerStore.getState().active).toBe('effects');
        expect(closedQueue).toEqual(['queue']);
    });

    it('only clears the slot when the layer that closes is the one that is open', () => {
        useFloatingLayerStore.setState({ active: 'queue', closers: {} });
        useFloatingLayerStore.getState().release('search');
        expect(useFloatingLayerStore.getState().active).toBe('queue');
        useFloatingLayerStore.getState().release('queue');
        expect(useFloatingLayerStore.getState().active).toBeNull();
    });

    it('closes the open layer through its own closer', () => {
        useFloatingLayerStore.setState({ active: null, closers: {} });
        const closed: string[] = [];
        useFloatingLayerStore.getState().register('history-day', () => closed.push('history-day'));
        useFloatingLayerStore.getState().claim('history-day');

        useFloatingLayerStore.getState().closeActive();

        expect(closed).toEqual(['history-day']);
        expect(useFloatingLayerStore.getState().active).toBeNull();
    });

    it('forgets a closer that unregistered', () => {
        useFloatingLayerStore.setState({ active: null, closers: {} });
        const closed = vi.fn();
        useFloatingLayerStore.getState().register('palette', closed);
        useFloatingLayerStore.getState().unregister('palette');
        useFloatingLayerStore.getState().claim('palette');
        useFloatingLayerStore.getState().claim('search');

        expect(closed).not.toHaveBeenCalled();
    });
});
