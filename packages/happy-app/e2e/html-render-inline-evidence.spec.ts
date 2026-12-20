import { expect, test } from '@playwright/test';

const authenticatedWebUrl = process.env.HAPPY_E2E_WEB_URL!;

function route(pathname: string, params?: Record<string, string>): string {
    const url = new URL(authenticatedWebUrl);
    url.pathname = pathname;
    if (params) {
        for (const [k, v] of Object.entries(params)) {
            url.searchParams.set(k, v);
        }
    }
    return url.toString();
}

test.describe('内联交互视觉卡片（html_render）PC Web 验收', () => {
    test.use({ locale: 'zh-CN' });

    test('[HTML-RENDER-INLINE] 浅色/深色主题无缝同步、沙箱内 Tab 切换与全屏弹窗', async ({ page }) => {
        test.setTimeout(180_000);

        const consoleErrors: string[] = [];
        page.on('pageerror', (err) => consoleErrors.push(`pageerror: ${err.message}`));

        await page.setViewportSize({ width: 1280, height: 880 });
        await page.emulateMedia({ colorScheme: 'light' });
        await page.goto(route('/dev/messages-demo', { demo: 'html-render' }));

        const card = page.getByTestId('html-render-card');
        await expect(card).toBeVisible({ timeout: 120_000 });

        const iframe = page.getByTestId('html-render-frame');
        await expect(iframe).toBeVisible({ timeout: 30_000 });

        // Verify opaque-origin sandbox contract
        const sandbox = await iframe.getAttribute('sandbox');
        expect(sandbox).toContain('allow-scripts');
        expect(sandbox).toContain('allow-forms');
        expect(sandbox).not.toContain('allow-same-origin');

        // Verify initial Tab 4 renders inside the sandboxed iframe
        const frame = page.frameLocator('[data-testid="html-render-frame"]');
        await expect(frame.getByText('阶段 4：全量发布')).toBeVisible({ timeout: 30_000 });

        // Verify final reply text appears directly below the inline visual card
        const finalReply = page.getByText('以上为交互式发布看板演示');
        await expect(finalReply).toBeVisible({ timeout: 15_000 });
        const cardBox = (await card.boundingBox())!;
        const replyBox = (await finalReply.boundingBox())!;
        expect(cardBox.y + cardBox.height).toBeLessThanOrEqual(replyBox.y + 8);
        expect(cardBox.height).toBeGreaterThanOrEqual(360);

        // Click Tab 1 inside the iframe to verify live interactive JS
        await frame.getByText('1. 构建与打包').click();
        await expect(frame.getByText('阶段 1：构建与打包')).toBeVisible({ timeout: 10_000 });

        // Switch to Dark mode without reloading — theme updates via postMessage and Tab 1 stays active
        await page.emulateMedia({ colorScheme: 'dark' });
        await page.waitForTimeout(500);
        await expect(frame.getByText('阶段 1：构建与打包')).toBeVisible();
        await expect.poll(() => iframe.evaluate((el) => getComputedStyle(el).colorScheme)).toBe('dark');

        // Open Fullscreen modal
        await card.hover();
        await page.getByTestId('html-render-fullscreen-button').click();
        const fsIframe = page.getByTestId('html-render-frame-fullscreen');
        await expect(fsIframe).toBeVisible({ timeout: 15_000 });
        const fsFrame = page.frameLocator('[data-testid="html-render-frame-fullscreen"]');
        await expect(fsFrame.getByText('发布流水线看板')).toBeVisible({ timeout: 15_000 });

        // Press Escape to close fullscreen modal cleanly
        await page.keyboard.press('Escape');
        await expect(fsIframe).toBeHidden({ timeout: 10_000 });
        expect(consoleErrors).toEqual([]);
    });
});
