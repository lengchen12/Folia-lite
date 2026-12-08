import { expect, test, type Page } from '@playwright/test';
import { installBaseState, openApp } from './helpers/appFixtures';

// test/ui/bravaisSettingsGroup.spec.ts
// 主页视图页（settingsNavModel 的 section id 是 home）里的两张卡：
// - `[data-settings-anchor="libraryWall"]`：墙本身——透光度、每块窗数、集合叠页边、墙后画面；
// - `[data-settings-anchor="navigationBar"]`：导航条（缝）——材质（始终透明 / 八种实色预设，互斥）、方向、透明度。
// 2026-11-26 之前这两组合在一张卡上（锚点都是 bravaisSettings），`ddfedb188` 把导航条拆了出去，
// 所以现在按行所在的卡取行，不再从同一个 group 里找。
// 每行是 `[data-settings-row="<option id>"]`；行内控件是设置套件的 Segmented / Toggle / PictureChoice：
// 选项是带 `aria-pressed` 的按钮，开关是 `role="switch"`。
// 显示层的形态仍看台上：`.has-stack-edges`、`.has-clear-seam`、`data-bravais-look`、`data-bravais-seam-style`。
// 「资料库界面」分组：`hasLibrarySuiteChoice()` 只在本机有两套以上库界面时才成立，而登记的只有 bravais，
// 所以 suite 选择行整行不渲染（旧的两条 suite 断言随之删掉）。

test.use({ screenshot: 'only-on-failure' });

const bootHome = async (page: Page) => {
    // 保留真实的 matchMedia：设置弹窗的宽版布局（侧栏 + 内容列）按 (min-width: 768px) 分支，桩会把它算成窄版。
    await installBaseState(page, { preserveNativeMediaQueries: true });
    await page.addInitScript(() => {
        localStorage.setItem('library_suite', 'bravais');
    });
    await openApp(page);
};

const openBravaisSettings = (page: Page) => page.evaluate(async () => {
    const path = '/src/stores/useSettingsModalStore.ts';
    const { useSettingsModalStore } = await import(/* @vite-ignore */ path);
    // 两张卡都在主页视图页；落在墙这张卡的锚点上，导航条就在它下面。
    useSettingsModalStore.getState().openSettings('options', 'home', null, 'libraryWall');
});

const wallGroup = (page: Page) => page.locator('[data-settings-anchor="libraryWall"]');
const navGroup = (page: Page) => page.locator('[data-settings-anchor="navigationBar"]');
const wallRow = (page: Page, id: string) => wallGroup(page).locator(`[data-settings-row="${id}"]`);
const navRow = (page: Page, id: string) => navGroup(page).locator(`[data-settings-row="${id}"]`);
// 卡标题是 <h3>，文案来自 options.bravaisSettings（en.ts 里是 "card wall"，样式曾把它显示成 Card wall）。
const cardWallHeading = (page: Page) => page.getByRole('heading', { name: /^card wall$/i });

test('the Bravais group holds the transparency, the windows per block and the stack edges', async ({ page }) => {
    await bootHome(page);
    const stage = page.locator('[data-library-stage="bravais"]');
    await expect(stage).toHaveClass(/\bhas-stack-edges\b/);
    await openBravaisSettings(page);

    await expect(cardWallHeading(page)).toBeVisible();
    await expect(wallGroup(page)).toBeVisible();

    // 透光三档：实色 / 部分透明 / 全透明。
    const look = wallRow(page, 'libraryWallLook');
    await expect(look.getByRole('button', { name: 'Solid', exact: true })).toHaveAttribute('aria-pressed', 'true');
    await expect(look.getByRole('button', { name: 'Partly see-through', exact: true })).toHaveAttribute('aria-pressed', 'false');
    await expect(wallRow(page, 'libraryWallWindows')).toHaveCount(0);

    // 每块窗数只在部分透明时出现：1…6。
    await look.getByRole('button', { name: 'Partly see-through', exact: true }).click();
    await expect(stage).toHaveAttribute('data-bravais-look', 'partial');
    // 行里除了选项，还有一个「说明」圆钮；选项本身在 role=group 的控件里。
    const windows = wallRow(page, 'libraryWallWindows').locator('[role="group"]');
    await expect(windows.getByRole('button')).toHaveCount(6);
    await windows.getByRole('button', { name: '4', exact: true }).click();
    expect(await page.evaluate(() => [localStorage.getItem('library_wall_look'), localStorage.getItem('library_wall_windows_per_block')])).toEqual(['partial', '4']);

    // 集合叠页边：默认开，关掉后墙上立刻不画，存储里记成 false。
    const toggle = page.getByRole('switch', { name: 'Collection stack edges' });
    await expect(toggle).toHaveAttribute('aria-checked', 'true');
    await toggle.click();
    await expect(toggle).toHaveAttribute('aria-checked', 'false');
    await expect(stage).not.toHaveClass(/\bhas-stack-edges\b/);
    expect(await page.evaluate(() => localStorage.getItem('library_wall_stack_edges'))).toBe('false');
    await toggle.click();
    await expect(stage).toHaveClass(/\bhas-stack-edges\b/);
});

// 2026-10-09：信息条的材质（始终透明 / 实色预设，互斥）与墙后画面的两个开关也在分组里。
test('the Bravais group switches the info strip material and the backdrop', async ({ page }) => {
    await bootHome(page);
    const stage = page.locator('[data-library-stage="bravais"]');
    await openBravaisSettings(page);
    await expect(navGroup(page)).toBeVisible();

    // 缝「始终透明」默认开（2026-10-09）：开着时缝是纱，八种实色预设整组禁用。
    // 2026-11 产品把它改名成「See-through navigation bar」（en.ts 的 bravaisSeamClear）。
    const clear = page.getByRole('switch', { name: 'See-through navigation bar' });
    await expect(clear).toHaveAttribute('aria-checked', 'true');
    await expect(stage).toHaveClass(/\bhas-clear-seam\b/);

    const styles = navRow(page, 'bravaisSeamStyle').locator('[role="group"]').getByRole('button');
    await expect(styles).toHaveCount(8);
    await expect(styles.first()).toBeDisabled();

    // 关掉始终透明，预设才作用到缝：点「纯白印刷」写进存储，墙上换样式。
    await clear.click();
    await expect(clear).toHaveAttribute('aria-checked', 'false');
    await expect(stage).not.toHaveClass(/\bhas-clear-seam\b/);
    const white = navRow(page, 'bravaisSeamStyle').getByRole('button', { name: 'White print', exact: true });
    await expect(white).toBeEnabled();
    await white.click();
    await expect(white).toHaveAttribute('aria-pressed', 'true');
    await expect(stage).toHaveAttribute('data-bravais-seam-style', 'white');
    expect(await page.evaluate(() => localStorage.getItem('library_wall_seam_style'))).toBe('white');

    // 再打开始终透明：值保留、预设回到禁用，缝换成透明的纱。
    await clear.click();
    await expect(stage).toHaveClass(/\bhas-clear-seam\b/);
    await expect(stage).toHaveAttribute('data-bravais-seam-style', 'clear');
    await expect(styles.first()).toBeDisabled();
    expect(await page.evaluate(() => [localStorage.getItem('library_wall_seam_clear'), localStorage.getItem('library_wall_seam_style')])).toEqual(['true', 'white']);
    await clear.click();
    await expect(stage).toHaveAttribute('data-bravais-seam-style', 'white');
    await expect(styles.first()).toBeEnabled();

    // 墙后画面（墙那张卡）：两个开关默认关，切换写进存储；模糊开了才出现半径滑杆。
    await expect(wallRow(page, 'bravaisBackdropBlurPx')).toHaveCount(0);
    for (const [name, key] of [['Lyrics behind the wall', 'library_wall_backdrop_lyrics'], ['Blur behind the wall', 'library_wall_backdrop_blur']] as const) {
        const toggle = page.getByRole('switch', { name });
        await expect(toggle).toHaveAttribute('aria-checked', 'false');
        await toggle.click();
        await expect(toggle).toHaveAttribute('aria-checked', 'true');
        expect(await page.evaluate(storageKey => localStorage.getItem(storageKey), key)).toBe('true');
    }
    await expect(wallRow(page, 'bravaisBackdropBlurPx')).toBeVisible();
});
