// @vitest-environment jsdom
import * as React from 'react';
import { act } from 'react';
// @ts-expect-error react-test-renderer has no declarations in this workspace.
import TestRenderer from 'react-test-renderer';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { TaskEditor } from './TaskEditor';
import { ScheduleChoice } from './ScheduleChoice';
import { DesktopDialogFrame } from '@/components/DesktopDialogFrame';
import type { DecryptedScheduledTask } from '@/sync/scheduledTasks';

const mocks = vi.hoisted(() => ({
    save: vi.fn(),
    configureWebhook: vi.fn(),
    getWebhook: vi.fn(),
    confirm: vi.fn(),
    windowWidth: 1280,
    efforts: [] as Array<{ key: string; name: string }>,
    fallbackMetadata: null as { models?: Array<{ code: string; value: string; supportedEffortLevels?: string[] }> } | null,
    codexCatalog: { catalog: null as { source: 'codex-native' | 'codex-account'; observedAt: number; models: Array<{ code: string; value: string; supportedEffortLevels?: string[] }> } | null, loading: false, error: false, fresh: false, refresh: vi.fn() },
    claudeCatalog: { catalog: null as { source: 'claude-native'; observedAt: number; models: Array<{ code: string; value: string; supportedEffortLevels?: string[] }> } | null, loading: false, error: false, refresh: vi.fn() },
    antigravityCatalog: { catalog: null as { source: 'antigravity-native'; observedAt: number; currentModelCode?: string | null; thoughtLevels?: Array<{ code: string; value: string }>; currentThoughtLevelCode?: string | null; models: Array<{ code: string; value: string; isDefault?: boolean; supportedEffortLevels?: string[] }> } | null, loading: false, error: false, verified: false, refresh: vi.fn() },
    codexCatalogArgs: null as Record<string, unknown> | null,
    claudeCatalogArgs: null as Record<string, unknown> | null,
    antigravityCatalogArgs: null as Record<string, unknown> | null,
    machines: [{ id: 'machine', active: true, metadata: { scheduledTasks: 1, scheduledTasksGenericWebhook: 1, scheduledTasksAntigravity: 1, codexModelCatalog: 1, antigravityModelCatalog: 1, homeDir: '/work', host: 'Machine' } }] as Array<{ id: string; active: boolean; metadata: { scheduledTasks: number; scheduledTasksGenericWebhook?: number; scheduledTasksAntigravity?: number; antigravityResume?: number; codexModelCatalog?: number; antigravityModelCatalog?: number; homeDir: string; host: string } }>,
    sessions: [] as Array<{ id: string; active?: boolean; updatedAt: number; metadata?: { machineId?: string; path?: string; name?: string; flavor?: string; antigravitySessionId?: string; hostPid?: number } }>,
}));
vi.mock('react-native', () => ({
    View: 'View',
    Text: 'Text',
    TextInput: 'TextInput',
    Pressable: 'Pressable',
    ScrollView: 'ScrollView',
    KeyboardAvoidingView: 'KeyboardAvoidingView',
    Platform: { OS: 'web' },
    useWindowDimensions: () => ({ width: mocks.windowWidth, height: 900, scale: 1, fontScale: 1 }),
}));
vi.mock('@expo/vector-icons', () => ({ Ionicons: 'Ionicons' }));
vi.mock('react-native-unistyles', () => {
    const theme = {
        colors: {
            text: 'text',
            textSecondary: 'muted',
            textLink: 'link',
            divider: 'divider',
            input: { background: 'input', text: 'inputText', placeholder: 'inputPlaceholder' },
            surface: 'surface',
            surfaceHigh: 'surfaceHigh',
            surfaceSelected: 'selected',
            surfacePressed: 'pressed',
            textDestructive: 'error',
            success: 'success',
            warning: 'warning',
            groupped: { background: 'bg' },
            status: { connected: 'connected', disconnected: 'disconnected' },
            button: { primary: { background: 'primaryBg', tint: 'primaryTint' } },
            box: {
                warning: { background: 'warnBg', border: 'warnBorder', text: 'warnText' },
                error: { background: 'errBg', border: 'errBorder', text: 'errText' },
            },
        },
    };
    return { StyleSheet: { create: (factory: (theme: unknown) => unknown) => factory(theme), hairlineWidth: 1 }, useUnistyles: () => ({ theme }) };
});
vi.mock('@/components/DesktopDialogFrame', () => ({ DesktopDialogFrame: ({ children }: { children: React.ReactNode }) => children }));
vi.mock('@/components/Switch', () => ({ Switch: 'Switch' }));
vi.mock('@/modal', () => ({ Modal: { confirm: mocks.confirm } }));
vi.mock('@/text', () => ({ t: (key: string) => key === 'scheduledTasks.weekdaysShort' ? 'Sun Mon Tue Wed Thu Fri Sat' : key }));
vi.mock('@/sync/sync', () => ({ sync: { scheduledTasks: { save: mocks.save, configureWebhook: mocks.configureWebhook, getWebhook: mocks.getWebhook } } }));
vi.mock('@/sync/storage', () => ({ useAllMachines: () => mocks.machines, useAllSessions: () => mocks.sessions }));
vi.mock('@/utils/sessionUtils', () => ({ getSessionName: (session: { id: string; metadata?: { name?: string } }) => session.metadata?.name ?? session.id }));
vi.mock('@/utils/machineUtils', () => ({ isMachineOnline: (machine?: { active?: boolean }) => Boolean(machine?.active) }));
vi.mock('@/hooks/useCodexAccounts', () => ({ useCodexAccounts: () => ({ loading: false, error: null, bindings: [] }) }));
vi.mock('@/hooks/useCodexModelCatalog', () => ({
    useCodexModelCatalog: (args: Record<string, unknown>) => {
        mocks.codexCatalogArgs = args;
        return mocks.codexCatalog;
    },
}));
vi.mock('@/hooks/useClaudeModelCatalog', () => ({
    useClaudeModelCatalog: (args: Record<string, unknown>) => {
        mocks.claudeCatalogArgs = args;
        return mocks.claudeCatalog;
    },
}));
vi.mock('@/hooks/useAntigravityModelCatalog', () => ({
    useAntigravityModelCatalog: (args: Record<string, unknown>) => {
        mocks.antigravityCatalogArgs = args;
        return mocks.antigravityCatalog;
    },
}));
vi.mock('@/utils/newSessionModelMetadata', () => ({ getLatestSessionModelMetadata: () => mocks.fallbackMetadata }));
vi.mock('@/components/modelModeOptions', () => ({
    getSuggestedModelModes: (_flavor: string, metadata?: { models?: Array<{ code: string; value: string }> } | null) =>
        metadata?.models?.map(model => ({ key: model.code, name: model.value })) ?? [],
    getEffortLevelsForModel: (
        flavor: string,
        modelKey: string,
        metadata?: { currentModelCode?: string; thoughtLevels?: Array<{ code: string; value: string }>; models?: Array<{ code: string; supportedEffortLevels?: string[] }> } | null,
    ) => {
        if (flavor === 'antigravity' && metadata?.currentModelCode === modelKey && metadata.thoughtLevels) {
            return metadata.thoughtLevels.map(level => ({ key: level.code, name: level.value }));
        }
        const supported = metadata?.models?.find(model => model.code === modelKey)?.supportedEffortLevels;
        if (supported) return supported.map(level => ({ key: level, name: level }));
        return mocks.efforts;
    },
}));

const renderers: ReturnType<typeof TestRenderer.create>[] = [];
beforeEach(() => {
    (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
    mocks.save.mockReset().mockResolvedValue(undefined);
    mocks.configureWebhook.mockReset().mockResolvedValue({ enabled: true, token: 'acc.tok', hookPath: '/v1/hooks/id/acc.tok' });
    mocks.getWebhook.mockReset().mockResolvedValue({ enabled: false, hookPath: null, hasSecret: false, signature: null, filters: [], maxDeliveryAgeMinutes: null });
    mocks.confirm.mockReset().mockResolvedValue(true);
    mocks.windowWidth = 1280;
    mocks.efforts = [];
    mocks.fallbackMetadata = null;
    mocks.codexCatalog = { catalog: null, loading: false, error: false, fresh: false, refresh: vi.fn().mockResolvedValue(undefined) };
    mocks.claudeCatalog = { catalog: null, loading: false, error: false, refresh: vi.fn().mockResolvedValue(undefined) };
    mocks.antigravityCatalog = { catalog: null, loading: false, error: false, verified: false, refresh: vi.fn().mockResolvedValue(undefined) };
    mocks.codexCatalogArgs = null;
    mocks.claudeCatalogArgs = null;
    mocks.antigravityCatalogArgs = null;
    mocks.sessions = [];
    mocks.machines = [{ id: 'machine', active: true, metadata: { scheduledTasks: 1, scheduledTasksGenericWebhook: 1, scheduledTasksAntigravity: 1, codexModelCatalog: 1, antigravityModelCatalog: 1, homeDir: '/work', host: 'Machine' } }];
});
afterEach(async () => {
    await act(async () => { for (const renderer of renderers.splice(0)) renderer.unmount(); });
});
function task(config: Partial<NonNullable<DecryptedScheduledTask['config']>> = {}): DecryptedScheduledTask {
    return {
        id: '00000000-0000-4000-8000-000000000001',
        machineId: 'machine',
        rule: { type: 'daily', time: '09:00', timezone: 'UTC' },
        encryptedConfig: 'encrypted',
        enabled: true,
        newChatEachRun: false,
        notificationPolicy: 'none',
        version: 0,
        nextAt: 100,
        createdAt: 1,
        updatedAt: 1,
        activeRunId: null,
        bindingVersion: 0,
        conversationSessionId: null,
        config: { title: 'Original', prompt: 'Go', directory: '/work', agent: 'codex', permissionMode: 'read-only', ...config },
    };
}
async function renderEditor(props: React.ComponentProps<typeof TaskEditor>) {
    let renderer: ReturnType<typeof TestRenderer.create>;
    await act(async () => { renderer = TestRenderer.create(<TaskEditor {...props} />); });
    renderers.push(renderer!);
    return renderer!;
}
function field(renderer: ReturnType<typeof TestRenderer.create>, id: string) {
    return renderer.root.findAllByType('TextInput').find((input: { props: { testID?: string } }) => input.props.testID === id)!;
}
function choice(renderer: ReturnType<typeof TestRenderer.create>, id: string) {
    return renderer.root.findAllByType(ScheduleChoice).find((input: { props: { testID?: string } }) => input.props.testID === id)!;
}
function button(renderer: ReturnType<typeof TestRenderer.create>, id: string) {
    return renderer.root.findAllByType('Pressable').find((input: { props: { testID?: string } }) => input.props.testID === id)!;
}
function switchControl(renderer: ReturnType<typeof TestRenderer.create>, id: string) {
    return renderer.root.findAllByType('Switch').find((input: { props: { testID?: string } }) => input.props.testID === id);
}
function viewsByTestId(renderer: ReturnType<typeof TestRenderer.create>, id: string) {
    return renderer.root.findAllByType('View').filter((node: { props: { testID?: string } }) => node.props.testID === id);
}
function allTextValues(renderer: ReturnType<typeof TestRenderer.create>): string[] {
    return renderer.root.findAllByType('Text').flatMap((node: { props: { children?: unknown } }) =>
        typeof node.props.children === 'string' ? [node.props.children] : [],
    );
}

it('keeps the editor version and enablement from when its draft was opened', async () => {
    const original = task();
    const renderer = await renderEditor({ task: original, onClose: () => {} });
    await act(async () => { field(renderer, 'scheduled-task-name').props.onChangeText('My draft'); });
    await act(async () => { renderer.update(<TaskEditor task={{ ...original, version: 4, enabled: false, config: { ...original.config!, title: 'Other device edit' } }} onClose={() => {}} />); });
    await act(async () => { button(renderer, 'scheduled-task-save').props.onPress(); });
    expect(mocks.save.mock.calls[0][2]).toBe(0);
    expect(mocks.save.mock.calls[0][0].enabled).toBe(true);
});

it('fills a late machine default without making the untouched draft dirty', async () => {
    mocks.machines = [];
    const closed = vi.fn();
    const renderer = await renderEditor({ onClose: closed });
    expect(choice(renderer, 'scheduled-task-machine').props.value).toBe('');
    expect(allTextValues(renderer)).not.toContain('scheduledTasks.upgradeRequired');
    mocks.machines = [{ id: 'machine', active: true, metadata: { scheduledTasks: 1, scheduledTasksGenericWebhook: 1, homeDir: '/work', host: 'Machine' } }];
    await act(async () => renderer.update(<TaskEditor onClose={() => closed()} />));
    expect(choice(renderer, 'scheduled-task-machine').props.value).toBe('machine');
    // Directory is directly visible in Execution environment card without expanding Advanced.
    expect(field(renderer, 'scheduled-task-directory').props.value).toBe('/work');
    await act(async () => renderer.root.findByType(DesktopDialogFrame).props.onClose());
    expect(mocks.confirm).not.toHaveBeenCalled();
    expect(closed).toHaveBeenCalledOnce();
});

it('preserves text entered while the machine directory is loading', async () => {
    mocks.machines = [];
    const renderer = await renderEditor({ onClose: () => {} });
    await act(async () => field(renderer, 'scheduled-task-name').props.onChangeText('My new task'));
    mocks.machines = [{ id: 'machine', active: true, metadata: { scheduledTasks: 1, scheduledTasksGenericWebhook: 1, homeDir: '/work', host: 'Machine' } }];
    await act(async () => renderer.update(<TaskEditor onClose={() => {}} />));
    expect(field(renderer, 'scheduled-task-name').props.value).toBe('My new task');
    expect(choice(renderer, 'scheduled-task-machine').props.value).toBe('machine');
});

it('fills machine metadata that arrives later without restoring an intentionally cleared directory', async () => {
    mocks.machines = [{ id: 'machine', active: true, metadata: { scheduledTasks: 1, homeDir: '', host: 'Machine' } }];
    const renderer = await renderEditor({ onClose: () => {} });
    expect(field(renderer, 'scheduled-task-directory').props.value).toBe('');
    mocks.machines = [{ id: 'machine', active: true, metadata: { scheduledTasks: 1, scheduledTasksGenericWebhook: 1, homeDir: '/work', host: 'Machine' } }];
    await act(async () => renderer.update(<TaskEditor onClose={() => {}} />));
    expect(field(renderer, 'scheduled-task-directory').props.value).toBe('/work');
    await act(async () => field(renderer, 'scheduled-task-directory').props.onChangeText(''));
    expect(field(renderer, 'scheduled-task-directory').props.value).toBe('');
});

it('promotes directory, effort, and notifications into cards, retains custom settings, and keeps legacy newChat removed', async () => {
    const renderer = await renderEditor({ task: task({ directory: '/work/custom', model: 'pinned-model', effort: 'high' }), onClose: () => {} });
    // Common choices including directory, effort, permissions, and notifications are directly visible without expanding Advanced.
    expect(choice(renderer, 'scheduled-task-permissions').props.value).toBe('read-only');
    expect(field(renderer, 'scheduled-task-directory').props.value).toBe('/work/custom');
    expect(choice(renderer, 'scheduled-task-effort').props.value).toBe('high');
    expect(choice(renderer, 'scheduled-task-notifications').props.value).toBe('none');
    await act(async () => {
        choice(renderer, 'scheduled-task-machine').props.onChange('machine');
        choice(renderer, 'scheduled-task-engine').props.onChange('codex');
        choice(renderer, 'scheduled-task-model').props.onChange('pinned-model');
        button(renderer, 'scheduled-task-advanced').props.onPress();
    });
    expect(field(renderer, 'scheduled-task-directory').props.value).toBe('/work/custom');
    expect(choice(renderer, 'scheduled-task-model').props.value).toBe('pinned-model');
    expect(choice(renderer, 'scheduled-task-effort').props.value).toBe('high');
    expect(field(renderer, 'scheduled-task-timezone').props.value).toBe('UTC');
    // Advanced keeps resetBinding without duplicating the 3-way session mode selector with the legacy newChat switch.
    expect(switchControl(renderer, 'scheduled-task-reset-binding-switch')).toBeTruthy();
    expect(allTextValues(renderer)).not.toContain('scheduledTasks.newChat');
});

it('adapts dialog width for two-column desktop vs single-column narrow layouts and hides empty Advanced on new webhook tasks', async () => {
    mocks.windowWidth = 1280;
    const desktop = await renderEditor({ onClose: () => {} });
    expect(desktop.root.findByType(DesktopDialogFrame).props.maxWidth).toBe(960);
    expect(viewsByTestId(desktop, 'scheduled-task-editor-content-card')).toHaveLength(1);
    expect(viewsByTestId(desktop, 'scheduled-task-editor-schedule-card')).toHaveLength(1);
    expect(viewsByTestId(desktop, 'scheduled-task-editor-execution-card')).toHaveLength(1);
    expect(button(desktop, 'scheduled-task-advanced')).toBeTruthy();

    // Switching a new task to webhook hides the now-empty Advanced accordion (no timezone or existing binding).
    await act(async () => { choice(desktop, 'scheduled-task-repeat').props.onChange('webhook'); });
    expect(button(desktop, 'scheduled-task-advanced')).toBeUndefined();

    mocks.windowWidth = 390;
    const mobile = await renderEditor({ onClose: () => {} });
    expect(mobile.root.findByType(DesktopDialogFrame).props.maxWidth).toBe(680);
});

it('saves full access on a new timed Antigravity task and keeps a new webhook read-only', async () => {
    const renderer = await renderEditor({ template: { title: 'Daily', prompt: 'Update report' }, onClose: () => {} });
    await act(async () => { choice(renderer, 'scheduled-task-engine').props.onChange('antigravity'); });
    expect(choice(renderer, 'scheduled-task-permissions').props.value).toBe('yolo');
    await act(async () => { button(renderer, 'scheduled-task-save').props.onPress(); });
    expect(mocks.save.mock.calls[0][1]).toMatchObject({ agent: 'antigravity', permissionMode: 'yolo' });

    const other = await renderEditor({ onClose: () => {} });
    await act(async () => { choice(other, 'scheduled-task-repeat').props.onChange('webhook'); });
    expect(choice(other, 'scheduled-task-permissions').props.value).toBe('read-only');
    await act(async () => { choice(other, 'scheduled-task-repeat').props.onChange('daily'); });
    expect(choice(other, 'scheduled-task-permissions').props.value).toBe('yolo');
    await act(async () => { choice(other, 'scheduled-task-permissions').props.onChange('plan'); });
    await act(async () => { choice(other, 'scheduled-task-repeat').props.onChange('webhook'); });
    expect(choice(other, 'scheduled-task-permissions').props.value).toBe('plan');
});

it('shows legacy Antigravity edit grants as ask-on-tool without raising their saved permissions', async () => {
    const renderer = await renderEditor({ task: task({ agent: 'antigravity', permissionMode: 'acceptEdits' }), onClose: () => {} });
    const permissions = choice(renderer, 'scheduled-task-permissions').props;
    expect(permissions.value).toBe('default');
    expect(permissions.options.map((o: { key: string }) => o.key)).not.toContain('acceptEdits');
    await act(async () => { button(renderer, 'scheduled-task-save').props.onPress(); });
    expect(mocks.save.mock.calls[0][1].permissionMode).toBe('acceptEdits');
});

it('shows proactive warning callouts for yolo mode, offline machines, and v2 CLI upgrades', async () => {
    mocks.machines = [{ id: 'machine', active: false, metadata: { scheduledTasks: 1, scheduledTasksGenericWebhook: undefined, homeDir: '/work', host: 'Old Mac' } }];
    const renderer = await renderEditor({ onClose: () => {} });
    expect(viewsByTestId(renderer, 'scheduled-task-offline-warning')).toHaveLength(1);
    expect(viewsByTestId(renderer, 'scheduled-task-yolo-warning')).toHaveLength(1);
    expect(viewsByTestId(renderer, 'scheduled-task-upgrade-warning')).toHaveLength(1);
    await act(async () => { choice(renderer, 'scheduled-task-permissions').props.onChange('read-only'); });
    expect(viewsByTestId(renderer, 'scheduled-task-upgrade-warning')).toHaveLength(0);
});

it('does not offer a native model effort that the scheduled execution runtime rejects', async () => {
    mocks.efforts = [{ key: 'high', name: 'High' }, { key: 'max', name: 'Max' }, { key: 'ultra', name: 'Ultra' }];
    const renderer = await renderEditor({ task: task(), onClose: () => {} });
    const options = choice(renderer, 'scheduled-task-effort').props.options as Array<{ key: string }>;
    expect(options.some(option => option.key === 'ultra')).toBe(false);
    expect(options.some(option => option.key === 'high')).toBe(true);
    expect(options.some(option => option.key === 'max')).toBe(true);
});

it('submits once, protects the pending draft from closing, and reports the saved task before closing', async () => {
    let resolveSave!: () => void;
    mocks.save.mockReturnValue(new Promise<void>(resolve => { resolveSave = resolve; }));
    const events: string[] = [];
    const original = task();
    const renderer = await renderEditor({ task: original, onSaved: id => events.push(id), onClose: () => events.push('closed') });
    const save = button(renderer, 'scheduled-task-save').props.onPress;
    await act(async () => { save(); save(); });
    expect(mocks.save).toHaveBeenCalledOnce();
    expect(field(renderer, 'scheduled-task-name').props.editable).toBe(false);
    expect(choice(renderer, 'scheduled-task-machine').props.disabled).toBe(true);
    await act(async () => renderer.root.findByType(DesktopDialogFrame).props.onClose());
    expect(mocks.confirm).not.toHaveBeenCalled();
    expect(events).toEqual([]);
    await act(async () => resolveSave());
    expect(events).toEqual([original.id, 'closed']);
});

it('asks once for concurrent close actions and preserves a declined draft', async () => {
    let resolveConfirm!: (answer: boolean) => void;
    mocks.confirm.mockReturnValueOnce(new Promise<boolean>(resolve => { resolveConfirm = resolve; }));
    const closed = vi.fn();
    const renderer = await renderEditor({ task: task(), onClose: closed });
    await act(async () => field(renderer, 'scheduled-task-name').props.onChangeText('Unsaved changes'));
    const close = renderer.root.findByType(DesktopDialogFrame).props.onClose;
    await act(async () => { close(); close(); });
    expect(mocks.confirm).toHaveBeenCalledOnce();
    await act(async () => resolveConfirm(false));
    expect(closed).not.toHaveBeenCalled();
    expect(field(renderer, 'scheduled-task-name').props.value).toBe('Unsaved changes');
    await act(async () => close());
    expect(mocks.confirm).toHaveBeenCalledTimes(2);
    expect(closed).toHaveBeenCalledOnce();
});

it('creates a webhook task with auto-enabled webhook token, verifies genericWebhook capability, and restricts to verified agents + yolo', async () => {
    const onSaved = vi.fn();
    const renderer = await renderEditor({
        template: { title: 'Video card', prompt: 'Extract {{body.url}}', repeat: 'webhook' },
        onSaved,
        onClose: () => {},
    });
    expect(choice(renderer, 'scheduled-task-repeat').props.value).toBe('webhook');
    expect(choice(renderer, 'scheduled-task-permissions').props.value).toBe('read-only');
    const agentKeys = (choice(renderer, 'scheduled-task-engine').props.options as Array<{ key: string }>).map(o => o.key);
    expect(agentKeys).toEqual(['codex', 'claude', 'antigravity']);
    const permissionKeys = (choice(renderer, 'scheduled-task-permissions').props.options as Array<{ key: string }>).map(o => o.key);
    expect(permissionKeys).toContain('yolo');
    await act(async () => {
        choice(renderer, 'scheduled-task-engine').props.onChange('claude');
        choice(renderer, 'scheduled-task-permissions').props.onChange('yolo');
    });
    await act(async () => { button(renderer, 'scheduled-task-save').props.onPress(); });
    expect(mocks.save).toHaveBeenCalledOnce();
    expect(mocks.save.mock.calls[0][0].rule.type).toBe('webhook');
    expect(mocks.save.mock.calls[0][1].agent).toBe('claude');
    expect(mocks.save.mock.calls[0][1].permissionMode).toBe('yolo');
    expect(mocks.configureWebhook).toHaveBeenCalledOnce();
    expect(onSaved).toHaveBeenCalledWith(expect.any(String), expect.objectContaining({ token: 'acc.tok' }));
});

it('blocks creating a generic webhook task on an un-upgraded machine without scheduledTasksGenericWebhook and pins the error alert', async () => {
    mocks.machines = [{ id: 'machine', active: true, metadata: { scheduledTasks: 1, scheduledTasksGenericWebhook: undefined, homeDir: '/work', host: 'Old Mac' } }];
    const renderer = await renderEditor({
        template: { title: 'Video card', prompt: 'Extract {{body.url}}', repeat: 'webhook' },
        onClose: () => {},
    });
    await act(async () => { button(renderer, 'scheduled-task-save').props.onPress(); });
    expect(mocks.save).not.toHaveBeenCalled();
    expect(viewsByTestId(renderer, 'scheduled-task-editor-error')).toHaveLength(1);
});

it('pre-binds an existing session with a 5-minute interval when opened from a conversation', async () => {
    const initialSession = {
        id: 'session-cr-1',
        updatedAt: 1000,
        metadata: { machineId: 'machine', path: '/work/repo', name: '帮我看下目前的 CR', flavor: 'claude' },
    } as unknown as import('@/sync/storageTypes').Session;
    mocks.sessions = [initialSession as unknown as (typeof mocks.sessions)[number]];
    const renderer = await renderEditor({ initialSession, onClose: () => {} });
    expect(choice(renderer, 'scheduled-task-repeat').props.value).toBe('interval_minutes');
    expect(field(renderer, 'scheduled-task-minutes').props.value).toBe('5');
    expect(choice(renderer, 'scheduled-task-engine').props.value).toBe('claude');
    expect(choice(renderer, 'scheduled-task-session-mode').props.value).toBe('existing');
    await act(async () => {
        field(renderer, 'scheduled-task-name').props.onChangeText('监控 PR');
        field(renderer, 'scheduled-task-prompt').props.onChangeText('检查 ACI 状态');
    });
    await act(async () => { button(renderer, 'scheduled-task-save').props.onPress(); });
    expect(mocks.save).toHaveBeenCalledOnce();
    expect(mocks.save.mock.calls[0][0].conversationSessionId).toBe('session-cr-1');
    expect(mocks.save.mock.calls[0][0].rule).toMatchObject({ type: 'interval', minutes: 5 });
});

it('loads webhook policy once when converting a timed task, stays locked on GET failure, and preserves comma-containing in-filter values losslessly', async () => {
    // 1. Timed task with disabled webhook converted to webhook: GET fails -> policy stays locked and save does not overwrite filters
    mocks.getWebhook.mockRejectedValueOnce(new Error('network-down'));
    const existingTimed = { ...task(), webhookEnabled: false };
    const r1 = await renderEditor({ task: existingTimed, onClose: () => {} });
    expect(mocks.getWebhook).not.toHaveBeenCalled();
    await act(async () => { choice(r1, 'scheduled-task-repeat').props.onChange('webhook'); });
    expect(mocks.getWebhook).toHaveBeenCalledOnce();
    expect(button(r1, 'scheduled-webhook-add-filter').props.disabled).toBe(true);
    await act(async () => { button(r1, 'scheduled-task-save').props.onPress(); });
    expect(mocks.configureWebhook).not.toHaveBeenCalled();

    // 2. Loaded webhook task with comma-containing `in` filter: toggling repeat does not re-fetch, and adding another filter preserves ['a,b', 'c'] losslessly
    mocks.getWebhook.mockReset().mockResolvedValue({
        enabled: true,
        hookPath: '/v1/hooks/task-1',
        hasSecret: false,
        signature: null,
        filters: [{ path: 'body.tag', op: 'in', value: ['a,b', 'c'] }],
        maxDeliveryAgeMinutes: null,
    });
    const existingWebhook: DecryptedScheduledTask = {
        ...task(),
        rule: { type: 'webhook', timezone: 'UTC' },
        nextAt: null,
        webhookEnabled: true,
    };
    const r2 = await renderEditor({ task: existingWebhook, onClose: () => {} });
    expect(mocks.getWebhook).toHaveBeenCalledOnce();
    await act(async () => { choice(r2, 'scheduled-task-repeat').props.onChange('daily'); });
    await act(async () => { choice(r2, 'scheduled-task-repeat').props.onChange('webhook'); });
    expect(mocks.getWebhook).toHaveBeenCalledOnce();
    // Add a second filter without touching the first `in` filter
    await act(async () => { button(r2, 'scheduled-webhook-add-filter').props.onPress(); });
    const inputs = r2.root.findAllByType('TextInput') as Array<{ props: { placeholder?: string; value?: string; onChangeText: (text: string) => void } }>;
    const secondFilterPath = inputs.find(node => node.props.placeholder === 'scheduledTasks.webhookFilterPath' && node.props.value === '')!;
    const secondFilterValue = inputs.find(node => node.props.placeholder === 'scheduledTasks.webhookFilterValue' && node.props.value === '')!;
    await act(async () => {
        secondFilterPath.props.onChangeText('body.action');
        secondFilterValue.props.onChangeText('create');
    });
    await act(async () => { button(r2, 'scheduled-task-save').props.onPress(); });
    expect(mocks.configureWebhook).toHaveBeenCalledOnce();
    expect(mocks.configureWebhook.mock.calls[0][1].filters).toEqual([
        { path: 'body.tag', op: 'in', value: ['a,b', 'c'] },
        { path: 'body.action', op: 'equals', value: 'create' },
    ]);

    // 3. Same-batch delete of row 0 + edit of row 1 targets rows by stable filter.id without shifting into row 2 (`in` filter)
    mocks.configureWebhook.mockClear();
    mocks.getWebhook.mockReset().mockResolvedValue({
        enabled: true,
        hookPath: '/v1/hooks/task-1',
        hasSecret: false,
        signature: null,
        filters: [
            { path: 'body.drop', op: 'equals', value: 'old' },
            { path: 'body.edit', op: 'equals', value: 'before' },
            { path: 'body.keep', op: 'in', value: ['x,y', 'z'] },
        ],
        maxDeliveryAgeMinutes: null,
    });
    const r3 = await renderEditor({ task: existingWebhook, onClose: () => {} });
    const removeButtons = r3.root.findAll((node: { props: { testID?: unknown; onPress: () => void } }) => typeof node.props.testID === 'string' && node.props.testID.startsWith('scheduled-webhook-remove-filter-'));
    const allInputs = r3.root.findAllByType('TextInput') as Array<{ props: { placeholder?: string; value?: string; onChangeText: (text: string) => void } }>;
    const row1ValueInput = allInputs.find(node => node.props.placeholder === 'scheduledTasks.webhookFilterValue' && node.props.value === 'before')!;
    // Execute delete of row 0 and edit of row 1 inside the EXACT same React batch
    await act(async () => {
        removeButtons[0]!.props.onPress();
        row1ValueInput.props.onChangeText('after');
    });
    await act(async () => { button(r3, 'scheduled-task-save').props.onPress(); });
    expect(mocks.configureWebhook).toHaveBeenCalledOnce();
    expect(mocks.configureWebhook.mock.calls[0][1].filters).toEqual([
        { path: 'body.edit', op: 'equals', value: 'after' },
        { path: 'body.keep', op: 'in', value: ['x,y', 'z'] },
    ]);
});

it('moves resetBinding inline on bindingChanged, auto-expands Advanced on invalid-time, and tracks unsavedChanges in wide footer', async () => {
    const existingWebhook: DecryptedScheduledTask = {
        ...task(),
        rule: { type: 'webhook', timezone: 'UTC' },
        nextAt: null,
        webhookEnabled: true,
    };
    const r = await renderEditor({ task: existingWebhook, onClose: () => {} });
    // Before bindingChanged, Advanced exists to host manual resetBinding.
    expect(button(r, 'scheduled-task-advanced')).toBeTruthy();
    expect(allTextValues(r)).not.toContain('scheduledTasks.unsavedChanges');

    // Editing directory triggers bindingChanged -> resetBinding moves inline into Execution card, empty Advanced disappears, unsaved pill appears.
    await act(async () => { field(r, 'scheduled-task-directory').props.onChangeText('/work/other'); });
    expect(switchControl(r, 'scheduled-task-reset-binding-switch')).toBeTruthy();
    expect(button(r, 'scheduled-task-advanced')).toBeUndefined();
    expect(allTextValues(r)).toContain('scheduledTasks.unsavedChanges');

    // Reverting directory removes unsaved pill.
    await act(async () => { field(r, 'scheduled-task-directory').props.onChangeText('/work'); });
    expect(allTextValues(r)).not.toContain('scheduledTasks.unsavedChanges');

    // Narrow viewport omits desktop footer summary / unsaved pill.
    mocks.windowWidth = 390;
    const rNarrow = await renderEditor({ task: task(), onClose: () => {} });
    await act(async () => { field(rNarrow, 'scheduled-task-name').props.onChangeText('Changed'); });
    expect(allTextValues(rNarrow)).not.toContain('scheduledTasks.unsavedChanges');

    // Invalid timezone on a daily task auto-expands Advanced on save error.
    mocks.windowWidth = 1280;
    const rTimed = await renderEditor({ task: task(), onClose: () => {} });
    await act(async () => {
        button(rTimed, 'scheduled-task-advanced').props.onPress();
    });
    await act(async () => {
        field(rTimed, 'scheduled-task-timezone').props.onChangeText('Not/A_Zone');
        button(rTimed, 'scheduled-task-advanced').props.onPress(); // collapse again
    });
    expect(field(rTimed, 'scheduled-task-timezone')).toBeUndefined();
    await act(async () => {
        button(rTimed, 'scheduled-task-save').props.onPress();
    });
    expect(field(rTimed, 'scheduled-task-timezone')).toBeTruthy();
    expect(viewsByTestId(rTimed, 'scheduled-task-editor-error')).toHaveLength(1);
});

it('warns proactively when binding an explicit session on an older CLI machine and recovers webhook policy via retry button', async () => {
    mocks.machines = [{ id: 'machine', active: true, metadata: { scheduledTasks: 1, scheduledTasksGenericWebhook: undefined, homeDir: '/work', host: 'Old Mac' } }];
    mocks.sessions = [{ id: 'session-1', updatedAt: 1000, metadata: { machineId: 'machine', path: '/work', name: 'Chat 1', flavor: 'codex' } }];
    const r1 = await renderEditor({ onClose: () => {} });
    // Isolate the binding capability from the separate full-access gate.
    await act(async () => { choice(r1, 'scheduled-task-permissions').props.onChange('read-only'); });
    expect(viewsByTestId(r1, 'scheduled-task-upgrade-warning')).toHaveLength(0);
    await act(async () => { choice(r1, 'scheduled-task-session-mode').props.onChange('existing'); });
    expect(viewsByTestId(r1, 'scheduled-task-upgrade-warning')).toHaveLength(1);

    // Retry button unlocks webhook policy after an initial GET failure.
    mocks.machines = [{ id: 'machine', active: true, metadata: { scheduledTasks: 1, scheduledTasksGenericWebhook: 1, homeDir: '/work', host: 'Machine' } }];
    mocks.getWebhook
        .mockRejectedValueOnce(new Error('network-down'))
        .mockResolvedValueOnce({
            enabled: true,
            hookPath: '/v1/hooks/task-1',
            hasSecret: false,
            signature: null,
            filters: [{ path: 'body.event', op: 'exists' }],
            maxDeliveryAgeMinutes: null,
        });
    const existingWebhook: DecryptedScheduledTask = {
        ...task(),
        rule: { type: 'webhook', timezone: 'UTC' },
        nextAt: null,
        webhookEnabled: true,
    };
    const r2 = await renderEditor({ task: existingWebhook, onClose: () => {} });
    expect(button(r2, 'scheduled-webhook-policy-retry')).toBeTruthy();
    expect(button(r2, 'scheduled-webhook-add-filter').props.disabled).toBe(true);
    await act(async () => { button(r2, 'scheduled-webhook-policy-retry').props.onPress(); });
    expect(button(r2, 'scheduled-webhook-policy-retry')).toBeUndefined();
    expect(button(r2, 'scheduled-webhook-add-filter').props.disabled).toBe(false);
    // Existing `exists` filter renders op badge and disables value input.
    expect(allTextValues(r2)).toContain('exists');
    const filterValueInput = r2.root.findAllByType('TextInput').find(
        (node: { props: { placeholder?: string } }) => node.props.placeholder === 'scheduledTasks.webhookFilterValue',
    )!;
    expect(filterValueInput.props.editable).toBe(false);
});

it('prefers live Codex model catalog over stale session history and supports manual refresh', async () => {
    mocks.fallbackMetadata = { models: [{ code: 'gpt-6.2-sol', value: 'GPT-6.2-Sol' }] };
    mocks.codexCatalog.catalog = {
        source: 'codex-native',
        observedAt: 10,
        models: [
            { code: 'gpt-6.3-astra', value: 'GPT-6.3-Astra', supportedEffortLevels: ['low', 'high', 'max', 'ultra'] },
            { code: 'gpt-6.2-sol', value: 'GPT-6.2-Sol', supportedEffortLevels: ['medium'] },
        ],
    };
    mocks.codexCatalog.fresh = true;

    const renderer = await renderEditor({ task: task(), onClose: () => {} });
    expect(mocks.codexCatalogArgs).toMatchObject({ machineId: 'machine', directory: '/work', enabled: true });

    const modelOptions = choice(renderer, 'scheduled-task-model').props.options as Array<{ key: string; name: string }>;
    expect(modelOptions.map(option => option.key)).toEqual(['', 'gpt-6.3-astra', 'gpt-6.2-sol']);

    await act(async () => { choice(renderer, 'scheduled-task-model').props.onChange('gpt-6.3-astra'); });
    const effortOptions = choice(renderer, 'scheduled-task-effort').props.options as Array<{ key: string }>;
    expect(effortOptions.map(option => option.key)).toEqual(['', 'low', 'high', 'max']);

    await act(async () => { button(renderer, 'scheduled-task-refresh-models').props.onPress(); });
    expect(mocks.codexCatalog.refresh).toHaveBeenCalledOnce();
});

it('falls back to the machine default when a saved Codex model disappears from a fresh catalog', async () => {
    mocks.codexCatalog.catalog = {
        source: 'codex-native',
        observedAt: 10,
        models: [{ code: 'gpt-6.3-astra', value: 'GPT-6.3-Astra', supportedEffortLevels: ['low'] }],
    };
    mocks.codexCatalog.fresh = true;
    const renderer = await renderEditor({ task: task({ model: 'removed-model', effort: 'high' }), onClose: () => {} });

    expect(choice(renderer, 'scheduled-task-model').props.value).toBe('');
    expect(choice(renderer, 'scheduled-task-effort').props.value).toBe('');
    await act(async () => { button(renderer, 'scheduled-task-save').props.onPress(); });
    const savedConfig = mocks.save.mock.calls[0]?.[1] as { model?: string; effort?: string };
    expect(savedConfig.model).toBeUndefined();
    expect(savedConfig.effort).toBeUndefined();
});

it('falls back to cached Codex session models when the machine has not advertised live codex catalog support', async () => {
    mocks.machines = [{ id: 'machine', active: true, metadata: { scheduledTasks: 1, scheduledTasksGenericWebhook: 1, homeDir: '/work', host: 'Machine' } }];
    mocks.fallbackMetadata = { models: [{ code: 'gpt-6.2-sol', value: 'GPT-6.2-Sol' }] };

    const renderer = await renderEditor({ task: task(), onClose: () => {} });
    expect(mocks.codexCatalogArgs).toMatchObject({ enabled: false });
    const modelOptions = choice(renderer, 'scheduled-task-model').props.options as Array<{ key: string }>;
    expect(modelOptions.map(option => option.key)).toEqual(['', 'gpt-6.2-sol']);
    expect(button(renderer, 'scheduled-task-refresh-models')).toBeUndefined();
});

it('supports live Claude model and effort selection and saves chosen values', async () => {
    mocks.claudeCatalog.catalog = {
        source: 'claude-native',
        observedAt: 20,
        models: [
            { code: 'default', value: 'Default' },
            { code: 'claude-opus-4-6', value: 'Claude Opus 4.6', supportedEffortLevels: ['medium', 'high', 'max'] },
            { code: 'claude-sonnet-4-6', value: 'Claude Sonnet 4.6', supportedEffortLevels: ['low', 'medium', 'high'] },
        ],
    };

    const renderer = await renderEditor({ task: task({ agent: 'claude' }), onClose: () => {} });
    expect(mocks.claudeCatalogArgs).toMatchObject({ machineId: 'machine', directory: '/work', enabled: true });

    const modelOptions = choice(renderer, 'scheduled-task-model').props.options as Array<{ key: string; name: string }>;
    expect(modelOptions.map(option => option.key)).toEqual(['', 'claude-opus-4-6', 'claude-sonnet-4-6']);

    await act(async () => {
        choice(renderer, 'scheduled-task-model').props.onChange('claude-opus-4-6');
    });
    const effortOptions = choice(renderer, 'scheduled-task-effort').props.options as Array<{ key: string }>;
    expect(effortOptions.map(option => option.key)).toEqual(['', 'medium', 'high', 'max']);

    await act(async () => { choice(renderer, 'scheduled-task-effort').props.onChange('high'); });
    await act(async () => { button(renderer, 'scheduled-task-refresh-models').props.onPress(); });
    expect(mocks.claudeCatalog.refresh).toHaveBeenCalledOnce();

    await act(async () => { button(renderer, 'scheduled-task-save').props.onPress(); });
    expect(mocks.save).toHaveBeenCalledOnce();
    expect(mocks.save.mock.calls[0][1]).toMatchObject({
        agent: 'claude',
        model: 'claude-opus-4-6',
        effort: 'high',
    });
});

it('supports Antigravity live models, defaults new tasks to new-each-run with auto-exit hint, hides acceptEdits, and saves config', async () => {
    mocks.antigravityCatalog.catalog = {
        source: 'antigravity-native',
        observedAt: 30,
        models: [
            { code: 'gemini-4-neon', value: 'Gemini 4 Neon', isDefault: true, supportedEffortLevels: ['low', 'medium', 'high', 'max'] },
            { code: 'claude-sonnet-4-6', value: 'Claude Sonnet 4.6', supportedEffortLevels: ['medium', 'high'] },
        ],
    };

    const renderer = await renderEditor({ onClose: () => {} });
    await act(async () => {
        field(renderer, 'scheduled-task-name').props.onChangeText('AGY Daily Digest');
        field(renderer, 'scheduled-task-prompt').props.onChangeText('Check open PRs');
        choice(renderer, 'scheduled-task-permissions').props.onChange('acceptEdits');
    });
    await act(async () => {
        choice(renderer, 'scheduled-task-engine').props.onChange('antigravity');
    });

    // Switching a new task to Antigravity defaults to new-each-run (ephemeral auto-exit) and downgrades acceptEdits to default.
    expect(choice(renderer, 'scheduled-task-session-mode').props.value).toBe('new-each-run');
    expect(choice(renderer, 'scheduled-task-permissions').props.value).toBe('default');
    const permissionKeys = (choice(renderer, 'scheduled-task-permissions').props.options as Array<{ key: string }>).map(o => o.key);
    expect(permissionKeys).toEqual(['read-only', 'default', 'plan', 'yolo']);
    expect(viewsByTestId(renderer, 'scheduled-task-antigravity-ephemeral-hint')).toHaveLength(1);
    expect(viewsByTestId(renderer, 'scheduled-task-antigravity-reuse-warning')).toHaveLength(0);

    // Live Antigravity catalog is enabled and provides models + default-model efforts + manual refresh.
    expect(mocks.antigravityCatalogArgs).toMatchObject({ machineId: 'machine', directory: '/work', enabled: true });
    const modelOptions = choice(renderer, 'scheduled-task-model').props.options as Array<{ key: string }>;
    expect(modelOptions.map(option => option.key)).toEqual(['', 'gemini-4-neon', 'claude-sonnet-4-6']);
    expect((choice(renderer, 'scheduled-task-effort').props.options as Array<{ key: string }>).map(o => o.key)).toEqual(['', 'low', 'medium', 'high', 'max']);

    await act(async () => {
        choice(renderer, 'scheduled-task-model').props.onChange('gemini-4-neon');
    });
    await act(async () => {
        choice(renderer, 'scheduled-task-effort').props.onChange('high');
        button(renderer, 'scheduled-task-refresh-models').props.onPress();
    });
    expect(mocks.antigravityCatalog.refresh).toHaveBeenCalledOnce();

    // Switching to dedicated shows the non-resumable warning callout.
    await act(async () => {
        choice(renderer, 'scheduled-task-session-mode').props.onChange('dedicated');
    });
    expect(viewsByTestId(renderer, 'scheduled-task-antigravity-reuse-warning')).toHaveLength(1);
    await act(async () => {
        choice(renderer, 'scheduled-task-session-mode').props.onChange('new-each-run');
    });

    await act(async () => { button(renderer, 'scheduled-task-save').props.onPress(); });
    expect(mocks.save).toHaveBeenCalledOnce();
    expect(mocks.save.mock.calls[0][0]).toMatchObject({ newChatEachRun: true });
    expect(mocks.save.mock.calls[0][1]).toMatchObject({
        agent: 'antigravity',
        model: 'gemini-4-neon',
        effort: 'high',
        permissionMode: 'default',
    });
});

it('resets removed saved Antigravity model and effort only after a verified live catalog omits it', async () => {
    mocks.antigravityCatalog.catalog = {
        source: 'antigravity-native',
        observedAt: 50,
        currentModelCode: 'gemini-4-neon',
        models: [
            { code: 'gemini-4-neon', value: 'Gemini 4 Neon', isDefault: true, supportedEffortLevels: ['medium', 'high'] },
        ],
    };
    mocks.antigravityCatalog.verified = true;

    const renderer = await renderEditor({
        task: task({ agent: 'antigravity', model: 'retired-agy-model', effort: 'max' }),
        onClose: () => {},
    });
    expect(choice(renderer, 'scheduled-task-model').props.value).toBe('');
    expect(choice(renderer, 'scheduled-task-effort').props.value).toBe('');

    await act(async () => { button(renderer, 'scheduled-task-save').props.onPress(); });
    expect(mocks.save).toHaveBeenCalledOnce();
    expect(mocks.save.mock.calls[0][1]).not.toHaveProperty('model');
    expect(mocks.save.mock.calls[0][1]).not.toHaveProperty('effort');
});

it('blocks saving an Antigravity scheduled task on machines without scheduledTasksAntigravity capability', async () => {
    mocks.machines = [{ id: 'machine', active: true, metadata: { scheduledTasks: 1, scheduledTasksGenericWebhook: 1, homeDir: '/work', host: 'Old Mac' } }];
    const renderer = await renderEditor({ onClose: () => {} });
    await act(async () => {
        field(renderer, 'scheduled-task-name').props.onChangeText('AGY Task');
        field(renderer, 'scheduled-task-prompt').props.onChangeText('Do work');
        choice(renderer, 'scheduled-task-engine').props.onChange('antigravity');
    });
    expect(viewsByTestId(renderer, 'scheduled-task-upgrade-warning')).toHaveLength(1);
    await act(async () => { button(renderer, 'scheduled-task-save').props.onPress(); });
    expect(mocks.save).not.toHaveBeenCalled();
    expect(viewsByTestId(renderer, 'scheduled-task-editor-error')).toHaveLength(1);
});

it('offers a stopped Antigravity session on its upgraded machine only if it has a native handle', async () => {
    mocks.machines = [{ id: 'machine', active: true, metadata: { scheduledTasks: 1, scheduledTasksAntigravity: 1,
        antigravityResume: 1, homeDir: '/work', host: 'Mac' } }];
    const metadata = { machineId: 'machine', path: '/work', hostPid: 8919, flavor: 'antigravity' };
    mocks.sessions = [
        { id: 'legacy', active: false, updatedAt: 3000, metadata },
        { id: 'saved', active: false, updatedAt: 2000, metadata: { ...metadata, antigravitySessionId: '8c922daa-133d-410e-a00f-d7e001af5253' } },
    ];
    const renderer = await renderEditor({ onClose: () => {} });
    await act(async () => { choice(renderer, 'scheduled-task-session-mode').props.onChange('existing'); });
    const options = choice(renderer, 'scheduled-task-session-picker').props.options as Array<{ key: string }>;
    expect(options.map(item => item.key)).toEqual(['saved']);
});

it('forwards Antigravity thoughtLevels/currentModelCode, excludes legacy stopped Antigravity sessions from picker, and syncs agent/upgrade gates when binding an active Antigravity session', async () => {
    mocks.antigravityCatalog.catalog = {
        source: 'antigravity-native',
        observedAt: 40,
        currentModelCode: 'gemini-4-neon',
        thoughtLevels: [
            { code: 'low', value: 'Low' },
            { code: 'high', value: 'High' },
        ],
        models: [
            { code: 'gemini-4-neon', value: 'Gemini 4 Neon' },
        ],
    };
    mocks.machines = [{ id: 'machine', active: true, metadata: { scheduledTasks: 1, scheduledTasksGenericWebhook: 1, antigravityModelCatalog: 1, homeDir: '/work', host: 'Old Mac' } }];
    mocks.sessions = [
        { id: 'agy-stopped', active: false, updatedAt: 3000, metadata: { machineId: 'machine', path: '/work', name: 'Dead Ephemeral AGY', flavor: 'antigravity' } },
        { id: 'agy-live', active: true, updatedAt: 2000, metadata: { machineId: 'machine', path: '/work/repo', name: 'Live AGY', flavor: 'antigravity' } },
        { id: 'codex-1', active: false, updatedAt: 1000, metadata: { machineId: 'machine', path: '/work', name: 'Stopped Codex', flavor: 'codex' } },
    ];

    const renderer = await renderEditor({ onClose: () => {} });
    await act(async () => {
        field(renderer, 'scheduled-task-name').props.onChangeText('Bound AGY');
        field(renderer, 'scheduled-task-prompt').props.onChangeText('Check status');
        choice(renderer, 'scheduled-task-permissions').props.onChange('acceptEdits');
        choice(renderer, 'scheduled-task-session-mode').props.onChange('existing');
    });

    // Stopped Antigravity session is filtered out; Live AGY and Stopped Codex remain selectable.
    const pickerOptions = choice(renderer, 'scheduled-task-session-picker').props.options as Array<{ key: string }>;
    expect(pickerOptions.map(o => o.key)).toEqual(['agy-live', 'codex-1']);
    // Selecting Live AGY syncs draft.agent to 'antigravity', downgrades acceptEdits -> default, exposes thoughtLevels for machine default model, and flags missing scheduledTasksAntigravity capability.
    expect(choice(renderer, 'scheduled-task-engine').props.value).toBe('antigravity');
    expect(choice(renderer, 'scheduled-task-permissions').props.value).toBe('default');
    expect((choice(renderer, 'scheduled-task-effort').props.options as Array<{ key: string }>).map(o => o.key)).toEqual(['', 'low', 'high']);
    expect(viewsByTestId(renderer, 'scheduled-task-antigravity-reuse-warning')).toHaveLength(1);
    expect(viewsByTestId(renderer, 'scheduled-task-upgrade-warning')).toHaveLength(1);

    await act(async () => { button(renderer, 'scheduled-task-save').props.onPress(); });
    expect(mocks.save).not.toHaveBeenCalled();
});

it('uses effectiveAgent from the bound session for catalogs and save, and detaches bound session when switching Engine', async () => {
    mocks.antigravityCatalog.catalog = {
        source: 'antigravity-native',
        observedAt: 99,
        currentModelCode: 'gemini-4-neon',
        models: [
            { code: 'gemini-4-neon', value: 'Gemini 4 Neon', isDefault: true, supportedEffortLevels: ['medium', 'high'] },
        ],
    };
    mocks.antigravityCatalog.verified = true;
    mocks.sessions = [
        { id: 'agy-live', active: true, updatedAt: 2000, metadata: { machineId: 'machine', path: '/work/repo', name: 'Live AGY', flavor: 'antigravity' } },
    ];

    // Simulate an existing task whose stored config.agent drifted ('codex') while bound to an active Antigravity session.
    const driftedTask = {
        ...task({ agent: 'codex', model: 'retired-model' }),
        conversationSessionId: 'agy-live',
        explicitConversationBinding: true,
    };

    const renderer = await renderEditor({ task: driftedTask, onClose: () => {} });
    // Engine selector, live Antigravity model list, and removed-model reset all follow effectiveAgent ('antigravity').
    expect(choice(renderer, 'scheduled-task-engine').props.value).toBe('antigravity');
    expect((choice(renderer, 'scheduled-task-model').props.options as Array<{ key: string }>).map(o => o.key))
        .toContain('gemini-4-neon');
    expect(choice(renderer, 'scheduled-task-model').props.value).toBe('');

    await act(async () => {
        choice(renderer, 'scheduled-task-model').props.onChange('gemini-4-neon');
        choice(renderer, 'scheduled-task-effort').props.onChange('high');
    });
    await act(async () => { button(renderer, 'scheduled-task-save').props.onPress(); });
    expect(mocks.save).toHaveBeenCalledOnce();
    expect(mocks.save.mock.calls[0][1]).toMatchObject({
        agent: 'antigravity',
        model: 'gemini-4-neon',
        effort: 'high',
    });

    // Switching Engine away from the bound Antigravity session detaches conversationSessionId cleanly.
    mocks.save.mockClear();
    const renderer2 = await renderEditor({ task: driftedTask, onClose: () => {} });
    await act(async () => {
        choice(renderer2, 'scheduled-task-engine').props.onChange('codex');
    });
    expect(choice(renderer2, 'scheduled-task-engine').props.value).toBe('codex');
    expect(choice(renderer2, 'scheduled-task-session-mode').props.value).toBe('dedicated');
    await act(async () => { button(renderer2, 'scheduled-task-save').props.onPress(); });
    expect(mocks.save).toHaveBeenCalledOnce();
    expect(mocks.save.mock.calls[0][0]).toMatchObject({ conversationSessionId: null });
    expect(mocks.save.mock.calls[0][1]).toMatchObject({ agent: 'codex' });
});
