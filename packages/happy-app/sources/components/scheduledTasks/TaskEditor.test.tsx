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
    efforts: [] as Array<{ key: string; name: string }>,
    fallbackMetadata: null as { models?: Array<{ code: string; value: string; supportedEffortLevels?: string[] }> } | null,
    codexCatalog: { catalog: null as { source: 'codex-native' | 'codex-account'; observedAt: number; models: Array<{ code: string; value: string; supportedEffortLevels?: string[] }> } | null, loading: false, error: false, refresh: vi.fn() },
    claudeCatalog: { catalog: null as { source: 'claude-native'; observedAt: number; models: Array<{ code: string; value: string; supportedEffortLevels?: string[] }> } | null, loading: false, error: false, refresh: vi.fn() },
    codexCatalogArgs: null as Record<string, unknown> | null,
    claudeCatalogArgs: null as Record<string, unknown> | null,
    machines: [{ id: 'machine', active: true, metadata: { scheduledTasks: 1, scheduledTasksGenericWebhook: 1, codexModelCatalog: 1, homeDir: '/work', host: 'Machine' } }] as Array<{ id: string; active: boolean; metadata: { scheduledTasks: number; scheduledTasksGenericWebhook?: number; codexModelCatalog?: number; homeDir: string; host: string } }>,
    sessions: [] as Array<{ id: string; updatedAt: number; metadata?: { machineId?: string; path?: string; name?: string; flavor?: string } }>,
}));
vi.mock('react-native', () => ({ View: 'View', Text: 'Text', TextInput: 'TextInput', Pressable: 'Pressable', ScrollView: 'ScrollView', KeyboardAvoidingView: 'KeyboardAvoidingView', Platform: { OS: 'web' } }));
vi.mock('@expo/vector-icons', () => ({ Ionicons: 'Ionicons' }));
vi.mock('react-native-unistyles', () => {
    const theme = { colors: { text: 'text', textSecondary: 'muted', divider: 'divider', input: { background: 'input' }, surface: 'surface', surfaceSelected: 'selected', surfacePressed: 'pressed', textDestructive: 'error' } };
    return { StyleSheet: { create: (factory: (theme: unknown) => unknown) => factory(theme), hairlineWidth: 1 }, useUnistyles: () => ({ theme }) };
});
vi.mock('@/components/DesktopDialogFrame', () => ({ DesktopDialogFrame: ({ children }: { children: React.ReactNode }) => children }));
vi.mock('@/components/Item', () => ({ Item: 'Item' }));
vi.mock('@/components/ItemGroup', () => ({ ItemGroup: ({ children }: { children: React.ReactNode }) => children }));
vi.mock('@/components/Switch', () => ({ Switch: 'Switch' }));
vi.mock('@/modal', () => ({ Modal: { confirm: mocks.confirm } }));
vi.mock('@/text', () => ({ t: (key: string) => key === 'scheduledTasks.weekdaysShort' ? 'Sun Mon Tue Wed Thu Fri Sat' : key }));
vi.mock('@/sync/sync', () => ({ sync: { scheduledTasks: { save: mocks.save, configureWebhook: mocks.configureWebhook, getWebhook: mocks.getWebhook } } }));
vi.mock('@/sync/storage', () => ({ useAllMachines: () => mocks.machines, useAllSessions: () => mocks.sessions }));
vi.mock('@/utils/sessionUtils', () => ({ getSessionName: (session: { id: string; metadata?: { name?: string } }) => session.metadata?.name ?? session.id }));
vi.mock('@/utils/machineUtils', () => ({ isMachineOnline: () => true }));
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
vi.mock('@/utils/newSessionModelMetadata', () => ({ getLatestSessionModelMetadata: () => mocks.fallbackMetadata }));
vi.mock('@/components/modelModeOptions', () => ({
    getSuggestedModelModes: (_flavor: string, metadata?: { models?: Array<{ code: string; value: string }> } | null) =>
        metadata?.models?.map(model => ({ key: model.code, name: model.value })) ?? [],
    getEffortLevelsForModel: (_flavor: string, modelKey: string, metadata?: { models?: Array<{ code: string; supportedEffortLevels?: string[] }> } | null) => {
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
    mocks.efforts = [];
    mocks.fallbackMetadata = null;
    mocks.codexCatalog = { catalog: null, loading: false, error: false, refresh: vi.fn().mockResolvedValue(undefined) };
    mocks.claudeCatalog = { catalog: null, loading: false, error: false, refresh: vi.fn().mockResolvedValue(undefined) };
    mocks.codexCatalogArgs = null;
    mocks.claudeCatalogArgs = null;
    mocks.sessions = [];
    mocks.machines = [{ id: 'machine', active: true, metadata: { scheduledTasks: 1, scheduledTasksGenericWebhook: 1, codexModelCatalog: 1, homeDir: '/work', host: 'Machine' } }];
});
afterEach(async () => {
    await act(async () => { for (const renderer of renderers.splice(0)) renderer.unmount(); });
});
function task(config: Partial<NonNullable<DecryptedScheduledTask['config']>> = {}): DecryptedScheduledTask {
    return { id: '00000000-0000-4000-8000-000000000001', machineId: 'machine', rule: { type: 'daily', time: '09:00', timezone: 'UTC' },
        encryptedConfig: 'encrypted', enabled: true, newChatEachRun: false, notificationPolicy: 'none', version: 0, nextAt: 100, createdAt: 1, updatedAt: 1,
        activeRunId: null, bindingVersion: 0, conversationSessionId: null, config: { title: 'Original', prompt: 'Go', directory: '/work', agent: 'codex', permissionMode: 'read-only', ...config } };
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
    expect(renderer.root.findAllByType('Text').some((node: { props: { children?: string } }) => node.props.children === 'scheduledTasks.upgradeRequired')).toBe(false);
    mocks.machines = [{ id: 'machine', active: true, metadata: { scheduledTasks: 1, scheduledTasksGenericWebhook: 1, homeDir: '/work', host: 'Machine' } }];
    await act(async () => renderer.update(<TaskEditor onClose={() => closed()} />));
    expect(choice(renderer, 'scheduled-task-machine').props.value).toBe('machine');
    await act(async () => button(renderer, 'scheduled-task-advanced').props.onPress());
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
    await act(async () => button(renderer, 'scheduled-task-advanced').props.onPress());
    expect(field(renderer, 'scheduled-task-directory').props.value).toBe('');
    mocks.machines = [{ id: 'machine', active: true, metadata: { scheduledTasks: 1, scheduledTasksGenericWebhook: 1, homeDir: '/work', host: 'Machine' } }];
    await act(async () => renderer.update(<TaskEditor onClose={() => {}} />));
    expect(field(renderer, 'scheduled-task-directory').props.value).toBe('/work');
    await act(async () => field(renderer, 'scheduled-task-directory').props.onChangeText(''));
    expect(field(renderer, 'scheduled-task-directory').props.value).toBe('');
});

it('retains custom execution settings when the current machine, agent or model is selected again', async () => {
    const renderer = await renderEditor({ task: task({ directory: '/work/custom', model: 'pinned-model', effort: 'high' }), onClose: () => {} });
    // These common choices are available without expanding advanced settings.
    expect(choice(renderer, 'scheduled-task-permissions').props.value).toBe('read-only');
    await act(async () => {
        choice(renderer, 'scheduled-task-machine').props.onChange('machine');
        choice(renderer, 'scheduled-task-engine').props.onChange('codex');
        choice(renderer, 'scheduled-task-model').props.onChange('pinned-model');
        button(renderer, 'scheduled-task-advanced').props.onPress();
    });
    expect(field(renderer, 'scheduled-task-directory').props.value).toBe('/work/custom');
    expect(choice(renderer, 'scheduled-task-model').props.value).toBe('pinned-model');
    expect(choice(renderer, 'scheduled-task-effort').props.value).toBe('high');
    // Advanced no longer duplicates the 3-way session mode selector with the legacy newChat switch.
    const itemTitles = renderer.root.findAllByType('Item').map((node: { props: { title?: string } }) => node.props.title);
    expect(itemTitles).not.toContain('scheduledTasks.newChat');
    expect(itemTitles).toContain('scheduledTasks.resetBinding');
});

it('does not offer a native model effort that the scheduled execution runtime rejects', async () => {
    mocks.efforts = [{ key: 'high', name: 'High' }, { key: 'max', name: 'Max' }, { key: 'ultra', name: 'Ultra' }];
    const renderer = await renderEditor({ task: task(), onClose: () => {} });
    await act(async () => button(renderer, 'scheduled-task-advanced').props.onPress());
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
    const agentKeys = (choice(renderer, 'scheduled-task-engine').props.options as Array<{ key: string }>).map(o => o.key);
    expect(agentKeys).toEqual(['codex', 'claude']);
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

it('blocks creating a generic webhook task on an un-upgraded machine without scheduledTasksGenericWebhook', async () => {
    mocks.machines = [{ id: 'machine', active: true, metadata: { scheduledTasks: 1, scheduledTasksGenericWebhook: undefined, homeDir: '/work', host: 'Old Mac' } }];
    const renderer = await renderEditor({
        template: { title: 'Video card', prompt: 'Extract {{body.url}}', repeat: 'webhook' },
        onClose: () => {},
    });
    await act(async () => { button(renderer, 'scheduled-task-save').props.onPress(); });
    expect(mocks.save).not.toHaveBeenCalled();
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

    const renderer = await renderEditor({ task: task(), onClose: () => {} });
    expect(mocks.codexCatalogArgs).toMatchObject({ machineId: 'machine', directory: '/work', enabled: true });

    const modelOptions = choice(renderer, 'scheduled-task-model').props.options as Array<{ key: string; name: string }>;
    expect(modelOptions.map(option => option.key)).toEqual(['', 'gpt-6.3-astra', 'gpt-6.2-sol']);

    await act(async () => { choice(renderer, 'scheduled-task-model').props.onChange('gpt-6.3-astra'); });
    await act(async () => { button(renderer, 'scheduled-task-advanced').props.onPress(); });
    const effortOptions = choice(renderer, 'scheduled-task-effort').props.options as Array<{ key: string }>;
    expect(effortOptions.map(option => option.key)).toEqual(['', 'low', 'high', 'max']);

    await act(async () => { button(renderer, 'scheduled-task-refresh-models').props.onPress(); });
    expect(mocks.codexCatalog.refresh).toHaveBeenCalledOnce();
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
        button(renderer, 'scheduled-task-advanced').props.onPress();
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
