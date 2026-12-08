import { expect, test, type Page } from '@playwright/test';
import { APP_VERSION, GUIDE_VERSION_STORAGE_KEY, waitForAppMounted } from '../helpers/appState';

// test/ui/capsuleQuickActionsTouch.spec.ts
// 手机上胶囊上方那排命令：手指没有悬停，播放页上点开胶囊、或者一暂停就直接浮出，4 秒没碰连胶囊一起收起，
// 点别处立刻收；手指点开的这排没有音量（手机有实体音量键），按钮放大到 44px。桌面上开发时看不出来，钉在这里。

test.use({ hasTouch: true, isMobile: true, viewport: { width: 390, height: 844 }, screenshot: 'only-on-failure' });

const SONGS = [
    { id: 'capsule-1', name: 'Current', artist: 'Alpha', album: 'Album' },
    { id: 'capsule-2', name: 'Next', artist: 'Alpha', album: 'Album' },
];

const openPlayerWithSong = async (page: Page) => {
    // 假时钟照常走，只在要看 4 秒那一下时快进，不按真实时间等。
    await page.clock.install();
    await page.addInitScript(([version, guideKey]) => {
        localStorage.clear();
        localStorage.setItem('library_suite_prompt_seen', 'true');
        localStorage.setItem('folia_app_language', 'zh-CN');
        localStorage.setItem('open_player_on_launch', 'true');
        localStorage.setItem('visualizer_mode', 'classic');
        localStorage.setItem('static_mode', 'true');
        localStorage.setItem(guideKey, version);
    }, [APP_VERSION, GUIDE_VERSION_STORAGE_KEY] as const);
    await page.route('**/__mock_netease__/**', route => route.fulfill({ status: 200, contentType: 'application/json', body: '{}' }));
    await page.goto('/');
    await waitForAppMounted(page);
    // 只有本地来源：缓存里的歌必须能在曲库里查到，否则会话恢复会把它们整条丢掉（见 wallHandoff 的同一条规则）。
    await expect.poll(async () => page.evaluate(async (songs) => {
        try {
            const dbModulePath = '/src/services/db.ts';
            const { saveLocalSong, saveToCache } = await import(dbModulePath);
            for (const song of songs) {
                await saveLocalSong({
                    id: song.id,
                    fileName: `${song.name}.mp3`,
                    filePath: `/fixture/${song.id}.mp3`,
                    duration: 180_000,
                    fileSize: 1024,
                    mimeType: 'audio/mpeg',
                    addedAt: Date.now(),
                    title: song.name,
                    titleOrigin: 'import',
                    importedMetadata: {
                        title: song.name,
                        titleSource: 'filename',
                        artistNames: [song.artist],
                        albumName: song.album,
                    },
                });
            }
            await saveToCache('last_song', songs[0].queueItem);
            await saveToCache('last_queue', songs.map(song => song.queueItem));
            return true;
        } catch {
            return false;
        }
    }, SONGS.map((song, index) => ({
        ...song,
        queueItem: {
            id: index + 1,
            name: song.name,
            artists: [{ id: 10, name: song.artist }],
            album: { id: 20, name: song.album },
            durationMs: 180_000,
            sourceRef: { kind: 'local', mediaId: song.id },
            localRef: { songId: song.id },
            isLocal: true,
        },
    })))).toBe(true);
    await page.reload();
    await waitForAppMounted(page);
    await expect(page.locator('[data-ponder="player-bar"]')).toBeVisible();
};

/** 直接写播放状态：这里要的只是「从播放到暂停」那一下，不需要真的出声。 */
const setPlayerState = (page: Page, state: 'PLAYING' | 'PAUSED') => page.evaluate(async ([storePath, next]) => {
    const { usePlaybackStore } = await import(storePath) as {
        usePlaybackStore: { getState: () => { setPlayerState: (value: string) => void } };
    };
    usePlaybackStore.getState().setPlayerState(next);
}, ['/src/stores/usePlaybackStore.ts', state] as const);

const quickActions = (page: Page) => page.getByTestId('capsule-slot-bar');

const readPlayerState = (page: Page) => page.evaluate(async (storePath) => {
    const { usePlaybackStore } = await import(storePath) as { usePlaybackStore: { getState: () => { playerState: string } } };
    return usePlaybackStore.getState().playerState;
}, '/src/stores/usePlaybackStore.ts');

test('a tap on the capsule floats the row up without volume, and it folds away after 4 seconds or a tap elsewhere', async ({ page }) => {
    await openPlayerWithSong(page);
    await setPlayerState(page, 'PLAYING');
    const capsule = page.locator('[data-ponder="player-bar"]');
    await expect(quickActions(page)).toHaveCount(0);

    // 点在收起的胶囊正中偏下、进度条外的内边距上：这里浏览器会补发 click（点在进度条上不发），
    // 胶囊撑开后这个位置是播放键。Chromium 的 click 还落在原来的节点上，别的浏览器可能按新布局落，
    // 所以这一下只点出那排、不能动播放状态。
    const collapsedBox = (await capsule.boundingBox())!;
    await page.touchscreen.tap(collapsedBox.x + collapsedBox.width / 2, collapsedBox.y + collapsedBox.height - 4);
    await expect(quickActions(page)).toBeVisible();
    await expect(page.getByTestId('command-palette-panel')).toHaveCount(0);
    expect(await readPlayerState(page)).toBe('PLAYING');
    await expect(quickActions(page).locator('[data-capsule-action="playback-volume"]')).toHaveCount(0);
    // 这一排现在只有用户的槽位，那颗固定的命令面板键已经去掉
    await expect(quickActions(page).locator('[data-capsule-action="open-command-palette"]')).toHaveCount(0);
    const box = await quickActions(page).locator('[data-ponder-slot]').first().boundingBox();
    expect(box?.width).toBe(44);

    // 还在 4 秒里：浮着；过了 4 秒：连同胶囊一起收起。
    await page.clock.fastForward(2_500);
    await expect(quickActions(page)).toBeVisible();
    await page.clock.fastForward(2_000);
    await expect(quickActions(page)).toHaveCount(0);

    await capsule.tap();
    await expect(quickActions(page)).toBeVisible();
    await page.touchscreen.tap(195, 200);
    await expect(quickActions(page)).toHaveCount(0);
});

test('with the row up, tapping the capsule folds the row away and the backtick opens the command palette', async ({ page }) => {
    await openPlayerWithSong(page);
    await setPlayerState(page, 'PLAYING');
    const capsule = page.locator('[data-ponder="player-bar"]');

    await capsule.tap();
    await expect(quickActions(page)).toBeVisible();

    // 再点胶囊本身（标题那一行的空处）收回这排，不会顺手打开命令面板。
    const capsuleBox = await capsule.boundingBox();
    await page.touchscreen.tap(capsuleBox!.x + 16, capsuleBox!.y + 16);
    await expect(quickActions(page)).toHaveCount(0);
    await expect(page.getByTestId('command-palette-panel')).toHaveCount(0);

    // 那一排不再有固定的命令面板键；面板的第二个全局入口是裸反引号
    await page.keyboard.press('Backquote');
    await expect(page.getByTestId('command-palette-panel')).toBeVisible();
});

test('pausing floats the row up on its own and it folds away 4 seconds later', async ({ page }) => {
    await openPlayerWithSong(page);
    await setPlayerState(page, 'PLAYING');
    await expect(quickActions(page)).toHaveCount(0);

    await setPlayerState(page, 'PAUSED');
    await expect(quickActions(page)).toBeVisible();
    await page.clock.fastForward(4_500);
    await expect(quickActions(page)).toHaveCount(0);
});
