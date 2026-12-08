import type { Page } from '@playwright/test';
import { expect, test } from './fixtures';

// test/component/capsuleVolumeBar.spec.ts
// 胶囊上的音量键不再打开命令面板的输入行，而是就地弹一条滑杆。这里覆盖只有真实浏览器
// 才暴露的几件事：快捷行的音量键到底派发给了谁、拖动是不是只预听、松手才提交、
// 以及三条关闭路径里最容易被写错的那条（再点一次音量键）。见 dev/probes/playerBottomBar.probe.tsx。

const ROOT = '[data-probe-positioning]';
const CAPSULE = '.rounded-full.cursor-pointer, .rounded-full.cursor-grab';
const VOLUME_KEY = '[data-capsule-action="playback-volume"]';
const BAR = '[data-testid="capsule-volume-bar"]';
const TRACK = '[data-testid="capsule-volume-track"]';

const readNumber = async (page: Page, attribute: string): Promise<number> => (
    Number(await page.locator(ROOT).getAttribute(attribute))
);

/**
 * 把音量动作放进悬停行再悬停到它出来：quick 态要停满 1 秒（见 capsuleTiming.ts）。
 * 2026-11-18 之后这一排是 6 个用户槽位，音量键不再无条件出现（产品默认第一格是音量，
 * 但探针自己指定槽位），所以先按探针那颗按钮把音量塞进第一格。
 */
async function openQuickActions(page: Page): Promise<void> {
    await page.locator('[data-probe-action="slot-volume"]').click();
    await page.locator(CAPSULE).first().hover();
    await expect(page.locator(VOLUME_KEY)).toBeVisible({ timeout: 6_000 });
}

/** 在轨道上从 fromRatio 拖到 toRatio，返回松手时的落点。 */
async function dragTrackTo(page: Page, fromRatio: number, toRatio: number): Promise<void> {
    const track = page.locator(TRACK);
    const box = (await track.boundingBox())!;
    const y = box.y + box.height / 2;
    await page.mouse.move(box.x + box.width * fromRatio, y);
    await page.mouse.down();
    for (let step = 1; step <= 4; step += 1) {
        const ratio = fromRatio + ((toRatio - fromRatio) * step) / 4;
        await page.mouse.move(box.x + box.width * ratio, y);
    }
    await page.mouse.up();
}

test.beforeEach(async ({ mount }) => {
    await mount('playerBottomBar');
});

test('音量键弹出滑杆，而不是把命令交给面板', async ({ page }) => {
    await openQuickActions(page);
    await page.locator(VOLUME_KEY).click();

    await expect(page.locator(BAR)).toBeVisible();
    // 拦截发生在 capsule 的 slot context 里：命令本身没被派发出去。
    expect(await page.locator(ROOT).getAttribute('data-probe-slot-hits')).not.toContain('cmd:playback-volume');
});

test('拖动只预听，松手才写回', async ({ page }) => {
    await openQuickActions(page);
    await page.locator(VOLUME_KEY).click();
    await expect(page.locator(BAR)).toBeVisible();

    const track = page.locator(TRACK);
    const box = (await track.boundingBox())!;
    const y = box.y + box.height / 2;
    await page.mouse.move(box.x + box.width * 0.25, y);
    await page.mouse.down();
    await page.mouse.move(box.x + box.width * 0.5, y);

    // 拖动中：预览走过了，写回一次都没发生。
    await expect.poll(() => readNumber(page, 'data-probe-volume-previews')).toBeGreaterThan(0);
    expect(await readNumber(page, 'data-probe-volume-commits')).toBe(0);

    await page.mouse.up();
    await expect.poll(() => readNumber(page, 'data-probe-volume-commits')).toBe(1);
    const volume = await readNumber(page, 'data-probe-volume');
    expect(Math.abs(volume - 0.5)).toBeLessThan(0.03);
});

test('拖到轨道两端会被钳在 0 和 1', async ({ page }) => {
    await openQuickActions(page);
    await page.locator(VOLUME_KEY).click();
    await expect(page.locator(BAR)).toBeVisible();

    await dragTrackTo(page, 0.5, -1.2);
    expect(await readNumber(page, 'data-probe-volume')).toBe(0);

    await dragTrackTo(page, 0.5, 2.2);
    expect(await readNumber(page, 'data-probe-volume')).toBe(1);
});

test('键盘在轨道上按 5% 走一格', async ({ page }) => {
    await openQuickActions(page);
    await page.locator(VOLUME_KEY).click();
    await expect(page.locator(BAR)).toBeVisible();

    await page.locator(TRACK).click({ position: { x: 8, y: 4 } });
    const before = await readNumber(page, 'data-probe-volume');

    await page.locator(TRACK).press('ArrowRight');
    await expect.poll(() => readNumber(page, 'data-probe-volume')).toBeCloseTo(Math.min(1, before + 0.05), 2);

    await page.locator(TRACK).press('Home');
    await expect.poll(() => readNumber(page, 'data-probe-volume')).toBe(0);
});

test('Esc、点外面、再点一次音量键都能收起', async ({ page }) => {
    await openQuickActions(page);

    await page.locator(VOLUME_KEY).click();
    await expect(page.locator(BAR)).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(page.locator(BAR)).toHaveCount(0);

    await page.locator(VOLUME_KEY).click();
    await expect(page.locator(BAR)).toBeVisible();
    await page.mouse.click(8, 8);
    await expect(page.locator(BAR)).toHaveCount(0);

    await page.locator(VOLUME_KEY).click();
    await expect(page.locator(BAR)).toBeVisible();
    await page.locator(VOLUME_KEY).click();
    await expect(page.locator(BAR)).toHaveCount(0);
});

test('静音键把点击交给音量开关，不冒泡到胶囊', async ({ page }) => {
    await openQuickActions(page);
    await page.locator(VOLUME_KEY).click();
    await expect(page.locator(BAR)).toBeVisible();

    await page.locator('[data-capsule-volume-action="mute"]').click();

    expect(await readNumber(page, 'data-probe-volume-mutes')).toBe(1);
    // 点静音不该顺手把胶囊的导航/面板也点了。
    expect(await page.locator(ROOT).getAttribute('data-probe-player-navigations')).toBe('0');
    await expect(page.locator(BAR)).toBeVisible();
});
