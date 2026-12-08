import { beforeEach, describe, expect, it, vi } from 'vitest';
import { useFloatingLayerStore } from '@/stores/useFloatingLayerStore';

// src/../test/unit/stores/useFloatingLayerStore.test.ts
// 「临时浮层最多开一个」的契约：开新的顶掉旧的，旧的由它自己收场。
const reset = () => {
    useFloatingLayerStore.setState({ active: null, closers: {} });
};

describe('floating layers: only one temporary panel at a time', () => {
    beforeEach(reset);

    it('claims a layer and remembers it', () => {
        const store = useFloatingLayerStore.getState();
        store.register('queue', () => {});
        store.claim('queue');
        expect(useFloatingLayerStore.getState().active).toBe('queue');
    });

    it('closes the previous layer before switching', () => {
        const closeQueue = vi.fn();
        const store = useFloatingLayerStore.getState();
        store.register('queue', closeQueue);
        store.register('effects', () => {});

        store.claim('queue');
        store.claim('effects');

        expect(closeQueue).toHaveBeenCalledTimes(1);
        expect(useFloatingLayerStore.getState().active).toBe('effects');
    });

    it('does not re-close the same layer when claimed twice', () => {
        const closeQueue = vi.fn();
        const store = useFloatingLayerStore.getState();
        store.register('queue', closeQueue);

        store.claim('queue');
        store.claim('queue');

        expect(closeQueue).not.toHaveBeenCalled();
    });

    it('releases only the layer that is active', () => {
        const store = useFloatingLayerStore.getState();
        store.claim('queue');
        store.release('effects');
        expect(useFloatingLayerStore.getState().active).toBe('queue');
        store.release('queue');
        expect(useFloatingLayerStore.getState().active).toBeNull();
    });

    it('closes the active layer on demand', () => {
        const closeQueue = vi.fn();
        const store = useFloatingLayerStore.getState();
        store.register('queue', closeQueue);
        store.claim('queue');
        store.closeActive();
        expect(closeQueue).toHaveBeenCalledTimes(1);
        expect(useFloatingLayerStore.getState().active).toBeNull();
    });

    it('forgets a closer once the panel unregisters', () => {
        const closeQueue = vi.fn();
        const store = useFloatingLayerStore.getState();
        store.register('queue', closeQueue);
        store.unregister('queue');
        store.register('effects', () => {});

        store.claim('queue');
        store.claim('effects');

        expect(closeQueue).not.toHaveBeenCalled();
        expect(useFloatingLayerStore.getState().active).toBe('effects');
    });
});
