import { expect, test, type Page } from '@playwright/test';
import { installBaseState, localImportFixture, openApp, importLocalFolder } from './helpers/appFixtures';
import { openAllSongsOnWall, openWallTile, waitForWall } from './helpers/wall';
import { waitForAppMounted } from '../helpers/appState';

// test/ui/libraryNavigation.spec.ts
// 真实应用里集合的入口与返回（P4.0 基线）：从墙上的文件夹进入集合、集合里嵌套打开专辑、浏览器后退与刷新、
// 播放器面板的封面页进入专辑，以及 B11 的「每种返回只翻一次」。
//
// 数据是导入的本地曲库（一首「Test Artist - Midnight Train」，专辑「Fixture Album」）：不出网，歌手 / 专辑都有本地实体。
// 网格与 TUI 两套 suite 已在 M1 删掉（组件层同步删除，见 docs/component-tests.md），这套用例只剩 bravais：
// 它的换层由 stage 观察导航深度驱动，根节点的 data-bravais-shift(-seq) 记下每次换层的种类，用它数「每次返回只翻一次」
// （应用内返回、浏览器后退、N1 折回、面包屑跳层），以及从播放页打开集合时的整墙入场（enter）与回到来源时的整墙出场（exit）。

const collectionLayer = (page: Page) => page.locator('[data-library-renderer]');
const bravais = (page: Page) => page.locator('[data-library-renderer="bravais"]');
const bravaisStage = (page: Page) => page.locator('[data-library-stage="bravais"]');
/**
 * 从墙上的「全部歌曲」进入集合，停在它的第一层。
 */
const openAllSongs = async (page: Page) => {
    await openAllSongsOnWall(page);
};

/** 集合里的曲目聚焦卡上点专辑名：在集合之上再压入这张专辑。 */
const pushAlbumFromFocus = async (page: Page) => {
    await openWallTile(page, 'track');
    await page.locator('[data-bravais-focus-card] [data-bravais-action="open-album"]').click();
    await expect.poll(async () => (await historyState(page)).stack).toEqual(['All Songs', 'Fixture Album']);
};
/**
 * 从现在起记下 bravais stage 每一次换层的种类（push / back / replace / enter / exit / first）。stage 可能卸载再挂载
 * （去播放页再回来），所以盯整个文档，按「哪个根节点 + 序号」认新的一次。
 */
const watchShifts = (page: Page) => page.evaluate(() => {
    const record: string[] = [];
    const flag = window as unknown as { __bravaisShifts?: string[] };
    flag.__bravaisShifts = record;
    let lastRoot: Element | null = document.querySelector('[data-library-stage="bravais"]');
    let lastSeq = lastRoot?.getAttribute('data-bravais-shift-seq') ?? null;
    new MutationObserver(() => {
        const root = document.querySelector('[data-library-stage="bravais"]');
        const seq = root?.getAttribute('data-bravais-shift-seq') ?? null;
        if (!root || seq === null || (root === lastRoot && seq === lastSeq)) return;
        lastRoot = root;
        lastSeq = seq;
        record.push(root.getAttribute('data-bravais-shift') ?? '');
    }).observe(document.body, { subtree: true, childList: true, attributes: true, attributeFilter: ['data-bravais-shift-seq'] });
});
const shifts = (page: Page) => page.evaluate(() => (window as unknown as { __bravaisShifts?: string[] }).__bravaisShifts ?? []);
const historyState = (page: Page) => page.evaluate(() => ({
    hash: window.location.hash,
    view: (window.history.state as { view?: string } | null)?.view ?? null,
    stack: ((window.history.state as { collection?: { stack: Array<{ name: string }> } | null } | null)?.collection?.stack ?? [])
        .map(entry => entry.name),
    origin: (window.history.state as { collection?: { origin?: string } | null } | null)?.collection?.origin ?? null,
}));

/**
 * 导入本地曲库，停在 bravais 首页墙的本地页签上。
 */
const openLocalHome = async (page: Page) => {
    await installBaseState(page, { localImportFixture });
    await openApp(page);
    await importLocalFolder(page);
    await expect(page.getByText('All Songs').first()).toBeVisible();
};

test('[bravais] entering a folder from the wall pushes one level, and browser back leaves the collection', async ({ page }) => {
    await openLocalHome(page);
    await openAllSongs(page);
    expect(await historyState(page)).toMatchObject({ view: 'home', origin: 'home', hash: '#collection/local/folder/folder-__all-songs__' });
    await expect(bravaisStage(page).locator('[data-bravais-seam-title]').first()).toHaveText('All Songs');
    await expect.poll(() => page.locator('.bravais-tile[data-bravais-kind="track"]').count()).toBeGreaterThan(0);

    // 曲目卡片上的专辑名：在集合里嵌套压入这张专辑，浏览器后退只退一层。
    await pushAlbumFromFocus(page);
    await expect(bravais(page)).toHaveAttribute('data-library-surface', 'collection');

    await page.goBack();
    await expect.poll(async () => (await historyState(page)).stack).toEqual(['All Songs']);
    await expect(bravaisStage(page).locator('[data-bravais-seam-title]').first()).toHaveText('All Songs');

    await page.goBack();
    await expect(collectionLayer(page)).toHaveCount(0);
    expect(await historyState(page)).toMatchObject({ view: 'home', stack: [] });
    await expect(page.getByText('All Songs').first()).toBeVisible();
});

// 刷新后不恢复打开的集合：P4 决定维持现状（非目标），这里把它钉住，改变它要有意为之。
test('reloading with a collection open lands on the home without it', async ({ page }) => {
    await openLocalHome(page);
    await openAllSongs(page);
    expect((await historyState(page)).hash).toMatch(/^#collection\/local\//);

    await page.reload();
    await waitForAppMounted(page);
    // installBaseState 的初始化脚本在刷新时会再跑一次（localStorage 回到本地页签），导入的曲库在 IndexedDB 里还在。
    await expect(page.getByText('All Songs').first()).toBeVisible();
    await expect(collectionLayer(page)).toHaveCount(0);
    expect(await historyState(page)).toMatchObject({ view: 'home', stack: [] });
    expect((await historyState(page)).hash).not.toMatch(/^#collection/);
});

// B11：bravais 的每一种返回都只翻一次——浏览器后退、N1 折回（聚焦卡上点上一层的歌手）、列表面板头部的 home 工具、
// 海报上的 home 都是一次深度变浅，stage 各记一次 back；压栈各记一次 push。bravais 不声明 beforeBack，翻牌由 stage
// 观察深度驱动，所以这里数的是 stage 的换层，不是钩子。
// 2026-11-17 产品决定：列表面板换成共用的大标题头部（标题 + 工具行 + 分割线），面包屑 / 过滤框 / 排序 <select> 一并撤掉，
// 「面板开着也能跳中间层」不恢复——面板里回根只有 home 工具（layer.onPopTo(0)，整条集合关掉）。海报改版后单层返回「‹」
// 也撤掉了，歌手 / 专辑只剩一颗 home（同样整层弹回曲库）。原用例里的面包屑跳层与 ‹ 因此都没有入口，断言随之改写。
test('[bravais] every way back flips the wall once: browser back, the N1 fold, the list head home and the poster home', async ({ page }) => {
    await openLocalHome(page);
    await openAllSongs(page);
    await expect(bravaisStage(page).locator('.bravais-tile[data-library-entry]').first()).toBeAttached();

    const stackNow = async () => (await historyState(page)).stack;
    // 聚焦卡上的歌手（全部歌曲、专辑页都有这一首）。
    const openArtist = async () => {
        await waitForWall(page);
        await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur());
        await page.keyboard.press('ArrowRight');
        await page.keyboard.press('Enter');
        await page.locator('[data-bravais-focus-card]').getByRole('button', { name: 'Test Artist', exact: true }).click();
        await expect(bravais(page)).toHaveAttribute('data-library-surface', 'artist');
    };
    // 歌手墙上的专辑磁贴。
    const openAlbum = async () => {
        await waitForWall(page);
        await page.locator('.bravais-tile[data-bravais-kind="album"]').filter({ hasText: 'Fixture Album' }).first()
            .locator('article').dispatchEvent('click');
        await expect.poll(stackNow).toEqual(['All Songs', 'Test Artist', 'Fixture Album']);
        await expect(bravais(page)).toHaveAttribute('data-library-surface', 'collection');
    };
    const settle = async () => {
        await waitForWall(page);
        await page.waitForTimeout(400);
    };

    await openArtist();
    await openAlbum();
    await settle();
    await watchShifts(page);

    // 浏览器后退：从专辑页退一层。
    await page.goBack();
    await expect.poll(stackNow).toEqual(['All Songs', 'Test Artist']);
    await settle();
    expect(await shifts(page)).toEqual(['back']);

    // N1 折回：专辑页的聚焦卡上点歌手（正好是上一层）。
    await openAlbum();
    await settle();
    await openArtist();
    await expect.poll(stackNow).toEqual(['All Songs', 'Test Artist']);
    await settle();
    expect(await shifts(page)).toEqual(['back', 'push', 'back']);

    // 列表面板：头部是共用的大标题（标题 + 工具行 + 分割线），面板里没有面包屑；回书库只有 home 工具一条路，
    // 它把整条集合关掉（layer.onPopTo(0)），一次 depth 变浅 = 一次 back。
    await openAlbum();
    await settle();
    await bravaisStage(page).locator('[data-bravais-seam-action="list"]').click();
    await expect(page.locator('[data-bravais-list]')).toBeVisible();
    const listHead = page.locator('[data-bravais-list] [data-bravais-list-head]');
    await expect(listHead.locator('[data-bravais-seam-title]')).toHaveText('Fixture Album');
    await expect(page.locator('[data-bravais-crumbs]')).toHaveCount(0);
    await listHead.locator('[data-bravais-seam-action="home"]').click();
    await expect.poll(stackNow).toEqual([]);
    await expect(page.locator('[data-bravais-list]')).toHaveCount(0);
    await expect(collectionLayer(page)).toHaveCount(0);
    await settle();
    expect(await shifts(page)).toEqual(['back', 'push', 'back', 'push', 'back']);

    // 海报上那颗 home（artist-home）：不在面板里也一样，把整层弹回曲库，一次 back。
    await openAllSongs(page);
    await openArtist();
    await settle();
    await watchShifts(page);
    await bravaisStage(page).locator('[data-bravais-seam-action="artist-home"]').click();
    await expect.poll(stackNow).toEqual([]);
    await settle();
    expect(await shifts(page)).toEqual(['back']);

    // 回到首页墙：书库入口还在。
    await expect(page.getByText('All Songs').first()).toBeVisible();
});
