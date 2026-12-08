import { expect, test, type Page } from '@playwright/test';
import { installBaseState, type localImportFixture, openApp, importLocalFolder } from './helpers/appFixtures';
import { primeLocalAudio } from './helpers/playback';
import { openWallTile, waitForWall } from './helpers/wall';

// test/ui/historyBoard.spec.ts
// 历史看板是「按窗口重算的榜单」：门卡上的数字、门卡开出来的虚拟专辑，读的都是窗口内的
// 播放事件（services/history/historyBoard.ts），不是曲库上那两列终身计数。这一层的错法
// 在组件测试里看不出来 —— 门卡只要有数据就会画，画的是哪一套口径只有把应用走一遍才知道。
//
// 这里的历史是真的听出来的：界面里播放、播放器自己的 recorder 数到 5 秒以上、换歌时落库，
// 然后重开页面读回来。**不要**往 IndexedDB 里直接塞 play_events —— 那是产品内部形状。

test.use({ screenshot: 'only-on-failure' });

const TRACKS = [
    'Test Artist - Midnight Train.mp3',
    'Test Artist - Low Tide Signal.mp3',
    'Test Artist - Glass Harbour.mp3',
];

const historyFixture: typeof localImportFixture = {
    rootName: 'History Library',
    entries: TRACKS.map((name, index) => ({
        kind: 'file',
        name,
        type: 'audio/mpeg',
        content: `fake-audio-${index}`,
        lastModified: 1710000000000 + index,
    })),
};

// 「一次收听」的阈值在 playTracker 里是 5 秒；这里每次给 8 秒，留出余量。
const HEARD_SECONDS = 8;

const view = (page: Page) => page.evaluate(async () => {
    const storeModulePath = '/src/stores/useAppViewStore.ts';
    const { useAppViewStore } = await import(/* @vite-ignore */ storeModulePath);
    return useAppViewStore.getState().view as string;
});

const collectionName = (page: Page) => page.evaluate(async () => {
    const storeModulePath = '/src/stores/useCollectionNavigationStore.ts';
    const { useCollectionNavigationStore } = await import(/* @vite-ignore */ storeModulePath);
    const stack = useCollectionNavigationStore.getState().snapshot?.stack ?? [];
    return String(stack[stack.length - 1]?.name ?? '');
});

const playingSongName = (page: Page) => page.evaluate(async () => {
    const storeModulePath = '/src/stores/usePlaybackStore.ts';
    const { usePlaybackStore } = await import(/* @vite-ignore */ storeModulePath);
    return String(usePlaybackStore.getState().currentSong?.name ?? '');
});

// 夹具里的文件没有真的能解码的音频，元素自己不会播、位置也不会走。这里只把元素的两件事
// 换成本测试控制的：`play()` 解析、`paused`/`currentTime` 由我们给。除此之外全是真的 ——
// recorder 仍然挂在元素的 timeupdate 上，落库仍然是 playTracker 的事务。
const muteMediaElement = (page: Page) => page.addInitScript(() => {
    type Patched = HTMLMediaElement & { sounding?: boolean; heardTime?: number };
    Object.defineProperty(HTMLMediaElement.prototype, 'paused', {
        configurable: true,
        get(this: Patched) { return !this.sounding; },
    });
    Object.defineProperty(HTMLMediaElement.prototype, 'currentTime', {
        configurable: true,
        get(this: Patched) { return this.heardTime ?? 0; },
        set(this: Patched, value: number) { this.heardTime = value; },
    });
    // 桩文件解不出来，浏览器会给媒体元素抛 MEDIA_ERR_SRC_NOT_SUPPORTED；播放核把它当成
    // 「文件坏了」，直接 `queueRef.current.next()` 跳到下一首——于是点一首歌，听到的却是别人。
    // 在 document 的捕获阶段把媒体元素的 error 吃掉；收尾的 ended 仍然是我们自己派发的。
    document.addEventListener('error', event => {
        if (event.target instanceof HTMLMediaElement) event.stopImmediatePropagation();
    }, true);
    HTMLMediaElement.prototype.play = function play(this: Patched) {
        this.sounding = true;
        this.dispatchEvent(new Event('play'));
        return Promise.resolve();
    };
    HTMLMediaElement.prototype.pause = function pause(this: Patched) {
        this.sounding = false;
        this.dispatchEvent(new Event('pause'));
    };
});

// 推进「听到的位置」：一步 0.5 秒，都在 recorder 的 2 秒跳变阈值以内，所以每一步都算听。
const hear = (page: Page, seconds: number) => page.evaluate((heard: number) => {
    type Patched = HTMLMediaElement & { sounding?: boolean; heardTime?: number };
    const decks = [...document.querySelectorAll('audio[data-playback-deck]')] as Patched[];
    const deck = decks.find(element => Boolean(element.src)) ?? decks[0];
    if (!deck) throw new Error('the player deck is not there');
    deck.sounding = true;
    for (let step = 0; step < heard * 2; step += 1) {
        deck.heardTime = (deck.heardTime ?? 0) + 0.5;
        deck.dispatchEvent(new Event('timeupdate'));
    }
}, seconds);

// 一首放完：应用自己的 onEnded 收尾这条收听、并把队列推到下一首。
const endSong = (page: Page) => page.evaluate(() => {
    type Patched = HTMLMediaElement & { sounding?: boolean };
    const decks = [...document.querySelectorAll('audio[data-playback-deck]')] as Patched[];
    const deck = decks.find(element => Boolean(element.src)) ?? decks[0];
    if (!deck) throw new Error('the player deck is not there');
    deck.sounding = false;
    deck.dispatchEvent(new Event('ended'));
});

const importHistoryLibrary = async (page: Page) => {
    await installBaseState(page, { localImportFixture: historyFixture });
    // 播放入口设成「停留在这里」：点一首歌就在墙上开始放，不跳播放页。下面的收听走三遍
    // 「点曲目 → Play now」，这样每一步都还停在合集页上，不用在播放页和墙之间来回找路。
    await page.addInitScript(() => {
        localStorage.setItem('playback_entry_view', 'stay');
        localStorage.setItem('playback_entry_view_chosen', 'true');
    });
    await muteMediaElement(page);
    await openApp(page);
    await importLocalFolder(page);
    await expect(page.getByText('All Songs').first()).toBeVisible();
    // 让三首都能被读出来：导入后内存里的 file handle 只在本页有效，产品读不到它会把一次
    // 开始判成「放不出来」并跳过这首歌。用同一份夹具铸出地址，后面的播放才走得完整。
    const songIds = await page.evaluate(async () => {
        const dbPath = '/src/services/db.ts';
        const { getLocalSongs } = await import(/* @vite-ignore */ dbPath);
        const songs = await getLocalSongs();
        return songs.map((song: { id: string }) => song.id);
    });
    expect(songIds).toHaveLength(TRACKS.length);
    await primeLocalAudio(page, songIds);
};

// 逐首点墙上的曲目播放，三首各放一次。
//
// 不用「播放全部」：play-scope 从墙的起播槽（当前聚焦的那张卡）开始播、队列走到末尾就停——
// 探针实测三首只放了两首。改成一支一支点：曲目磁贴先展开成海报（[data-bravais-expanded]），
// 海报上的「Play now」才是开始播的那个动作；「停留在这里」模式下点完还留在合集页上。
const listenThroughTheFolder = async (page: Page) => {
    await openWallTile(page, 'folder', historyFixture.rootName, { anywhere: true });
    await expect(page.locator('.bravais-tile[data-bravais-kind="track"]').first()).toBeAttached();
    for (const file of TRACKS) {
        const title = file.replace(/^Test Artist - /, '').replace(/\.mp3$/, '');
        await openWallTile(page, 'track', title, { anywhere: true });
        // 墙会同时挂着几张展开的海报（上一首那张还没收），所以按标题挑出这一次点的那张；
        // 只按 [data-bravais-expanded] 取第一张会点到上一首，播放就一直停在旧的那首上。
        const posterWithPlay = (text: string) => page.evaluate((wanted) => {
            const posters = Array.from(document.querySelectorAll<HTMLElement>('[data-bravais-expanded]'));
            return posters.filter(poster => (poster.textContent ?? '').includes(wanted)
                && poster.querySelector('[data-bravais-action="play"]')).length;
        }, text);
        await expect.poll(() => posterWithPlay(title), { timeout: 15_000 }).toBeGreaterThanOrEqual(1);
        // 海报挂在 3D 平面里，Playwright 的「稳定/可点」等不到；和墙上的磁贴一样在 DOM 里派 click。
        const clicked = await page.evaluate((wanted) => {
            const posters = Array.from(document.querySelectorAll<HTMLElement>('[data-bravais-expanded]'));
            const poster = posters.find(element => (element.textContent ?? '').includes(wanted));
            const button = poster?.querySelector<HTMLElement>('[data-bravais-action="play"]');
            button?.click();
            return Boolean(button);
        }, title);
        expect(clicked).toBe(true);
        await expect.poll(() => playingSongName(page), { timeout: 20_000 }).toContain(title);
        await hear(page, HEARD_SECONDS);
        await endSong(page);
        // 收尾是异步的：等这一首真的离场，再点下一首，否则两次开始会挤在一起。
        await expect.poll(() => playingSongName(page), { timeout: 15_000 }).not.toContain(title);
    }
};

// 等到三首的收听都落进库里（recorder 的收尾是异步的）：直接问产品自己的看板装载器。
const waitForThreePlays = async (page: Page) => {
    await expect.poll(async () => page.evaluate(async () => {
        const loaderPath = '/src/services/history/historyBoardLoader.ts';
        const { loadHistoryBoard } = await import(/* @vite-ignore */ loaderPath);
        const snapshot = await loadHistoryBoard({ days: 90 });
        return snapshot.plays;
    }), { timeout: 20_000 }).toBeGreaterThanOrEqual(TRACKS.length);
};

// 收尾后重开页面：首页的曲库、看板快照都重新读一次库，和真实用户第二天打开时一样。
const reopenAtHome = async (page: Page) => {
    await page.evaluate(() => localStorage.setItem('last_app_view', 'home'));
    await page.reload();
    await waitForWall(page);
    await expect.poll(() => view(page)).toBe('home');
};

const openHistorySection = async (page: Page) => {
    // 历史是第五个首页区。墙上没有能点的入口：分区页签只在 spine 形态的缝里画，而
    // middleBar.css 的 `.bravais-seam-home.has-spine .bravais-seam-home-middle` 把中段整个藏了
    // （display:none），页签拿到手也点不动；中栏导航的 NAV_KEYS 只有 folders/artists/albums/playlists，
    // 那颗「看板」打开的是播放面板里的历史页签，不是墙。走产品自己的首页表面句柄：
    // 面板列表视图点分区调的就是这里的 setSection，等价于在面板里选「历史」。
    // 首页把它注册进 store 的时机是首页挂载后的 effect；刚 reload 完可能还没轮到。
    const switchToHistory = () => page.evaluate(async () => {
        const storePath = '/src/library/core/home/useLibraryHomeSurfaceStore.ts';
        const { useLibraryHomeSurfaceStore } = await import(/* @vite-ignore */ storePath);
        const list = useLibraryHomeSurfaceStore.getState().list;
        if (!list) return false;
        list.setSection('history');
        return true;
    });
    await expect.poll(switchToHistory, { timeout: 20_000 }).toBe(true);
    await expect(page.locator('.bravais-tile[data-library-card="card:album:history-top10"]').first()).toBeAttached({ timeout: 30_000 });
};

// 墙把同一张卡重复铺很多份（世界坐标平面上的平铺），按卡片 id 找比按文字找稳：
// 门卡的 id 就是 HISTORY_*_ID，渲染到磁贴上变成 data-library-card="card:<type>:<id>"。
const historyCard = (page: Page, id: string) => page.locator(
    `.bravais-tile[data-library-card="card:album:${id}"], .bravais-tile[data-library-card="card:folder:${id}"]`,
);

const listenAndReopen = async (page: Page) => {
    await importHistoryLibrary(page);
    await listenThroughTheFolder(page);
    await waitForThreePlays(page);
    await reopenAtHome(page);
};

test('a short history shows the TOP 10 door and nothing the window cannot fill', async ({ page }) => {
    await listenAndReopen(page);
    await openHistorySection(page);

    // 三首：TOP 10 有（上限 10 但只有 3 首），TOP 20 / TOP 30 是「去更长的榜」的入口，
    // 窗口里凑不够就不该出现（buildHistoryDoors 里第一档只要有歌就出，后面几档要满档）。
    const top10 = historyCard(page, 'history-top10').first();
    await expect(top10).toContainText('Most played songs · TOP 10');
    await expect(top10).toContainText('3 songs');
    await expect(historyCard(page, 'history-top20')).toHaveCount(0);
    await expect(historyCard(page, 'history-top30')).toHaveCount(0);
    // 夹具是一个平铺文件夹，导入后整批算一张专辑（Fixture Album），所以除了榜还有一张
    // 专辑实体卡；但「某一天」要求当天播满五首，这里只有三首，不该出现。
    await expect(page.locator('.bravais-tile[data-library-card*=":history-album-"]').first()).toContainText('Fixture Album');
    await expect(page.locator('.bravais-tile[data-library-card*=":history-day-"]')).toHaveCount(0);
});

test('the TOP 10 door opens the ranking as a virtual album, and going back returns to the wall', async ({ page }) => {
    await listenAndReopen(page);
    await openHistorySection(page);

    await openWallTile(page, 'album', 'Most played songs · TOP 10');
    // 门卡开成的虚拟专辑沿用门卡自己的名字（i18n 的 doorTop = "Most played songs · TOP 10"）。
    await expect.poll(() => collectionName(page)).toBe('Most played songs · TOP 10');
    // 虚拟专辑的标题在缝上；页面里是那三首。
    await expect(page.locator('[data-bravais-seam-title]').last()).toContainText('Most played songs · TOP 10');
    // 墙把每一张卡重复铺很多份，所以数「不同的卡」而不是数磁贴；合集页的磁贴没有
    // data-library-card（那是首页目录给的），按磁贴上写出来的歌名认。
    const trackTitles = () => page.evaluate(() => [...new Set(
        [...document.querySelectorAll<HTMLElement>('.bravais-tile[data-bravais-kind="track"]')]
            .map(element => (element.textContent ?? '').replace(/\s+/g, ' ').trim()),
    )]);
    await expect.poll(async () => (await trackTitles()).length).toBe(TRACKS.length);
    for (const file of TRACKS) {
        const title = file.replace(/^Test Artist - /, '').replace(/\.mp3$/, '');
        expect(await trackTitles()).toContain(`${title}Test Artist`);
    }

    // 退回墙：Escape 只在墙的键盘焦点在时吃键（`.lattice-field` 的 onKeyDown），这条路径里
    // 焦点在 body（开着门卡点进来的），所以按浏览器后退回 —— 和其它「回墙」用例同一条路。
    await page.goBack();
    await expect.poll(() => collectionName(page)).toBe('');
    await expect.poll(() => view(page)).toBe('home');
});

test('the statistics window narrows to a week and today\'s listening still counts', async ({ page }) => {
    await listenAndReopen(page);
    // 窗口默认 90 天，三首今天听的都在里面。
    expect(await page.evaluate(() => localStorage.getItem('history_window_days'))).toBeNull();
    await page.evaluate(async () => {
        const storeModulePath = '/src/stores/useSettingsModalStore.ts';
        const { useSettingsModalStore } = await import(/* @vite-ignore */ storeModulePath);
        useSettingsModalStore.getState().openSettings('options', 'home', null, 'historyWindowDays');
    });
    const windowRow = page.locator('[data-settings-row="historyWindowDays"]');
    await expect(windowRow).toBeVisible();
    await windowRow.getByRole('button', { name: 'last 7 days', exact: true }).click();
    expect(await page.evaluate(() => localStorage.getItem('history_window_days'))).toBe('7');
    await page.keyboard.press('Escape');
    await expect(page.locator('[role="dialog"]')).toHaveCount(0);

    await openHistorySection(page);
    // 今天的收听落在任何窗口里，所以七天窗口下门卡还是这三首；数字变了就说明窗口读错了库。
    await expect(historyCard(page, 'history-top10').first()).toContainText('3 songs');
});
