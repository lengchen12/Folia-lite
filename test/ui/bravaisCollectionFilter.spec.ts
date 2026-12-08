import { expect, test, type Page } from '@playwright/test';
import { installBaseState, localImportFixture, openApp, importLocalFolder } from './helpers/appFixtures';
import { openAllSongsOnWall } from './helpers/wall';

// test/ui/bravaisCollectionFilter.spec.ts
// bravais 的当前页过滤在真实 App 里的接缝（设计稿 §7.6「过滤：缝里的输入位」）：墙上直接打字由命令面板的分发交给缝里
// 自己的输入位（命令面板的 ownInput 那一支，组件探针里没有命令面板，只能在完整应用里验）——不是命令面板的内联框；
// 过滤让墙退化为有限拼贴、输入位里按 ↓ 把键盘焦点交给墙上的 rank 0（过滤词保留）、墙上的 Esc 阶梯先清键盘焦点再清
// 过滤词。命令面板的路径仍在：filter-view（Ctrl/Cmd+F）在 bravais 上是浮层，读写同一个 query，`--play` 照常可用。
// 首页也一样：`s` 不再打开命令面板（它是过滤字符），`/` 是搜索在线平台，Ctrl/Cmd+K 照常打开命令面板。

const paletteFilterBox = (page: Page) => page.getByTestId('command-palette-filter');
const palettePanel = (page: Page) => page.getByTestId('command-palette-panel');
const collection = (page: Page) => page.locator('[data-library-surface="collection"][data-library-renderer="bravais"]');
const stage = (page: Page) => page.locator('[data-library-stage="bravais"]');
const seamInput = (page: Page) => stage(page).locator('[data-bravais-seam] [data-bravais-filter-input]');

/** 网格首页导入本地曲库。 */
const importLocal = async (page: Page) => {
    await installBaseState(page, { localImportFixture });
    await openApp(page);
    await importLocalFolder(page);
    await expect(page.getByText('All Songs').first()).toBeVisible();
};

/** 打开「全部歌曲」。现在只有 bravais 一套 suite，不再需要开发浮层把集合换到 bravais。 */
const openAllSongsInBravais = async (page: Page) => {
    await importLocal(page);
    await openAllSongsOnWall(page);
    await expect(page.locator('.bravais-tile[data-library-entry]').first()).toBeAttached();
};

const playbackSongName = (page: Page) => page.evaluate(async () => {
    const storeModulePath = '/src/stores/usePlaybackStore.ts';
    const { usePlaybackStore } = await import(/* @vite-ignore */ storeModulePath);
    return (usePlaybackStore.getState().currentSong?.name ?? null) as string | null;
});

// 2026-11-18：全部歌曲 / 歌单这类根级页面改成与文件夹、专辑页同一个范式——缝里不再画「过滤当前页」输入位。
// 键盘这条路仍然通：墙上打字由命令面板的 ownInput 直接写进会话 query（没有输入框可聚焦时就只改 query），
// 命令面板的 filter-view 也照旧写同一个 query。
test('a root-level page has no filter field, but typing on the wall still narrows it and Esc clears', async ({ page }) => {
    await openAllSongsInBravais(page);
    await expect(collection(page)).toHaveAttribute('data-bravais-mode', 'infinite');
    await expect(seamInput(page)).toHaveCount(0);

    await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur());
    await page.keyboard.type('midnight');
    await expect(collection(page)).toHaveAttribute('data-bravais-mode', 'finite');
    // 有限拼贴不重复：全部歌曲里只有一首 Midnight Train。
    await expect.poll(() => page.locator('.bravais-tile[data-library-entry]').count()).toBe(1);
    await expect(seamInput(page)).toHaveCount(0);

    // 墙上的 Esc 阶梯（设计稿 §10.8）：第一下先收键盘焦点（看不见），第二下才清过滤词、翻回无限拼贴，不离开集合。
    await page.keyboard.press('Escape');
    await page.keyboard.press('Escape');
    await expect(collection(page)).toHaveAttribute('data-bravais-mode', 'infinite');
    await expect(collection(page)).toHaveCount(1);
});

test('the command palette filter still acts on the same query, with --play', async ({ page }) => {
    await openAllSongsInBravais(page);
    // 列表里的 filter-view / Ctrl+F：bravais 没给锚点，命令面板用自己的浮层；写的是同一个浏览会话 query。
    const openPaletteFilter = () => expect.poll(async () => {
        await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur());
        await page.keyboard.press('Control+f');
        return palettePanel(page).count();
    }).toBeGreaterThan(0);
    await openPaletteFilter();
    const paletteInput = palettePanel(page).getByRole('combobox');
    await paletteInput.fill('train');
    await expect(collection(page)).toHaveAttribute('data-bravais-mode', 'finite');
    await expect(seamInput(page)).toHaveCount(0);
    // 命令面板里的 Esc：清空过滤词并关上。
    await paletteInput.press('Escape');
    await expect(collection(page)).toHaveAttribute('data-bravais-mode', 'infinite');
    // `--play` 只在命令面板的过滤里有：播放过滤出来的那些，过滤词本身留着。
    await openPaletteFilter();
    await paletteInput.fill('train --play');
    await paletteInput.press('Enter');
    await expect.poll(() => playbackSongName(page)).toBe('Midnight Train');
    // `--play` 播完就停在播放页（2026-11-17 起）。播放页一打开整个墙就卸载（Home.tsx 离开首页后返回
    // null），Esc 能不能退出取决于当时的键盘焦点归属——那不是这条用例要证的事，所以用浏览器后退。
    await page.goBack();
    // 2026-11-26 复验：播放页后退的落点不稳定——有时回到出发的那层集合（`local:folder:...`），有时落到首页
    // 的墙（`home:local`）。这是产品侧的已知不一致（见 docs/component-tests.md 的待办）。所以这里等墙停稳后
    // 按「墙上有集合就继续、没有就从墙上重新打开全部歌曲」往下走，不断言产品该落到哪。
    await expect(page.locator('[data-library-stage="bravais"]')).toBeVisible();
    await page.waitForFunction(() => {
        const stage = document.querySelector('[data-library-stage="bravais"]');
        return stage !== null && stage.getAttribute('data-bravais-settling') !== 'true';
    });
    if (await collection(page).count() === 0) {
        await openAllSongsOnWall(page);
    }
    // 过滤词活在这个浏览会话的 query 里：回到「全部歌曲」仍是有限拼贴、只剩匹配的那一首。
    // 这就是「`--play` 没有吞掉过滤词」的可观测形态。
    await expect(collection(page)).toHaveAttribute('data-bravais-mode', 'finite');
    await expect.poll(() => page.locator('.bravais-tile[data-library-entry]').count()).toBe(1);
});

test('on the bravais home typing a letter does nothing, `/` opens the library search seam, and Ctrl+K still opens the palette', async ({ page }) => {
    await importLocal(page);
    await expect(stage(page)).toHaveAttribute('data-bravais-layer', /^home:/);

    // 首页没有可过滤的集合，字母不会再被接成过滤词，也不会打开命令面板。
    await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur());
    await page.keyboard.press('s');
    await expect(seamInput(page)).toHaveCount(0);
    await expect(palettePanel(page)).toHaveCount(0);
    await expect(paletteFilterBox(page)).toHaveCount(0);

    // `/` 把缝切到曲库搜索（M2-08 起搜索由缝自己接管）。
    await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur());
    await page.keyboard.press('/');
    await expect(stage(page).locator('[data-bravais-seam]')).toHaveAttribute('data-bravais-seam', 'search');
    await expect(stage(page).locator('[data-bravais-seam] input').first()).toBeFocused();
    await page.keyboard.press('Escape');
    await expect(stage(page).locator('[data-bravais-seam]')).toHaveAttribute('data-bravais-seam', 'home');

    await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur());
    await page.keyboard.press('Control+k');
    await expect(palettePanel(page)).toBeVisible();
});
