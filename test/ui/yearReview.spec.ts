import { expect, test, type Page } from '@playwright/test';
import { installBaseState, openApp, importLocalFolder, type localImportFixture } from './helpers/appFixtures';
import { waitForWall } from './helpers/wall';

// test/ui/yearReview.spec.ts
// 年度盘点是一条长链：日行 → 门槛 → 九页 → 冻结记录。组件测试里看不出来的是
// 「记录写进去之后，翻页还翻得动吗」和「最后一页的信有没有落款」。这一条走的是
// 真实的录播路径（playTracker 自己数、自己落 play_daily），只是把 60 天的时间轴
// 摊在一年里，不伪造表结构。
//
// 生成用默认设置：AI 关着，文案走模板 —— 这样这条用例不联网，也不依赖模型。

test.use({ screenshot: 'only-on-failure' });

const TRACKS = [
    'Test Artist - Midnight Train.mp3',
    'Test Artist - Low Tide Signal.mp3',
    'Test Artist - Glass Harbour.mp3',
    'Test Artist - Paper Lantern.mp3',
    'Other Artist - Slow Harbour.mp3',
    'Other Artist - Evening Ferry.mp3',
];

const fixture: typeof localImportFixture = {
    rootName: 'Year Review Library',
    entries: TRACKS.map((name, index) => ({
        kind: 'file',
        name,
        type: 'audio/mpeg',
        content: `fake-audio-${index}`,
        lastModified: 1710000000000 + index,
    })),
};

const DAY_MS = 86_400_000;
/** 铺在一年里的听歌日：60 天，跨过 50 条的门槛。 */
const SEEDED_DAYS = 60;
const DAY_STEP = 5;

/**
 * 用产品自己的播放记录器铺 60 个听歌日，每个听歌日一首 120 秒的歌。
 *
 * `noteListenStart/noteHeard/noteListenEnd` 就是播放页在用的那三件：换歌时落
 * `play_events` 与 `play_daily`。这里只控制时间戳，不碰表。
 */
async function seedListeningDays(page: Page): Promise<number> {
    return page.evaluate(async ({ days, step, dayMs }) => {
        const tracker = await import(/* @vite-ignore */ '/src/services/history/playTracker.ts' as string);
        const database = await import(/* @vite-ignore */ '/src/services/appDatabase.ts' as string);
        const review = await import(/* @vite-ignore */ '/src/services/yearReview/buildYearReview.ts' as string);

        const songs = await database.appDatabase.local_music.toArray();
        if (songs.length === 0) throw new Error('曲库是空的：先导入文件夹再铺听歌日');

        const year = review.reviewYearOf(Date.now());
        const { from } = review.yearBounds(year);
        let written = 0;
        for (let index = 0; index < days; index += 1) {
            const day = from + 2 + index * step;
            // 当地中午，落在这一天的日界里面，不会因为时区掉到前一天。
            const at = day * dayMs + 12 * 60 * 60 * 1000;
            const song = songs[index % songs.length];
            tracker.noteListenStart(song, 180_000, at);
            tracker.noteHeard(120);
            const event = await tracker.noteListenEnd('next', at + 121_000);
            if (event) written += 1;
        }
        return written;
    }, { days: SEEDED_DAYS, step: DAY_STEP, dayMs: DAY_MS });
}

const openReview = (page: Page) => page.evaluate(async () => {
    const store = await import(/* @vite-ignore */ '/src/stores/useYearReviewStore.ts' as string);
    await store.useYearReviewStore.getState().openYearReview();
});

test('the year review generates from a year of listening and turns to the letter', async ({ page }) => {
    await installBaseState(page, { localImportFixture: fixture });
    await openApp(page);
    await waitForWall(page);
    await importLocalFolder(page);
    await expect(page.getByText('All Songs').first()).toBeVisible({ timeout: 20_000 });
    // 扫描是异步的：等曲库索引里真的有这六首，再铺听歌日。
    await expect.poll(() => page.evaluate(async () => {
        const database = await import(/* @vite-ignore */ '/src/services/appDatabase.ts' as string);
        return database.appDatabase.local_music.count();
    }), { timeout: 20_000 }).toBe(TRACKS.length);

    const written = await seedListeningDays(page);
    expect(written).toBe(SEEDED_DAYS);

    await openReview(page);
    const panel = page.getByTestId('year-review-panel');
    await expect(panel).toBeVisible({ timeout: 10_000 });

    // 开场页：年份按钮 + 开始回顾（AI 关着，直接走模板）。
    const start = panel.locator('[data-year-review-start]');
    await expect(start).toBeVisible({ timeout: 10_000 });
    await start.click();

    // 页计数器随标题一起去掉了；页数改从底部的圆点读（8/9 那行字已经不在，圆点仍在）。
    await expect(panel.locator('[data-year-review-page-key]')).toHaveCount(1, { timeout: 30_000 });
    const total = await panel.locator('[data-year-review-dot]').count();
    expect(total).toBeGreaterThanOrEqual(3);

    const next = panel.locator('[data-year-review-next]');
    for (let index = 1; index < total; index += 1) {
        await next.click();
        await expect(panel.locator(`[data-year-review-page-key]`)).toHaveCount(1);
    }

    // 最后一页是信：有落款，且不是「还没写好」。
    const letter = panel.locator('[data-year-review-page-key="letter"]');
    await expect(letter).toBeVisible();
    await expect(letter).toContainText('folia-lite');
    await expect(panel.locator('[data-year-review-page="letter"]')).toBeVisible();

    // 冻结：记录已经在本地了，关掉再开，直接就是这一本。
    await page.keyboard.press('Escape');
    await expect(panel).toBeHidden({ timeout: 10_000 });
    await openReview(page);
    await expect(page.getByTestId('year-review-panel').locator('[data-year-review-page-key]')).toHaveCount(1, { timeout: 10_000 });
});
