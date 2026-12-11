import { expect, test } from '@playwright/test';
import fs from 'node:fs';
import path from 'node:path';

const authenticatedWebUrl = process.env.HAPPY_E2E_WEB_URL!;
const evidenceDirectory = process.env.HAPPY_SETTINGS_MODAL_EVIDENCE_DIR;

test.use({ locale: 'zh-CN' });

function route(pathname: string): string {
    const url = new URL(authenticatedWebUrl);
    url.pathname = pathname;
    return url.toString();
}

async function saveShot(page: import('@playwright/test').Page, name: string): Promise<void> {
    if (!evidenceDirectory) return;
    fs.mkdirSync(evidenceDirectory, { recursive: true });
    await page.screenshot({
        path: path.join(evidenceDirectory, name),
        fullPage: false,
    });
}

test('[PC SETTINGS MODAL] renders T3-style left-right split layout, search, detail drill-down, dark theme, and restores route on close', async ({ page }) => {
    await page.setViewportSize({ width: 1280, height: 900 });
    await page.goto(route('/'), { waitUntil: 'domcontentloaded' });
    await expect(page.getByTestId('compose-home-settings-button')).toBeVisible();

    const currentUrl = page.url();
    await page.getByTestId('compose-home-settings-button').click();

    const modalPanel = page.getByTestId('desktop-modal-panel');
    await expect(modalPanel).toBeVisible();
    await expect(page.getByTestId('desktop-settings-split')).toBeVisible();
    await expect(page.getByTestId('desktop-settings-sidebar')).toBeVisible();
    await expect(page.getByTestId('desktop-settings-breadcrumb')).toBeVisible();
    await expect(page.getByTestId('desktop-modal-close')).toBeVisible();
    await expect(page.getByTestId('appearance-theme-preference')).toBeVisible();
    await expect.poll(() => new URL(page.url()).pathname).toBe('/settings');
    // Wait for modal fade-in animation to settle before capturing the screenshot.
    await page.waitForTimeout(350);

    // Capture 1: Light theme default split layout (Appearance active)
    await saveShot(page, 'settings-split-light-appearance.png');

    // Switch sections directly from the left sidebar without stacking unrelated Back history
    await page.getByTestId('desktop-settings-nav-sound').click();
    await expect(page.getByTestId('web-sound-enable')).toBeVisible();
    await expect.poll(() => new URL(page.url()).pathname).toBe('/settings/sound');
    await expect(page.getByTestId('desktop-modal-back')).toHaveCount(0);

    // Search in left sidebar, verify Escape clears search without closing modal
    const searchInput = page.getByTestId('desktop-settings-search-input');
    await searchInput.fill('github');
    await expect(page.getByTestId('desktop-settings-search-result-connections')).toBeVisible();
    await expect(page.getByTestId('desktop-settings-search-result-about')).toBeVisible();

    // Capture 2: Left sidebar search active while viewing Sound & notifications
    await saveShot(page, 'settings-split-light-search.png');

    await searchInput.press('Escape');
    await expect(page.getByTestId('desktop-modal-panel')).toBeVisible();
    await expect(page.getByTestId('desktop-settings-search-results')).toHaveCount(0);

    // Navigate to About inline pane and verify breadcrumb shows About (not Settings / Settings), then drill into What's New
    await page.getByTestId('desktop-settings-nav-about').click();
    await expect(page.getByTestId('desktop-settings-about-changelog')).toBeVisible();
    await expect(page.getByTestId('desktop-settings-breadcrumb-current')).toHaveText(/关于|About/);
    await page.getByTestId('desktop-settings-about-changelog').click();
    await expect(page.getByTestId('desktop-modal-back')).toBeVisible();
    await expect(page.getByTestId('desktop-settings-breadcrumb-parent')).toBeVisible();
    await expect.poll(() => new URL(page.url()).pathname).toBe('/changelog');

    await page.getByTestId('desktop-modal-back').click();
    await expect(page.getByTestId('desktop-settings-about-changelog')).toBeVisible();
    await expect(page.getByTestId('desktop-modal-back')).toHaveCount(0);

    // Switch to ginghamDark non-default dark theme and inspect sidebar normal / hover / selected surfaces
    await page.emulateMedia({ colorScheme: 'dark' });
    await page.getByTestId('desktop-settings-nav-appearance').click();
    await expect(page.getByTestId('appearance-theme-pack-gingham')).toBeVisible();
    await page.getByTestId('appearance-theme-pack-gingham').click();

    await expect.poll(() => page.getByTestId('desktop-settings-sidebar').evaluate((el) => (
        window.getComputedStyle(el).backgroundColor
    ))).toBe('rgb(26, 35, 48)');

    const activeNav = page.getByTestId('desktop-settings-nav-appearance');
    const hoveredNav = page.getByTestId('desktop-settings-nav-language');
    await hoveredNav.hover();

    await expect.poll(() => activeNav.evaluate((el) => window.getComputedStyle(el).backgroundColor)).toBe('rgb(40, 53, 68)');
    await expect.poll(() => hoveredNav.evaluate((el) => window.getComputedStyle(el).backgroundColor)).toBe('rgb(31, 42, 56)');

    // Capture 3: ginghamDark non-default dark theme split layout with hover + active states
    await saveShot(page, 'settings-split-gingham-dark.png');

    await page.getByTestId('desktop-modal-close').click();
    await expect(page.getByTestId('desktop-modal-panel')).toHaveCount(0);
    await expect(page).toHaveURL(currentUrl);
});
