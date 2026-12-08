import { expect, test } from '@playwright/test';
import { APP_VERSION, GUIDE_VERSION_STORAGE_KEY, waitForAppMounted } from '../helpers/appState';

// test/ui/interactionSettingsSection.spec.ts
// 确认这一分区在侧栏里、在「控制」这一组下、点得进去，三项设置都真的渲染出来，
// 以及按键录制的四条规则：记下按键、拒绝并说明原因、不让这一次按键漏进 app、可以清除。

// 按键框：「自定义快捷键」那一行里的按钮，名字是这一行的标题加上它显示的键；
// 它的文字就是 Alt、加号和录到的键（或「未设置」「按下一个键…」）。
const keyField = (page: import('@playwright/test').Page) => (
    page.locator('[data-settings-row="customShortcut"]').getByRole('button', { name: /^Custom shortcut/ })
);

const storedShortcut = (page: import('@playwright/test').Page) => page.evaluate(async () => {
    const storeModulePath = '/src/stores/useInteractionSettingsStore.ts';
    const { useInteractionSettingsStore } = await import(storeModulePath);
    return useInteractionSettingsStore.getState().customShortcutLetter;
});

const openInteractionSettings = async (page: import('@playwright/test').Page) => {
    await page.addInitScript(([version, guideKey]) => {
        localStorage.clear();
        localStorage.setItem('library_suite_prompt_seen', 'true');
        localStorage.setItem('folia_app_language', 'en');
        localStorage.setItem('static_mode', 'true');
        localStorage.setItem(guideKey, version);
    }, [APP_VERSION, GUIDE_VERSION_STORAGE_KEY]);
    await page.route('**/__mock_netease__/**', async (route) => {
        await route.fulfill({ status: 200, contentType: 'application/json', body: '{}' });
    });
    await page.goto('/');
    await waitForAppMounted(page);
    // 2026-11-26：快捷键又从 App 页分出来，成了「快捷键」页（ShortcutsPage，section id 'shortcuts'，
    // 在设置的 app 组里），所以直接按锚点打开这一页并落到「自定义快捷键」那一行。
    await page.evaluate(async () => {
        const storeModulePath = '/src/stores/useSettingsModalStore.ts';
        const { useSettingsModalStore } = await import(storeModulePath);
        useSettingsModalStore.getState().openSettings('options', 'shortcuts', null, 'customShortcut');
    });

    await expect(page.locator('[data-settings-row="customShortcut"]')).toBeInViewport();
};

test('lists the shortcut rows on the Shortcuts page', async ({ page }) => {
    await openInteractionSettings(page);

    // 「滑到筛选还是命令面板」那一行只在 grid 库里出现（InteractionPage.tsx:28 available: isGridLibraryActive），
    // grid 删掉后它不再渲染；「按 S 是否开命令面板」这一行还在。
    await expect(page.locator('[data-settings-row="gridSlideTarget"]')).toHaveCount(0);
    await expect(page.getByRole('switch', { name: 'Open the command palette with S on a grid' })).toBeVisible();
    await expect(keyField(page)).toBeVisible();
    await expect(page.locator('[data-settings-row="customShortcut"]').getByRole('combobox', { name: /Runs/ })).toBeVisible();
});

test('records the shortcut key by capturing the next press', async ({ page }) => {
    await openInteractionSettings(page);
    // Alt 是画出来的、不可编辑的那一半；只有右边这个位子是录的。
    await expect(keyField(page)).toHaveText('Alt+Not set');

    await keyField(page).click();
    await expect(keyField(page)).toHaveText('Alt+Press a key…');
    await page.keyboard.press('j');

    await expect(keyField(page)).toHaveText('Alt+J');
    expect(await storedShortcut(page)).toBe('j');
});

test('refuses a key it cannot bind, and says why', async ({ page }) => {
    await openInteractionSettings(page);
    await keyField(page).click();
    await page.keyboard.press('1');

    await expect(page.getByText('Letters A–Z only')).toBeVisible();
    // 还在等：拒绝一个键不该把录制模式也一起关掉。
    await expect(keyField(page)).toHaveText('Alt+Press a key…');

    await page.keyboard.press('k');
    await expect(keyField(page)).toHaveText('Alt+K');
});

test('does not let the captured key reach the app', async ({ page }) => {
    await openInteractionSettings(page);
    await keyField(page).click();

    // S 是播放页打开命令面板的键。录制期间它必须只被记下来，而不是同时把面板拉开。
    await page.keyboard.press('s');

    await expect(keyField(page)).toHaveText('Alt+S');
    await expect(page.getByTestId('command-palette-panel')).toHaveCount(0);
});

test('clears the binding', async ({ page }) => {
    await openInteractionSettings(page);
    await keyField(page).click();
    await page.keyboard.press('j');
    await expect(keyField(page)).toHaveText('Alt+J');

    await page.getByRole('button', { name: 'Clear' }).click();

    await expect(keyField(page)).toHaveText('Alt+Not set');
    expect(await storedShortcut(page)).toBeNull();
});

test('lands on the section a command names, not the top of its page', async ({ page }) => {
    await page.addInitScript(([version, guideKey]) => {
        localStorage.clear();
        localStorage.setItem('library_suite_prompt_seen', 'true');
        localStorage.setItem('folia_app_language', 'en');
        localStorage.setItem('static_mode', 'true');
        localStorage.setItem(guideKey, version);
    }, [APP_VERSION, GUIDE_VERSION_STORAGE_KEY]);
    await page.route('**/__mock_netease__/**', async (route) => {
        await route.fulfill({ status: 200, contentType: 'application/json', body: '{}' });
    });
    await page.goto('/');
    await waitForAppMounted(page);

    const openPlayerPage = (anchorId: string | null) => page.evaluate(async (anchor) => {
        const storeModulePath = '/src/stores/useSettingsModalStore.ts';
        const { useSettingsModalStore } = await import(storeModulePath);
        useSettingsModalStore.getState().openSettings('options', 'player', null, anchor);
    }, anchorId);

    const contentsEntry = (label: string) => page.locator('header').getByRole('button', { name: label, exact: true });
    // M2-31 之后播放页是三组（播放页 > 浮动播放器 > 其它），最后一组里最后一行是视频开关。
    // 组不再是折叠组（FoldedGroup 已从这个页面撤掉），所以判「落到了这一行」而不是「组展开了」。
    const lastRow = page.locator('[data-settings-row="videoLayerEnabled"]');

    // 播放页足够长，末尾那一行不滚是够不着的——先确认这一点，否则下面那条断言只是在
    // 陈述页面本来就短。
    await openPlayerPage(null);
    // 播放页这一组的标题 2026-11 之后是「Player page」（settingsHeadingView）。
    await expect(page.getByRole('heading', { name: 'Player page', exact: true }).first()).toBeVisible();
    // 目录条列出这一页的三组（播放页 > 浮动播放器 > 其它），但当前项跟着滚动位置走，
    // 所以这里只断言目录里点得到它；这条用例要证的是「落到了命令点名的地方，而不是页顶」。
    await expect(contentsEntry('Other')).toBeVisible();
    await expect(lastRow).not.toBeInViewport();

    // 这正是一条锚点级设置命令的调用形状：页 + 页内锚点。
    await openPlayerPage('videoLayerEnabled');
    await expect(lastRow).toBeInViewport();

    // 有些锚点现在落在分组里的某一行上，而不是一个分组上。
    // 用「墙面歌词」这一行：它在首页设置的下半段，不滚是看不见的。
    // （原来点的是 grid3dCardStyle / scratchpadShowHandle —— 前者只在 grid 库里渲染，后者随草稿纸一起删了；
    //  settingsAnchorModel.ts:30 与 settingsCommands.ts:69 里还留着 grid3dCardStyle，属于产品侧遗留。）
    await page.evaluate(async () => {
        const storeModulePath = '/src/stores/useSettingsModalStore.ts';
        const { useSettingsModalStore } = await import(storeModulePath);
        useSettingsModalStore.getState().openSettings('options', 'home', null, 'bravaisBackdropLyrics');
    });
    // 卡标题是 <h3>「card wall」（options.bravaisSettings），样式层的大小写不进可访问名，用不分大小写的正则。
    await expect(page.getByRole('heading', { name: /^card wall$/i })).toBeVisible();
    await expect(page.locator('[data-settings-row="bravaisBackdropLyrics"]')).toBeInViewport();
});
