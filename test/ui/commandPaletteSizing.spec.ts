import { expect, test, type Page } from '@playwright/test';
import { APP_VERSION, GUIDE_VERSION_STORAGE_KEY, waitForAppMounted } from '../helpers/appState';

// test/ui/commandPaletteSizing.spec.ts
// 命令面板同时是携带 UI 的命令（surface）的画布，所以面板的外框尺寸是一条硬契约：
// 无论当前是匹配列表、空态、全部命令列表还是任何一个 surface，尺寸都必须一模一样。
//
// 这份用例是「先于改动写的基线」，不是对现有实现的描述。它锁住的是
// CommandPalette.tsx 里那个 h-[min(496px,50vh)] 的 body 盒子必须始终由 CSS 解出高度，
// 不允许被内容撑开，也不允许有人改成测量式尺寸（ResizeObserver / AutoSizer /
// getBoundingClientRect）。虚拟化长列表时最容易破坏的就是这条。

// 纯本地化之后，恢复会话只留「本地曲目」并把它们按曲库记录重建（useSessionRestoreController.ts:118-140）；
// 所以夹具必须带 localRef 且真的写进曲库，否则队列会被整条丢掉：队列 surface 变成空态、
// 正在播放为空，分词命令也因 isAvailable 需要 currentSong 而消失。
const QUEUE_FIXTURE = [
    { songId: 'sizing-1', name: 'Current', artists: [{ id: 10, name: 'Alpha' }], album: { id: 20, name: 'Shared Album' }, durationMs: 180_000 },
    { songId: 'sizing-2', name: 'Same Artist', artists: [{ id: 10, name: 'Alpha' }], album: { id: 21, name: 'Other Album' }, durationMs: 180_000 },
    { songId: 'sizing-3', name: 'Same Album', artists: [{ id: 11, name: 'Beta' }], album: { id: 20, name: 'Shared Album' }, durationMs: 180_000 },
].map(song => ({
    id: Number(song.songId.slice(-1)),
    name: song.name,
    artists: song.artists,
    album: song.album,
    durationMs: song.durationMs,
    sourceRef: { kind: 'local' as const, mediaId: song.songId },
    localRef: { songId: song.songId },
    isLocal: true,
}));

/** 对应 src/components/command-palette/pinnedCommandPreferences.ts */
const PINNED_COMMANDS_STORAGE_KEY = 'command_palette_pinned_commands_v1';

const palette = (page: Page) => page.getByTestId('command-palette-panel');
const paletteBody = (page: Page) => page.getByTestId('command-palette-body');
const paletteInput = (page: Page) => palette(page).getByRole('combobox');

type PinnedSlots = [string | null, string | null, string | null];

/** 三个槽全空 —— 注意不能靠删除这个键来表达，缺键会回落到三个默认固定命令。 */
const NO_PINNED_COMMANDS: PinnedSlots = [null, null, null];

/**
 * 三个槽全空时 PinnedCommandRow 直接 return null，外层包装会矮一整行。它挂在被测面板的外面
 * （见最后一条用例），但基线仍然显式钉死这个状态，免得将来结构一变就冒出和虚拟化毫无关系的抖动。
 */
const seedApp = async (page: Page, pinnedCommandIds: PinnedSlots) => {
    await page.addInitScript(([version, guideKey, pinnedKey, pinned]) => {
        localStorage.clear();
        localStorage.setItem('library_suite_prompt_seen', 'true');
        localStorage.setItem('folia_app_language', 'zh-CN');
        localStorage.setItem('open_player_on_launch', 'true');
        localStorage.setItem('visualizer_mode', 'classic');
        localStorage.setItem('static_mode', 'true');
        localStorage.setItem(guideKey, version);
        localStorage.setItem(pinnedKey, JSON.stringify(pinned));
    }, [APP_VERSION, GUIDE_VERSION_STORAGE_KEY, PINNED_COMMANDS_STORAGE_KEY, pinnedCommandIds] as const);

    await page.route('**/__mock_netease__/**', async (route) => {
        await route.fulfill({ status: 200, contentType: 'application/json', body: '{}' });
    });
};

const openPlayerPage = async (page: Page, pinnedCommandIds: PinnedSlots = NO_PINNED_COMMANDS) => {
    await seedApp(page, pinnedCommandIds);

    await page.goto('/');
    await waitForAppMounted(page);
    // 重试到真的写进 IndexedDB 为止；定长 sleep 只是在赌模块图和 DB 都已就绪。
    await expect.poll(async () => page.evaluate(async (songs) => {
        try {
            const dbModulePath = '/src/services/db.ts';
            const { saveLocalSong, saveToCache } = await import(dbModulePath);
            for (const song of songs) {
                await saveLocalSong({
                    id: song.localRef.songId,
                    fileName: `${song.name}.mp3`,
                    filePath: `/fixture/${song.localRef.songId}.mp3`,
                    duration: song.durationMs,
                    fileSize: 1024,
                    mimeType: 'audio/mpeg',
                    addedAt: Date.now(),
                    title: song.name,
                    titleOrigin: 'import',
                    importedMetadata: {
                        title: song.name,
                        titleSource: 'filename',
                        artistNames: song.artists.map((artist: { name: string }) => artist.name),
                        albumName: song.album.name,
                    },
                });
            }
            await saveToCache('last_song', songs[0]);
            await saveToCache('last_queue', songs);
            return true;
        } catch {
            return false;
        }
    }, QUEUE_FIXTURE)).toBe(true);
    await page.reload();
    await waitForAppMounted(page);
    // 重载后不定长等待：pressUntilPaletteOpens 会一直敲到面板真的响应。
};

// 全局键盘监听比首屏晚装上一拍，定长 sleep 只是在赌它已经装好了。反复敲直到面板真的响应。
const pressUntilPaletteOpens = async (page: Page, key = 's') => {
    await expect.poll(async () => {
        await page.keyboard.press(key);
        return palette(page).count();
    }).toBeGreaterThan(0);
};

type Box = { width: number; height: number };

/**
 * 面板入场是 framer-motion 的 scale 0.98 -> 1（0.18s），动画途中读到的是缩放后的盒子。
 *
 * 「连续两次读数相同就算稳定」不够：50ms 采样 + 取整，动画尾段两次采样完全可能落在同一个整数上，
 * 于是把一个 0.995 倍的中途值当成了最终值——实测就是这么产生 3px 假阳性的。
 * 所以直接等变换归位：framer-motion 停下时会把 transform 置为 none 或单位矩阵。
 */
const waitForPanelAtRest = async (page: Page) => {
    await expect.poll(async () => page.evaluate(() => {
        const panel = document.querySelector('[data-testid="command-palette-panel"]');
        // 缩放写在带 max-w-2xl 的 motion 包装上，不在面板自身。
        const animated = panel?.parentElement;
        if (!animated) {
            return 'missing';
        }
        const { transform } = window.getComputedStyle(animated);
        return transform === 'none' || transform === 'matrix(1, 0, 0, 1, 0, 0)' ? 'rest' : transform;
    }), { timeout: 5_000 }).toBe('rest');
};

/** 取整抹掉亚像素抗锯齿：真正的尺寸回归是几十上百像素，不会被取整掩盖。 */
const readBox = async (page: Page, testId: string, label: string): Promise<Box> => {
    const box = await page.getByTestId(testId).boundingBox();
    expect(box, `${label}必须可见才能测量`).not.toBeNull();
    return { width: Math.round(box!.width), height: Math.round(box!.height) };
};

const measure = async (page: Page) => {
    await waitForPanelAtRest(page);
    return {
        panel: await readBox(page, 'command-palette-panel', '面板'),
        body: await readBox(page, 'command-palette-body', 'body 盒子'),
    };
};

/**
 * 匹配行数：只有匹配列表的行走这个 testid，「全部命令」那套行没有，所以它正好只数匹配列表。
 * 用它当「列表已经渲染出来」的信号，比睡够 120ms 防抖再赌一把可靠。
 */
const matchRows = (page: Page) => palette(page).getByTestId('command-palette-match-row');

/** 输入查询，并等匹配列表铺满（MAX_COMMAND_MATCHES 是 10）。 */
const typeUntilFullList = async (page: Page, query: string) => {
    await paletteInput(page).fill(query);
    await expect(matchRows(page)).toHaveCount(10);
};

/** 输入一个一条都匹配不上的查询，等空态真的出现。 */
const typeUntilEmpty = async (page: Page, query: string) => {
    await paletteInput(page).fill(query);
    await expect(palette(page).getByText('没有匹配的命令')).toBeVisible();
};

test('面板与 body 的尺寸在所有内容状态下保持一致', async ({ page }) => {
    await openPlayerPage(page);
    await pressUntilPaletteOpens(page);
    await expect(palette(page)).toBeVisible();

    // 空查询的落地列表就是基准。
    const baseline = await measure(page);
    // body 盒子是 min(496px, 50vh)：证明基线本身不是 0 或被内容撑爆的值。
    expect(baseline.body.height).toBeGreaterThan(0);
    expect(baseline.body.height).toBeLessThanOrEqual(496);

    // 满列表：10 条匹配，足以在未虚拟化时溢出 body。
    await typeUntilFullList(page, 'e');
    // 行版式只剩标题与描述：别名 chip（等宽小字）已经删掉了，它曾经是数行数的抓手。
    await expect(matchRows(page).first().locator('span.font-mono')).toHaveCount(0);
    expect(await measure(page)).toEqual(baseline);

    // 空态：一条都不匹配，内容远少于一屏。
    await typeUntilEmpty(page, 'zzzzzzzzzzzz');
    expect(await measure(page)).toEqual(baseline);

    // 全部命令列表：125 条，未虚拟化时是最容易撑破盒子的一屏。
    await paletteInput(page).fill('');
    await palette(page).getByRole('button', { name: '查看全部命令' }).click();
    // 全部命令列表是另一套渲染，等它的计数出现再量。
    await expect(palette(page).locator('span.tabular-nums').first()).toBeVisible();
    expect(await measure(page)).toEqual(baseline);

    await page.keyboard.press('Escape');
    await expect(palette(page).locator('span.tabular-nums')).toHaveCount(0);
    expect(await measure(page)).toEqual(baseline);
});

test('音量命令接管面板后尺寸不变', async ({ page }) => {
    await openPlayerPage(page);
    await pressUntilPaletteOpens(page);

    const baseline = await measure(page);

    // 音量：M2-18 之后不再为它换一块滑块，输入行本身就是控件（同一条契约在
    // commandPalette.spec.ts 的「volume command takes the number on the input line」里断言）。
    // 这里只关心「换了 surface 也不改面板尺寸」，所以量的是输入行的 hero 布局。
    await paletteInput(page).fill('volume');
    const volumeRow = palette(page).getByText('音量条', { exact: true }).first();
    await expect(volumeRow).toBeVisible();
    await volumeRow.click();
    await expect(paletteInput(page)).toBeVisible();
    await expect(palette(page).locator('input[type="range"]')).toHaveCount(0);
    expect(await measure(page)).toEqual(baseline);
});

// 每个 surface 一条用例：surface 之间会互相留状态（Escape 的分级、输入框里的词、
// 面板刚从上一个 surface 退出来的时序），串在一条用例里量下一个 surface 就是在赌上一个
// surface 的退出时序。
test('可视化选择器接管面板后尺寸不变', async ({ page }) => {
    await openPlayerPage(page);
    await pressUntilPaletteOpens(page);

    const baseline = await measure(page);

    await paletteInput(page).fill('选择可视化');
    const pickerRow = palette(page).getByRole('button').filter({ hasText: '选择可视化' }).first();
    await expect(pickerRow).toBeVisible();
    await pickerRow.click();
    await paletteInput(page).fill('');
    await expect(palette(page).locator('[data-picker-mode]').first()).toBeVisible();
    expect(await measure(page)).toEqual(baseline);
});

// 单独一条用例而不是接在上面那串后面：picker 的分级 Escape 会把面板留在一个中间状态，
// 接着量下一个 surface 就变成在赌上一个 surface 的退出时序。
// 2026-11-19 命令面板 C 档：分词编辑器不再是「接管面板 body 的 surface」，而是播放面板的
// 歌词页签。所以这条用例量的是「命令把面板在歌词页签上打开、命令面板自己收起」，
// 不再是「surface 接管后尺寸不变」——那个不变量随 surface 一起消失了。
test('歌词分词命令把播放面板开在歌词页签上，面板自己收起', async ({ page }) => {
    await openPlayerPage(page);
    await pressUntilPaletteOpens(page);

    await paletteInput(page).fill('歌词分词');
    const segmentationRow = palette(page).getByRole('button').filter({ hasText: '歌词分词调整' }).first();
    await expect(segmentationRow).toBeVisible();
    await segmentationRow.click();

    await expect(palette(page).locator('[data-testid="command-palette-panel"]')).toHaveCount(0);
    const panel = page.locator('[data-testid="unified-panel-surface"]');
    await expect(panel).toBeVisible();
    // 这个夹具只塞了歌曲、没有已加载的歌词；空态文案由 LyricsTabView 的单测覆盖，
    // 这里只证明「命令把面板开在歌词页签上」这条产品契约。
    await expect(page.locator('[data-testid="unified-panel-surface"]')).toBeVisible();
});

test('固定命令行的有无不影响面板与 body 的尺寸', async ({ browser }) => {
    // 两个 page 而不是在同一个 page 上重开：addInitScript 会累积，第二次 seed 不会覆盖第一次，
    // 只是排在它后面，这种依赖注册顺序的写法迟早会咬人。
    const viewport = { width: 1440, height: 1100 };
    const pageWithout = await browser.newPage({ viewport });
    const pageWith = await browser.newPage({ viewport });

    await openPlayerPage(pageWithout, NO_PINNED_COMMANDS);
    await pressUntilPaletteOpens(pageWithout);
    const withoutPins = await measure(pageWithout);

    await openPlayerPage(pageWith, ['playback-loop', null, null]);
    await pressUntilPaletteOpens(pageWith);
    await expect(pageWith.getByTestId('command-palette-pinned-row')).toBeVisible();
    const withPins = await measure(pageWith);

    const page = pageWith;

    // 固定命令现在是面板内部的「常用」行（首屏顶部），不再是面板外的兄弟节点：面板外不再
    // 挂任何东西。尺寸契约因此改由 body 的固定高度保证——body 是 min(496px, 50vh) 的滚动盒子，
    // 多三行固定命令只在盒子内部滚动，面板与 body 的盒子都不动。一旦有人把固定命令改成撑开
    // 面板，这条断言当场作废。
    await expect(
        pageWith.getByTestId('command-palette-panel').getByTestId('command-palette-pinned-row'),
    ).toBeVisible();
    expect(withPins.body).toEqual(withoutPins.body);
    expect(withPins.panel).toEqual(withoutPins.panel);

    // 有固定命令时，各内容状态之间仍必须彼此一致。
    await typeUntilEmpty(page, 'zzzzzzzzzzzz');
    expect(await measure(page)).toEqual(withPins);

    await pageWithout.close();
    await pageWith.close();
});
