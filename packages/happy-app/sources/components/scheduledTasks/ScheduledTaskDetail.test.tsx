// @vitest-environment jsdom
import * as React from 'react';
import { act } from 'react';
// @ts-expect-error react-test-renderer has no declarations in this workspace.
import TestRenderer from 'react-test-renderer';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { ScheduledRun } from '@slopus/happy-wire';
import type { DecryptedScheduledTask } from '@/sync/scheduledTasks';
import type { Machine } from '@/sync/storageTypes';
import { appThemes } from '@/themePacks';
import { ScheduledTaskDetail, type ScheduledTaskDetailProps } from './ScheduledTaskDetail';

const themeState = vi.hoisted(() => ({
    current: null as unknown as (typeof appThemes)[keyof typeof appThemes],
}));

vi.mock('react-native', () => ({
    Platform: { OS: 'web', select: (spec: Record<string, unknown>) => spec.web ?? spec.default },
    View: 'View',
    Text: 'Text',
    Pressable: 'Pressable',
    ActivityIndicator: 'ActivityIndicator',
}));
vi.mock('@expo/vector-icons', () => ({ Ionicons: 'Ionicons' }));
vi.mock('react-native-unistyles', () => ({
    StyleSheet: {
        create: (factory: (theme: unknown) => unknown) => new Proxy({}, {
            get(_target, prop) {
                const styles = factory(themeState.current) as Record<string | symbol, unknown>;
                return styles[prop];
            },
        }),
        hairlineWidth: 1,
    },
    useUnistyles: () => ({ theme: themeState.current }),
}));
vi.mock('@/components/Switch', () => ({ Switch: 'Switch' }));
vi.mock('@/modal', () => ({ Modal: { confirm: vi.fn().mockResolvedValue(true) } }));
vi.mock('@/text', () => ({
    t: (key: string, params?: Record<string, unknown>) => params ? `${key}:${JSON.stringify(params)}` : key,
}));
vi.mock('@/utils/machineUtils', () => ({
    isMachineOnline: (machine: { active: boolean }) => machine.active,
}));

const LONG_DIRECTORY = '/Volumes/ZHITAI TiPlus7100s/Development/jacky-github/michael-damaige-gallery--link-download';

function makeMachine(overrides: Partial<Machine> = {}): Machine {
    return {
        id: 'mac-mini',
        seq: 1,
        createdAt: 1,
        updatedAt: 1,
        active: true,
        activeAt: 1,
        metadata: {
            host: 'mac-mini.local',
            platform: 'darwin',
            happyCliVersion: '1.0.0',
            happyHomeDir: '/Users/jacky/.happy',
            homeDir: '/Users/jacky',
            displayName: 'Mac Mini',
            scheduledTasks: 1,
            scheduledTasksGenericWebhook: 1,
        },
        metadataVersion: 1,
        daemonState: null,
        daemonStateVersion: 0,
        ...overrides,
    };
}

function makeTask(overrides: Partial<DecryptedScheduledTask> = {}): DecryptedScheduledTask {
    return {
        id: '00000000-0000-4000-8000-000000000001',
        machineId: 'mac-mini',
        rule: { type: 'daily', time: '21:00', timezone: 'Asia/Shanghai' },
        encryptedConfig: 'cipher',
        enabled: true,
        newChatEachRun: true,
        notificationPolicy: 'important',
        version: 1,
        nextAt: 1_700_000_000_000 + 6 * 3_600_000,
        createdAt: 1,
        updatedAt: 1,
        activeRunId: null,
        bindingVersion: 0,
        conversationSessionId: null,
        runCount: 3,
        config: {
            title: '大麦哥图集 · 每日自动追更上线',
            prompt: '执行同步脚本并汇报结果',
            directory: LONG_DIRECTORY,
            agent: 'codex',
            model: 'gpt-6.2-sol',
            effort: 'high',
            permissionMode: 'yolo',
        },
        ...overrides,
    };
}

function makeRun(overrides: Partial<ScheduledRun> = {}): ScheduledRun {
    return {
        id: '00000000-0000-4000-8000-000000000010',
        taskId: '00000000-0000-4000-8000-000000000001',
        machineId: 'mac-mini',
        scheduledAt: 1_700_000_000_000,
        createdAt: 1_700_000_000_000,
        updatedAt: 1_700_000_000_000,
        status: 'completed',
        trigger: 'manual',
        encryptedConfig: 'cipher',
        newChatEachRun: true,
        bindingVersion: 0,
        notificationPolicy: 'important',
        claimId: null,
        sessionId: 'session-run-1',
        turnId: null,
        startedAt: 1_700_000_000_000,
        finishedAt: 1_700_000_300_000,
        reason: null,
        missedUntil: null,
        deadlineAt: null,
        conversationSessionId: null,
        reportSequence: 1,
        ...overrides,
    };
}

function makeProps(overrides: Partial<ScheduledTaskDetailProps> = {}): ScheduledTaskDetailProps {
    const machine = makeMachine();
    const task = makeTask();
    const run = makeRun();
    return {
        task,
        wide: true,
        detailWidth: 1000,
        nowMs: 1_700_000_000_000,
        busy: false,
        machine,
        machines: [machine],
        runs: [run],
        runsLoaded: true,
        orderedRuns: [run],
        visibleRuns: [run],
        activeRun: undefined,
        pendingRun: undefined,
        auditRunId: null,
        canResume: true,
        launchActive: false,
        error: null,
        selectedBoundSessionId: null,
        selectedBoundSessionName: null,
        selectedWebhookEnabled: false,
        selectedWebhookUrl: `/v1/hooks/${task.id}`,
        selectedIssuedWebhook: undefined,
        selectedCurl: '',
        canConfigureWebhook: true,
        copiedKey: null,
        onBack: vi.fn(),
        onRunNow: vi.fn(),
        onToggleEnabled: vi.fn(),
        onEdit: vi.fn(),
        onDelete: vi.fn(),
        onOpenSession: vi.fn(),
        onSelectAudit: vi.fn(),
        onShowMoreRuns: vi.fn(),
        onAbandonRun: vi.fn(),
        onCopyText: vi.fn(),
        onConfigureWebhook: vi.fn(),
        onOpenDeliveries: vi.fn(),
        ...overrides,
    };
}

function collectText(node: { findAllByType(type: string): Array<{ props: { children: unknown } }> }): string {
    return node.findAllByType('Text')
        .map(child => (Array.isArray(child.props.children) ? child.props.children.join('') : String(child.props.children ?? '')))
        .join('\n');
}

function findViewByTestId(
    root: { findAllByType(type: string): Array<{ props: Record<string, unknown>; children: unknown[] }> },
    testID: string,
) {
    const match = root.findAllByType('View').find(node => node.props.testID === testID);
    if (!match) throw new Error(`Expected View with testID="${testID}"`);
    return match;
}

function flattenStyle(style: unknown): Record<string, unknown> {
    if (!style) return {};
    if (Array.isArray(style)) {
        return style.reduce<Record<string, unknown>>((acc, item) => ({ ...acc, ...flattenStyle(item) }), {});
    }
    return typeof style === 'object' ? (style as Record<string, unknown>) : {};
}

let renderer: ReturnType<typeof TestRenderer.create> | undefined;

beforeEach(() => {
    (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
    themeState.current = appThemes.ginghamDark;
});

afterEach(async () => {
    await act(async () => renderer?.unmount());
    renderer = undefined;
});

async function renderDetail(props: ScheduledTaskDetailProps) {
    await act(async () => {
        renderer = TestRenderer.create(<ScheduledTaskDetail {...props} />);
    });
    return renderer!;
}

describe('ScheduledTaskDetail', () => {
    it('renders full execution/schedule cards, protects long directory labels from crushing, and supports one-click copy', async () => {
        const props = makeProps();
        const tree = await renderDetail(props);

        const executionCard = tree.root.findByProps({ testID: 'scheduled-task-execution-card' });
        const executionText = collectText(executionCard);
        expect(executionText).toContain('Mac Mini');
        expect(executionText).toContain('status.online');
        expect(executionText).toContain('Codex');
        expect(executionText).toContain('gpt-6.2-sol');
        expect(executionText).toContain('high');
        expect(executionText).toContain('scheduledTasks.permissionYolo');
        expect(executionText).toContain('scheduledTasks.sessionBindingNewEachRun');
        expect(executionText).toContain(LONG_DIRECTORY);

        // Label column stays fixed width and non-shrinking; directory value wraps cleanly without truncation.
        const dirRow = tree.root.findByProps({ testID: 'scheduled-task-directory-row' });
        const dirLabel = dirRow.findAllByType('Text')[0]!;
        const dirLabelStyle = flattenStyle(dirLabel.props.style);
        expect(dirLabelStyle.flexShrink).toBe(0);
        expect(dirLabelStyle.width).toBe(116);

        const dirValue = tree.root.findByProps({ testID: 'scheduled-task-directory-value' });
        expect(dirValue.props.selectable).toBe(true);
        expect(dirValue.props.numberOfLines).toBeUndefined();

        const copyDirBtn = tree.root.findByProps({ testID: 'scheduled-task-copy-directory' });
        await act(async () => copyDirBtn.props.onPress());
        expect(props.onCopyText).toHaveBeenCalledWith('directory', LONG_DIRECTORY);

        // Schedule card shows schedule, timezone, and notification policy.
        const scheduleCard = tree.root.findByProps({ testID: 'scheduled-task-schedule-card' });
        const scheduleText = collectText(scheduleCard);
        expect(scheduleText).toContain('Asia/Shanghai');
        expect(scheduleText).toContain('scheduledTasks.notifyImportant');

        // Edit buttons in card headers open the task editor directly.
        await act(async () => tree.root.findByProps({ testID: 'scheduled-task-execution-edit' }).props.onPress());
        await act(async () => tree.root.findByProps({ testID: 'scheduled-task-schedule-edit' }).props.onPress());
        expect(props.onEdit).toHaveBeenCalledTimes(2);

        // Execution card is strictly read-only (no Switch hidden inside it).
        expect(executionCard.findAllByType('Switch')).toHaveLength(0);
    });

    it('keeps timed-task webhook toggle in a dedicated card that expands in place without moving', async () => {
        const props = makeProps({ selectedWebhookEnabled: false });
        const tree = await renderDetail(props);

        const webhookCard = tree.root.findByProps({ testID: 'scheduled-task-webhook-card' });
        const toggle = webhookCard.findByProps({ testID: 'scheduled-task-webhook-toggle' });
        expect(toggle.props.value).toBe(false);
        expect(webhookCard.findAllByProps({ testID: 'scheduled-task-webhook-url' })).toHaveLength(0);

        await act(async () => toggle.props.onValueChange(true));
        expect(props.onConfigureWebhook).toHaveBeenCalledWith(true, true);

        // When enabled, the URL and action controls expand inside the exact same card.
        await act(async () => {
            tree.update(<ScheduledTaskDetail {...makeProps({ selectedWebhookEnabled: true })} />);
        });
        const expandedCard = tree.root.findByProps({ testID: 'scheduled-task-webhook-card' });
        expect(expandedCard.findByProps({ testID: 'scheduled-task-webhook-url' }).props.children)
            .toBe(`/v1/hooks/${props.task.id}`);
    });

    it('hides timezone for webhook-only tasks and omits model/effort rows for Claude tasks without overrides', async () => {
        const claudeWebhookTask = makeTask({
            rule: { type: 'webhook', timezone: 'UTC' },
            nextAt: null,
            webhookEnabled: true,
            newChatEachRun: false,
            conversationSessionId: 'session-bound-1',
            config: {
                title: 'Webhook 卡片',
                prompt: '处理 {{body.url}}',
                directory: '/work',
                agent: 'claude',
                permissionMode: 'read-only',
            },
        });
        const props = makeProps({
            task: claudeWebhookTask,
            selectedWebhookEnabled: true,
            selectedBoundSessionId: 'session-bound-1',
            selectedBoundSessionName: '主会话',
        });
        const tree = await renderDetail(props);

        expect(tree.root.findAllByProps({ testID: 'scheduled-task-timezone-row' })).toHaveLength(0);
        expect(tree.root.findAllByProps({ testID: 'scheduled-task-model-row' })).toHaveLength(0);
        expect(tree.root.findAllByProps({ testID: 'scheduled-task-effort-row' })).toHaveLength(0);
        expect(tree.root.findAllByProps({ testID: 'scheduled-task-permission-yolo' })).toHaveLength(0);

        // Header subtitle does not append a fake machine-default model label for Claude.
        expect(collectText(tree.root)).not.toContain('scheduledTasks.defaultModel');

        // Bound session links in both health strip and execution card navigate to the session.
        await act(async () => tree.root.findByProps({ testID: 'scheduled-task-detail-bound-session' }).props.onPress());
        await act(async () => tree.root.findByProps({ testID: 'scheduled-task-execution-session-link' }).props.onPress());
        expect(props.onOpenSession).toHaveBeenCalledTimes(2);
        expect(props.onOpenSession).toHaveBeenCalledWith('session-bound-1');
    });

    it('collapses very long prompts with an explicit expand/collapse toggle and adapts layout for narrow widths', async () => {
        const longPrompt = Array.from({ length: 18 }, (_, i) => `Step ${i + 1}: do work`).join('\n');
        const tree = await renderDetail(makeProps({
            detailWidth: 390,
            wide: false,
            task: makeTask({
                config: {
                    title: '长说明任务',
                    prompt: longPrompt,
                    directory: LONG_DIRECTORY,
                    agent: 'codex',
                    permissionMode: 'read-only',
                },
            }),
        }));

        const healthStrip = tree.root.findByProps({ testID: 'scheduled-task-health-strip' });
        expect(flattenStyle(healthStrip.props.style).flexDirection).toBe('column');
        // Stacked column children must use width: '100%' rather than vertical flex: 1 (which collapses in RN Yoga).
        const latestHealthCell = tree.root.findAllByType('Pressable').find(
            (node: { props: { testID?: string } }) => node.props.testID === 'scheduled-task-health-latest-run',
        )!;
        const latestHealthStyle = flattenStyle(latestHealthCell.props.style({ pressed: false }));
        expect(latestHealthStyle.width).toBe('100%');
        expect(latestHealthStyle.flex).toBeUndefined();

        const dirRow = findViewByTestId(tree.root, 'scheduled-task-directory-row');
        const dirRowStyle = flattenStyle(dirRow.props.style);
        expect(dirRowStyle.flexDirection).toBe('column');
        expect(dirRowStyle.alignItems).toBe('stretch');
        const dirValueContainer = dirRow.children[1] as { props: { style: unknown } };
        const dirValueContainerStyle = flattenStyle(dirValueContainer.props.style);
        expect(dirValueContainerStyle.width).toBe('100%');
        expect(dirValueContainerStyle.flex).toBeUndefined();

        const toggle = tree.root.findByProps({ testID: 'scheduled-task-prompt-toggle' });
        expect(toggle.props.accessibilityState.expanded).toBe(false);
        await act(async () => toggle.props.onFocus());
        const toggleFocusedStyle = flattenStyle(toggle.props.style({ pressed: false }));
        expect(toggleFocusedStyle.borderColor).toBe(appThemes.ginghamDark.colors.textLink);
        expect(toggleFocusedStyle.borderWidth).toBe(1);
        await act(async () => toggle.props.onPress());
        expect(tree.root.findByProps({ testID: 'scheduled-task-prompt-toggle' }).props.accessibilityState.expanded).toBe(true);
    });

    it('consumes semantic tokens from non-default dark themes (ginghamDark) with visible hover/focus contrast and amber warning tone', async () => {
        themeState.current = appThemes.ginghamDark;
        const tree = await renderDetail(makeProps());

        const executionCard = findViewByTestId(tree.root, 'scheduled-task-execution-card');
        const cardStyle = flattenStyle(executionCard.props.style);
        expect(cardStyle.backgroundColor).toBe(appThemes.ginghamDark.colors.surface);
        expect(cardStyle.borderColor).toBe(appThemes.ginghamDark.colors.divider);

        // Card header strip uses ginghamDark surfaceHigh rather than a hardcoded color.
        const cardHeader = executionCard.children[0] as { props: { style: unknown } };
        expect(flattenStyle(cardHeader.props.style).backgroundColor).toBe(appThemes.ginghamDark.colors.surfaceHigh);

        // Header action button on surfaceHigh uses surfaceSelected on hover/press so it stays visibly distinct from surfaceHigh.
        const editHeaderBtn = tree.root.findAllByType('Pressable').find(
            (node: { props: { testID?: string } }) => node.props.testID === 'scheduled-task-execution-edit',
        )!;
        await act(async () => editHeaderBtn.props.onHoverIn());
        const editHoverStyle = flattenStyle(editHeaderBtn.props.style({ pressed: false }));
        expect(editHoverStyle.backgroundColor).toBe(appThemes.ginghamDark.colors.surfaceSelected);
        expect(editHoverStyle.backgroundColor).not.toBe(appThemes.ginghamDark.colors.surfaceHigh);

        // Directory copy button on card body (surface) uses surfacePressed on hover/press.
        const copyDirBtn = tree.root.findAllByType('Pressable').find(
            (node: { props: { testID?: string } }) => node.props.testID === 'scheduled-task-copy-directory',
        )!;
        await act(async () => copyDirBtn.props.onHoverIn());
        expect(flattenStyle(copyDirBtn.props.style({ pressed: false })).backgroundColor)
            .toBe(appThemes.ginghamDark.colors.surfacePressed);

        // Interactive HealthCell shows a real focus border.
        const latestHealthCell = tree.root.findAllByType('Pressable').find(
            (node: { props: { testID?: string } }) => node.props.testID === 'scheduled-task-health-latest-run',
        )!;
        await act(async () => latestHealthCell.props.onFocus());
        const focusedHealthStyle = flattenStyle(latestHealthCell.props.style({ pressed: false }));
        expect(focusedHealthStyle.borderWidth).toBe(1);
        expect(focusedHealthStyle.borderColor).toBe(appThemes.ginghamDark.colors.textLink);

        // YOLO permission badge uses real warning accent (box.warning.border), not neutral gray.
        const yoloPill = findViewByTestId(tree.root, 'scheduled-task-permission-yolo');
        expect(flattenStyle(yoloPill.props.style).borderColor).toBe(appThemes.ginghamDark.colors.box.warning.border);
    });

    it('handles local-handler, undecrypted config, offline machines, and expired one-time tasks consistently', async () => {
        const offlineMachine = makeMachine({ active: false });
        const undecryptedExpiredOnce = makeTask({
            enabled: false,
            rule: { type: 'once', at: 1_699_000_000_000, timezone: 'Asia/Shanghai' },
            nextAt: null,
            config: null,
        });
        const tree = await renderDetail(makeProps({
            task: undecryptedExpiredOnce,
            machine: offlineMachine,
            machines: [offlineMachine],
            canResume: false,
            runs: [],
            orderedRuns: [],
            visibleRuns: [],
        }));
        const allText = collectText(tree.root);
        expect(allText).toContain('status.offline');
        expect(allText).toContain('scheduledTasks.noNext');
        expect(allText).not.toContain('scheduledTasks.paused');
        expect(allText).toContain('scheduledTasks.operationError');
        expect(tree.root.findAllByProps({ testID: 'scheduled-task-model-row' })).toHaveLength(0);
        expect(tree.root.findAllByProps({ testID: 'scheduled-task-directory-row' })).toHaveLength(0);
    });
});
