import { expect, test, type Page } from '@playwright/test';
import { installBaseState, openApp } from './helpers/appFixtures';
import { APP_VERSION, GUIDE_VERSION_STORAGE_KEY } from '../helpers/appState';

// test/ui/startupOnboarding.spec.ts
// 首启提问（`playback-entry-view-prompt`）在真实界面里的形态。
//
// 为什么不再从「新装启动」走到它：启动顺序整段挂在发布版本上——`isCurrentRelease` 要求
// `USER_GUIDE_AUTO_OPEN_VERSION === __APP_VERSION__`（src/hooks/useStartupExperienceGate.ts:53-61），
// 仓库里前者是 '0.7.27'、package.json 是 0.1.0，所以这一版根本不自动弹（原来那条「新装会被问」的用例
// 永久 skip，已删）。这里直接调启动门的入口 `requestPlaybackEntryViewPrompt`，看得见的对话框仍然是真的。
//
// 两页：「资料库界面」→「播放后进入的视图」。离线版只有 bravais（librarySuiteChoice.ts:43），
// 所以第一页只有一张卡、且它正是当前生效的那套（已按下）；grid / tui 的卡片不再存在。
// 点下即写、后退前进不丢选择、关掉时把生效的界面记成选择（confirmOnboardingLibrarySuite）。

const prompt = (page: Page) => page.getByTestId('playback-entry-view-prompt');
const suiteCard = (page: Page, id: string) => prompt(page).locator(`[data-onboarding-library-suite="${id}"]`);
const entryCard = (page: Page, id: string) => prompt(page).locator(`[data-playback-entry-view="${id}"]`);
const storageOf = (page: Page, key: string) => page.evaluate(storageKey => localStorage.getItem(storageKey), key);

/** 把两个问题都清成未答，再起应用（基础状态把思索引导记成当前版本已看过，启动顺序因此不动）。 */
const boot = async (page: Page) => {
    await installBaseState(page);
    await page.addInitScript(({ guideKey, appVersion }) => {
        localStorage.setItem(guideKey, appVersion);
        localStorage.removeItem('library_suite_prompt_seen');
        localStorage.removeItem('playback_entry_view_chosen');
    }, { guideKey: GUIDE_VERSION_STORAGE_KEY, appVersion: APP_VERSION });
    await openApp(page);
};

/** 打开提问，两页都要（资料库界面这一页由 withLibrarySuite 决定，与启动门同一条路）。 */
const openPrompt = (page: Page) => page.evaluate(async () => {
    const modulePath = '/src/stores/usePlaybackEntryViewStore.ts';
    const { requestPlaybackEntryViewPrompt } = await import(/* @vite-ignore */ modulePath);
    return requestPlaybackEntryViewPrompt({ withLibrarySuite: true }) as boolean;
});

test('the prompt moves between its two pages and writes each pick as it is made', async ({ page }) => {
    await boot(page);
    expect(await openPrompt(page)).toBe(true);

    // 第 1 页：资料库界面，只有 bravais；它正是生效的那套，所以已经按下。
    await expect(prompt(page)).toHaveAttribute('data-onboarding-page', 'library-suite');
    await expect(prompt(page).locator('[data-onboarding-step]')).toHaveAttribute('data-onboarding-step', '1');
    await expect(prompt(page).locator('[data-onboarding-library-suite]')).toHaveCount(1);
    await expect(suiteCard(page, 'bravais')).toHaveAttribute('aria-pressed', 'true');
    await expect(suiteCard(page, 'grid')).toHaveCount(0);
    await expect(page.getByTestId('playback-entry-view-prompt-back')).toHaveCount(0);

    // 第 2 页：播放后进入的视图，三张卡。
    await page.getByTestId('playback-entry-view-prompt-next').click();
    await expect(prompt(page)).toHaveAttribute('data-onboarding-page', 'playback-entry-view');
    await expect(prompt(page).locator('[data-onboarding-step]')).toHaveAttribute('data-onboarding-step', '2');
    await expect(prompt(page).locator('[data-playback-entry-view]')).toHaveCount(3);
    await expect(entryCard(page, 'player')).toHaveAttribute('aria-pressed', 'true');
    await expect(page.getByTestId('playback-entry-view-prompt-next')).toHaveCount(0);
    await entryCard(page, 'lattice').click();
    await expect(entryCard(page, 'lattice')).toHaveAttribute('aria-pressed', 'true');
    expect(await storageOf(page, 'playback_entry_view')).toBe('lattice');

    // 后退再前进：第 1 页的选择还在。
    await page.getByTestId('playback-entry-view-prompt-back').click();
    await expect(prompt(page)).toHaveAttribute('data-onboarding-page', 'library-suite');
    await expect(suiteCard(page, 'bravais')).toHaveAttribute('aria-pressed', 'true');
    await page.getByTestId('playback-entry-view-prompt-next').click();
    await expect(entryCard(page, 'lattice')).toHaveAttribute('aria-pressed', 'true');

    await page.getByTestId('playback-entry-view-prompt-confirm').click();
    await expect(prompt(page)).toHaveCount(0);
    expect(await storageOf(page, 'playback_entry_view_chosen')).toBe('true');
    expect(await storageOf(page, 'library_suite_prompt_seen')).toBe('true');
    // 关掉时把生效的界面记成选择：bravais。
    expect(await storageOf(page, 'library_suite')).toBe('bravais');
    expect(await storageOf(page, 'playback_entry_view')).toBe('lattice');
});

test('dismissing the prompt on the backdrop counts as answered', async ({ page }) => {
    await boot(page);
    expect(await openPrompt(page)).toBe(true);

    await expect(prompt(page)).toBeVisible();
    // 背景点掉也算回答过：两项都有可用的默认值。
    await prompt(page).locator('..').click({ position: { x: 8, y: 550 } });
    await expect(prompt(page)).toHaveCount(0);
    expect(await storageOf(page, 'playback_entry_view_chosen')).toBe('true');
    expect(await storageOf(page, 'library_suite_prompt_seen')).toBe('true');
});
