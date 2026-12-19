import { expect, test, type APIRequestContext, type Page, type TestInfo } from '@playwright/test';
import type { MachineHealthInspectResponse, MachineHealthSnapshot } from '@slopus/happy-wire';
import fs from 'node:fs';
import path from 'node:path';
import { io, type Socket } from 'socket.io-client';
import { encodeBase64, encryptLegacy } from '../../happy-cli/src/api/encryption';

const authenticatedWebUrl = process.env.HAPPY_E2E_WEB_URL!;
const e2eServerUrl = process.env.HAPPY_E2E_SERVER_URL!;
const evidenceDirectory = process.env.HAPPY_SYSTEM_HEALTH_EVIDENCE_DIR;

function auth(): { encryptionKey: Uint8Array; token: string } {
    const url = new URL(authenticatedWebUrl);
    const token = url.searchParams.get('dev_token');
    const secret = url.searchParams.get('dev_secret');
    if (!token || !secret || !e2eServerUrl) {
        throw new Error('Missing local E2E authentication configuration.');
    }
    return {
        token,
        encryptionKey: new Uint8Array(Buffer.from(secret, 'base64url')),
    };
}

function route(pathname: string): string {
    const url = new URL(authenticatedWebUrl);
    url.pathname = pathname;
    return url.toString();
}

function evidencePath(testInfo: TestInfo, filename: string): string {
    if (!evidenceDirectory) return testInfo.outputPath(filename);
    fs.mkdirSync(evidenceDirectory, { recursive: true });
    return path.join(evidenceDirectory, filename);
}

async function hideExpoDevelopmentOverlay(page: Page): Promise<void> {
    await page.addInitScript(() => {
        const hideOverlay = () => {
            document.querySelectorAll<HTMLElement>('.__expo_fast_refresh').forEach((element) => {
                element.style.setProperty('visibility', 'hidden', 'important');
            });
        };
        new MutationObserver(hideOverlay).observe(document, {
            attributes: true,
            attributeFilter: ['class'],
            childList: true,
            subtree: true,
        });
        hideOverlay();
    });
}

async function connectSimulatedMachine(options: {
    machineId: string;
    token: string;
    encryptionKey: Uint8Array;
    health: Record<string, unknown>;
    inspectResponse?: Record<string, unknown>;
}): Promise<{ socket: Socket; stop: () => void }> {
    const socket = io(e2eServerUrl, {
        path: '/v1/updates',
        auth: {
            token: options.token,
            clientType: 'machine-scoped',
            machineId: options.machineId,
        },
        transports: ['websocket'],
        reconnection: false,
    });

    await new Promise<void>((resolve, reject) => {
        const timer = setTimeout(() => reject(new Error(`Timeout connecting machine socket ${options.machineId}`)), 15_000);
        socket.once('connect', () => {
            clearTimeout(timer);
            resolve();
        });
        socket.once('connect_error', (err) => {
            clearTimeout(timer);
            reject(err);
        });
    });

    const inspectMethod = `${options.machineId}:machine-health-inspect`;
    socket.emit('rpc-register', { method: inspectMethod });
    socket.on('rpc-request', (data: { method?: string; params?: string }, callback?: (res: string) => void) => {
        if (typeof callback !== 'function') return;
        if (data?.method === inspectMethod && options.inspectResponse) {
            callback(encodeBase64(encryptLegacy(options.inspectResponse, options.encryptionKey)));
            return;
        }
        callback(encodeBase64(encryptLegacy({ error: 'Method not found' }, options.encryptionKey)));
    });

    const emitAlive = () => {
        socket.emit('machine-alive', {
            machineId: options.machineId,
            time: Date.now(),
            health: { ...options.health, sampledAt: Date.now() },
        });
    };
    emitAlive();
    const timer = setInterval(emitAlive, 5_000);

    return {
        socket,
        stop: () => {
            clearInterval(timer);
            socket.disconnect();
        },
    };
}

async function setupHealthFixtures(request: APIRequestContext) {
    const { token, encryptionKey } = auth();
    const headers = {
        Authorization: `Bearer ${token}`,
        'X-Happy-Client': 'playwright-system-health-evidence',
    };
    const key = `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
    const macMiniId = `mac-mini-${key}`;
    const macAirId = `mac-air-${key}`;

    const registerMachine = async (id: string, displayName: string, host: string, pid: number) => {
        const metadata = encodeBase64(encryptLegacy({
            host,
            displayName,
            platform: 'darwin',
            happyCliVersion: '1.3.20',
            happyHomeDir: '/Users/jacky/.happy',
            homeDir: '/Users/jacky',
        }, encryptionKey));
        const daemonState = encodeBase64(encryptLegacy({
            status: 'running',
            pid,
            httpPort: 59000,
            startedAt: Date.now() - 86_400_000,
        }, encryptionKey));
        const res = await request.post(new URL('/v1/machines', e2eServerUrl).toString(), {
            data: { id, metadata, daemonState, dataEncryptionKey: null },
            headers,
        });
        expect(res.ok()).toBe(true);
    };

    await registerMachine(macMiniId, 'Mac mini (Prod)', 'Mac-mini.local', 5707);
    await registerMachine(macAirId, 'MacBook Air', 'MacBook-Air.local', 64275);

    const macMiniHealth: MachineHealthSnapshot = {
        sampledAt: Date.now(),
        platform: 'darwin',
        cpuCount: 10,
        loadAvg1m: 14.6,
        loadAvg5m: 11.2,
        memTotalBytes: 24 * 1024 ** 3,
        memAvailableBytes: Math.round(1.6 * 1024 ** 3), // 93.3% used (critical)
        swapTotalBytes: 16 * 1024 ** 3,
        swapUsedBytes: Math.round(11.8 * 1024 ** 3), // 11.8 GiB (critical)
        diskTotalBytes: 460 * 1024 ** 3,
        diskAvailableBytes: Math.round(34.5 * 1024 ** 3),
        daemonRssBytes: Math.round(1.9 * 1024 ** 3), // 1.9 GiB (warning)
        daemonHeapUsedBytes: Math.round(380 * 1024 ** 2),
        daemonUptimeSec: 86_400 * 3 + 7200,
        eventLoopLagMs: 185, // warning
        trackedSessions: 40,
        workerProcessCount: 74, // warning
        providerProcessCount: 46,
    };

    const macMiniInspect: MachineHealthInspectResponse = {
        ok: true,
        health: macMiniHealth,
        untrackedWorkerCount: 6,
        processBreakdown: [
            { agent: 'codex', count: 38, totalRssBytes: Math.round(6.4 * 1024 ** 3) },
            { agent: 'claude', count: 24, totalRssBytes: Math.round(3.8 * 1024 ** 3) },
            { agent: 'antigravity', count: 12, totalRssBytes: Math.round(1.9 * 1024 ** 3) },
        ],
        topProcesses: [
            { pid: 18421, role: 'codex-worker', rssBytes: Math.round(1.24 * 1024 ** 3), elapsedSec: 172_800, tracked: false },
            { pid: 18422, role: 'codex-provider', rssBytes: Math.round(890 * 1024 ** 2), elapsedSec: 172_800, tracked: false },
            { pid: 9012, role: 'claude-worker', rssBytes: Math.round(640 * 1024 ** 2), elapsedSec: 18_400, tracked: true },
        ],
    };

    const macAirHealth: MachineHealthSnapshot = {
        sampledAt: Date.now(),
        platform: 'darwin',
        cpuCount: 8,
        loadAvg1m: 1.8,
        loadAvg5m: 1.5,
        memTotalBytes: 16 * 1024 ** 3,
        memAvailableBytes: Math.round(7.2 * 1024 ** 3),
        swapTotalBytes: 4 * 1024 ** 3,
        swapUsedBytes: Math.round(420 * 1024 ** 2),
        diskTotalBytes: 512 * 1024 ** 3,
        diskAvailableBytes: Math.round(118 * 1024 ** 3),
        daemonRssBytes: Math.round(230 * 1024 ** 2),
        daemonHeapUsedBytes: Math.round(78 * 1024 ** 2),
        daemonUptimeSec: 14_400,
        eventLoopLagMs: 6.2,
        trackedSessions: 3,
        workerProcessCount: 5,
        providerProcessCount: 3,
    };

    const macMiniConn = await connectSimulatedMachine({
        machineId: macMiniId,
        token,
        encryptionKey,
        health: macMiniHealth,
        inspectResponse: macMiniInspect,
    });
    const macAirConn = await connectSimulatedMachine({
        machineId: macAirId,
        token,
        encryptionKey,
        health: macAirHealth,
    });

    const sessionMeta = encodeBase64(encryptLegacy({
        path: '/Users/jacky/jacky-github/happy',
        host: 'Mac-mini.local',
        name: 'Mac mini 性能监控验收',
        flavor: 'codex',
        machineId: macMiniId,
        lifecycleState: 'running',
        startedBy: 'terminal',
    }, encryptionKey));
    const sessionRes = await request.post(new URL('/v1/sessions', e2eServerUrl).toString(), {
        data: {
            tag: `system-health-${key}`,
            metadata: sessionMeta,
            agentState: null,
            dataEncryptionKey: null,
        },
        headers,
    });
    expect(sessionRes.ok()).toBe(true);
    const sessionId = (await sessionRes.json() as { session: { id: string } }).session.id;

    return {
        macMiniId,
        macAirId,
        sessionId,
        cleanup: async () => {
            macMiniConn.stop();
            macAirConn.stop();
            await request.post(new URL(`/v1/sessions/${encodeURIComponent(sessionId)}/archive`, e2eServerUrl).toString(), { headers }).catch(() => {});
            await request.delete(new URL(`/v1/sessions/${encodeURIComponent(sessionId)}`, e2eServerUrl).toString(), { headers }).catch(() => {});
            for (const id of [macMiniId, macAirId]) {
                await request.delete(new URL(`/v1/machines/${encodeURIComponent(id)}`, e2eServerUrl).toString(), { headers }).catch(() => {});
            }
        },
    };
}

test.use({ locale: 'zh-CN' });

test('[SYSTEM-HEALTH-01] 默认浅色与 ginghamDark 主题下的系统健康监控面板与机器详情页验收', async ({ page, request }, testInfo) => {
    test.setTimeout(180_000);
    const fixtures = await setupHealthFixtures(request);
    try {
        await hideExpoDevelopmentOverlay(page);
        await page.setViewportSize({ width: 1280, height: 860 });

        // 1. Default Light Theme
        await page.emulateMedia({ colorScheme: 'light' });
        await page.goto(route(`/session/${fixtures.sessionId}`));
        await expect(page.getByTestId('session-message-input')).toBeVisible({ timeout: 120_000 });

        const healthButton = page.getByTestId('sidebar-system-health-button');
        await expect(healthButton).toBeVisible();
        await expect(page.getByTestId('sidebar-system-health-badge')).toBeVisible({ timeout: 20_000 });

        // Open health popover -> initial focus on Close button
        await healthButton.click();
        const popover = page.getByTestId('sidebar-system-health-popover');
        await expect(popover).toBeVisible();
        await expect(page.getByTestId('system-health-alerts-banner')).toBeVisible();
        await expect(page.getByTestId('system-health-machine-switcher')).toBeVisible();
        await expect(page.getByTestId(`system-health-machine-pill-${fixtures.macMiniId}`)).toBeVisible();
        await expect(page.getByTestId(`system-health-machine-pill-${fixtures.macAirId}`)).toBeVisible();
        await expect(page.getByTestId(`system-health-machine-${fixtures.macMiniId}`)).toBeVisible();
        await expect(page.getByTestId(`system-health-machine-${fixtures.macAirId}`)).toHaveCount(0);
        await expect(page.getByTestId('system-health-close-button')).toBeFocused();

        // Trigger real encrypted machine-health-inspect RPC on Mac mini
        await page.getByTestId(`system-health-inspect-${fixtures.macMiniId}`).click();
        await expect(popover.getByText(/发现 6 个未追踪残留 Worker/)).toBeVisible({ timeout: 15_000 });
        await expect(popover.getByText(/#18421/)).toBeVisible();

        // Capture Shot 1: Default Light popover (Alerts + Machine switcher + Mac mini card)
        await page.screenshot({ path: evidencePath(testInfo, '01-default-light-popover.png') });

        // Switch manually to MacBook Air -> swaps single focused machine card cleanly
        await page.getByTestId(`system-health-machine-pill-${fixtures.macAirId}`).click();
        await expect(page.getByTestId(`system-health-machine-${fixtures.macAirId}`)).toBeVisible();
        await expect(page.getByTestId(`system-health-machine-${fixtures.macMiniId}`)).toHaveCount(0);
        await page.screenshot({ path: evidencePath(testInfo, '02-default-light-switched-machine.png') });

        // Escape dismisses popover and restores focus to sidebar trigger
        await page.keyboard.press('Escape');
        await expect(popover).toHaveCount(0);
        await expect(healthButton).toBeFocused();

        // 2. Switch to Gingham Dark theme
        await page.emulateMedia({ colorScheme: 'dark' });
        await page.goto(route('/settings/appearance'));
        await page.getByText('Gingham', { exact: true }).click();
        await expect.poll(() => page.locator('body').evaluate((el) => (
            window.getComputedStyle(el).backgroundColor
        ))).toBe('rgb(18, 24, 33)');

        await page.goto(route(`/session/${fixtures.sessionId}`));
        await expect(page.getByTestId('session-message-input')).toBeVisible({ timeout: 60_000 });
        await expect(page.getByTestId('sidebar-system-health-badge')).toBeVisible({ timeout: 20_000 });

        await healthButton.click();
        await expect(popover).toBeVisible();
        await expect(page.getByTestId('system-health-machine-switcher')).toBeVisible();
        await page.getByTestId(`system-health-inspect-${fixtures.macMiniId}`).click();
        await expect(popover.getByText(/发现 6 个未追踪残留 Worker/)).toBeVisible({ timeout: 15_000 });

        // Capture Shot 3: Gingham Dark popover with machine switcher
        await page.screenshot({ path: evidencePath(testInfo, '03-gingham-dark-popover.png') });

        // Switch to MacBook Air in ginghamDark and back to Mac mini before handoff
        await page.getByTestId(`system-health-machine-pill-${fixtures.macAirId}`).click();
        await expect(page.getByTestId(`system-health-machine-${fixtures.macAirId}`)).toBeVisible();
        await expect(page.getByTestId(`system-health-machine-${fixtures.macMiniId}`)).toHaveCount(0);
        await page.getByTestId(`system-health-machine-pill-${fixtures.macMiniId}`).click();
        await expect(page.getByTestId(`system-health-machine-${fixtures.macMiniId}`)).toBeVisible();

        // 3. Click "详情" handoff -> closes popover & opens /machine/[id] with MachineHealthSection
        await page.getByTestId(`system-health-open-machine-${fixtures.macMiniId}`).click();
        await expect(popover).toHaveCount(0);
        await expect(page).toHaveURL(new RegExp(`/machine/${fixtures.macMiniId}`));
        const machineHealthHeading = page.getByText('主机与 Daemon 健康', { exact: true });
        await expect(machineHealthHeading).toBeVisible({ timeout: 20_000 });
        await page.waitForTimeout(450); // Allow desktop settings modal fade-in transition to settle completely
        await machineHealthHeading.scrollIntoViewIfNeeded();
        await page.screenshot({ path: evidencePath(testInfo, '04-gingham-dark-machine-detail.png') });
    } finally {
        await fixtures.cleanup();
    }
});
