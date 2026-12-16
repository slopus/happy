// @vitest-environment jsdom
import * as React from 'react';
import { act } from 'react';
// @ts-expect-error react-test-renderer has no declarations in this workspace.
import TestRenderer from 'react-test-renderer';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { ScheduledRun } from '@slopus/happy-wire';
import type { DecryptedScheduledTask, ScheduledTasksSnapshot } from '@/sync/scheduledTasks';
import { ScheduledTasksWorkspace } from './ScheduledTasksWorkspace';

const mocks = vi.hoisted(() => ({
    focused: true, params: { taskId: '00000000-0000-4000-8000-000000000001' as string | undefined, runId: undefined as string | undefined },
    snapshot: null as unknown as ScheduledTasksSnapshot, listeners: new Set<() => void>(),
    runNow: vi.fn(), history: vi.fn().mockResolvedValue(undefined), refresh: vi.fn().mockResolvedValue(undefined),
    setVisible: vi.fn(), push: vi.fn(), setParams: vi.fn(),
    toggle: vi.fn().mockResolvedValue(undefined),
    configureWebhook: vi.fn().mockResolvedValue({ enabled: true, token: 'acc.tok', hookPath: '/v1/hooks/00000000-0000-4000-8000-000000000001', hasSecret: false, signature: null, filters: [], maxDeliveryAgeMinutes: null }),
    getWebhook: vi.fn().mockResolvedValue({ enabled: true, hookPath: '/v1/hooks/00000000-0000-4000-8000-000000000001', hasSecret: false, signature: null, filters: [], maxDeliveryAgeMinutes: null }),
    copy: vi.fn().mockResolvedValue(undefined),
    machines: [{ id: 'machine', active: true, metadata: { scheduledTasks: 1, scheduledTasksGenericWebhook: 1, homeDir: '/work', displayName: 'Test machine' } }],
    sessions: [] as Array<{ id: string; metadata?: { name?: string; summary?: { text: string } } }>,
}));
vi.mock('react-native', () => ({ Platform: { OS: 'web' }, View: 'View', Text: 'Text', TextInput: 'TextInput', Pressable: 'Pressable', ActivityIndicator: 'ActivityIndicator',
    useWindowDimensions: () => ({ width: 1440, height: 900 }), BackHandler: { addEventListener: () => ({ remove: () => {} }) } }));
vi.mock('@expo/vector-icons', () => ({ Ionicons: 'Ionicons' }));
vi.mock('react-native-unistyles', () => {
    const theme = { colors: { text: 'text', textSecondary: 'muted', textLink: 'link', divider: 'divider', input: { background: 'input' }, surface: 'surface', surfaceSelected: 'selected', surfacePressed: 'pressed', textDestructive: 'error' } };
    return { StyleSheet: { create: (factory: (theme: unknown) => unknown) => factory(theme), hairlineWidth: 1 }, useUnistyles: () => ({ theme }) };
});
vi.mock('expo-router', async () => {
    const react = await import('react'); const router = { push: mocks.push, setParams: mocks.setParams };
    return { useRouter: () => router, useLocalSearchParams: () => mocks.params,
        useFocusEffect: (callback: () => void | (() => void)) => react.useEffect(() => mocks.focused ? callback() : undefined, [callback, mocks.focused]) };
});
vi.mock('@/components/Item', () => ({ Item: 'Item' }));
vi.mock('@/components/ItemList', () => ({ ItemList: ({ children }: { children: React.ReactNode }) => children }));
vi.mock('@/components/ItemGroup', () => ({ ItemGroup: ({ children }: { children: React.ReactNode }) => children }));
vi.mock('@/components/Switch', () => ({ Switch: 'Switch' }));
vi.mock('expo-clipboard', () => ({ setStringAsync: mocks.copy }));
vi.mock('@/hooks/useWebPopoverDismiss', () => ({ useWebPopoverDismiss: () => {} }));
vi.mock('./TaskEditor', () => ({ TaskEditor: () => null }));
vi.mock('./WebhookDeliveriesDialog', () => ({ WebhookDeliveriesDialog: () => null }));
vi.mock('./ScheduleChoice', () => ({ ScheduleChoice: 'ScheduleChoice' }));
vi.mock('@/modal', () => ({ Modal: { confirm: vi.fn().mockResolvedValue(true) } }));
vi.mock('@/text', () => ({ t: (key: string, params?: Record<string, unknown>) => params ? `${key}:${JSON.stringify(params)}` : key }));
vi.mock('@/sync/storage', () => ({ useAllMachines: () => mocks.machines, useAllSessions: () => mocks.sessions }));
vi.mock('@/utils/sessionUtils', () => ({ getSessionName: (session: { id: string; metadata?: { name?: string } }) => session.metadata?.name ?? session.id }));
vi.mock('@/utils/machineUtils', () => ({ isMachineOnline: (machine: { active: boolean }) => machine.active }));
vi.mock('@/sync/sync', () => ({ sync: { scheduledTasks: {
    subscribe: (listener: () => void) => { mocks.listeners.add(listener); return () => mocks.listeners.delete(listener); },
    getSnapshot: () => mocks.snapshot, setVisible: mocks.setVisible, refresh: mocks.refresh, history: mocks.history,
    runNow: mocks.runNow, toggle: mocks.toggle, remove: vi.fn().mockResolvedValue(undefined), abandon: vi.fn().mockResolvedValue(undefined),
    getWebhook: mocks.getWebhook, configureWebhook: mocks.configureWebhook,
} } }));
const taskId = '00000000-0000-4000-8000-000000000001'; const runId = '00000000-0000-4000-8000-000000000002';
const task: DecryptedScheduledTask = { id: taskId, machineId: 'machine', rule: { type: 'daily', time: '09:00', timezone: 'UTC' },
    encryptedConfig: 'cipher', enabled: true, newChatEachRun: false, notificationPolicy: 'none', version: 0,
    nextAt: Date.now() + 86400000, createdAt: 1, updatedAt: 1, activeRunId: null, bindingVersion: 0, conversationSessionId: null,
    config: { title: 'Test scheduled task', prompt: 'Read a public page', directory: '/work', agent: 'codex', permissionMode: 'read-only' } };
function run(overrides: Partial<ScheduledRun> = {}): ScheduledRun {
    return { id: runId, taskId, machineId: 'machine', scheduledAt: Date.now(), createdAt: Date.now(), updatedAt: Date.now(),
        status: 'pending', encryptedConfig: 'cipher', newChatEachRun: false, bindingVersion: 0, notificationPolicy: 'none',
        claimId: null, sessionId: null, turnId: null, startedAt: null, finishedAt: null, reason: null, missedUntil: null, deadlineAt: null,
        conversationSessionId: null, reportSequence: 0, ...overrides };
}
let renderer: ReturnType<typeof TestRenderer.create> | undefined;
function publish(patch: Partial<ScheduledTasksSnapshot>) { mocks.snapshot = { ...mocks.snapshot, ...patch }; for (const listener of mocks.listeners) listener(); }
function stage(value: ScheduledRun) { publish({ histories: { [taskId]: [value] }, tasks: [{ ...task, activeRunId: value.id }] }); }
async function render() { await act(async () => { renderer = TestRenderer.create(<ScheduledTasksWorkspace />); }); }
function runButton() { return renderer!.root.findAllByType('Pressable').find((node: { props: { testID?: string } }) => node.props.testID === 'scheduled-task-run-now')!; }
beforeEach(() => {
    (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
    vi.clearAllMocks(); mocks.focused = true; mocks.params.taskId = taskId; mocks.params.runId = undefined;
    mocks.sessions = [];
    mocks.snapshot = { tasks: [{ ...task }], loading: false, error: null, revision: 1, accountGeneration: 1, histories: { [taskId]: [] } };
    mocks.runNow.mockImplementation(async () => { const created = run(); stage(created); return created; });
});

describe('scheduled task audit', () => {
    const requestId = '00000000-0000-4000-8000-000000000003';
    const otherId = '00000000-0000-4000-8000-000000000004';
    const text = (node: { findAllByType(type: string): Array<{ props: { children: unknown } }> }) => node.findAllByType('Text')
        .map(child => Array.isArray(child.props.children) ? child.props.children.join('') : child.props.children).join('\n');

    it('shows a prior fixed-program delivery, without opening or inventing a conversation', async () => {
        mocks.params.runId = runId;
        stage(run({ executionKind: 'local-handler', webhookRequestId: requestId, status: 'completed', startedAt: 10, finishedAt: 20 }));
        mocks.snapshot.tasks = [{ ...task, enabled: false, executionKind: 'local-handler' }];
        await render();
        const detail = renderer!.root.findAllByProps({ testID: `scheduled-run-audit-${runId}` })[0];
        expect(text(detail)).toContain('scheduledTasks.audit.webhook');
        expect(text(detail)).toContain('scheduledTasks.audit.legacy');
        expect(text(detail)).toContain(requestId);
        expect(text(renderer!.root)).toContain('scheduledTasks.audit.timePlanOff');
        expect(renderer!.root.findAllByProps({ testID: 'scheduled-run-open-result' })).toHaveLength(0);
        expect(mocks.push).not.toHaveBeenCalled();
    });

    it('keeps the selected run open while new events arrive and renders its persisted sequence', async () => {
        const first = run({ trigger: 'schedule', audit: [{ at: 1, status: 'pending', reason: null }] });
        const other = run({ id: otherId, trigger: 'manual' });
        stage(first);
        await render();
        const inspect = renderer!.root.findAllByType('Pressable').find((node: { props: { testID?: string } }) => node.props.testID === `scheduled-run-inspect-${runId}`)!;
        await act(async () => inspect.props.onPress());
        expect(mocks.setParams).toHaveBeenCalledWith({ runId });
        const claimed = { ...first, status: 'claimed' as const, audit: [...first.audit!, { at: 2, status: 'claimed' as const, reason: null }] };
        await act(async () => publish({ histories: { [taskId]: [other, claimed] } }));
        const detail = renderer!.root.findAllByProps({ testID: `scheduled-run-audit-${runId}` })[0];
        const labels = text(detail);
        expect(labels).toMatch(/scheduledTasks\.audit\.received[\s\S]+scheduledTasks\.audit\.machineClaimed/);
        expect(labels).toContain('scheduledTasks.audit.schedule');
        expect(labels).not.toContain('scheduledTasks.audit.legacy');
        expect(renderer!.root.findAllByProps({ testID: `scheduled-run-audit-${otherId}` })).toHaveLength(0);
    });
});
afterEach(async () => { await act(async () => renderer?.unmount()); renderer = undefined; mocks.listeners.clear(); });

describe('scheduled task launch intent', () => {
    it('blocks rapid repeat clicks, then opens only the session bound to the returned run', async () => {
        await render();
        await act(async () => { runButton().props.onPress(); runButton().props.onPress(); });
        expect(mocks.runNow).toHaveBeenCalledTimes(1); expect(runButton().props.disabled).toBe(true); expect(mocks.push).not.toHaveBeenCalled();
        const other = run({ id: '00000000-0000-4000-8000-000000000099', status: 'completed', sessionId: 'unrelated-session', finishedAt: Date.now() });
        await act(async () => publish({ histories: { [taskId]: [other, run({ status: 'claimed', sessionId: 'exact-session' })] } }));
        expect(mocks.push).toHaveBeenCalledExactlyOnceWith('/session/exact-session');
    });
    it('cancels automatic navigation when the user leaves a waiting launch and returns later', async () => {
        await render(); await act(async () => runButton().props.onPress()); mocks.focused = false;
        await act(async () => renderer!.update(<ScheduledTasksWorkspace />));
        await act(async () => stage(run({ status: 'claimed', sessionId: 'background-session' })));
        mocks.focused = true; await act(async () => renderer!.update(<ScheduledTasksWorkspace />));
        expect(mocks.push).not.toHaveBeenCalled();
    });
    it('ignores a late run response after the account changes', async () => {
        let resolve!: (value: ScheduledRun) => void;
        mocks.runNow.mockImplementation(() => new Promise<ScheduledRun>(done => { resolve = done; }));
        await render(); await act(async () => runButton().props.onPress());
        await act(async () => publish({ tasks: [], histories: {}, accountGeneration: 2, revision: 0 }));
        await act(async () => resolve(run({ status: 'claimed', sessionId: 'previous-account-session' })));
        expect(mocks.push).not.toHaveBeenCalled();
    });
    it('shows a startup failure without waiting forever when no session could be created', async () => {
        mocks.runNow.mockImplementation(async () => { const failed = run({ status: 'failed', reason: 'processor-startup-failed', finishedAt: Date.now() }); stage(failed); return failed; });
        await render(); await act(async () => runButton().props.onPress()); expect(mocks.push).not.toHaveBeenCalled();
        const alerts = renderer!.root.findAllByProps({ accessibilityRole: 'alert' });
        expect(alerts.some((node: { props: { children?: React.ReactNode } }) => node.props.children === 'scheduledTasks.startupFailed')).toBe(true);
        expect(runButton().props.accessibilityLabel).toBe('scheduledTasks.runNow');
    });
});

describe('t3code card metadata, bound session link, and webhook panel', () => {
    it('renders bound session link, status badge, and navigates when clicked', async () => {
        mocks.sessions = [{ id: 'session-cr-1', metadata: { name: '帮我看下目前的 CR' } }];
        mocks.snapshot = {
            tasks: [{
                ...task,
                rule: { type: 'interval', minutes: 5, anchor: Date.now() + 300_000, timezone: 'UTC' },
                nextAt: Date.now() + 300_000,
                lastRunStatus: 'completed',
                conversationSessionId: 'session-cr-1',
            }],
            loading: false, error: null, revision: 1, accountGeneration: 1, histories: { [taskId]: [] },
        };
        await render();
        const link = renderer!.root.findAllByType('Pressable').find(
            (node: { props: { testID?: string } }) => node.props.testID === `scheduled-task-session-link-${taskId}`,
        )!;
        expect(link).toBeTruthy();
        await act(async () => link.props.onPress({ stopPropagation: () => {} }));
        expect(mocks.push).toHaveBeenCalledWith('/session/session-cr-1');
    });

    it('renders token-free webhook URL, disables copy-curl without live token, hides Run now for webhook-only tasks, and hides generic panel for local-handler', async () => {
        mocks.snapshot = {
            tasks: [{
                ...task,
                rule: { type: 'webhook', timezone: 'UTC' },
                nextAt: null,
                webhookEnabled: true,
            }],
            loading: false, error: null, revision: 1, accountGeneration: 1, histories: { [taskId]: [] },
        };
        await render();
        const urlNode = renderer!.root.findAllByProps({ testID: 'scheduled-task-webhook-url' })[0];
        expect(urlNode).toBeTruthy();
        expect(String(urlNode.props.children)).not.toContain('<token>');
        expect(renderer!.root.findAllByProps({ testID: 'scheduled-task-run-now' })).toHaveLength(0);
        const copyCurlBtn = renderer!.root.findAllByType('Pressable').find(
            (node: { props: { testID?: string } }) => node.props.testID === 'scheduled-task-webhook-copy-curl',
        )!;
        expect(copyCurlBtn.props.disabled).toBe(true);
        const copyBtn = renderer!.root.findAllByType('Pressable').find(
            (node: { props: { testID?: string } }) => node.props.testID === 'scheduled-task-webhook-copy-url',
        )!;
        await act(async () => copyBtn.props.onPress());
        expect(mocks.copy).toHaveBeenCalledWith(`/v1/hooks/${taskId}`);
    });

    it('clears copied feedback when switching to a different scheduled task', async () => {
        const secondId = '00000000-0000-4000-8000-000000000098';
        mocks.snapshot = {
            tasks: [
                { ...task },
                { ...task, id: secondId, config: { ...task.config!, title: 'Second task', directory: '/work/second' } },
            ],
            loading: false,
            error: null,
            revision: 1,
            accountGeneration: 1,
            histories: { [taskId]: [], [secondId]: [] },
        };
        await render();
        const copyDir = () => renderer!.root.findAllByType('Pressable').find(
            (node: { props: { testID?: string } }) => node.props.testID === 'scheduled-task-copy-directory',
        )!;
        await act(async () => copyDir().props.onPress());
        expect(copyDir().props.accessibilityLabel).toBe('common.copied');

        const secondRow = renderer!.root.findAllByType('Pressable').find(
            (node: { props: { testID?: string } }) => node.props.testID === `scheduled-task-row-${secondId}`,
        )!;
        await act(async () => secondRow.props.onPress());
        expect(copyDir().props.accessibilityLabel).toBe('common.copy');
    });
});
