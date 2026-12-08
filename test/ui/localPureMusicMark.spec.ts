import { expect, test, type Page } from '@playwright/test';
import { installBaseState, openApp } from './helpers/appFixtures';

// test/ui/localPureMusicMark.spec.ts
// 本地歌曲的「标记为纯音乐」在真实界面里的入口与后果。
// 2026-11 本地化后只剩一条入口：命令面板的 playback-toggle-pure-music（网格聚焦卡上的铅笔、
// 播放页的「Match Online」在线匹配窗口都已随 grid / 在线歌词一起删掉，相关断言一并删除）。
// 标记本身仍要落进 IndexedDB 的歌曲记录（重载后仍在），这是播放时跳过自动匹配、歌词来源读作「纯音乐」的依据；
// 歌词来源的判定链路由 test/unit/lyrics/localSongLyrics.test.ts 覆盖。
// 界面语言是 en。

test.use({ screenshot: 'only-on-failure' });

const MARKED_TOAST = 'Marked as instrumental; lyrics will no longer be matched automatically';
const UNMARKED_TOAST = 'Instrumental mark removed; lyrics will be matched automatically next time it plays';
const SONG_ID = 'pure-music-fixture';

type AppModuleWindow = Window & { __appModule: (path: string) => Promise<Record<string, any>> };

/** 播一首本地歌（带本地 .lrc）：播放页是唯一还有面板 / 命令台入口的地方。 */
const boot = async (page: Page) => {
    await installBaseState(page);
    // 排在 installBaseState 之后：它的种子脚本会先 localStorage.clear()。
    await page.addInitScript(() => {
        // 播放页：播放台的面板挂在这里（open_player_on_launch 与面板 spec 用的是同一个开关）。
        localStorage.setItem('open_player_on_launch', 'true');
        localStorage.setItem('visualizer_mode', 'classic');
        localStorage.setItem('static_mode', 'true');
        (window as unknown as AppModuleWindow).__appModule = (path: string) => import(/* @vite-ignore */ path);
    });
    await openApp(page);
    await expect.poll(async () => page.evaluate(async () => {
        try {
            const { saveLocalSong } = await (window as unknown as AppModuleWindow).__appModule('/src/services/db.ts');
            const { usePlaybackStore } = await (window as unknown as AppModuleWindow).__appModule('/src/stores/usePlaybackStore.ts');
            const song = {
                id: 'pure-music-fixture',
                fileName: 'Test Artist - Midnight Train.mp3',
                filePath: '/fixture/midnight-train.mp3',
                duration: 126_000,
                fileSize: 1024,
                mimeType: 'audio/mpeg',
                addedAt: Date.now(),
                title: 'Midnight Train',
                titleOrigin: 'import',
                hasLocalLyrics: true,
                localLyricsContent: '[00:00.00]Midnight Train\n[00:12.00]Leaves the station',
                importedMetadata: {
                    title: 'Midnight Train',
                    titleSource: 'filename',
                    artistNames: ['Test Artist'],
                    albumName: 'Fixture Album',
                },
            };
            await saveLocalSong(song);
            const result = {
                id: 7001,
                name: 'Midnight Train',
                artists: [{ id: 1, name: 'Test Artist' }],
                album: { id: 1, name: 'Fixture Album' },
                durationMs: 126_000,
                sourceRef: { kind: 'local' as const, mediaId: 'pure-music-fixture' },
                localRef: { songId: 'pure-music-fixture' },
                isLocal: true,
            };
            usePlaybackStore.setState({ currentSong: result, playQueue: [result] });
            return true;
        } catch {
            return false;
        }
    })).toBe(true);
    // 面板手柄（齿轮删掉后剩下的滑轨）在播放页一出现，就说明首屏装完了。
};

const storedMark = (page: Page) => page.evaluate(async (songId) => {
    const { getLocalSong } = await (window as unknown as AppModuleWindow).__appModule('/src/services/db.ts');
    const song = await getLocalSong(songId);
    return song ? Boolean(song.markedPureMusic) : null;
}, SONG_ID);

const palette = (page: Page) => page.getByTestId('command-palette-panel');

const openPaletteCommand = async (page: Page) => {
    await expect.poll(async () => {
        await page.keyboard.press('ControlOrMeta+k');
        return palette(page).count();
    }).toBeGreaterThan(0);
    await palette(page).getByRole('combobox').fill('instrumental');
    const row = palette(page).getByText('Mark or unmark as instrumental', { exact: true }).first();
    await expect(row).toBeVisible();
    await row.click();
    await expect(palette(page)).toHaveCount(0);
};

test('the command palette marks the playing local song as instrumental, and unmarks it again', async ({ page }) => {
    await boot(page);
    await expect.poll(() => storedMark(page)).toBe(false);

    await openPaletteCommand(page);
    await expect(page.getByText(MARKED_TOAST)).toBeVisible();
    await expect.poll(() => storedMark(page)).toBe(true);

    await openPaletteCommand(page);
    await expect(page.getByText(UNMARKED_TOAST)).toBeVisible();
    await expect.poll(() => storedMark(page)).toBe(false);
});

test('the instrumental mark survives a reload', async ({ page }) => {
    await boot(page);
    await openPaletteCommand(page);
    await expect.poll(() => storedMark(page)).toBe(true);

    await page.reload();
    await expect.poll(() => storedMark(page)).toBe(true);
});
