import { expect, test, type Locator, type Page } from '@playwright/test';
import { APP_VERSION, waitForAppMounted } from '../helpers/appState';

// test/ui/nomandSettings.spec.ts
// Verifies Nomand swaps its effect-specific tuning controls while keeping the shared settings shell.
//
// The workbench (the "Playback effects details" window, `data-ponder="vis-playground"`) is opened
// from the Lyrics page's row and lays the same settings kit out over a preview. Two things about it
// differ from the plain settings modal:
//   - a picture-grid choice carries its label twice ("Nomand Nomand"), because the tile has both a
//     visible caption and its own aria-label, so choices are matched on the start of the name;
//   - the settings modal underneath stays mounted, so sliders such as "Blur" exist twice. Everything
//     below is scoped to the workbench window.

const openWorkbench = async (page: Page): Promise<Locator> => {
    await page.evaluate(async () => {
        const storeModulePath = '/src/stores/useSettingsModalStore.ts';
        const { useSettingsModalStore } = await import(storeModulePath);
        useSettingsModalStore.getState().openSettings('options', 'visualizer', 'visualizer');
    });
    const studio = page.locator('[data-ponder="vis-playground"]');
    await expect(studio).toBeVisible();
    return studio;
};

const choice = (studio: Locator, name: string): Locator =>
    studio.getByRole('radio', { name: new RegExp(`^${name}`) });

const slider = (studio: Locator, name: string): Locator =>
    studio.getByRole('slider', { name, exact: true });

test('switches Nomand Paper effects and exposes matching tuning controls', async ({ page }) => {
    await page.addInitScript((version) => {
        localStorage.clear();
        localStorage.setItem('library_suite_prompt_seen', 'true');
        localStorage.setItem('folia_app_language', 'en');
        localStorage.setItem('visualizer_mode', 'classic');
        localStorage.setItem('static_mode', 'true');
        localStorage.setItem('folia_last_seen_ponder_onboarding_version', version);
    }, APP_VERSION);
    await page.route('**/__mock_netease__/**', async (route) => {
        await route.fulfill({ status: 200, contentType: 'application/json', body: '{}' });
    });
    await page.goto('/');
    await waitForAppMounted(page);

    const studio = await openWorkbench(page);
    // The preview hotspots are the way from the picture to the panel: the background one is
    // "Background Settings" in the labels table even though the tab under it says "Background".
    await studio.getByRole('button', { name: 'Background Settings', exact: true }).click();
    await choice(studio, 'Nomand').click();

    await expect(studio.getByText('Effect', { exact: true })).toBeVisible();
    await expect(choice(studio, 'Fluted Glass')).toBeVisible();

    await choice(studio, 'Fluted Glass').click();
    await expect(slider(studio, 'Rib Size')).toBeVisible();
    await expect(slider(studio, 'Distortion')).toBeVisible();
    await expect(slider(studio, 'Blur')).toBeVisible();
    await expect(slider(studio, 'Grid Size')).toHaveCount(0);

    await choice(studio, 'Paper Texture').click();
    await expect(slider(studio, 'Contrast')).toBeVisible();
    await expect(slider(studio, 'Roughness')).toBeVisible();
    await expect(slider(studio, 'Fiber')).toBeVisible();
    await expect(slider(studio, 'Rib Size')).toHaveCount(0);

    await choice(studio, 'Halftone Dots').click();
    await expect(slider(studio, 'Dot Size')).toBeVisible();
    await expect(slider(studio, 'Dot Radius')).toBeVisible();
    await expect(studio.getByText('Keep Original Image Colors', { exact: true })).toBeVisible();

    await choice(studio, 'Lens Distortion').click();
    await expect(slider(studio, 'Color Spread')).toBeVisible();
    await expect(slider(studio, 'Lens Bulge')).toBeVisible();
    await expect(slider(studio, 'Color Dispersion')).toBeVisible();
    await expect(slider(studio, 'Dot Size')).toHaveCount(0);

    await choice(studio, 'ASCII').click();
    await expect(slider(studio, 'Glyph Size')).toBeVisible();
    await expect(slider(studio, 'Sway')).toBeVisible();
    // The picture's own colours are on by default, which leaves nothing to invert.
    await expect(studio.getByText('Invert Image Luminance', { exact: true })).toHaveCount(0);
    await studio.getByRole('switch', { name: 'Keep Original Image Colors', exact: true }).click();
    await expect(studio.getByText('Invert Image Luminance', { exact: true })).toBeVisible();
    await expect(slider(studio, 'Color Spread')).toHaveCount(0);

    await choice(studio, 'Dithering').click();
    await expect(studio.getByRole('button', { name: '2x2', exact: true })).toBeVisible();
    await expect(slider(studio, 'Grid Size')).toBeVisible();
    await expect(slider(studio, 'Color Steps')).toBeVisible();
});
