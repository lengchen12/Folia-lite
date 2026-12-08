import { beforeEach, describe, expect, it } from 'vitest';
import { fallbackCoverStore, setFallbackCovers } from '../../../../src/library/suites/bravais/fallbackCoverStore';

// test/unit/library/bravais/fallbackCoverStore.test.ts
// 缺图卡片用的回退封面（fallbackCoverStore）：舞台算一次、磁贴按 key 取一张。
// 同一份列表再算一次不该换引用——磁贴有几十上百个，白换一次就是整面墙重绘。

describe('fallback cover store', () => {
    beforeEach(() => {
        fallbackCoverStore.setState({ urls: [] });
    });

    it('starts empty, so a card without a cover falls back to its own look', () => {
        expect(fallbackCoverStore.getState().urls).toEqual([]);
    });

    it('keeps the stage order of the covers', () => {
        setFallbackCovers(['blob:a', 'blob:b', 'blob:c']);

        expect(fallbackCoverStore.getState().urls).toEqual(['blob:a', 'blob:b', 'blob:c']);
    });

    it('keeps the same state when the stage lands on the same list again', () => {
        setFallbackCovers(['blob:a', 'blob:b']);
        const before = fallbackCoverStore.getState();

        setFallbackCovers(['blob:a', 'blob:b']);

        expect(fallbackCoverStore.getState()).toBe(before);
    });

    it('replaces the list when the order changes or a cover drops out', () => {
        setFallbackCovers(['blob:a', 'blob:b']);

        setFallbackCovers(['blob:b', 'blob:a']);
        expect(fallbackCoverStore.getState().urls).toEqual(['blob:b', 'blob:a']);

        setFallbackCovers(['blob:b']);
        expect(fallbackCoverStore.getState().urls).toEqual(['blob:b']);

        setFallbackCovers([]);
        expect(fallbackCoverStore.getState().urls).toEqual([]);
    });
});
