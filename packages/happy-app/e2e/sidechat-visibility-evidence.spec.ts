import { expect, test, type APIRequestContext, type Locator, type Page, type TestInfo } from '@playwright/test';
import fs from 'node:fs';
import path from 'node:path';
import { encodeBase64, encryptLegacy } from '../../happy-cli/src/api/encryption';

const authenticatedWebUrl = process.env.HAPPY_E2E_WEB_URL!;
const e2eServerUrl = process.env.HAPPY_E2E_SERVER_URL!;
const evidenceDirectory = process.env.HAPPY_SIDECHAT_EVIDENCE_DIR;
const evidencePhase = process.env.HAPPY_SIDECHAT_EVIDENCE_PHASE ?? 'after';

function auth(): { encryptionKey: Uint8Array; token: string } {
    const url = new URL(authenticatedWebUrl);
    const token = url.searchParams.get('dev_token');
    const secret = url.searchParams.get('dev_secret');
    if (!token || !secret) {
        throw new Error('Missing local E2E authentication.');
    }
    return {
        token,
        encryptionKey: new Uint8Array(Buffer.from(secret, 'base64url')),
    };
}

function authenticatedRoute(pathname: string): string {
    const url = new URL(authenticatedWebUrl);
    url.pathname = pathname;
    return url.toString();
}

function screenshotPath(testInfo: TestInfo, caseName: string): string {
    const filename = `${caseName}-${evidencePhase}.png`;
    if (!evidenceDirectory) return testInfo.outputPath(filename);
    fs.mkdirSync(evidenceDirectory, { recursive: true });
    return path.join(evidenceDirectory, filename);
}

function sessionRow(page: Page, sessionId: string): Locator {
    return page.locator(
        `[data-testid="session-row-recent-${sessionId}"], [data-testid="session-row-${sessionId}"]`,
    ).first();
}

async function createSession(
    request: APIRequestContext,
    options: {
        title: string;
        path?: string;
        sideChat?: {
            version: 1;
            parentSessionId: string;
            originTitle?: string;
            promotedAt?: number;
        };
    },
): Promise<string> {
    const { token, encryptionKey } = auth();
    const now = Date.now();
    const metadata = encodeBase64(encryptLegacy({
        path: options.path ?? '/workspace/blender-astra-demo',
        host: 'paws-mac-mini.local',
        machineId: 'machine-sidechat-evidence',
        name: options.title,
        summary: { text: options.title, updatedAt: now },
        flavor: 'codex',
        currentOperatingModeCode: 'default',
        models: [{ code: 'gpt-5.6-sol', value: 'gpt-5.6-sol' }],
        currentModelCode: 'gpt-5.6-sol',
        lifecycleState: 'running',
        startedBy: 'terminal',
        ...(options.sideChat ? { sideChat: options.sideChat } : {}),
    }, encryptionKey));

    const response = await request.post(new URL('/v1/sessions', e2eServerUrl).toString(), {
        data: {
            tag: `sidechat-vis-${now}-${Math.random()}`,
            metadata,
            agentState: null,
            dataEncryptionKey: null,
        },
        headers: {
            Authorization: `Bearer ${token}`,
            'X-Happy-Client': 'playwright-sidechat-visibility',
        },
    });
    expect(response.ok()).toBe(true);
    const body = await response.json() as { session: { id: string } };
    return body.session.id;
}

async function prepareBrowser(page: Page): Promise<void> {
    await page.addInitScript(() => {
        window.localStorage.setItem(
            'mmkv.default\\local-settings',
            JSON.stringify({
                themePreference: 'dark',
                themePack: 'gingham',
                desktopRightPanelCollapsed: true,
            }),
        );
    });
    await page.emulateMedia({ colorScheme: 'dark' });
    await page.setViewportSize({ width: 1440, height: 900 });
}

test('SideChat parent-child visibility before/after evidence (ginghamDark 1440x900)', async ({ page, request }, testInfo) => {
    test.setTimeout(180_000);

    const otherSessionId = await createSession(request, {
        title: '日常需求整理与评审',
        path: '/workspace/daily-notes',
    });
    const parentId = await createSession(request, {
        title: 'GPT 6.3 Astra + Blender 实测主对话',
    });
    await new Promise(resolve => setTimeout(resolve, 25));
    const childOneId = await createSession(request, {
        title: 'HotRepo 开源方案检索',
        sideChat: {
            version: 1,
            parentSessionId: parentId,
            originTitle: 'GPT 6.3 Astra + Blender 实测主对话',
        },
    });
    await new Promise(resolve => setTimeout(resolve, 25));
    const childTwoId = await createSession(request, {
        title: 'Blender 环境安装与 GPU 测试',
        sideChat: {
            version: 1,
            parentSessionId: parentId,
            originTitle: 'GPT 6.3 Astra + Blender 实测主对话',
        },
    });
    await new Promise(resolve => setTimeout(resolve, 25));
    const promotedId = await createSession(request, {
        title: 'Blender 材质节点调试（独立会话）',
        sideChat: {
            version: 1,
            parentSessionId: parentId,
            originTitle: 'GPT 6.3 Astra + Blender 实测主对话',
            promotedAt: Date.now(),
        },
    });

    await prepareBrowser(page);

    // ── Case 1: Selected parent session with right split collapsed ──
    await page.goto(authenticatedRoute(`/session/${parentId}`));
    expect(await page.evaluate(() => window.devicePixelRatio)).toBe(1);
    await expect.poll(() => page.locator('body').evaluate((el) => (
        window.getComputedStyle(el).backgroundColor
    ))).toBe('rgb(18, 24, 33)');
    await expect(page.locator('[data-testid="session-message-input"]:visible').first()).toBeVisible({ timeout: 30_000 });
    await expect(page.getByTestId(`session-row-sidechat-count-${parentId}`)).toBeVisible({ timeout: 15_000 });
    await expect(page.getByTestId('session-header-sidebar-toggle')).toBeVisible({ timeout: 15_000 });

    if (evidencePhase === 'after') {
        await expect(page.getByTestId(`session-row-sidechat-tree-${parentId}`)).toBeVisible();
        await expect(page.getByTestId(`session-row-sidechat-child-${childOneId}`)).toBeVisible();
        await expect(page.getByTestId(`session-row-sidechat-child-${childTwoId}`)).toBeVisible();
        await expect(page.getByTestId(`session-row-sidechat-parent-${promotedId}`)).toBeVisible();
        await expect(page.getByTestId('session-header-sidechat-count')).toContainText('3');
    } else {
        await expect(page.getByTestId(`session-row-sidechat-tree-${parentId}`)).toHaveCount(0);
        await expect(page.getByTestId('session-header-sidechat-count')).toHaveCount(0);
    }
    await page.waitForTimeout(250);
    await page.screenshot({ path: screenshotPath(testInfo, 'case-1-sidebar-tree-header-badge') });

    // ── Case 2: Cross-session direct jump to a specific child side chat ──
    await sessionRow(page, otherSessionId).click();
    await expect(page.getByTestId(`session-route-${otherSessionId}`)).toBeVisible({ timeout: 15_000 });

    if (evidencePhase === 'after') {
        await page.getByTestId(`session-row-sidechat-count-${parentId}`).click();
        await expect(page.getByTestId(`session-row-sidechat-child-${childTwoId}`)).toBeVisible();
        await page.getByTestId(`session-row-sidechat-child-${childTwoId}`).click();
        await expect(page.getByTestId(`session-route-${parentId}`)).toBeVisible({ timeout: 15_000 });
        await expect(page.getByTestId(`sidechat-tab-sc-session-${childTwoId}`)).toBeVisible({ timeout: 15_000 });
        await expect(page.getByTestId(`session-row-sidechat-child-${childTwoId}`)).toHaveAttribute('aria-current', 'true');
    } else {
        await page.getByTestId(`session-row-sidechat-count-${parentId}`).click();
        await expect(page.getByTestId(`session-route-${parentId}`)).toBeVisible({ timeout: 15_000 });
        await expect(page.getByTestId(`sidechat-tab-sc-session-${childTwoId}`)).toHaveCount(0);
    }
    await page.mouse.move(720, 450);
    await page.waitForTimeout(250);
    await page.screenshot({ path: screenshotPath(testInfo, 'case-2-direct-jump-child-split') });

    // ── Case 3: Standalone promoted side chat return-to-parent header control ──
    // Collapse right split if open so Before & After Case 3 share the exact same single-pane layout
    const collapseBtn = page.getByTestId('sidechat-collapse-split');
    if (await collapseBtn.isVisible().catch(() => false)) {
        await collapseBtn.click();
    }
    await sessionRow(page, promotedId).click();
    await expect(page.getByTestId(`session-route-${promotedId}`)).toBeVisible({ timeout: 15_000 });
    await page.mouse.move(720, 450);
    await page.keyboard.press('Escape');

    if (evidencePhase === 'after') {
        const returnBtn = page.getByTestId('sidechat-return-parent');
        await expect(returnBtn).toBeVisible({ timeout: 15_000 });
        await page.waitForTimeout(250);
        await page.screenshot({ path: screenshotPath(testInfo, 'case-3-standalone-return-parent') });
        await returnBtn.click();
        await expect(page.getByTestId(`session-route-${parentId}`)).toBeVisible({ timeout: 15_000 });
    } else {
        await expect(page.getByTestId('sidechat-return-parent')).toHaveCount(0);
        await page.waitForTimeout(250);
        await page.screenshot({ path: screenshotPath(testInfo, 'case-3-standalone-return-parent') });
    }
});
