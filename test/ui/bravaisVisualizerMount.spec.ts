import { expect, test, type Page } from '@playwright/test';
import { installBaseState, openApp } from './helpers/appFixtures';

// test/ui/bravaisVisualizerMount.spec.ts
// bravais 透光档与播放页 visualizer 的关系（B6b③）。这里断言的是**遮挡契约**，不是 DOM 卸载：
// 2026-11 起可视化宿主挂上之后不再卸载（建 context/编译着色器要 400–670ms，见 App.tsx 的 visualizerArmed），
// 被墙盖住时只停掉 resize（components/scenes/engine/visualizerPark.ts）。所以「墙盖住了播放页」的可见形态是
// src/stores/useLibraryPlayerOcclusionStore.ts 的 selectLibraryOccludesPlayer，而不是 player-visual-surface 变空。
// - 默认：实色墙 + 信息条始终透明（2026-10-09 用户定）——缝是透光处，不遮挡；
// - 实色墙 + 不透明的缝：报「完全遮挡」；
// - 透明缝 / 部分透明档：不遮挡；
// - 宿主只挂一次：往返播放页、开设置弹窗都不重建同一棵子树（这条 2026-11-18 起不成立，见文件末尾的隔离用例）；
// - 墙后画面的模糊与歌词只在墙或缝透着时报 true（同一份契约）。
// 遮挡由 stage 在 effect 里报告，宿主只认当前登记的持有者，所以断言一律轮询。

test.use({ screenshot: 'only-on-failure' });

const surface = (page: Page) => page.getByTestId('player-visual-surface');
/** 宿主挂着没有：播放页视觉层里唯一的子树。 */
const hostArmed = (page: Page) => surface(page).evaluate(element => element.childElementCount > 0);

/** 生效的遮挡值：当前挂着的 stage 报告自己完全盖住播放页。 */
const occludesPlayer = (page: Page) => page.evaluate(async () => {
    const path = '/src/stores/useLibraryPlayerOcclusionStore.ts';
    const { selectLibraryOccludesPlayer, useLibraryPlayerOcclusionStore } = await import(/* @vite-ignore */ path);
    return selectLibraryOccludesPlayer(useLibraryPlayerOcclusionStore.getState());
});

const reportedBackdrop = (page: Page) => page.evaluate(async () => {
    const path = '/src/stores/useLibraryPlayerOcclusionStore.ts';
    const { selectLibraryPlayerBackdrop, useLibraryPlayerOcclusionStore } = await import(/* @vite-ignore */ path);
    return { ...selectLibraryPlayerBackdrop(useLibraryPlayerOcclusionStore.getState()) };
});

/** 在宿主容器上打一个只属于这一次挂载的标记，用来证明没有重建。 */
const tagSurface = (page: Page) => surface(page).evaluate((element) => {
    (element as HTMLElement & { __mountTag?: string }).__mountTag = 'first';
});
const surfaceTag = (page: Page) => surface(page).evaluate(element => (element as HTMLElement & { __mountTag?: string }).__mountTag ?? null);

/**
 * `look` 为 null 时不种透光档位，走 store 的默认档（实色）。信息条始终透明 2026-10-09 起默认开，
 * 所以验证「完全遮挡」的用例显式种 `seamClear: false`；`seamClear: null` 不种、走默认。
 */
const bootHome = async (page: Page, look: 'solid' | 'partial' | null, { seamClear = false }: { seamClear?: boolean | null } = {}) => {
    await installBaseState(page);
    await page.addInitScript(([wallLook, clearSeam]) => {
        localStorage.setItem('library_suite', 'bravais');
        if (wallLook) localStorage.setItem('library_wall_look', wallLook as string);
        if (clearSeam !== null) localStorage.setItem('library_wall_seam_clear', String(clearSeam));
        // 打开设置弹窗要这两个桥接方法。
        Object.assign((window as Window & { electron?: Record<string, unknown> }).electron ?? {}, {
            getSettings: async () => ({}),
            getCacheDirectory: async () => ({ path: '', isDefault: true }),
        });
    }, [look, seamClear] as const);
    await openApp(page);
};

const setWallLook = (page: Page, look: 'solid' | 'partial' | 'clear') => page.evaluate(async (next) => {
    const path = '/src/stores/useLibraryWallLookStore.ts';
    const { useLibraryWallLookStore } = await import(path);
    useLibraryWallLookStore.getState().setLook(next);
}, look);

const patchWallLook = (page: Page, patch: Record<string, unknown>) => page.evaluate(async (next) => {
    const path = '/src/stores/useLibraryWallLookStore.ts';
    const { useLibraryWallLookStore } = await import(/* @vite-ignore */ path);
    useLibraryWallLookStore.setState(next);
}, patch);

const setView = (page: Page, view: 'home' | 'player') => page.evaluate(async (next) => {
    const path = '/src/stores/useAppViewStore.ts';
    const { useAppViewStore } = await import(path);
    useAppViewStore.getState().setView(next);
}, view);

test('with nothing stored the bravais home is a solid wall with a see-through info strip, so nothing is fully covered', async ({ page }) => {
    await bootHome(page, null, { seamClear: null });
    const stage = page.locator('[data-library-stage="bravais"]');
    await expect(stage).toHaveAttribute('data-bravais-look', 'solid');
    // 信息条始终透明默认开（用户定，2026-10-09）：缝是透光处。
    await expect(stage).toHaveClass(/\bhas-clear-seam\b/);
    await expect.poll(() => occludesPlayer(page)).toBe(false);
    expect(await page.evaluate(() => [localStorage.getItem('library_wall_look'), localStorage.getItem('library_wall_seam_clear')])).toEqual([null, null]);
});

test('a solid wall over an opaque strip reports full occlusion of the player', async ({ page }) => {
    await bootHome(page, null);
    const stage = page.locator('[data-library-stage="bravais"]');
    await expect(stage).toHaveAttribute('data-bravais-look', 'solid');
    await expect(stage).not.toHaveClass(/\bhas-clear-seam\b/);
    await expect.poll(() => occludesPlayer(page)).toBe(true);
});

test('the visualizer host stays armed across a round trip through the player', async ({ page }) => {
    await bootHome(page, 'solid');
    const stage = page.locator('[data-library-stage="bravais"]');
    await expect(stage).toHaveAttribute('data-bravais-look', 'solid');

    await setView(page, 'player');
    await expect.poll(() => hostArmed(page)).toBe(true);
    await tagSurface(page);

    await setView(page, 'home');
    await expect.poll(() => occludesPlayer(page)).toBe(true);
    // 宿主不再卸载：还是同一棵子树，没有重建。
    expect(await surfaceTag(page)).toBe('first');
    expect(await hostArmed(page)).toBe(true);
});

test('settings open above the wall keep the occlusion; a see-through look lifts it', async ({ page }) => {
    await bootHome(page, 'solid');
    await expect.poll(() => occludesPlayer(page)).toBe(true);
    await setView(page, 'player');
    await expect.poll(() => hostArmed(page)).toBe(true);
    await tagSurface(page);
    await setView(page, 'home');
    await expect.poll(() => occludesPlayer(page)).toBe(true);

    // 设置弹窗盖住首页：首页照常显示在遮罩下面，透出的是实色墙，遮挡与宿主都不变。
    await page.evaluate(async () => {
        const path = '/src/stores/useSettingsModalStore.ts';
        const { useSettingsModalStore } = await import(path);
        useSettingsModalStore.getState().openSettings('options');
    });
    await expect(page.locator('[data-ponder-page-scope="settings-page"]')).toBeVisible();
    await expect(page.locator('[data-library-stage="bravais"]')).toBeVisible();
    await page.waitForTimeout(600);
    expect(await occludesPlayer(page)).toBe(true);
    expect(await surfaceTag(page)).toBe('first');

    // 设置里换到部分透明：窗里要看得到 visualizer，遮挡立即解除。
    await setWallLook(page, 'partial');
    await expect.poll(() => occludesPlayer(page)).toBe(false);
    expect(await surfaceTag(page)).toBe('first');
});

test('a see-through info strip keeps the wall from covering the player', async ({ page }) => {
    await bootHome(page, 'solid');
    const stage = page.locator('[data-library-stage="bravais"]');
    await expect(stage).toHaveAttribute('data-bravais-look', 'solid');
    await expect.poll(() => occludesPlayer(page)).toBe(true);

    // 透明的缝：实色墙不再完全遮挡。
    await patchWallLook(page, { seamClear: true });
    await expect(stage).toHaveClass(/\bhas-clear-seam\b/);
    await expect.poll(() => occludesPlayer(page)).toBe(false);
    // 缝的纸是半透明的纱，根节点不画墙面。
    const alpha = await stage.locator('.bravais-seam').evaluate((node) => {
        const numbers = (getComputedStyle(node).backgroundColor.match(/[\d.]+/g) ?? []).map(Number);
        return numbers[3] ?? 1;
    });
    expect(alpha).toBeLessThan(1);
    expect(await stage.evaluate(node => getComputedStyle(node).backgroundColor)).toBe('rgba(0, 0, 0, 0)');

    // 关掉透明：回到完全遮挡。
    await patchWallLook(page, { seamClear: false });
    await expect.poll(() => occludesPlayer(page)).toBe(true);
});

test('the bravais back button at the home root only shows with a song and returns to the player', async ({ page }) => {
    await bootHome(page, 'solid');
    const stage = page.locator('[data-library-stage="bravais"]');
    await expect(stage).toHaveAttribute('data-bravais-look', 'solid');
    await expect(stage).not.toHaveAttribute('data-bravais-settling', /.*/, { timeout: 15_000 });
    await expect.poll(() => occludesPlayer(page)).toBe(true);
    const back = stage.locator('.lattice-back');
    await expect(back).toHaveCount(0);

    await page.evaluate(async () => {
        const path = '/src/stores/usePlaybackStore.ts';
        const { usePlaybackStore } = await import(/* @vite-ignore */ path);
        const song = { id: 5001, name: 'Back Seed', artists: [{ id: 1, name: 'Seed Artist' }], album: { id: 1, name: 'Seed Album' }, durationMs: 180_000 };
        usePlaybackStore.setState({ playQueue: [song], currentSong: song });
    });
    // 返回按钮与首页菜单共用 libraryBravaisHome.backToPlayer；8690ad067 把两者文案改为「歌词可视化」。
    await expect(back).toHaveAccessibleName('Lyrics view');
    await page.mouse.move(700, 500);
    await page.mouse.move(60, 60);
    await expect(back).toHaveClass(/\bis-revealed\b/);
    await back.click();
    await expect.poll(() => page.evaluate(() => window.location.hash)).toBe('#player');
    await expect.poll(() => occludesPlayer(page)).toBe(false);
});

test('the backdrop blur and lyrics reach the visualizer only while the wall lets it through', async ({ page }) => {
    await bootHome(page, 'partial');
    const stage = page.locator('[data-library-stage="bravais"]');
    await expect(stage).toHaveAttribute('data-bravais-look', 'partial');
    await expect.poll(() => occludesPlayer(page)).toBe(false);
    await expect(surface(page)).not.toHaveAttribute('data-library-backdrop-blur', /.*/);
    expect(await reportedBackdrop(page)).toEqual({ lyrics: false, blur: false });

    await patchWallLook(page, { backdropBlur: true, backdropLyrics: true });
    await expect(surface(page)).toHaveAttribute('data-library-backdrop-blur', 'true');
    await expect.poll(() => surface(page).evaluate(node => getComputedStyle(node).filter)).toBe('blur(24px)');
    await expect.poll(() => reportedBackdrop(page)).toEqual({ lyrics: true, blur: true });

    // 播放页不受影响：模糊撤掉。
    await setView(page, 'player');
    await expect(surface(page)).not.toHaveAttribute('data-library-backdrop-blur', /.*/);
    await expect.poll(() => surface(page).evaluate(node => getComputedStyle(node).filter)).toBe('none');
    await setView(page, 'home');
    await expect(surface(page)).toHaveAttribute('data-library-backdrop-blur', 'true');

    // 墙回到实色（缝也不透明）：没有透光处，开关不再报 true，墙完全盖住播放页。
    await setWallLook(page, 'solid');
    await expect.poll(() => reportedBackdrop(page)).toEqual({ lyrics: false, blur: false });
    await expect(surface(page)).not.toHaveAttribute('data-library-backdrop-blur', /.*/);
    await expect.poll(() => occludesPlayer(page)).toBe(true);
});

/**
 * 2026-11-18 的产品回归与修法（留住来由，免得下次又「顺手」给播放页加一层）：
 * `38e331cf6` 把可视层放进 `<PlayerPageLayout>`，非播放页却是 `<>{…}</>`——同一个位置元素类型在组件与
 * Fragment 之间切换，React 卸掉整棵子树再挂一遍，探针当时量到 surface 与里面 `<canvas>` 上的标记一起丢
 * （`surfaceMark:null, canvasMark:null, hasWrap:false`），着色器每次翻页重编 400–670ms。
 * 现在 App.tsx 两个页面共用 `<PlayerPageLayout active={…}>` 这一个外层，非播放页只是不发布安全区变量；
 * 元素类型稳定，下面这条断言守的就是「别再变回去」。
 */
test('a page flip does not rebuild the visualizer host, canvas and all', async ({ page }) => {
    await bootHome(page, 'solid');
    await expect(page.locator('[data-library-stage="bravais"]')).toHaveAttribute('data-bravais-look', 'solid');

    await setView(page, 'player');
    await expect.poll(() => hostArmed(page)).toBe(true);
    await tagSurface(page);
    await surface(page).locator('canvas').first().evaluate((node) => {
        (node as HTMLCanvasElement & { __canvasMark?: string }).__canvasMark = 'first';
    });

    await setView(page, 'home');
    await expect.poll(() => occludesPlayer(page)).toBe(true);

    expect(await surfaceTag(page)).toBe('first');
    expect(await surface(page).locator('canvas').first().evaluate(
        node => (node as HTMLCanvasElement & { __canvasMark?: string }).__canvasMark ?? null,
    )).toBe('first');
});
