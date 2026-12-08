import { expect, test } from '@playwright/test';
import type { Page } from '@playwright/test';
import { APP_VERSION, GUIDE_VERSION_STORAGE_KEY, waitForAppMounted } from '../helpers/appState';
import { primeLocalAudio } from './helpers/playback';

// test/ui/commandPalette.spec.ts
// 覆盖命令面板的三类入口：默认匹配列表、surface 接管（音量 / 队列 / 模式选择器），
// 以及执行模式的单键立即执行。这些路径在重构后不再有按 id 硬编码的分支，需要真实浏览器验证。

// How long the songs say they are; the fixtures and the queue rows agree on it.
// Playback drops a cached copy shorter than half its song as a preview clip (src/services/wholeSongCheck.ts)
// and asks the platform instead, which the mocked NetEase answers with no URL, so the song never changes.
const MOCK_SONG_SECONDS = 60;

// 队列夹具必须是「本地文件」：纯本地化后恢复会话只留 isLocal / localRef 的歌
// （useSessionRestoreController.ts:118-140），带 localRef 的条目还要能按 songId 在曲库里查到，
// 查不到就被丢掉。openPlayerPage 会把这几首写成真实的曲库记录。
const QUEUE_FIXTURE = [
    { id: 1, name: 'Current', artists: [{ id: 10, name: 'Alpha' }], album: { id: 20, name: 'Shared Album' }, durationMs: MOCK_SONG_SECONDS * 1000, sourceRef: { kind: 'local' as const, mediaId: 'cmd-queue-1' }, localRef: { songId: 'cmd-queue-1' }, isLocal: true },
    { id: 2, name: 'Same Artist', artists: [{ id: 10, name: 'Alpha' }], album: { id: 21, name: 'Other Album' }, durationMs: MOCK_SONG_SECONDS * 1000, sourceRef: { kind: 'local' as const, mediaId: 'cmd-queue-2' }, localRef: { songId: 'cmd-queue-2' }, isLocal: true },
    { id: 3, name: 'Same Album', artists: [{ id: 11, name: 'Beta' }], album: { id: 20, name: 'Shared Album' }, durationMs: MOCK_SONG_SECONDS * 1000, sourceRef: { kind: 'local' as const, mediaId: 'cmd-queue-3' }, localRef: { songId: 'cmd-queue-3' }, isLocal: true },
    { id: 4, name: 'Other', artists: [{ id: 12, name: 'Gamma' }], album: { id: 22, name: 'Third Album' }, durationMs: MOCK_SONG_SECONDS * 1000, sourceRef: { kind: 'local' as const, mediaId: 'cmd-queue-4' }, localRef: { songId: 'cmd-queue-4' }, isLocal: true },
];

// Settings live in several domain stores now, so look the key up across them rather than
// naming one store here — otherwise every further store split silently breaks these reads.
const readStore = (page: Page, key: string) => page.evaluate(async (stateKey) => {
    const modulePaths = [
        '/src/stores/useVisualizerSettingsStore.ts',
        '/src/stores/useThemeSettingsStore.ts',
        '/src/stores/usePlayerChromeSettingsStore.ts',
        '/src/stores/useAudioSettingsStore.ts',
        '/src/stores/useAutomixSettingsStore.ts',
        '/src/stores/usePlaybackStore.ts',
    ];
    for (const modulePath of modulePaths) {
        const module = await import(modulePath) as Record<string, { getState: () => Record<string, unknown> }>;
        const store = Object.values(module).find(value => typeof value?.getState === 'function');
        const state = store?.getState();
        if (state && stateKey in state) {
            return state[stateKey];
        }
    }
    return undefined;
}, key);

const seedApp = async (page: Page, openPlayerOnLaunch: boolean) => {
    await page.addInitScript(([version, guideKey, onLaunch]) => {
        localStorage.clear();
        localStorage.setItem('library_suite_prompt_seen', 'true');
        localStorage.setItem('folia_app_language', 'zh-CN');
        localStorage.setItem('open_player_on_launch', String(onLaunch));
        localStorage.setItem('visualizer_mode', 'classic');
        localStorage.setItem('static_mode', 'true');
        localStorage.setItem('auto_use_best_lyric', 'false');
        localStorage.setItem(guideKey, version);
        // 纯本地播放要真的把 <audio> 起起来，否则 playSong 返回 false，播放核会按「文件已损坏」
        // 跳到下一首，队列就会少一首、用例看到的正在播放也对不上。夹具里的字节不是真音频，
        // 这里把媒体元素的 play() 替成立即成功——只替浏览器能力，不替播放逻辑。
        HTMLMediaElement.prototype.play = function play() {
            return Promise.resolve();
        };
    }, [APP_VERSION, GUIDE_VERSION_STORAGE_KEY, openPlayerOnLaunch] as const);
    await page.route('**/__mock_netease__/**', async (route) => {
        await route.fulfill({ status: 200, contentType: 'application/json', body: '{}' });
    });
};

const openPlayerPage = async (page: Page) => {
    await seedApp(page, true);

    await page.goto('/');
    await waitForAppMounted(page);
    // 种数据要等模块图和 IndexedDB 都就绪。定长 sleep 只是在赌，改成重试到真的写进去为止。
    // 先写曲库记录再写队列缓存：恢复会话时 rebuild 要按 localRef.songId 查到它们。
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
            // 写回读：满载时紧跟着的 reload 会打断还没提交的事务，曲库里少一首，点它就被当成
            // 「读不到文件」而顺手 next()（「多走一格」的现场之一）。写完必须能读回来。
            const { getLocalSong } = await import(dbModulePath);
            for (const song of songs) {
                if (!(await getLocalSong(song.localRef.songId))) return false;
            }
            return true;
        } catch {
            return false;
        }
    }, QUEUE_FIXTURE)).toBe(true);
    await page.reload();
    await waitForAppMounted(page);
    // 重载也可能把最后一次写截掉：恢复会话前先确认四首都在库里，缺了就重写，再往下走。
    await expect.poll(async () => page.evaluate(async (ids) => {
        try {
            const dbPath: string = '/src/services/db.ts';
            const { getLocalSong } = await import(/* @vite-ignore */ dbPath);
            for (const id of ids) {
                if (!(await getLocalSong(id))) return false;
            }
            return true;
        } catch {
            return false;
        }
    }, QUEUE_FIXTURE.map(song => song.localRef.songId))).toBe(true);
    // 恢复会话之后把音频句柄预热进 localMusicService 的 map：否则点歌会因「文件拿不到」被判失败，
    // 播放核顺手 next()，用例看到的正在播放就整体偏一首（见 test/ui/helpers/playback.ts）。
    await primeLocalAudio(page, QUEUE_FIXTURE.map(song => song.localRef.songId));
    // 重载后不再定长等待：下面每个入口要么轮询按键，要么轮询 store，自己会等。
};

const palette = (page: Page) => page.getByTestId('command-palette-panel');
const paletteInput = (page: Page) => palette(page).getByRole('combobox');

// 首页没有可播放的曲目，也不需要——这几条只关心面板本身在首页能不能开、开出什么。
const openHomePage = async (page: Page) => {
    await seedApp(page, false);
    await page.goto('/');
    await waitForAppMounted(page);
    // 不定长等待：紧接着的 pressUntilPaletteOpens 会一直敲到面板真的响应为止。
};

/**
 * 全局键盘监听比首屏晚装上一拍，定长 sleep 只是赌它已经装好了——本文件长期偶发的
 * 「面板没打开」就是这么来的，并发负载下等待窗口不够。改成反复敲入口键直到面板真的响应。
 * 顺带让「不该打开」那条断言变得有意义：先证明监听器在，再证明它没反应。
 */
const pressUntilPaletteOpens = async (page: Page, key = 'ControlOrMeta+k') => {
    await expect.poll(async () => {
        await page.keyboard.press(key);
        return palette(page).count();
    }).toBeGreaterThan(0);
};

/**
 * 输入查询并等匹配列表真的跟上。
 *
 * 匹配走 120ms 防抖，之后还要重排；「等 400ms」只是在赌这段够用，机器一忙就不够——本文件
 * 那几条偶发失败（surface 没打开、picker 一行都没有）全是这么来的：回车打在了旧列表上。
 * 改成等某一行真的出现，Playwright 的断言自己会重试。
 */
const typeUntilRow = async (page: Page, query: string, rowTitle: string) => {
    await paletteInput(page).fill(query);
    const row = palette(page).getByText(rowTitle, { exact: true }).first();
    await expect(row).toBeVisible();
    return row;
};

test('opens on home with the primary modifier and K', async ({ page }) => {
    await openHomePage(page);

    await pressUntilPaletteOpens(page);
    await expect(palette(page)).toBeVisible();
});

test('withdraws the player-surface commands on home', async ({ page }) => {
    await openHomePage(page);
    await pressUntilPaletteOpens(page);

    // 先拿落地列表当锚：队列在首页可用，所以打字前它一定在。
    await expect(palette(page).getByText('队列', { exact: true }).first()).toBeVisible();
    await paletteInput(page).fill('panel cover');
    // 它消失了，才说明排序确实按新查询跑过一遍——否则下面那条断言只是在对着旧列表空转。
    await expect(palette(page).getByText('队列', { exact: true })).toHaveCount(0);

    // 面板长在播放页上；首页没有可开的东西，所以这条命令连匹配都不该产生。
    await expect(palette(page).getByText('面板：封面', { exact: true })).toHaveCount(0);
});

test('still offers the player-surface commands on the player', async ({ page }) => {
    await openPlayerPage(page);
    await pressUntilPaletteOpens(page, 's');
    await paletteInput(page).fill('panel cover');

    await expect(palette(page).getByText('面板：封面', { exact: true }).first()).toBeVisible();
});

test('opens with s and shows the declared landing commands', async ({ page }) => {
    await openPlayerPage(page);
    await pressUntilPaletteOpens(page, 's');

    await expect(palette(page)).toBeVisible();
    // 2026-11 的面板重构（c159219f4）之后，空输入的根层是八家菜单（paletteMenus.ts 的 PALETTE_MENUS），
    // 底下两行固定是「全部命令」与「面板设置」。落地命令表只再作为搜索结果的排序提示用。
    await expect(palette(page).getByText('队列', { exact: true }).first()).toBeVisible();
    await expect(palette(page).getByText('曲库', { exact: true }).first()).toBeVisible();
    await expect(palette(page).getByText('全部命令', { exact: true }).first()).toBeVisible();
    await expect(palette(page).getByText('面板设置', { exact: true }).first()).toBeVisible();
});

test('volume command takes the number on the input line, not a slider', async ({ page }) => {
    await openPlayerPage(page);
    await pressUntilPaletteOpens(page, 's');
    await (await typeUntilRow(page, 'volume', '音量条')).click();

    // M2-18：面板不再为音量换一块滑块。输入行就是控件，拖动条只活在面板的 ControlsTab 里。
    await expect(paletteInput(page)).toBeVisible();
    await expect(palette(page).locator('input[type="range"]')).toHaveCount(0);

    await paletteInput(page).fill('40');
    await page.keyboard.press('Enter');
    await expect(palette(page)).toBeHidden();
});

// 队列 surface 已在 2026-11-21 从命令面板整体搬走（406c054d4）：Ctrl+P 现在执行 queue 命令、
// 打开队列浮层，CommandPaletteQueueView / CommandPaletteQueueList 已无引用。浮层本身由
// test/ui/queuePanel.spec.ts 覆盖。


/** 打开可视化选择器：等命令行出现再回车，再等 surface 的行画出来。 */
const openVisualizerPicker = async (page: Page) => {
    await typeUntilRow(page, '选择可视化', '选择可视化');
    await page.keyboard.press('Enter');
    await expect(palette(page).locator('[data-picker-mode]').first()).toBeVisible();
};

test('visualizer picker switches the mode from the list', async ({ page }) => {
    await openPlayerPage(page);
    await expect.poll(() => readStore(page, 'visualizerMode')).toBe('classic');

    await pressUntilPaletteOpens(page, 's');
    await openVisualizerPicker(page);

    await paletteInput(page).fill('云阶');
    const target = palette(page).getByRole('button').filter({ hasText: '云阶' }).first();
    await expect(target).toBeVisible();
    await target.click();

    // 切换是异步落到 store 的，轮询而不是睡一觉再读。
    await expect.poll(() => readStore(page, 'visualizerMode')).toBe('partita');
    await expect(palette(page)).toBeHidden();
});

test('visualizer picker walks the mode list and marks the live mode', async ({ page }) => {
    await openPlayerPage(page);
    await pressUntilPaletteOpens(page, 's');
    await openVisualizerPicker(page);

    const rows = palette(page).locator('[data-picker-mode]');
    const modes = await rows.evaluateAll(nodes => nodes.map(node => node.getAttribute('data-picker-mode')));
    expect(modes.length).toBeGreaterThan(2);

    // 当前生效的模式带勾选标记，且只有一个。
    await expect(palette(page).locator('[data-picker-selected="true"]')).toHaveCount(1);
    expect(await palette(page).locator('[data-picker-selected="true"]').getAttribute('data-picker-mode')).toBe('classic');

    const activeMode = () => palette(page).locator('[data-picker-active="true"]').getAttribute('data-picker-mode');
    expect(await activeMode()).toBe(modes[0]);

    // 单列列表，上下一次一行；首行再往上停在边界。
    await page.keyboard.press('ArrowDown');
    expect(await activeMode()).toBe(modes[1]);

    await page.keyboard.press('ArrowUp');
    expect(await activeMode()).toBe(modes[0]);

    await page.keyboard.press('ArrowUp');
    expect(await activeMode()).toBe(modes[0]);

    // 走到第一个不是初始模式的行再回车，避免断言被「本来就是 classic」蒙混过去。
    const targetIndex = modes.findIndex(mode => mode !== 'classic');
    expect(targetIndex).toBeGreaterThanOrEqual(0);
    for (let step = 0; step < targetIndex; step += 1) {
        await page.keyboard.press('ArrowDown');
    }
    expect(await activeMode()).toBe(modes[targetIndex]);

    await page.keyboard.press('Enter');
    await expect.poll(() => readStore(page, 'visualizerMode')).toBe(modes[targetIndex]);
});

test('typing -- documents a command\'s flags, for any command that declares them', async ({ page }) => {
    await openPlayerPage(page);
    await pressUntilPaletteOpens(page, 's');

    // The sleep timer, deliberately: it has always had flags and never had a way to discover them —
    // it only rejected an unknown one with an error. Nothing about it is segmentation-specific.
    // Click rather than Enter: Enter runs whatever sits at activeIndex, which is not necessarily
    // the row just asserted to exist.
    await paletteInput(page).fill('睡眠定时');
    const sleepRow = palette(page).getByRole('button').filter({ hasText: '睡眠定时' }).first();
    await expect(sleepRow).toBeVisible();
    await sleepRow.click();
    await paletteInput(page).fill('--');

    const hints = palette(page).getByTestId('command-palette-syntax-hints');
    await expect(hints).toBeVisible();
    await expect(hints.locator('[data-syntax-flag]')).toHaveCount(2);
    await expect(hints.getByText('--on', { exact: true })).toBeVisible();
    await expect(hints.getByText('开启睡眠定时器')).toBeVisible();
    // Aliases are listed too, so `--enable` is discoverable without guessing.
    await expect(hints.getByText('--enable', { exact: true })).toBeVisible();

    // Narrowing the draft narrows the list.
    await paletteInput(page).fill('--of');
    await expect(hints.locator('[data-syntax-flag]')).toHaveCount(1);

    // Enter completes the highlighted flag rather than running a half-typed command.
    await page.keyboard.press('Enter');
    await expect(paletteInput(page)).toHaveValue('--off');
    await expect(hints).toBeHidden();
});
