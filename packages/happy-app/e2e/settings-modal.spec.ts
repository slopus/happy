import { expect, test } from '@playwright/test';
import fs from 'node:fs';
import path from 'node:path';
import { encodeBase64, encryptLegacy } from '../../happy-cli/src/api/encryption';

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

test('[PC SETTINGS T3 REFACTOR] verifies floating dropdowns, unified Master-Detail Agent Providers, Archive filters & batch selection, and ginghamDark', async ({ page }) => {
    const secret = new URL(authenticatedWebUrl).searchParams.get('dev_secret');
    if (!secret) throw new Error('Missing local E2E encryption secret.');
    const encryptionKey = new Uint8Array(Buffer.from(secret, 'base64url'));
    const now = Date.now();

    const machines = [
        {
            id: 'machine-jacky-mac',
            seq: 1,
            active: true,
            activeAt: now,
            createdAt: now - 86_400_000,
            updatedAt: now,
            metadataVersion: 1,
            daemonState: null,
            daemonStateVersion: 0,
            dataEncryptionKey: null,
            metadata: encodeBase64(encryptLegacy({
                displayName: 'Jacky Mac',
                host: 'jacky-mbp.local',
                platform: 'darwin',
                homeDir: '/Users/jacky',
                cliAvailability: {
                    codex: true,
                    claude: true,
                    opencode: true,
                    antigravity: true,
                },
            }, encryptionKey)),
        },
        {
            id: 'machine-mac-mini',
            seq: 2,
            active: false,
            activeAt: now - 3_600_000,
            createdAt: now - 172_800_000,
            updatedAt: now - 3_600_000,
            metadataVersion: 1,
            daemonState: null,
            daemonStateVersion: 0,
            dataEncryptionKey: null,
            metadata: encodeBase64(encryptLegacy({
                displayName: 'Mac Mini',
                host: 'macmini.local',
                platform: 'darwin',
                homeDir: '/Users/jacky',
                cliAvailability: {
                    codex: true,
                    claude: true,
                },
            }, encryptionKey)),
        },
    ];

    const archivedSessions = [
        {
            id: 'arch-happy-1',
            seq: 1,
            metadata: encodeBase64(encryptLegacy({
                path: '/Users/jacky/jacky-github/happy',
                homeDir: '/Users/jacky',
                host: 'jacky-mbp.local',
                machineId: 'machine-jacky-mac',
                name: '桌面设置弹窗分栏重构验收',
                flavor: 'codex',
                lifecycleState: 'archived',
                startedBy: 'daemon',
            }, encryptionKey)),
            metadataVersion: 1,
            agentState: null,
            agentStateVersion: 0,
            dataEncryptionKey: null,
            active: false,
            activeAt: now - 1_200_000,
            createdAt: now - 7_200_000,
            updatedAt: now - 1_200_000,
        },
        {
            id: 'arch-happy-2',
            seq: 2,
            metadata: encodeBase64(encryptLegacy({
                path: '/Users/jacky/jacky-github/happy',
                homeDir: '/Users/jacky',
                host: 'jacky-mbp.local',
                machineId: 'machine-jacky-mac',
                name: '排查 Codex 模型刷新超时',
                flavor: 'claude',
                lifecycleState: 'archived',
                startedBy: 'daemon',
            }, encryptionKey)),
            metadataVersion: 1,
            agentState: null,
            agentStateVersion: 0,
            dataEncryptionKey: null,
            active: false,
            activeAt: now - 3_600_000,
            createdAt: now - 10_800_000,
            updatedAt: now - 3_600_000,
        },
        {
            id: 'arch-skills-1',
            seq: 3,
            metadata: encodeBase64(encryptLegacy({
                path: '/Users/jacky/jacky-skills',
                homeDir: '/Users/jacky',
                host: 'macmini.local',
                machineId: 'machine-mac-mini',
                name: '整理 Skills 索引与触发边界',
                flavor: 'antigravity',
                lifecycleState: 'archived',
                startedBy: 'daemon',
            }, encryptionKey)),
            metadataVersion: 1,
            agentState: null,
            agentStateVersion: 0,
            dataEncryptionKey: null,
            active: false,
            activeAt: now - 90_000_000,
            createdAt: now - 95_000_000,
            updatedAt: now - 90_000_000,
        },
        {
            id: 'arch-noproj-1',
            seq: 4,
            metadata: encodeBase64(encryptLegacy({
                path: '',
                homeDir: '/Users/jacky',
                host: 'jacky-mbp.local',
                machineId: 'machine-jacky-mac',
                name: '临时随手问答记录',
                flavor: 'codex',
                lifecycleState: 'archived',
                startedBy: 'daemon',
            }, encryptionKey)),
            metadataVersion: 1,
            agentState: null,
            agentStateVersion: 0,
            dataEncryptionKey: null,
            active: false,
            activeAt: now - 180_000_000,
            createdAt: now - 185_000_000,
            updatedAt: now - 180_000_000,
        },
    ];

    await page.route('**/v1/machines', async (r) => {
        if (r.request().method() === 'GET') {
            await r.fulfill({ json: machines });
            return;
        }
        await r.continue();
    });
    await page.route('**/v2/sessions**', async (r) => {
        const url = new URL(r.request().url());
        if (url.pathname === '/v2/sessions/active') {
            await r.fulfill({ json: { sessions: [] } });
            return;
        }
        if (url.pathname === '/v2/sessions') {
            await r.fulfill({ json: { sessions: archivedSessions, nextCursor: null, hasNext: false } });
            return;
        }
        await r.continue();
    });

    await page.setViewportSize({ width: 1280, height: 900 });
    await page.goto(route('/'), { waitUntil: 'domcontentloaded' });
    await expect(page.getByTestId('compose-home-settings-button')).toBeVisible();
    await page.getByTestId('compose-home-settings-button').click();
    await expect(page.getByTestId('desktop-modal-panel')).toBeVisible();
    await page.waitForTimeout(350);

    // 1. Appearance: floating dropdown instead of blind click-to-cycle
    await expect(page.getByTestId('appearance-theme-preference')).toBeVisible();
    await page.getByTestId('appearance-theme-preference').click();
    await expect(page.getByTestId('appearance-theme-preference-menu')).toBeVisible();
    await saveShot(page, '04-appearance-dropdown-light.png');
    // Escape must close ONLY the dropdown, keeping the settings modal open
    await page.keyboard.press('Escape');
    await expect(page.getByTestId('appearance-theme-preference-menu')).toHaveCount(0);
    await expect(page.getByTestId('desktop-modal-panel')).toBeVisible();

    // 2. Unified Agent Providers Master-Detail (coding-agents + agent defaults merged)
    await expect(page.getByTestId('desktop-settings-nav-agents')).toHaveCount(0);
    await page.getByTestId('desktop-settings-nav-coding-agents').click();
    await expect(page.getByTestId('coding-agents-master-detail')).toBeVisible();
    await expect(page.getByTestId('coding-agents-machine-select')).toBeVisible();
    await page.getByTestId('coding-agent-select-claude').click();
    await expect(page.getByTestId('coding-agent-detail-claude')).toBeVisible();
    await page.getByTestId('agent-default-select-claude-permissionMode').click();
    await expect(page.getByTestId('agent-default-select-claude-permissionMode-menu')).toBeVisible();
    await saveShot(page, '01-agent-providers-light.png');
    // Select 'plan' -> shows single-field reset button
    await page.getByTestId('agent-default-option-claude-permissionMode-plan').click();
    await expect(page.getByTestId('agent-default-reset-claude-permissionMode')).toBeVisible();

    // 3. Sound & notifications: floating dropdowns + inline preview buttons
    await page.getByTestId('desktop-settings-nav-sound').click();
    await expect(page.getByTestId('web-sound-scope-select')).toBeVisible();
    await page.getByTestId('web-sound-event-completed').click();
    await expect(page.getByTestId('web-sound-event-completed-menu')).toBeVisible();
    await saveShot(page, '05-sound-dropdown-light.png');
    await page.keyboard.press('Escape');
    await expect(page.getByTestId('web-sound-event-completed-menu')).toHaveCount(0);

    // 4. Archive: project/machine scope dropdown + multi-select batch toolbar
    await page.getByTestId('desktop-settings-nav-archive').click();
    await expect(page.getByTestId('archive-settings-view')).toBeVisible();
    await expect(page.getByTestId('session-history-row-arch-happy-1')).toBeVisible();
    await page.getByTestId('archive-project-select').click();
    await expect(page.getByTestId('archive-project-select-menu')).toBeVisible();
    await saveShot(page, '02-archive-project-dropdown-light.png');

    // Filter to "happy" -> shows 2 rows, then enter batch selection mode and select all
    await page.getByTestId('archive-project-option-happy').click();
    await expect(page.getByTestId('session-history-row-arch-happy-1')).toBeVisible();
    await expect(page.getByTestId('session-history-row-arch-skills-1')).toHaveCount(0);
    await page.getByTestId('archive-selection-toggle').click();
    await page.getByTestId('archive-select-all').click();
    await expect(page.getByTestId('archive-bulk-restore')).toBeVisible();
    await expect(page.getByTestId('archive-bulk-delete')).toBeVisible();
    await saveShot(page, '03-archive-batch-selection-light.png');

    // 5. Switch to ginghamDark non-default dark theme and capture Agent Providers with open popover
    await page.emulateMedia({ colorScheme: 'dark' });
    await page.getByTestId('desktop-settings-nav-appearance').click();
    await page.getByTestId('appearance-theme-pack-gingham').click();
    await expect.poll(() => page.getByTestId('desktop-settings-sidebar').evaluate((el) => (
        window.getComputedStyle(el).backgroundColor
    ))).toBe('rgb(26, 35, 48)');

    await page.getByTestId('desktop-settings-nav-coding-agents').click();
    await expect(page.getByTestId('coding-agents-master-detail')).toBeVisible();
    await page.getByTestId('coding-agent-select-claude').click();
    await page.getByTestId('agent-default-select-claude-modelMode').click();
    await expect(page.getByTestId('agent-default-select-claude-modelMode-menu')).toBeVisible();
    await saveShot(page, '06-agent-providers-gingham-dark.png');

    // Escape closes popover without closing modal
    await page.keyboard.press('Escape');
    await expect(page.getByTestId('agent-default-select-claude-modelMode-menu')).toHaveCount(0);
    await expect(page.getByTestId('desktop-modal-panel')).toBeVisible();

    await page.getByTestId('desktop-modal-close').click();
    await expect(page.getByTestId('desktop-modal-panel')).toHaveCount(0);
});
