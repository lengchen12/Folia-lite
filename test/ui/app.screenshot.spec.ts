import { fileURLToPath } from 'node:url';
import { expect, test } from '@playwright/test';
import { installBaseState, localImportFixture, openApp, importLocalFolder } from './helpers/appFixtures';

// test/ui/app.screenshot.spec.ts
// 首页的视觉基线：导入一份假文件夹之后那一屏。在线平台的首页（Netease / Navidrome / 登录窗）
// 已随在线层删掉，它们的基线图与用例一起删除。
const HIDE_DEV_OVERLAYS = fileURLToPath(new URL('./helpers/hideDevOverlays.css', import.meta.url));


test.describe('frontend screenshot coverage', () => {
  // 2026-11-15 隔离：墙的初始相机位置每次会话不同（同一份导入，两次截图的墙面偏移可达 69% 像素），
  // 这张全页基线注定不稳。要么先把相机固定成一个确定值（要改产品），要么只截中栏。
  // 复现：npx playwright test --project=e2e test/ui/app.screenshot.spec.ts
  test.fixme('captures the local library after importing a mocked folder', async ({ page }) => {
    await installBaseState(page, {
      localImportFixture,
    });

    await openApp(page);

    await importLocalFolder(page);
    await expect(page.getByText('All Songs').first()).toBeVisible();
    await expect(
      page.locator('[data-library-card^="card:folder"]').filter({ visible: true }).first(),
    ).toBeVisible();
    await expect(page).toHaveScreenshot('local-library.png', {
      animations: 'disabled',
      stylePath: HIDE_DEV_OVERLAYS,
      scale: 'css',
      fullPage: true,
    });
  });
});
