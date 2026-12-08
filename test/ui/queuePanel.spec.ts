import { expect, test, type Page } from '@playwright/test';
import { installBaseState, openApp } from './helpers/appFixtures';
import { primeLocalAudio } from './helpers/playback';

// test/ui/queuePanel.spec.ts
// 播放队列浮层（2026-11-21 从播放面板的页签里掏出来，`useQueuePanelStore` 管开合）。
//
// 它自己的契约：Ctrl+P 打开它（同一条命令不再开命令面板的队列 surface），从任何视图都能开；
// 打开时光标落在正在播放那一首上；空格/回车播光标那首，上下移光标，左右在队列里挪，
// Esc 与关闭按钮都能关掉。这些都在真浏览器里验，因为键盘规则挂在浮层的 keydown 上，
// 而打开/关闭又牵动全局热图的监听顺序。

const panel = (page: Page) => page.locator('.qp');
const rows = (page: Page) => panel(page).locator('[data-row-index]');
const palettePanel = (page: Page) => page.getByTestId('command-palette-panel');

type QueueSnapshot = {
    open: boolean;
    current: string | null;
    queue: (string | null)[];
};

const snapshot = (page: Page) => page.evaluate(async (): Promise<QueueSnapshot> => {
    const playbackModulePath = '/src/stores/usePlaybackStore.ts';
    const queueModulePath = '/src/stores/useQueuePanelStore.ts';
    const { usePlaybackStore } = await import(/* @vite-ignore */ playbackModulePath);
    const { useQueuePanelStore } = await import(/* @vite-ignore */ queueModulePath);
    const playback = usePlaybackStore.getState();
    return {
        open: useQueuePanelStore.getState().open,
        current: playback.currentSong?.localRef?.songId ?? null,
        queue: playback.playQueue.map((song: { localRef?: { songId?: string } }) => song.localRef?.songId ?? null),
    };
});

/** 三首本地歌进曲库、进播放队列，并给它们预热一个可播的音频句柄。 */
const seedQueue = async (page: Page): Promise<string[]> => {
    const songIds = await page.evaluate(async () => {
        const dbModulePath = '/src/services/db.ts';
        const playbackModulePath = '/src/stores/usePlaybackStore.ts';
        const { saveLocalSong } = await import(/* @vite-ignore */ dbModulePath);
        const { usePlaybackStore } = await import(/* @vite-ignore */ playbackModulePath);
        const queue = [];
        for (let index = 0; index < 4; index += 1) {
            const songId = 'qp-' + (index + 1);
            const title = 'Queue Song ' + (index + 1);
            await saveLocalSong({
                id: songId,
                fileName: title + '.mp3',
                filePath: '/fixture/' + songId + '.mp3',
                duration: 60_000,
                fileSize: 1024,
                mimeType: 'audio/mpeg',
                addedAt: Date.now(),
                title,
                titleOrigin: 'import',
                importedMetadata: {
                    title,
                    titleSource: 'filename',
                    artistNames: ['Fixture Artist'],
                    albumName: 'Fixture Album',
                },
            });
            queue.push({
                id: index + 1,
                name: title,
                artists: [{ id: 1, name: 'Fixture Artist' }],
                album: { id: 1, name: 'Fixture Album' },
                durationMs: 60_000,
                sourceRef: { kind: 'local' as const, mediaId: songId },
                localRef: { songId },
                isLocal: true,
            });
        }
        usePlaybackStore.setState({ currentSong: queue[0], playQueue: queue });
        return queue.map(song => song.localRef.songId);
    });
    await primeLocalAudio(page, songIds);
    return songIds;
};

const openWithKeyboard = async (page: Page) => {
    await expect.poll(async () => {
        await page.keyboard.press('Control+p');
        return panel(page).count();
    }, { intervals: [300, 600, 1200], timeout: 20_000 }).toBe(1);
    await expect(panel(page)).toBeVisible();
    // 面板打开时自己会 setTimeout 抢焦点；轮询里多按了几次 Ctrl+P 会让它开开关关，
    // 抢焦点那一下可能落在关着的状态上。这里确定性地把焦点交给浮层，键盘规则才走它自己的 keydown。
    await panel(page).focus();
};


test('Ctrl+P opens the queue panel, not the command palette', async ({ page }) => {
    await installBaseState(page);
    await openApp(page);

    const songIds = await seedQueue(page);

    await openWithKeyboard(page);

    // 同一条热键曾经是「命令面板的队列 surface」；现在是独立的浮层，面板不该同时出来。
    await expect(palettePanel(page)).toHaveCount(0);
    await expect(rows(page)).toHaveCount(songIds.length);

    // 打开时光标落在正在播放那一首上，而且那一行同时是 active。
    await expect(panel(page).locator('[data-row-index="0"]')).toHaveAttribute('data-active', 'true');
    await expect(panel(page).locator('[data-cursor="true"]')).toHaveCount(1);
    await expect(panel(page).locator('[data-row-index="0"]')).toHaveAttribute('data-cursor', 'true');
});

test('the arrow keys move the cursor, and space plays the song under it', async ({ page }) => {
    await installBaseState(page);
    await openApp(page);

    const songIds = await seedQueue(page);
    await openWithKeyboard(page);

    await page.keyboard.press('ArrowDown');
    await expect(panel(page).locator('[data-cursor="true"]')).toHaveCount(1);
    await expect(panel(page).locator('[data-row-index="1"]')).toHaveAttribute('data-cursor', 'true');

    await page.keyboard.press(' ');
    await expect.poll(async () => (await snapshot(page)).current).toBe(songIds[1]);
    // 播放不关门：换歌之后浮层还开着，光标也还在那一行。
    await expect(panel(page)).toBeVisible();
    await expect(panel(page).locator('[data-row-index="1"]')).toHaveAttribute('data-active', 'true');
});

test('the right arrow moves the song forward in the queue', async ({ page }) => {
    await installBaseState(page);
    await openApp(page);

    const songIds = await seedQueue(page);
    await openWithKeyboard(page);

    await expect.poll(async () => (await snapshot(page)).queue).toEqual(songIds);

    // 光标在正在播放那一行（0），右键把它挪到 1 号位：队列顺序真的变了，光标跟着这首歌走。
    await page.keyboard.press('ArrowRight');
    await expect.poll(async () => (await snapshot(page)).queue).toEqual([songIds[1], songIds[0], ...songIds.slice(2)]);
    await expect(panel(page).locator('[data-row-index="1"]')).toHaveAttribute('data-cursor', 'true');
});

test('Escape and the close button both close it', async ({ page }) => {
    await installBaseState(page);
    await openApp(page);

    await seedQueue(page);
    await openWithKeyboard(page);

    await page.keyboard.press('Escape');
    await expect(panel(page)).toHaveCount(0);
    await expect.poll(async () => (await snapshot(page)).open).toBe(false);

    await openWithKeyboard(page);
    await panel(page).getByRole('button', { name: /close/i }).click();
    await expect(panel(page)).toHaveCount(0);
});
