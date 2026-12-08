import type { Page } from '@playwright/test';
import { expect, test } from './fixtures';

// test/component/desktopLyricModeRow.spec.ts
// 设置「桌面」页里的「桌面歌词」一行：未开启时可点且未勾选；开着时勾选并禁用（整窗点击穿透，
// 这一行自己也点不到）；壁纸模式开着时禁用并说明要先退壁纸；托盘改了它，行跟着变。
// 桩在 dev/probes/desktopLyricModeRow.probe.tsx。

const ROOT = '[data-probe-desktop-lyric-row="ready"]';
const ROW = '[data-settings-row="desktopLyricMode"]';
const TOGGLE = `${ROW} button[role="switch"]`;
const TRAY = '[data-probe-tray-toggle]';
// 行上的说明收在「i」后面：note 是给被卡住的人看的，不是常显的一行字。
const NOTE_BUTTON = `${ROW} button[aria-expanded]`;

const mountRow = async (mount: (story: string, props?: Record<string, unknown>) => Promise<unknown>, page: Page, props: Record<string, unknown> = {}) => {
    await mount('desktopLyricModeRow', props);
    await expect(page.locator(ROOT)).toBeVisible();
};

const revealNote = async (page: Page) => {
    await page.locator(NOTE_BUTTON).click();
};

test('off: turning it on asks first, and only then asks the main process once', async ({ mount, page }) => {
    await mountRow(mount, page, { state: 'off' });

    const toggle = page.locator(TOGGLE);
    await expect(toggle).toHaveAttribute('aria-checked', 'false');
    await expect(toggle).toBeEnabled();
    await expect(page.locator(ROOT)).toHaveAttribute('data-probe-set-calls', '0');

    // 第一下只是问一句：进去以后整窗点击穿透，这一页自己就点不到了。
    await toggle.click();
    await expect(page.getByRole('button', { name: 'Enter', exact: true })).toBeVisible();
    await expect(page.locator(ROOT)).toHaveAttribute('data-probe-set-calls', '0');
    await expect(toggle).toHaveAttribute('aria-checked', 'false');

    await page.getByRole('button', { name: 'Enter', exact: true }).click();

    await expect(toggle).toHaveAttribute('aria-checked', 'true');
    await expect(page.locator(ROOT)).toHaveAttribute('data-probe-set-calls', '1');
    await expect(page.locator(ROOT)).toHaveAttribute('data-probe-desktop-lyric-state', 'active');
});

test('dev build: the main process refuses, the switch stays off and says why', async ({ mount, page }) => {
    await mountRow(mount, page, { state: 'off', dev: true });

    const toggle = page.locator(TOGGLE);
    await toggle.click();
    await page.getByRole('button', { name: 'Enter', exact: true }).click();

    // 请求发出去了，但主进程没应用：状态不动，行上说明原因。
    await expect(page.locator(ROOT)).toHaveAttribute('data-probe-set-calls', '1');
    await expect(toggle).toHaveAttribute('aria-checked', 'false');

    await revealNote(page);
    await expect(page.locator(ROW)).toContainText('Not available in an unpackaged build');
});

test('on: it stays checked and disabled, and says how to get out', async ({ mount, page }) => {
    await mountRow(mount, page, { state: 'active' });

    const toggle = page.locator(TOGGLE);
    await expect(toggle).toHaveAttribute('aria-checked', 'true');
    // 整窗点击穿透时设置页点不到自己，所以这一行只能看、不能关。
    await expect(toggle).toBeDisabled();

    await revealNote(page);
    await expect(page.locator(ROW)).toContainText('titlebar unlock button');
    // 出口本身也得写在这一行上：整窗穿透时它是唯一的自救办法。
    await expect(page.locator(ROW)).toContainText('lock button at the right end of the titlebar');
});

test('wallpaper on: it is disabled and explains which mode has to leave first', async ({ mount, page }) => {
    await mountRow(mount, page, { state: 'wallpaper' });

    const toggle = page.locator(TOGGLE);
    await expect(toggle).toHaveAttribute('aria-checked', 'false');
    await expect(toggle).toBeDisabled();

    await revealNote(page);
    await expect(page.locator(ROW)).toContainText('Wallpaper mode is on');
});

test('the tray changes it, and the row follows without being touched', async ({ mount, page }) => {
    await mountRow(mount, page, { state: 'off' });

    const toggle = page.locator(TOGGLE);
    await expect(toggle).toHaveAttribute('aria-checked', 'false');

    // 托盘那一侧翻转并广播；这一行没有发出任何 set 调用，只是跟着状态变。
    await page.locator(TRAY).click();

    await expect(toggle).toHaveAttribute('aria-checked', 'true');
    await expect(toggle).toBeDisabled();
    await expect(page.locator(ROOT)).toHaveAttribute('data-probe-set-calls', '0');
});
