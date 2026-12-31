import type { Locator, Page } from '@playwright/test';
import { expect, test } from './fixtures';

// test/component/trackTitleNavigator.spec.ts
// 覆盖浮动播放条标题区的切歌箭头。这里的每一条都对应一个实际发生过、且只有在真实浏览器里
// 才暴露的回归（层叠命中测试、StrictMode 下 effect 双调用、异步切歌期间的旧标题闪现），
// 所以走 dev 组件探针而不是整应用，见 dev/probes/trackTitleNavigator.probe.tsx。

// 标题层住在一个定高的盒子里（h-5）：当前层是 motion.div，预览层带 aria-hidden，
// 另有一颗 .invisible 的 span 只用来撑宽度，所以只取 div 就够，别把它算进来。
const CURRENT_LAYER = '.group\\/title .relative.h-5 > div:not([aria-hidden])';
const PREVIEW_LAYER = '.group\\/title .relative.h-5 > div[aria-hidden]';

/** 悬浮胶囊使其展开，返回标题区的 locator */
async function expandBar(page: Page): Promise<Locator> {
    const capsule = page.locator('.rounded-full.cursor-pointer').first();
    await capsule.hover();
    const titleArea = page.locator('.group\\/title');
    await expect(titleArea).toBeVisible();
    return titleArea;
}

/** 把指针移到标题区右侧感应区（next 箭头那颗包装 div，感应事件挂在它身上） */
async function hoverNextZone(titleArea: Locator): Promise<void> {
    // 不能在标题区一可见就量 boundingBox 再 mouse.move：胶囊展开是 framer-motion 的 layout 弹簧
    // （transform 缩放，约 0.7s 才落定，会过冲），那一刻量到的是动画中途缩小的盒子。指针按它落下时
    // 还在感应区里，动画落定后感应区从指针下移走，浏览器补发 mouseleave，预览随之熄灭。
    // 直接 hover 箭头包装 div（标题区的最后一个儿子）：locator.hover 会先等盒子连续两帧不变
    // 再落指针，落点天然是感应区中心，不受标题区宽度与缩放影响。
    await titleArea.locator('[data-nav-zone="next"]').hover();
}

/** 采样当前标题层在一段时间内出现过的横向位移，用来判断有没有播方向性入场动画 */
async function sampleTranslateX(page: Page, durationMs = 450): Promise<number[]> {
    return page.evaluate(async ({ selector, duration }) => {
        const seen = new Set<number>();
        const start = performance.now();
        while (performance.now() - start < duration) {
            const el = document.querySelector(selector);
            if (el) {
                const { transform } = getComputedStyle(el);
                seen.add(transform === 'none' ? 0 : Math.round(new DOMMatrix(transform).m41));
            }
            await new Promise(resolve => requestAnimationFrame(resolve));
        }
        return [...seen];
    }, { selector: CURRENT_LAYER, duration: durationMs });
}

test.beforeEach(async ({ mount }) => {
    await mount('trackTitleNavigator');
});

test('箭头可命中：文字层不得吞掉指针事件', async ({ page }) => {
    const titleArea = await expandBar(page);
    await hoverNextZone(titleArea);

    const nextArrow = page.getByRole('button', { name: 'Next track' });
    await expect(nextArrow).toBeVisible();

    // 曾经的回归：标题文字层是 position:relative 且 DOM 序在感应区之后，
    // 后来居上盖住箭头，点击被静默吞掉。
    // 箭头是淡入的（transition-opacity 200ms），所以「现在谁在最上面」要等入场结束再判；
    // 真的被盖住的话它永远命中不了，poll 会超时——这条用例要证的就是这个。
    const box = (await nextArrow.boundingBox())!;
    await expect.poll(() => page.evaluate(
        ([x, y]) => document.elementFromPoint(x, y)?.closest('button')?.getAttribute('aria-label') ?? null,
        [box.x + box.width / 2, box.y + box.height / 2],
    ), { timeout: 5_000 }).toBe('Next track');

    await nextArrow.click();
    await expect(page.locator('[data-probe-track]')).toHaveAttribute('data-probe-track', 'Charlie Song');
});

test('悬浮感应区预览相邻曲名，移开还原', async ({ page }) => {
    const titleArea = await expandBar(page);
    await hoverNextZone(titleArea);

    const preview = page.locator(PREVIEW_LAYER);
    await expect(preview).toHaveText('Charlie Song - Probe Artist');
    await expect
        .poll(() => preview.evaluate(el => Number(getComputedStyle(el).opacity)))
        .toBeGreaterThan(0.3);

    const box = (await titleArea.boundingBox())!;
    await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
    await expect
        .poll(() => preview.evaluate(el => Number(getComputedStyle(el).opacity)))
        .toBeLessThan(0.05);
});

test('当前曲主标题右侧显示音质徽标，预览另一首时隐藏，移开还原', async ({ page }) => {
    const titleArea = await expandBar(page);
    const badge = page.locator(CURRENT_LAYER).locator('[data-quality-tier="cd-plus"]');
    await expect(badge).toBeVisible();
    await expect(badge).toHaveAttribute('data-quality-marker', '+');
    await expect(badge).toHaveAttribute('title', /CD\+ · FLAC · 24bit · 96kHz · 4\.6Mbps/);

    await hoverNextZone(titleArea);
    await expect(page.locator(PREVIEW_LAYER)).toHaveText('Charlie Song - Probe Artist');
    await expect(page.locator(CURRENT_LAYER).locator('[data-quality-tier]')).toHaveCount(0);

    const box = (await titleArea.boundingBox())!;
    await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
    await expect(page.locator(CURRENT_LAYER).locator('[data-quality-tier="cd-plus"]')).toBeVisible();
});

test('长标题截断时音质徽标仍可见且不挤走箭头', async ({ page }) => {
    await expandBar(page);
    const badge = page.locator(CURRENT_LAYER).locator('[data-quality-tier="cd-plus"]');
    await expect(badge).toBeVisible();

    const titleText = page.locator(CURRENT_LAYER).locator('span.truncate').first();
    const overflow = await titleText.evaluate(el => ({ scrollWidth: el.scrollWidth, clientWidth: el.clientWidth }));
    expect(overflow.scrollWidth).toBeGreaterThan(overflow.clientWidth);
    await expect(page.getByRole('button', { name: 'Next track' })).toBeVisible();
    await expect(page.locator(CURRENT_LAYER).locator('[data-quality-tier="cd-plus"]')).toBeVisible();
});

test('未知档位在胶囊里不显示徽标', async ({ page }) => {
    const titleArea = await expandBar(page);
    await expect(page.locator(CURRENT_LAYER).locator('[data-quality-tier="cd-plus"]')).toBeVisible();
    await hoverNextZone(titleArea);
    await page.getByRole('button', { name: 'Next track' }).click();
    await expect(page.locator('[data-probe-index]')).toHaveAttribute('data-probe-index', '2');
    await expect(page.locator(CURRENT_LAYER).locator('[data-quality-tier]')).toHaveCount(0);
});

test('仅展开播放条不播入场动画（StrictMode 下 effect 会跑两次）', async ({ page }) => {
    // 曾经的回归：用「我挂载过没」的布尔 ref 做守卫，而 ref 在 StrictMode 的双调用之间不会重置，
    // 于是每次 ExpandedView 挂载都被误判成换歌，标题一显示就滑一次。
    await expandBar(page);
    expect(await sampleTranslateX(page)).toEqual([0]);

    await page.mouse.move(10, 10);
    await expect(page.locator('.group\\/title')).toBeHidden();
    await expandBar(page);
    expect(await sampleTranslateX(page)).toEqual([0]);
});

test('点箭头切歌时不闪回旧曲名', async ({ page }) => {
    const titleArea = await expandBar(page);
    await hoverNextZone(titleArea);
    await expect(page.locator(PREVIEW_LAYER)).toHaveText('Charlie Song - Probe Artist');
    // 必须等交叉淡入走完再点，否则采样到的是 hover 淡出途中的旧标题，与点击行为无关
    await expect
        .poll(() => page.locator(CURRENT_LAYER).evaluate(el => Number(getComputedStyle(el).opacity)))
        .toBeLessThan(0.05);

    // playSong 是异步的，title prop 会晚几帧才更新。曾经的回归：点击后当前标题层立刻亮起，
    // 亮出来的却还是旧曲名，直到真实 props 到达才滑成新的。
    const visibleTexts = await page.evaluate(async (selectors) => {
        const seen: string[] = [];
        const start = performance.now();
        (document.querySelector('button[aria-label="Next track"]') as HTMLButtonElement).click();
        while (performance.now() - start < 900) {
            for (const selector of selectors) {
                const el = document.querySelector(selector);
                if (!el) continue;
                const titleEl = el.querySelector('[data-quality-tier]') ? el.cloneNode(true) as HTMLElement : el as HTMLElement;
                titleEl.querySelectorAll('[data-quality-tier]').forEach(node => node.remove());
                const text = titleEl.textContent!.trim();
                if (text && Number(getComputedStyle(el).opacity) >= 0.15 && seen[seen.length - 1] !== text) {
                    seen.push(text);
                }
            }
            await new Promise(resolve => requestAnimationFrame(resolve));
        }
        return [...new Set(seen)];
    }, [CURRENT_LAYER, PREVIEW_LAYER]);

    expect(visibleTexts).toEqual(['Charlie Song - Probe Artist']);
});

test('切歌确认窗口：先亮新曲名，指针未动则窗口结束后恢复预览', async ({ page }) => {
    const titleArea = await expandBar(page);
    await hoverNextZone(titleArea);

    const preview = page.locator(PREVIEW_LAYER);
    // 悬停满 1s 会进 quick 态并重排一次；如果那一刻正好点下去，箭头可能在点击途中被重挂，
    // 真实鼠标点会落空。这条用例测的是预览的确认窗口，不是命中率（命中率由「箭头可命中」那条覆盖），
    // 所以先等形态稳定，再直接派发 click。
    await expect
        .poll(() => page.evaluate(() => (document.querySelector('.capsule') as HTMLElement | null)?.dataset.capsuleState ?? ''))
        .not.toBe('');
    await page.getByRole('button', { name: 'Next track' }).dispatchEvent('click');

    // 窗口内：预览必须压住，否则用户会以为预览的那首就是正在播放的
    await expect(page.locator('[data-probe-track]')).toHaveAttribute('data-probe-track', 'Charlie Song');
    expect(await preview.evaluate(el => Number(getComputedStyle(el).opacity))).toBeLessThan(0.05);

    // 箭头随新标题宽度移动了，把指针跟到新的下一首感应区上（窗口内进入仍然保持预览压住）
    const nextZone = page.locator('.group\\/title [data-nav-zone="next"]');
    const zoneBox = (await nextZone.boundingBox())!;
    await page.mouse.move(zoneBox.x + zoneBox.width / 2, zoneBox.y + zoneBox.height / 2);

    // 窗口结束后指针仍在感应区，预览恢复并指向新的下一首
    await expect(preview).toHaveText('Delta Song - Probe Artist', { timeout: 3000 });
    await expect
        .poll(() => preview.evaluate(el => Number(getComputedStyle(el).opacity)), { timeout: 3000 })
        .toBeGreaterThan(0.3);
});

test('实验室开关开启时箭头常驻，不再依赖悬浮', async ({ mount, page }) => {
    // 这条 addInitScript 必须排在 fixtures 那条种子脚本之后：种子会 localStorage.clear()。
    // 重挂用 mount() 而不是 page.reload()：gallery 的 URL 不带 ?probe=，reload 之后回到的是索引页。
    await page.addInitScript(() => {
        localStorage.setItem('always_show_track_switch_buttons', 'true');
    });
    await mount('trackTitleNavigator');

    // 悬浮播放键把胶囊展开，但指针始终不进标题区：
    // 常驻模式下箭头不能再靠 group-hover/title 才浮出
    const titleArea = await expandBar(page);
    await page.locator('button.capsule__cover').first().hover();
    await expect(titleArea).toBeVisible();

    const nextArrow = page.getByRole('button', { name: 'Next track' });
    await expect
        .poll(() => nextArrow.evaluate(el => Number(getComputedStyle(el).opacity)))
        .toBeGreaterThan(0.3);
});

/** 指针离开标题区、等切歌确认窗口（1100ms）过去，重新展开后返回标题区 */
async function settleAfterSwitch(page: Page): Promise<Locator> {
    await page.mouse.move(10, 10);
    await page.waitForTimeout(1300);
    return expandBar(page);
}

test('站在队列最后一首时，下一首的预告说「到头了」而不是另一端的曲名', async ({ page }) => {
    const titleArea = await expandBar(page);
    await titleArea.locator('[data-nav-zone="next"]').hover();
    await page.getByRole('button', { name: 'Next track' }).click();
    await expect(page.locator('[data-probe-index]')).toHaveAttribute('data-probe-index', '2');
    await page.getByRole('button', { name: 'Next track' }).click();
    await expect(page.locator('[data-probe-index]')).toHaveAttribute('data-probe-index', '3');

    const area = await settleAfterSwitch(page);
    // 副标题此刻在（探针给了艺术家与专辑），下面要证明它被隐去但盒子还在
    await expect(area.locator('span[title]:not([data-quality-tier])')).toHaveCount(1);
    const subtitleWidth = (await area.locator('span[title]:not([data-quality-tier])').boundingBox())!.width;

    await hoverNextZone(area);
    await expect(page.locator(PREVIEW_LAYER)).toHaveText('Already the last song in the queue');
    // 曾经的 bug：末尾念出队首的曲名，副标题还挂着当前歌的艺人，看起来像在介绍另一首歌
    await expect
        .poll(() => area.locator('span[title]:not([data-quality-tier])').evaluate(el => Number(getComputedStyle(el).opacity)))
        .toBeLessThan(0.05);
    // 隐去而不是不渲染：盒子宽度不变，整行就不会重排（重排会把箭头从指针底下挪走，见下一条用例）
    expect((await area.locator('span[title]:not([data-quality-tier])').boundingBox())!.width).toBeCloseTo(subtitleWidth, 0);
});

test('站在队列第一首时，上一首的预告说「到头了」', async ({ page }) => {
    const titleArea = await expandBar(page);
    await titleArea.locator('[data-nav-zone="prev"]').hover();
    await page.getByRole('button', { name: 'Previous track' }).click();
    await expect(page.locator('[data-probe-index]')).toHaveAttribute('data-probe-index', '0');

    const area = await settleAfterSwitch(page);
    await expect(area.locator('span[title]:not([data-quality-tier])')).toHaveCount(1);

    // 队首的上一首箭头此时是占位（canPrev 为假），感应区仍在包装 div 上
    await area.locator('[data-nav-zone="prev"]').hover();
    await expect(page.locator(PREVIEW_LAYER)).toHaveText('Already the first song in the queue');
    await expect
        .poll(() => area.locator('span[title]:not([data-quality-tier])').evaluate(el => Number(getComputedStyle(el).opacity)))
        .toBeLessThan(0.05);
});

test('悬停在队尾那颗箭头上不会抖：标题行不重排，预览不会自己开合', async ({ page }) => {
    // 曾经的 bug：告示一出现就把副标题从 DOM 里摘掉，居中的整行重新居中，箭头从指针底下跑开 →
    // 感应区 leave → 副标题回来 → 箭头又跑回来，于是上一曲/歌名/副标题/下一曲一起疯狂闪烁。
    const titleArea = await expandBar(page);
    await titleArea.locator('[data-nav-zone="next"]').hover();
    await page.getByRole('button', { name: 'Next track' }).click();
    await expect(page.locator('[data-probe-index]')).toHaveAttribute('data-probe-index', '2');
    await page.getByRole('button', { name: 'Next track' }).click();
    await expect(page.locator('[data-probe-index]')).toHaveAttribute('data-probe-index', '3');

    const area = await settleAfterSwitch(page);
    const rowWidthBefore = (await area.boundingBox())!.width;

    await hoverNextZone(area);
    await expect(page.locator(PREVIEW_LAYER)).toHaveText('Already the last song in the queue');
    // 交叉淡入是 200ms，先等它升上去再采样，否则会把自己测量到的入场斜坡当成抖动
    await expect
        .poll(() => page.locator(PREVIEW_LAYER).evaluate(el => Number(getComputedStyle(el).opacity)))
        .toBeGreaterThan(0.3);

    // 1800ms 内每帧取一次：行宽不变、预览不透明度不掉回 0（掉下去就是「离开感应区」了），
    // 形态只允许 expanded → quick 这一次单向变化（悬停满 1s 会进 quick 是设计），不许来回摆。
    const samples = await page.evaluate(async ({ previewSelector, rowSelector, duration }) => {
        const preview = document.querySelector(previewSelector) as HTMLElement | null;
        const row = document.querySelector(rowSelector) as HTMLElement | null;
        const seen: { opacity: number; width: number; state: string }[] = [];
        const start = performance.now();
        while (performance.now() - start < duration) {
            const capsule = document.querySelector('.capsule') as HTMLElement | null;
            if (preview && row) {
                seen.push({
                    opacity: Number(getComputedStyle(preview).opacity),
                    width: row.getBoundingClientRect().width,
                    state: capsule?.dataset.capsuleState ?? '',
                });
            }
            await new Promise(resolve => requestAnimationFrame(resolve));
        }
        return seen;
    }, { previewSelector: PREVIEW_LAYER, rowSelector: '.group\\/title', duration: 1800 });

    expect(samples.length).toBeGreaterThan(10);
    const widths = samples.map(sample => Math.round(sample.width));
    expect(new Set(widths).size).toBe(1);
    expect(Math.round(widths[0])).toBe(Math.round(rowWidthBefore));

    // 预览层的不透明度是 CSS 交叉淡入（TrackTitleNavigator.tsx 的预览层 opacity = isPreview ? 0.55 : 0）。
    // 悬停满 1s 会进 quick 态，这时标题行重排一次，指针会短暂落到感应区外 → 预览淡出再淡入。
    // 这是「一次性过渡」，不是那条老 bug 的来回摆：所以允许最多一次掉到 0.3 以下，但必须自己回来，
    // 且不允许第二次掉下去（第二次才是抖动）。
    const opacities = samples.map(sample => sample.opacity);
    let dips = 0;
    let below = false;
    for (const opacity of opacities) {
        if (opacity < 0.3) {
            if (!below) dips += 1;
            below = true;
        } else {
            below = false;
        }
    }
    expect(dips).toBeLessThanOrEqual(1);
    expect(opacities[opacities.length - 1]).toBeGreaterThan(0.3);

    const states = samples.map(sample => sample.state).filter((state, index, all) => (
        index === 0 || state !== all[index - 1]
    ));

    expect(states.length).toBeLessThanOrEqual(2);
});

test('没有切歌箭头时，展开态普通标题右侧也显示音质徽标', async ({ page, mount }) => {
    await mount('trackTitleNavigator', { plain: true, initialIndex: 1 });
    const capsule = page.locator('.rounded-full.cursor-pointer').first();
    await capsule.hover();
    const meta = page.locator('.capsule__meta-row');
    const badge = meta.locator('[data-quality-tier="cd-plus"]');
    await expect(badge).toBeVisible();
    await expect(badge).toHaveAttribute('title', /CD\+ · FLAC · 24bit · 96kHz · 4\.6Mbps/);

    // 徽标右上角的分档符号是绝对定位画出去的，会算进行盒的 scrollWidth；这里量的是
    // 「标题 + 徽标」这整条内容是否仍被关在标题区宽度内，而不是让长标题把行盒撑开。
    const fit = await meta.evaluate((el) => {
        const row = el.getBoundingClientRect();
        const content = el.firstElementChild?.getBoundingClientRect();
        return content ? { rowWidth: row.width, contentWidth: content.width } : null;
    });
    expect(fit).not.toBeNull();
    expect(fit!.contentWidth).toBeLessThanOrEqual(fit!.rowWidth + 0.5);
});

test('紧凑档没有切歌箭头时，展开态标题行也显示音质徽标', async ({ page, mount }) => {
    await mount('trackTitleNavigator', { plain: true, compact: true, initialIndex: 1 });
    const capsule = page.locator('.rounded-full.cursor-pointer').first();
    await capsule.hover();
    const badge = page.locator('[data-quality-tier="cd-plus"]');
    await expect(badge).toBeVisible({ timeout: 3000 });
    await expect(page.locator('[data-probe-index]')).toHaveAttribute('data-probe-index', '1');
});

test('紧凑档展开态显示「歌曲名 - 艺术家」与备注副标题', async ({ page, mount }) => {
    await mount('trackTitleNavigator', { compact: true, initialIndex: 2 });
    const capsule = page.locator('.rounded-full.cursor-pointer').first();
    await capsule.hover();
    const titleArea = page.locator('.group\\/title');
    await expect(titleArea).toBeVisible();
    await expect(titleArea.locator('[data-nav-zone="prev"]')).toBeVisible();
    await expect(titleArea.locator('[data-nav-zone="next"]')).toBeVisible();
    await expect(titleArea.locator('span[title]:not([data-quality-tier])')).toHaveText('六哲、陈娟儿 · 被伤过的心还可以爱谁');
    await expect(page.locator(CURRENT_LAYER)).toHaveText('Charlie Song - Probe Artist');
});

test('紧凑档折叠胶囊显示「歌曲名 - 艺术家」与备注副标题', async ({ page, mount }) => {
    await mount('trackTitleNavigator', { compact: true, initialIndex: 2 });
    const info = page.locator('[data-compact-left="info"]');
    await expect(info).toBeVisible({ timeout: 3000 });
    await expect(info.locator('[data-compact-title]')).toHaveText('Charlie Song - Probe Artist');
    await expect(info.locator('[data-compact-subtitle]')).toHaveText('六哲、陈娟儿 · 被伤过的心还可以爱谁');
});

test('随机播放时悬停箭头预览「随机」，不预告相邻曲名', async ({ page, mount }) => {
    await mount('trackTitleNavigator', { shuffle: true, initialIndex: 2 });
    const titleArea = await expandBar(page);
    await hoverNextZone(titleArea);
    const preview = page.locator(PREVIEW_LAYER);
    await expect(preview).toHaveText('Random');
    await expect
        .poll(() => titleArea.locator('span[title]:not([data-quality-tier])').evaluate(el => Number(getComputedStyle(el).opacity)))
        .toBeLessThan(0.05);

    await titleArea.locator('[data-nav-zone="prev"]').hover();
    await expect(preview).toHaveText('Random');
});

test('随机播放时点击箭头不把主标题卡成「随机」', async ({ page, mount }) => {
    await mount('trackTitleNavigator', { shuffle: true, initialIndex: 2 });
    const titleArea = await expandBar(page);
    await hoverNextZone(titleArea);

    const seen = await page.evaluate(async (selector) => {
        const seen: string[] = [];
        const start = performance.now();
        (document.querySelector('button[aria-label="Next track"]') as HTMLButtonElement).click();
        while (performance.now() - start < 900) {
            for (const el of document.querySelectorAll(selector)) {
                const clone = el.cloneNode(true) as HTMLElement;
                clone.querySelectorAll('[data-quality-tier]').forEach(node => node.remove());
                const text = clone.textContent!.trim();
                if (text && Number(getComputedStyle(el).opacity) >= 0.15 && seen[seen.length - 1] !== text) {
                    seen.push(text);
                }
            }
            await new Promise(resolve => requestAnimationFrame(resolve));
        }
        return [...new Set(seen)];
    }, CURRENT_LAYER);
    expect(seen).not.toContain('Random');
    expect(seen).toContain('Delta Song - Probe Artist');
});

test('没有切歌箭头时，接下来播放预告隐藏音质徽标', async ({ page, mount }) => {
    await mount('trackTitleNavigator', { plain: true, initialIndex: 1, nextUp: true });
    const capsule = page.locator('.rounded-full.cursor-pointer').first();
    await capsule.hover();
    await expect(page.locator('.capsule__title').first()).toHaveText('Next Up Song');
    await expect(page.locator('[data-quality-tier]')).toHaveCount(0);
});

test('没有切歌箭头时，未知档音质不显示徽标', async ({ page, mount }) => {
    await mount('trackTitleNavigator', { plain: true, initialIndex: 2 });
    const capsule = page.locator('.rounded-full.cursor-pointer').first();
    await capsule.hover();
    await expect(page.locator('.capsule__meta-row')).toBeVisible();
    await expect(page.locator('[data-quality-tier]')).toHaveCount(0);
});
