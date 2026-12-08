import { expect, type Page } from '@playwright/test';

// test/ui/helpers/wall.ts
// 在 bravais 墙上点开东西。墙面是一张很大的世界坐标平面，同一张卡片会重复铺很多份，多数落在视口外；
// 直接 getByText(...).click() 会报 "element is outside of the viewport"，getByRole('heading') 也点不到。
// 这里统一挑一张整块都落在视口里、又不被左侧缝盖住的磁贴，按它的 slot 精确点 article。

export const bravaisStage = (page: Page) => page.locator('[data-library-stage="bravais"]');

/** 等墙上的翻牌放完。 */
export const waitForWall = (page: Page) => (
    expect(page.locator('[data-library-stage="bravais"][data-bravais-settling]')).toHaveCount(0)
);

/**
 * 点开墙上的一张磁贴。`text` 用来在同类磁贴里认出目标卡（例如文件夹里的「All Songs」）。
 * 找不到完整落在视口里的那一张时抛错，而不是退化成点页面外的元素。
 *
 * `anywhere: true` 跳过「整块在视口里」的要求，按文字找第一张就点：
 * 墙的相机停在上一页的位置，刚回到 home 时目标卡可能整张在视口外。
 * 这里点的是 DOM 里的 article（click 事件照常进 React），不依赖元素可见，也不移动相机。
 */
export const openWallTile = async (
    page: Page,
    kind: 'folder' | 'track' | 'album',
    text?: string,
    options: { anywhere?: boolean } = {},
) => {
    await waitForWall(page);
    // 空墙也会铺一排占位磁贴（没有 data-bravais-kind）：要等到真正带 kind（和文字）的那一张落进视口。
    const findSlot = () => page.evaluate(({ kind, text, anywhere }) => {
        const seamRect = document.querySelector('[data-bravais-seam]')?.getBoundingClientRect();
        // 只看「整张都露在视口里、又没被左侧缝盖住」的磁贴；集合视图里磁贴会铺满整屏，边距放宽一点。
        const fits = (rect: DOMRect) => rect.width > 60 && rect.height > 60
            && rect.left > 40 && rect.top > 40
            && rect.right < window.innerWidth - 40 && rect.bottom < window.innerHeight - 40
            && (!seamRect || seamRect.width < 1 || rect.right < seamRect.left - 4 || rect.left > seamRect.right + 4);
        return [...document.querySelectorAll<HTMLElement>(`.bravais-tile[data-bravais-kind="${kind}"]`)]
            .find(element => (!text || (element.textContent ?? '').includes(text))
                && (anywhere || fits(element.getBoundingClientRect())))
            ?.dataset.bravaisSlot ?? null;
    }, { kind, text, anywhere: options.anywhere === true });
    await expect.poll(findSlot, { timeout: 20_000 }).not.toBeNull();
    const slot = await findSlot();
    expect(slot).not.toBeNull();
    // 墙是一张会漂移、会倾斜的世界坐标平面：等 Playwright 的「稳定 / 在视口内」永远等不到。
    // 位置已经按 rect 挑过，这里直接在 DOM 里派发 click（React 的 onClick 照常接）。
    await page.evaluate((selected) => {
        document.querySelector<HTMLElement>(`[data-bravais-slot="${selected}"] article`)?.click();
    }, slot);
};

/** 从墙上的「全部歌曲」进入集合，停在它的第一层（history 里只压了「All Songs」这一层）。 */
export const openAllSongsOnWall = async (page: Page) => {
    await openWallTile(page, 'folder', 'All Songs');
    await expect(page.locator('[data-library-renderer="bravais"]')).toHaveAttribute('data-library-surface', 'collection');
    await expect.poll(async () => page.evaluate(() => (
        (window.history.state as { collection?: { stack: Array<{ name: string }> } | null } | null)
            ?.collection?.stack?.map(entry => entry.name) ?? []
    ))).toEqual(['All Songs']);
};
