import type { Page } from '@playwright/test';
import { expect, test } from './fixtures';

// test/component/playlistPicker.spec.ts
// 「加入歌单」选择器：列表顺序与曲目数、搜索框什么时候出现、两种写入（选已有 / 新建）、
// 失败留在行内、Esc 先收输入再关框。挂 dev/probes/playlistPicker.probe.tsx。

const ROOT = '[data-probe-playlist-picker]';
const DIALOG = '[role="dialog"]';
const ROW = '[data-testid="playlist-picker-row"]';

const mountPicker = async (
    mount: (story: string, props?: Record<string, unknown>) => Promise<unknown>,
    page: Page,
    props: Record<string, unknown> = {},
) => {
    await mount('playlistPicker', props);
    await expect(page.locator(ROOT)).toBeVisible();
};

const BUILT_IN = '[data-testid="playlist-picker-builtin"]';
const USER = '[data-testid="playlist-picker-user"]';

// 用户歌单那一行有名字，内置货架那一行只有心（RatingHearts 是纯 SVG，没有文字）和曲目数。
const userRowNames = async (page: Page): Promise<string[]> => page.locator(`${USER} ${ROW}`).allInnerTexts()
    .then(names => names.map(name => name.split('\n')[0].trim()));

test('splits the built-in shelves from the user playlists, with counts, and no search box for three', async ({ mount, page }) => {
    // 三首待加入：Driving 只有其中两首、Focus 一首，所以它们都还能加，数字是各自曲库里还在的曲目数。
    await mountPicker(mount, page, { playlists: 'few', songs: 3 });

    // 内置货架单独一段排在最前（五颗心的收藏在最上面），用户建的歌单在后。
    await expect(page.locator(`${BUILT_IN} ${ROW}`)).toHaveCount(1);
    const liked = page.locator(`${BUILT_IN} ${ROW}[data-playlist-id="pl-liked"]`);
    await expect(liked).toHaveAttribute('data-playlist-hearts', '5');
    await expect(liked).toHaveAttribute('data-playlist-favorite', 'true');
    await expect(liked).toBeEnabled();
    await expect(page.locator(`${USER} ${ROW}`)).toHaveCount(2);
    expect(await userRowNames(page)).toEqual(['Driving', 'Focus']);
    // 曲目数现在是行尾一个纯数字，不再是「2 tracks」。
    await expect(page.locator(`${ROW}[data-playlist-id="pl-driving"]`).locator('span').last()).toHaveText('2');
    await expect(page.locator(`${ROW}[data-playlist-id="pl-focus"]`).locator('span').last()).toHaveText('1');
    await expect(page.locator('[data-testid="playlist-picker-search"]')).toHaveCount(0);
});

test('offers the search box at eight rows and filters on a part of the name', async ({ mount, page }) => {
    await mountPicker(mount, page, { playlists: 'many' });

    const search = page.locator('[data-testid="playlist-picker-search"]');
    await expect(search).toBeVisible();
    await expect(page.locator(ROW)).toHaveCount(12);

    await search.fill('List 0');
    await expect(page.locator(ROW)).toHaveCount(9);
    // 收藏货架没有名字（只有心），所以「List 0」的过滤结果里只剩 Playlist 01–09。
    expect(await userRowNames(page)).toEqual([
        'Playlist 01', 'Playlist 02', 'Playlist 03', 'Playlist 04', 'Playlist 05',
        'Playlist 06', 'Playlist 07', 'Playlist 08', 'Playlist 09',
    ]);

    await search.fill('');
    await expect(page.locator(ROW)).toHaveCount(12);
    // 清空后第一行还是那颗五心的收藏货架。
    await expect(page.locator(ROW).first()).toHaveAttribute('data-playlist-hearts', '5');
});

test('a chosen playlist takes the songs and the dialog stays open for the next one', async ({ mount, page }) => {
    await mountPicker(mount, page, { playlists: 'few', songs: 2 });

    await page.locator(`${ROW}[data-playlist-id="pl-focus"]`).click();

    await expect(page.locator(ROOT)).toHaveAttribute('data-probe-added', 'pl-focus');
    await expect(page.locator(DIALOG)).toBeVisible();
});

test('a playlist that already holds every song says so instead of offering to add them again', async ({ mount, page }) => {
    await mountPicker(mount, page, { playlists: 'few', songs: 2 });

    // songs=2 是 probe-song-1 与 probe-song-2 两首：Driving 两首都有，Focus 只有第一首。
    await expect(page.locator(`${ROW}[data-playlist-id="pl-driving"]`)).toBeDisabled();
    await expect(page.locator(`${ROW}[data-playlist-id="pl-driving"]`)).toHaveAttribute('title', /Already in this playlist/);
    await expect(page.locator(`${ROW}[data-playlist-id="pl-focus"]`)).toBeEnabled();
});

test('a new playlist is named in the same box and written with the songs', async ({ mount, page }) => {
    await mountPicker(mount, page, { playlists: 'few', songs: 1 });

    await page.locator('[data-testid="playlist-picker-create-open"]').click();
    const name = page.locator('[data-testid="playlist-picker-name"]');
    await expect(name).toBeFocused();
    await name.fill('Rainy Sunday');
    await name.press('Enter');

    await expect(page.locator(ROOT)).toHaveAttribute('data-probe-created', 'Rainy Sunday');
    // 新歌单写完，框还开着，只是把输入行收起来。
    await expect(page.locator(DIALOG)).toBeVisible();
    await expect(page.locator('[data-testid="playlist-picker-name"]')).toHaveCount(0);
});

test('a name already taken is refused in the line under the field', async ({ mount, page }) => {
    await mountPicker(mount, page, { playlists: 'few', songs: 1 });

    await page.locator('[data-testid="playlist-picker-create-open"]').click();
    await page.locator('[data-testid="playlist-picker-name"]').fill('focus');
    await page.locator('[data-testid="playlist-picker-name"]').press('Enter');

    await expect(page.locator('[data-testid="playlist-picker-error"]')).toHaveText(/already exists/);
    await expect(page.locator('[data-testid="playlist-picker-name"]')).toBeVisible();
    await expect(page.locator(ROOT)).toHaveAttribute('data-probe-created', '');
});

test('a failed write stays in the dialog, in the line where the choice was made', async ({ mount, page }) => {
    // 三首待加入，Focus 只收了一首，所以这一行是可点的。
    await mountPicker(mount, page, { playlists: 'few', songs: 3, fail: 'add' });

    await page.locator(`${ROW}[data-playlist-id="pl-focus"]`).click();

    await expect(page.locator('[data-testid="playlist-picker-error"]')).toHaveText(/Could not add/);
    await expect(page.locator(ROOT)).toHaveAttribute('data-probe-open', 'on');
    await expect(page.locator(ROOT)).toHaveAttribute('data-probe-added', '');
});

test('escape takes back the typed name first and closes the dialog second', async ({ mount, page }) => {
    await mountPicker(mount, page, { playlists: 'few', songs: 1 });

    await page.locator('[data-testid="playlist-picker-create-open"]').click();
    await page.locator('[data-testid="playlist-picker-name"]').fill('Half typed');
    await page.keyboard.press('Escape');

    // 第一下只收掉输入行，框还开着。
    await expect(page.locator('[data-testid="playlist-picker-name"]')).toHaveCount(0);
    await expect(page.locator(ROOT)).toHaveAttribute('data-probe-open', 'on');

    await page.keyboard.press('Escape');
    await expect(page.locator(ROOT)).toHaveAttribute('data-probe-open', 'off');
    await expect(page.locator(DIALOG)).toHaveCount(0);
});

test('the title says how many songs the picker is about', async ({ mount, page }) => {
    await mountPicker(mount, page, { playlists: 'few', songs: 3 });
    await expect(page.locator(DIALOG)).toContainText('3 tracks');
});

test('the host publishes the availability the star reads, then writes what was chosen', async ({ mount, page }) => {
    // host=on 挂真的 AddToPlaylistHost，并把一首歌种进播放 store：星标由它发布的 availability 决定是否出现。
    await mountPicker(mount, page, { playlists: 'many', songs: 1, host: 'on', open: 'off' });

    const star = page.locator('[data-probe-action="star"]');
    await expect(page.locator(ROOT)).toHaveAttribute('data-probe-applicable', 'on');
    await expect(page.locator(ROOT)).toHaveAttribute('data-probe-can-add', 'on');
    await expect(star).toBeVisible();

    await star.click();
    await expect(page.locator(DIALOG)).toBeVisible();
    // Playlist 02 是空的，所以这一下是「加入」而不是「移出」。
    await page.locator(`${ROW}[data-playlist-id="pl-02"]`).click();

    await expect(page.locator(ROOT)).toHaveAttribute('data-probe-writes', 'pl-02:1');
    await expect(page.locator(DIALOG)).toBeVisible();
});

test('a heart shelf sets the rating instead of filing the song into a playlist', async ({ mount, page }) => {
    // 心形货架不是「歌单」：点它改的是评级，所以不能写进 onAddSongsToPlaylist。
    await mountPicker(mount, page, { playlists: 'few', songs: 1 });

    await page.locator(`${ROW}[data-playlist-id="pl-liked"]`).click();

    await expect(page.locator(ROOT)).toHaveAttribute('data-probe-writes', '');
    await expect(page.locator(ROOT)).toHaveAttribute('data-probe-added', '');
    await expect(page.locator(DIALOG)).toBeVisible();
});
