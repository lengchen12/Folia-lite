import type { Page } from '@playwright/test';
import { expect, test } from './fixtures';

// test/component/playerSubtitleSafeArea.spec.ts
// 播放页字幕的两条边：底边不许压到胶囊（还要留 32 的净空），顶边不许越过 96（标题栏那条带）。
// 预览路径（host=off）一点都不能变——VisPlayground / Theme Park / OBS 共用的就是这一份字幕。
// 挂在 dev/probes/playerSubtitleSafeArea.probe.tsx。

const STAGE = '[data-probe-safe-stage]';
const OVERLAY = '[data-player-subtitle-overlay]';
const CAPSULE = '[data-probe-capsule]';

const mountProbe = async (
    mount: (story: string, props?: Record<string, unknown>) => Promise<unknown>,
    page: Page,
    props: Record<string, unknown> = {},
) => {
    await mount('playerSubtitleSafeArea', props);
    await expect(page.locator(STAGE)).toBeVisible();
    await expect(page.locator(OVERLAY)).toBeVisible();
    // 字幕进场是 opacity + y:20 的 240ms 过渡；量在过渡中间会把底边量浅十几像素。
    await page.waitForTimeout(700);
};

const measure = async (page: Page) => {
    const stage = await page.locator(STAGE).boundingBox();
    const overlay = await page.locator(OVERLAY).boundingBox();
    const capsule = await page.locator(CAPSULE).boundingBox();
    if (!stage || !overlay || !capsule) throw new Error('probe geometry is missing');
    return {
        // 底边到舞台底的距离，和 CSS 里那个 bottom 是同一个数。
        overlayBottom: stage.y + stage.height - (overlay.y + overlay.height),
        overlayTop: overlay.y - stage.y,
        capsuleTopGap: stage.y + stage.height - capsule.y,
    };
};

// 舞台有一圈 1px 边框，盒模型上会差一两像素；要问的是「是不是那个数」，不是亚像素。
const near = (value: number, expected: number) => Math.abs(value - expected) <= 1.5;

test('expanded capsule: the subtitle keeps its own 112 and stops under the titlebar', async ({ mount, page }) => {
    await mountProbe(mount, page, { capsule: 'expanded', host: 'on', layout: 'current+romanization+translation' });
    await expect(page.locator(OVERLAY)).toHaveAttribute('data-player-subtitle-overlay', 'player');

    const geometry = await measure(page);
    // 胶囊顶边 72 + 32 = 104，比字幕自己的 112 低，所以底边不动；两者之间剩 8px。
    expect(near(geometry.overlayBottom, 112)).toBe(true);
    expect(geometry.overlayTop).toBeGreaterThanOrEqual(96 - 0.5);
    expect(geometry.overlayBottom).toBeGreaterThanOrEqual(geometry.capsuleTopGap);
});

test('quick capsule: takes the larger edge instead of adding the two', async ({ mount, page }) => {
    await mountProbe(mount, page, { capsule: 'quick', host: 'on', layout: 'current+romanization+translation' });

    const geometry = await measure(page);
    // 104 + 32 = 136 > 112；相加会得到 248，那才是不能出现的数。
    expect(near(geometry.overlayBottom, 136)).toBe(true);
    expect(geometry.overlayBottom).toBeLessThan(200);
});

test('preview path: no top edge, the same bottom it always had', async ({ mount, page }) => {
    await mountProbe(mount, page, { capsule: 'quick', host: 'off', layout: 'current+romanization+translation' });
    await expect(page.locator(OVERLAY)).toHaveAttribute('data-player-subtitle-overlay', 'preview');

    const geometry = await measure(page);
    // 预览没有布局层：胶囊再高也不抬它。
    expect(near(geometry.overlayBottom, 112)).toBe(true);
});

for (const size of [{ width: 1920, height: 1080 }, { width: 1440, height: 900 }, { width: 360, height: 800 }, { width: 320, height: 800 }]) {
    test(`holds both edges at ${size.width}x${size.height}`, async ({ mount, page }) => {
        await page.setViewportSize(size);
        await mountProbe(mount, page, { capsule: 'expanded', host: 'on', layout: 'current+romanization+translation' });

        const geometry = await measure(page);
        expect(geometry.overlayTop).toBeGreaterThanOrEqual(96 - 0.5);
        // 字幕底边必须在胶囊顶边之上：任何窗宽都不许压上去。
        expect(geometry.overlayBottom).toBeGreaterThanOrEqual(geometry.capsuleTopGap - 0.5);
    });
}
