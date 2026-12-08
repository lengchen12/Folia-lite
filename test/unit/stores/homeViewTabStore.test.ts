// @vitest-environment jsdom
import { beforeEach, describe, expect, it, vi } from 'vitest';

// test/unit/stores/homeViewTabStore.test.ts
// 首页选中的页签（stores/useHomeViewTabStore.ts）：离线版只有 `local` 一个页签，老版本存在同一个键里的
// `playlist` / `navidrome` 一律读成 `local` 且不回写；切页签要落盘，重开应用还停在同一处。

const TAB_KEY = 'last_home_view_tab';

const load = async (stored?: string) => {
    localStorage.clear();
    if (stored !== undefined) localStorage.setItem(TAB_KEY, stored);
    vi.resetModules();
    return import('@/stores/useHomeViewTabStore');
};

describe('home view tab store', () => {
    beforeEach(() => {
        localStorage.clear();
    });

    it('starts on the local library when nothing was ever chosen', async () => {
        const { useHomeViewTabStore } = await load();

        expect(useHomeViewTabStore.getState().homeViewTab).toBe('local');
    });

    it('reads a tab this build no longer has as the local library, and leaves the old value alone', async () => {
        const { useHomeViewTabStore } = await load('navidrome');

        expect(useHomeViewTabStore.getState().homeViewTab).toBe('local');
        expect(localStorage.getItem(TAB_KEY)).toBe('navidrome');
    });

    it('writes the tab down when it is chosen', async () => {
        const { useHomeViewTabStore } = await load();

        useHomeViewTabStore.getState().setHomeViewTab('local');

        expect(useHomeViewTabStore.getState().homeViewTab).toBe('local');
        expect(localStorage.getItem(TAB_KEY)).toBe('local');
    });

    it('comes back on the stored tab after a restart', async () => {
        const { useHomeViewTabStore } = await load('local');
        useHomeViewTabStore.getState().setHomeViewTab('local');

        const reopened = await load(localStorage.getItem(TAB_KEY) ?? undefined);

        expect(reopened.useHomeViewTabStore.getState().homeViewTab).toBe('local');
    });
});
