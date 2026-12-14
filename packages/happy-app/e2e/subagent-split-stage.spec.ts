import { expect, test, type APIRequestContext, type Page, type TestInfo } from '@playwright/test';
import fs from 'node:fs';
import path from 'node:path';
import { io, type Socket } from 'socket.io-client';
import { decodeBase64, decryptLegacy, encodeBase64, encryptLegacy } from '../../happy-cli/src/api/encryption';

const authenticatedWebUrl = process.env.HAPPY_E2E_WEB_URL!;
const e2eServerUrl = process.env.HAPPY_E2E_SERVER_URL!;
const evidenceDirectory = process.env.HAPPY_SUBAGENT_EVIDENCE_DIR;
const evidencePhase = process.env.HAPPY_SUBAGENT_EVIDENCE_PHASE ?? 'after';
const recordVideoPacing = process.env.HAPPY_E2E_RECORD === '1';

test.use({ locale: 'zh-CN', viewport: { width: 1600, height: 900 } });

function auth(): { encryptionKey: Uint8Array; token: string } {
    const url = new URL(authenticatedWebUrl);
    const token = url.searchParams.get('dev_token');
    const secret = url.searchParams.get('dev_secret');
    if (!token || !secret || !e2eServerUrl) {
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

function screenshotPath(testInfo: TestInfo, caseName: string): string | null {
    if (!evidenceDirectory) return null;
    fs.mkdirSync(evidenceDirectory, { recursive: true });
    return path.join(evidenceDirectory, `${caseName}-${evidencePhase}.png`);
}

async function pauseForVideo(page: Page, ms = 900): Promise<void> {
    if (recordVideoPacing) {
        await page.waitForTimeout(ms);
    }
}

async function captureCaseScreenshot(page: Page, testInfo: TestInfo, caseName: string): Promise<void> {
    const target = screenshotPath(testInfo, caseName);
    if (!target) return;
    await page.mouse.move(10, 10);
    await page.waitForTimeout(300);
    await page.screenshot({ path: target });
}

async function setAccountLanguage(request: APIRequestContext, preferredLanguage: string): Promise<void> {
    const { token, encryptionKey } = auth();
    const headers = {
        Authorization: `Bearer ${token}`,
        'X-Happy-Client': 'playwright-subagent-split',
    };
    const getRes = await request.get(new URL('/v1/account/settings', e2eServerUrl).toString(), { headers });
    expect(getRes.ok()).toBe(true);
    const current = await getRes.json() as { settingsVersion: number };
    const postRes = await request.post(new URL('/v1/account/settings', e2eServerUrl).toString(), {
        headers,
        data: {
            expectedVersion: current.settingsVersion,
            settings: encodeBase64(encryptLegacy({ preferredLanguage }, encryptionKey)),
        },
    });
    expect(postRes.ok()).toBe(true);
}

async function createOnlineMachineWithDelegationRpc(
    request: APIRequestContext,
    machineId: string,
    tasksById: () => Map<string, Record<string, unknown>>,
): Promise<{ dispose: () => void; pulseAlive: () => void }> {
    const { token, encryptionKey } = auth();
    const machineMetadata = {
        delegation: 1,
        delegationRoles: 1,
        delegationGovernance: 1,
        host: 'paws-e2e.local',
        displayName: 'paws-e2e.local',
        platform: 'darwin',
        happyCliVersion: 'e2e-fixture',
        homeDir: '/Users/e2e',
        happyHomeDir: '/Users/e2e/.happy',
    };
    const createRes = await request.post(new URL('/v1/machines', e2eServerUrl).toString(), {
        data: {
            id: machineId,
            metadata: encodeBase64(encryptLegacy(machineMetadata, encryptionKey)),
            dataEncryptionKey: null,
        },
        headers: {
            Authorization: `Bearer ${token}`,
            'X-Happy-Client': 'playwright-subagent-split',
        },
    });
    expect(createRes.ok()).toBe(true);

    const socket: Socket = io(e2eServerUrl, {
        auth: { token, clientType: 'machine-scoped', machineId, happyClient: 'playwright-subagent-split' },
        autoConnect: false,
        path: '/v1/updates',
        reconnection: false,
        transports: ['websocket'],
    });
    await new Promise<void>((resolve, reject) => {
        const timeout = setTimeout(() => reject(new Error('Machine socket connect timeout')), 10_000);
        socket.once('connect_error', (err: Error) => { clearTimeout(timeout); reject(err); });
        socket.once('connect', () => { clearTimeout(timeout); resolve(); });
        socket.connect();
    });

    const method = `${machineId}:delegation`;
    const pulseAlive = () => {
        socket.emit('machine-alive', { machineId, time: Date.now() });
    };
    pulseAlive();
    socket.emit('rpc-register', { method });
    const keepAlive = setInterval(pulseAlive, 500);

    socket.on('rpc-request', (data: { method: string; params: string }, callback: (response: string) => void) => {
        if (data.method !== method) {
            callback(encodeBase64(encryptLegacy({ success: false, error: 'Method not found' }, encryptionKey)));
            return;
        }
        try {
            const req = decryptLegacy(decodeBase64(data.params), encryptionKey) as { action?: string; taskId?: string } | null;
            if (req?.action === 'read' && req.taskId) {
                const task = tasksById().get(req.taskId);
                if (task) {
                    callback(encodeBase64(encryptLegacy({ success: true, task }, encryptionKey)));
                    return;
                }
            }
            callback(encodeBase64(encryptLegacy({ success: false, error: 'Task not found' }, encryptionKey)));
        } catch (err) {
            callback(encodeBase64(encryptLegacy({
                success: false,
                error: err instanceof Error ? err.message : 'RPC error',
            }, encryptionKey)));
        }
    });

    return {
        pulseAlive,
        dispose: () => {
            clearInterval(keepAlive);
            socket.close();
        },
    };
}

async function createSession(
    request: APIRequestContext,
    metadataObj: Record<string, unknown>,
): Promise<{ id: string; metadataVersion: number }> {
    const { token, encryptionKey } = auth();
    const metadata = encodeBase64(encryptLegacy(metadataObj, encryptionKey));
    const response = await request.post(new URL('/v1/sessions', e2eServerUrl).toString(), {
        data: {
            tag: `subagent-split-${Date.now()}-${Math.random()}`,
            metadata,
            agentState: null,
            dataEncryptionKey: null,
        },
        headers: {
            Authorization: `Bearer ${token}`,
            'X-Happy-Client': 'playwright-subagent-split',
        },
    });
    expect(response.ok()).toBe(true);
    const body = await response.json() as { session: { id: string; metadataVersion?: number } };
    return { id: body.session.id, metadataVersion: body.session.metadataVersion ?? 1 };
}

async function updateSessionMetadata(
    sessionId: string,
    expectedVersion: number,
    metadataObj: Record<string, unknown>,
): Promise<void> {
    const { token, encryptionKey } = auth();
    const socket = io(e2eServerUrl, {
        auth: { token, clientType: 'session-scoped', sessionId, happyClient: 'playwright-subagent-split' },
        autoConnect: false,
        path: '/v1/updates',
        reconnection: false,
        transports: ['websocket'],
    });
    await new Promise<void>((resolve, reject) => {
        const timeout = setTimeout(() => reject(new Error('Socket connect timeout')), 10_000);
        socket.once('connect_error', (err: Error) => { clearTimeout(timeout); reject(err); });
        socket.once('connect', () => { clearTimeout(timeout); resolve(); });
        socket.connect();
    });
    try {
        const ack = await socket.timeout(10_000).emitWithAck('update-metadata', {
            sid: sessionId,
            expectedVersion,
            metadata: encodeBase64(encryptLegacy(metadataObj, encryptionKey)),
        }) as { result?: string };
        expect(ack?.result).toBe('success');
    } finally {
        socket.close();
    }
}

async function keepSessionAlive(sessionId: string): Promise<{ dispose: () => void; pulse: () => void }> {
    const { token } = auth();
    const socket: Socket = io(e2eServerUrl, {
        auth: { token, clientType: 'session-scoped', sessionId, happyClient: 'playwright-subagent-split' },
        autoConnect: false,
        path: '/v1/updates',
        reconnection: false,
        transports: ['websocket'],
    });
    await new Promise<void>((resolve, reject) => {
        const timeout = setTimeout(() => reject(new Error('Session keep-alive connect timeout')), 10_000);
        socket.once('connect_error', (err: Error) => { clearTimeout(timeout); reject(err); });
        socket.once('connect', () => { clearTimeout(timeout); resolve(); });
        socket.connect();
    });
    const pulse = () => {
        socket.emit('session-alive', { sid: sessionId, time: Date.now() });
    };
    pulse();
    const timer = setInterval(pulse, 500);
    return {
        pulse,
        dispose: () => {
            clearInterval(timer);
            socket.close();
        },
    };
}

async function appendMessages(
    request: APIRequestContext,
    sessionId: string,
    envelopes: Array<Record<string, unknown>>,
): Promise<void> {
    const { token, encryptionKey } = auth();
    const response = await request.post(
        new URL(`/v3/sessions/${encodeURIComponent(sessionId)}/messages`, e2eServerUrl).toString(),
        {
            data: {
                messages: envelopes.map((envelope, index) => ({
                    content: encodeBase64(encryptLegacy({ role: 'session', content: envelope }, encryptionKey)),
                    localId: `subagent-split-msg-${Date.now()}-${index}-${Math.random()}`,
                })),
            },
            headers: {
                Authorization: `Bearer ${token}`,
                'X-Happy-Client': 'playwright-subagent-split',
            },
        },
    );
    expect(response.ok()).toBe(true);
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
}

test('delegated tasks open in Orca split stage, auto-split on 2nd click, tile 2x2 on one click, embed live child session, and persist across reload', async ({ page, request }, testInfo) => {
    test.setTimeout(150_000);
    const baseTime = Date.now() - 10_000;
    const machineId = `machine-subagent-split-${Date.now()}`;
    const fullTasksById = new Map<string, Record<string, unknown>>();

    await setAccountLanguage(request, 'zh-Hans');
    const machine = await createOnlineMachineWithDelegationRpc(request, machineId, () => fullTasksById);
    const liveDisposers: Array<() => void> = [machine.dispose];
    const pulseAllAlive: Array<() => void> = [machine.pulseAlive];

    try {
        // Create a live child session owned by the same account so Task 1 exposes the [实时会话] tab.
        const childSession = await createSession(request, {
            path: '/workspace/subagent-split-demo',
            host: 'paws-e2e.local',
            machineId,
            name: 'Codex 只读复审子会话',
            summary: { text: 'Codex 只读复审子会话', updatedAt: baseTime },
            flavor: 'codex',
            lifecycleState: 'running',
            startedBy: 'terminal',
        });
        const childAlive = await keepSessionAlive(childSession.id);
        liveDisposers.push(childAlive.dispose);
        pulseAllAlive.push(childAlive.pulse);
        await appendMessages(request, childSession.id, [
            {
                id: 'child-msg-1',
                time: baseTime + 50,
                role: 'agent',
                turn: 'child-turn-1',
                ev: {
                    t: 'text',
                    text: '架构复审实时进展：\n- 2×2 平衡网格在 1040px+ 舞台宽度下对称分配。\n- PanelTabs 跨窗格 idPrefix 隔离已通过核验。',
                },
            },
        ]);

        const parentMetaBase = {
            path: '/workspace/subagent-split-demo',
            host: 'paws-e2e.local',
            machineId,
            name: '多代理分屏 E2E 主会话',
            summary: { text: '多代理分屏 E2E 主会话', updatedAt: baseTime },
            flavor: 'codex',
            currentOperatingModeCode: 'default',
            models: [{ code: 'gpt-6.3-astra', value: 'gpt-6.3-astra' }],
            currentModelCode: 'gpt-6.3-astra',
            lifecycleState: 'running',
            startedBy: 'terminal',
            capabilities: { delegation: 1 },
        };
        const parent = await createSession(request, parentMetaBase);
        const parentAlive = await keepSessionAlive(parent.id);
        liveDisposers.push(parentAlive.dispose);
        pulseAllAlive.push(parentAlive.pulse);

        await appendMessages(request, parent.id, [
            {
                id: 'parent-msg-1',
                time: baseTime,
                role: 'user',
                turn: 'turn-1',
                ev: { t: 'text', text: '请把这次分屏舞台改造拆给 4 个并行评审子代理检查：架构审查、安全核查、单测核验、综合裁决。' },
            },
            {
                id: 'parent-msg-2',
                time: baseTime + 100,
                role: 'agent',
                turn: 'turn-1',
                ev: { t: 'text', text: '已并行派发 4 个委派子代理，点击任意条目或使用右上角「右侧平铺」即可同屏对比所有子代理进展。' },
            },
        ]);

        const tasks = [
            {
                id: 'task-rev-1',
                parentSessionId: parent.id,
                childSessionId: childSession.id,
                title: '复审 1 · 架构审查',
                roleName: 'Codex 复审',
                agent: 'codex',
                model: 'gpt-6.3-astra',
                effort: 'high',
                version: 1,
                status: 'running',
                startedAt: baseTime + 200,
                updatedAt: baseTime + 400,
                resultAvailable: false,
            },
            {
                id: 'task-rev-2',
                parentSessionId: parent.id,
                title: '复审 2 · 安全核查',
                roleName: 'AGY 复审',
                agent: 'antigravity',
                model: 'gemini-4-neon',
                version: 1,
                status: 'running',
                startedAt: baseTime + 210,
                updatedAt: baseTime + 410,
                resultAvailable: false,
            },
            {
                id: 'task-rev-3',
                parentSessionId: parent.id,
                title: '复审 3 · 单测核验',
                roleName: 'Codex 单测',
                agent: 'codex',
                model: 'gpt-6.3-astra',
                version: 2,
                status: 'completed',
                startedAt: baseTime + 220,
                updatedAt: baseTime + 420,
                finishedAt: baseTime + 420,
                resultAvailable: true,
            },
            {
                id: 'task-rev-4',
                parentSessionId: parent.id,
                title: '复审 4 · 综合裁决',
                roleName: '裁判',
                agent: 'antigravity',
                model: 'gemini-4-neon',
                version: 3,
                status: 'running',
                startedAt: baseTime + 230,
                updatedAt: baseTime + 430,
                resultAvailable: false,
            },
        ];

        const task1Prompt = '对右侧分屏舞台路由、Orca 2×2 平衡网格布局算法以及子会话嵌入渲染执行只读架构复审，确认主会话草稿持久化与多窗格焦点同步无回归。';
        const task2Prompt = [
            '对跨会话隔离与权限边界执行逐项安全核查：',
            '1. 确认嵌入子会话严格校验证明归属同一账号且禁止自嵌套（liveChildSessionId !== parentSessionId）。',
            '2. 确认已归档或隐藏子会话不会重新暴露在分屏实时会话标签中。',
            '3. 确认角色配置（agent-roles / role-detail）依然保留在单栏设置抽屉中，不混入会话分屏。',
            '4. 确认「继续补充」动作回切到主会话输入框，不直接向只读子任务发消息。',
            '5. 确认草稿持久化序列化白名单拒绝非法类型或越界节点。',
            '6. 输出逐条通过/阻断结论与最小复现路径。',
        ].join('\n');
        const task3Prompt = '核验 splitPaneTree、useSideChatWorkspaceStore、DelegationPanel、SubagentInspectorPanel 与 SessionView 全部 Vitest 回归套件及 TypeScript 零错误编译。';
        const task3Result = '✅ 全部 31 组单测（408/408）与 tsc --noEmit 通过。\n\n- 覆盖 1→2→3→4 自动均衡网格与窄屏退化策略。\n- 覆盖刷新恢复、关闭单格、收起清理「已分屏」状态与角色抽屉回切。';
        const task4Prompt = '汇总前 3 路子代理意见，针对修订预算上限（v3/3）生成人工拍板决策门摘要。';

        fullTasksById.set('task-rev-1', {
            ...tasks[0],
            prompt: task1Prompt,
            context: '仅作只读架构审查，输出 P0/P1/P2 分级结论。',
            history: [{
                version: 1,
                prompt: task1Prompt,
                status: 'running',
                startedAt: baseTime + 200,
                updatedAt: baseTime + 400,
            }],
        });
        fullTasksById.set('task-rev-2', {
            ...tasks[1],
            prompt: task2Prompt,
            context: '重点核对自嵌套防护、归档会话隐藏与草稿白名单校验。',
            history: [{
                version: 1,
                prompt: task2Prompt,
                status: 'running',
                startedAt: baseTime + 210,
                updatedAt: baseTime + 410,
            }],
        });
        fullTasksById.set('task-rev-3', {
            ...tasks[2],
            prompt: task3Prompt,
            result: { text: task3Result },
            history: [{
                version: 2,
                prompt: task3Prompt,
                status: 'completed',
                startedAt: baseTime + 220,
                updatedAt: baseTime + 420,
                finishedAt: baseTime + 420,
                result: { text: task3Result },
            }],
        });
        fullTasksById.set('task-rev-4', {
            ...tasks[3],
            prompt: task4Prompt,
            effectiveMaxVersions: 3,
            diffStats: {
                filesChanged: 33,
                insertions: 2334,
                deletions: 110,
            },
            decisionGate: {
                gateId: 'gate-rev-4',
                reason: 'revision-limit-reached',
                headline: '已达默认修订上限（v3/3），请确认是否接受当前方案或追加 1 轮',
                blockingFindings: [{
                    id: 'P1-1',
                    severity: 'P1',
                    title: '窄屏降级阈值需实机验证 1040px 与 760px 两档断点',
                    impact: '确认 1440px 与 1280px 桌面窗口下右侧格宽保持可读。',
                }],
                recommendedAction: 'accept',
                createdAt: baseTime + 430,
            },
            history: [{
                version: 3,
                prompt: task4Prompt,
                status: 'running',
                startedAt: baseTime + 230,
                updatedAt: baseTime + 430,
            }],
        });

        await updateSessionMetadata(parent.id, parent.metadataVersion, {
            ...parentMetaBase,
            delegationV2: {
                version: 2,
                roles: [],
                tasks,
            },
            delegationGovernanceV1: {
                version: 1,
                tasks: [{
                    taskId: 'task-rev-4',
                    parentSessionId: parent.id,
                    version: 3,
                    maxVersions: 3,
                    maxRevisions: 2,
                    approvedExtraRevisions: 0,
                    severityGate: 'p0-p1-block',
                    awaitingDecision: true,
                    gateId: 'gate-rev-4',
                    gateReason: 'revision-limit-reached',
                    gateHeadline: '已达默认修订上限（v3/3），请人工拍板',
                    recommendedAction: 'accept',
                    verdictCounts: { p0: 0, p1: 1, p2: 0 },
                    updatedAt: baseTime + 430,
                }],
            },
        });

        await prepareBrowser(page);
        await page.goto(authenticatedRoute(`/session/${parent.id}`));

        expect(await page.evaluate(() => window.devicePixelRatio)).toBe(1);
        await expect.poll(() => page.locator('body').evaluate((el) => (
            window.getComputedStyle(el).backgroundColor
        ))).toBe('rgb(18, 24, 33)');

        // Wait for delegated task group to render in Main Chat
        await expect(page.getByTestId('delegated-task-group')).toBeVisible({ timeout: 30_000 });
        await expect(page.getByTestId('activity-subagent-task-rev-1')).toBeVisible();
        if (evidencePhase === 'after') {
            await expect(page.getByTestId('subagent-activity-group-tile')).toBeVisible();
        } else {
            await expect(page.getByTestId('subagent-activity-group-tile')).toHaveCount(0);
        }
        // Ensure browser websocket has received machine-alive & session-alive before opening delegation tasks.
        for (const pulse of pulseAllAlive) pulse();
        await page.waitForTimeout(700);
        await pauseForVideo(page, 800);

        // ── Case 1: Click 1st delegated task ──
        await page.getByTestId('activity-subagent-task-rev-1').click();
        if (evidencePhase === 'after') {
            await expect(page.getByTestId('sidechat-split-stage')).toBeVisible({ timeout: 15_000 });
            await expect(page.getByTestId('sidechat-tab-sc-delegated-task-rev-1')).toBeVisible();
            await expect(page.getByTestId('sidechat-tab-status-sc-delegated-task-rev-1')).toHaveAttribute('data-status', 'running');
            await expect(page.getByTestId('delegation-panel-back')).toHaveCount(0);
            await expect(page.getByTestId('delegation-live-session')).toBeVisible({ timeout: 15_000 });
            // Delegated live child stream is read-only: must not render an embedded composer input box.
            await expect(page.getByTestId('delegation-live-session').getByTestId('session-message-input')).toHaveCount(0);
            await expect(page.getByText('架构复审实时进展')).toBeVisible({ timeout: 15_000 });
            await expect(page.getByTestId('activity-subagent-open-task-rev-1')).toBeVisible();
        } else {
            await expect(page.getByTestId('delegation-task-inspector')).toBeVisible({ timeout: 15_000 });
            await expect(page.getByTestId('delegation-panel-back')).toBeVisible();
            await expect(page.getByTestId('delegation-task-inspector')).toContainText('右侧分屏舞台路由', { timeout: 15_000 });
            await expect(page.getByTestId('sidechat-split-stage')).toHaveCount(0);
            await expect(page.getByTestId('delegation-live-session')).toHaveCount(0);
            await expect(page.getByTestId('activity-subagent-open-task-rev-1')).toHaveCount(0);
        }
        await captureCaseScreenshot(page, testInfo, 'case-1-open-live-split');
        await pauseForVideo(page, 1000);

        // ── Case 2: Click 2nd delegated task -> auto-split 2nd right pane vs overwrite drawer ──
        await page.getByTestId('activity-subagent-task-rev-2').click();
        if (evidencePhase === 'after') {
            await expect(page.getByTestId('sidechat-tab-sc-delegated-task-rev-2')).toBeVisible({ timeout: 10_000 });
            await expect(page.locator('[data-testid="sidechat-workspace"]:visible')).toHaveCount(2);
            await expect(page.getByTestId('delegation-task-prompt')).toContainText('跨会话隔离', { timeout: 15_000 });
            await expect(page.getByTestId('delegation-task-error')).toHaveCount(0);
            await expect(page.getByTestId('activity-subagent-open-task-rev-2')).toBeVisible();
        } else {
            await expect(page.getByTestId('delegation-task-inspector')).toBeVisible({ timeout: 15_000 });
            await expect(page.getByTestId('delegation-task-inspector')).toContainText('跨会话隔离', { timeout: 15_000 });
            await expect(page.getByTestId('delegation-task-inspector')).toHaveCount(1);
        }
        await captureCaseScreenshot(page, testInfo, 'case-2-second-click-autosplit');
        await pauseForVideo(page, 1000);

        // ── Case 3: One-click "Tile right" -> symmetric 2x2 grid vs single-task drawer on Task 4 ──
        if (evidencePhase === 'after') {
            await page.getByTestId('subagent-activity-group-tile').click();
            await expect(page.locator('[data-testid="sidechat-workspace"]:visible')).toHaveCount(4, { timeout: 10_000 });
            await expect(page.getByTestId('sidechat-tab-status-sc-delegated-task-rev-3')).toHaveAttribute('data-status', 'completed');
            await expect(page.getByTestId('sidechat-tab-status-sc-delegated-task-rev-4')).toHaveAttribute('data-status', 'attention');
            await expect(page.getByTestId('sidechat-tab-badge-sc-delegated-task-rev-4')).toContainText('v3/3');
            await expect(page.getByTestId('delegation-result-text')).toContainText('408/408', { timeout: 15_000 });
            await expect(page.getByTestId('delegation-decision-gate')).toBeVisible({ timeout: 15_000 });
            await expect(page.getByTestId('delegation-gate-accept')).toBeVisible({ timeout: 15_000 });
            await expect(page.getByTestId('delegation-task-error')).toHaveCount(0);

            const rects = await page.locator('[data-testid="sidechat-workspace"]:visible').evaluateAll((els) =>
                els.map((el) => {
                    const r = el.getBoundingClientRect();
                    const paneEl = el.closest('[data-split-pane]');
                    const activeTab = paneEl?.querySelector('[data-split-tab-pill][data-split-tab-active="true"]')?.getAttribute('data-split-tab-pill') ?? '';
                    return {
                        activeTab,
                        x: Math.round(r.x / 10) * 10,
                        y: Math.round(r.y / 10) * 10,
                        width: Math.round(r.width),
                        height: Math.round(r.height),
                    };
                }),
            );
            expect(new Set(rects.map(r => r.x)).size).toBe(2);
            expect(new Set(rects.map(r => r.y)).size).toBe(2);
            for (const r of rects) {
                expect(r.width).toBeGreaterThanOrEqual(340);
                expect(r.height).toBeGreaterThanOrEqual(340);
            }
            // Verify natural reading order: top row [1 | 2], bottom row [3 | 4]
            const orderedTabs = await page.evaluate(() => {
                const cards = Array.from(document.querySelectorAll('[data-testid^="split-pane-chrome-"]'))
                    .filter(el => el.getAttribute('data-split-pane') !== 'pane-main')
                    .map(el => {
                        const r = el.getBoundingClientRect();
                        const pill = el.querySelector('[data-split-tab-pill][data-split-tab-active="true"]');
                        return {
                            activeTab: pill?.getAttribute('data-split-tab-pill') ?? '',
                            x: Math.round(r.x / 10) * 10,
                            y: Math.round(r.y / 10) * 10,
                        };
                    });
                return cards.sort((a, b) => (a.y - b.y) || (a.x - b.x)).map(c => c.activeTab);
            });
            expect(orderedTabs).toEqual([
                'sc-delegated-task-rev-1',
                'sc-delegated-task-rev-2',
                'sc-delegated-task-rev-3',
                'sc-delegated-task-rev-4',
            ]);
            // Verify zero horizontal clipping on all 4 pane tab pills & Pane 1's 4-tab PanelTabs
            const overflowReport = await page.evaluate(() => {
                const pills = Array.from(document.querySelectorAll('[data-split-tab-pill^="sc-delegated-"]'));
                const clippedPills: string[] = [];
                for (const pill of pills) {
                    const strip = pill.parentElement;
                    if (!strip) continue;
                    const pr = pill.getBoundingClientRect();
                    const sr = strip.getBoundingClientRect();
                    if (pr.right > sr.right + 1.5 || pr.left < sr.left - 1.5) {
                        clippedPills.push(`${pill.getAttribute('data-split-tab-pill')}: pill=${Math.round(pr.width)} strip=${Math.round(sr.width)}`);
                    }
                }
                const liveTab = document.getElementById('delegation-task-rev-1-result-tab');
                const livePane = liveTab?.closest('[data-testid="delegation-task-inspector"]');
                let liveTabsClipped = false;
                if (liveTab && livePane) {
                    liveTabsClipped = liveTab.getBoundingClientRect().right > livePane.getBoundingClientRect().right - 2;
                }
                return { clippedPills, liveTabsClipped };
            });
            expect(overflowReport.clippedPills).toEqual([]);
            expect(overflowReport.liveTabsClipped).toBe(false);
        } else {
            await page.getByTestId('activity-subagent-task-rev-4').click();
            await expect(page.getByTestId('delegation-task-inspector')).toBeVisible({ timeout: 15_000 });
            await expect(page.getByTestId('delegation-decision-gate')).toBeVisible({ timeout: 15_000 });
            await expect(page.getByTestId('delegation-task-inspector')).toHaveCount(1);
        }
        await captureCaseScreenshot(page, testInfo, 'case-3-tile-2x2-grid');
        await pauseForVideo(page, 1200);

        if (evidencePhase !== 'after') {
            return;
        }

        // ── Case 4: Reload page -> 2x2 subagent split layout restores cleanly from persistence ──
        await page.reload();
        for (const pulse of pulseAllAlive) pulse();
        await expect(page.getByTestId('sidechat-split-stage')).toBeVisible({ timeout: 30_000 });
        await expect(page.locator('[data-testid="sidechat-workspace"]:visible')).toHaveCount(4, { timeout: 15_000 });
        await expect(page.getByTestId('sidechat-tab-sc-delegated-task-rev-1')).toBeVisible();
        await expect(page.getByTestId('sidechat-tab-sc-delegated-task-rev-4')).toBeVisible();
        await expect(page.getByText('架构复审实时进展')).toBeVisible({ timeout: 15_000 });
        await expect(page.getByTestId('delegation-decision-gate')).toBeVisible({ timeout: 15_000 });
        await expect(page.getByTestId('delegation-task-error')).toHaveCount(0);
        await pauseForVideo(page, 1000);

        // ── Case 5: Closing one tab removes its pane while leaving the remaining 3 panes visible ──
        await page.getByTestId('sidechat-tab-close-sc-delegated-task-rev-4').click();
        await expect(page.locator('[data-testid="sidechat-workspace"]:visible')).toHaveCount(3, { timeout: 10_000 });
        await expect(page.getByTestId('sidechat-tab-sc-delegated-task-rev-4')).toHaveCount(0);
        await pauseForVideo(page, 900);

        // ── Case 6: Collapsing split clears "已分屏" pills on Main Chat rows ──
        await page.getByTestId('sidechat-collapse-split').click();
        await expect(page.getByTestId('sidechat-split-stage')).toBeHidden({ timeout: 10_000 });
        await expect(page.getByTestId('activity-subagent-open-task-rev-1')).toHaveCount(0);
        await pauseForVideo(page, 900);
    } finally {
        for (const dispose of liveDisposers) dispose();
    }
});

test('responsive desktop breakpoints: 1440x900 2x2 zero-overflow and 1280x720 graceful 1x2 degradation', async ({ page, request }) => {
    test.skip(Boolean(evidenceDirectory), 'Only run separate responsive breakpoint check outside single-video evidence capture');
    test.setTimeout(120_000);
    const baseTime = Date.now() - 10_000;
    const machineId = `machine-subagent-bp-${Date.now()}`;
    const fullTasksById = new Map<string, Record<string, unknown>>();
    await setAccountLanguage(request, 'zh-Hans');
    const machine = await createOnlineMachineWithDelegationRpc(request, machineId, () => fullTasksById);
    const disposers: Array<() => void> = [machine.dispose];
    try {
        const parentMetaBase = {
            path: '/workspace/subagent-split-demo',
            host: 'paws-e2e.local',
            machineId,
            name: '断点降级核验会话',
            summary: { text: '断点降级核验会话', updatedAt: baseTime },
            flavor: 'codex',
            lifecycleState: 'running',
            startedBy: 'terminal',
            capabilities: { delegation: 1 },
        };
        const parent = await createSession(request, parentMetaBase);
        const parentAlive = await keepSessionAlive(parent.id);
        disposers.push(parentAlive.dispose);
        await appendMessages(request, parent.id, [
            { id: 'bp-msg-1', time: baseTime, role: 'user', turn: 'bp-1', ev: { t: 'text', text: '测试 1440x900 与 1280x720 断点行为。' } },
        ]);
        const tasks = [1, 2, 3, 4].map((idx) => {
            const tObj = {
                id: `bp-task-${idx}`,
                parentSessionId: parent.id,
                title: `复审 ${idx} · 断点检查`,
                roleName: `角色 ${idx}`,
                agent: idx % 2 === 0 ? 'antigravity' : 'codex',
                model: idx % 2 === 0 ? 'gemini-4-neon' : 'gpt-6.3-astra',
                version: 1,
                status: 'running',
                startedAt: baseTime + idx * 10,
                updatedAt: baseTime + idx * 10,
                resultAvailable: false,
            };
            fullTasksById.set(tObj.id, {
                ...tObj,
                prompt: `检查断点 ${idx} 的窗格可读性与零横向溢出。`,
                history: [{ version: 1, prompt: `检查断点 ${idx}`, status: 'running', startedAt: baseTime, updatedAt: baseTime }],
            });
            return tObj;
        });
        await updateSessionMetadata(parent.id, parent.metadataVersion, {
            ...parentMetaBase,
            delegationV2: { version: 2, roles: [], tasks },
        });

        await prepareBrowser(page);
        // 1) 1440x900 with left sidebar open (stageWidth ~1032px < 1040px): degrades gracefully to 1x2 roomy stack (>= 440px wide)
        await page.setViewportSize({ width: 1440, height: 900 });
        await page.goto(authenticatedRoute(`/session/${parent.id}`));
        await expect(page.getByTestId('subagent-activity-group-tile')).toBeVisible({ timeout: 30_000 });
        machine.pulseAlive();
        parentAlive.pulse();
        await page.waitForTimeout(500);
        await page.getByTestId('subagent-activity-group-tile').click();
        await expect(page.locator('[data-testid="sidechat-workspace"]:visible')).toHaveCount(2, { timeout: 10_000 });
        const widths1440Open = await page.locator('[data-testid="sidechat-workspace"]:visible').evaluateAll(els =>
            els.map(el => Math.round(el.getBoundingClientRect().width)),
        );
        for (const w of widths1440Open) {
            expect(w).toBeGreaterThanOrEqual(440);
        }

        // Collapsing left sessions sidebar at 1440x900 reclaims ~360px -> re-tiling expands cleanly into 2x2 (>= 380px per pane)
        await page.getByRole('button', { name: /取消固定|收起.*侧|Unpin sessions sidebar/i }).first().click();
        await page.waitForTimeout(300);
        await page.getByTestId('subagent-activity-group-tile').click();
        await expect(page.locator('[data-testid="sidechat-workspace"]:visible')).toHaveCount(4, { timeout: 10_000 });
        const widths1440Collapsed = await page.locator('[data-testid="sidechat-workspace"]:visible').evaluateAll(els =>
            els.map(el => Math.round(el.getBoundingClientRect().width)),
        );
        for (const w of widths1440Collapsed) {
            expect(w).toBeGreaterThanOrEqual(380);
        }

        // 2) 1280x720 with left sidebar restored (stageWidth ~872px < 1040px): gracefully caps at 2 vertical right panes
        await page.getByRole('button', { name: /固定.*侧|展开.*侧|Pin sessions sidebar/i }).first().click();
        await page.waitForTimeout(200);
        await page.getByTestId('sidechat-collapse-split').click();
        await expect(page.getByTestId('sidechat-split-stage')).toBeHidden({ timeout: 10_000 });
        await page.setViewportSize({ width: 1280, height: 720 });
        // Navigate to a fresh session so saved 2x2 tree from 1440 doesn't carry over
        const parentNarrow = await createSession(request, parentMetaBase);
        const narrowAlive = await keepSessionAlive(parentNarrow.id);
        disposers.push(narrowAlive.dispose);
        await appendMessages(request, parentNarrow.id, [
            { id: 'bpn-msg-1', time: baseTime, role: 'user', turn: 'bpn-1', ev: { t: 'text', text: '测试 1280x720 窄屏自动降级。' } },
        ]);
        const narrowTasks = tasks.map(item => ({ ...item, parentSessionId: parentNarrow.id }));
        await updateSessionMetadata(parentNarrow.id, parentNarrow.metadataVersion, {
            ...parentMetaBase,
            delegationV2: { version: 2, roles: [], tasks: narrowTasks },
        });
        await page.goto(authenticatedRoute(`/session/${parentNarrow.id}`));
        await expect(page.getByTestId('subagent-activity-group-tile')).toBeVisible({ timeout: 30_000 });
        await page.getByTestId('subagent-activity-group-tile').click();
        await expect(page.locator('[data-testid="sidechat-workspace"]:visible')).toHaveCount(2, { timeout: 10_000 });
        const widths1280 = await page.locator('[data-testid="sidechat-workspace"]:visible').evaluateAll(els =>
            els.map(el => Math.round(el.getBoundingClientRect().width)),
        );
        for (const w of widths1280) {
            expect(w).toBeGreaterThanOrEqual(380);
        }
    } finally {
        for (const dispose of disposers) dispose();
    }
});
