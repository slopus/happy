import * as React from 'react';
import { act } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { DelegatedTask, DelegationRole } from '@slopus/happy-wire';
import { getOrCreateStewardBotsEntry, resetStewardBotsListCacheForTest, updateEntrySnapshot } from '../bots/stewardBotsListStore';
import { DelegatedTaskGroup, DelegationInspectorPanel } from './DelegationPanel';
import { SubagentInspectorProvider, useSubagentInspector, type SubagentInspectorContextValue, type SubagentInspectorSelection } from '../subagent/SubagentInspectorContext';
// @ts-expect-error react-test-renderer does not publish declarations.
import TestRenderer from 'react-test-renderer';

const mocks = vi.hoisted(() => ({
    session: { metadata: {} } as any,
    sessions: {} as Record<string, any>,
    list: vi.fn(), save: vi.fn(), remove: vi.fn(), read: vi.fn(), cancel: vi.fn(), resolveGate: vi.fn(), compose: vi.fn(),
}));
vi.mock('react-native', () => ({
    ActivityIndicator: 'ActivityIndicator', Pressable: 'Pressable', ScrollView: 'ScrollView', Switch: 'Switch',
    Text: 'Text', TextInput: 'TextInput', View: 'View',
    Platform: { OS: 'web', select: (values: Record<string, unknown>) => values.web ?? values.default },
}));
vi.mock('@expo/vector-icons', () => ({ Ionicons: 'Ionicons' }));
vi.mock('expo-crypto', () => ({ randomUUID: () => 'new-role-id' }));
vi.mock('react-native-unistyles', async () => {
    const { appThemes } = await import('@/themePacks');
    const dark = appThemes.ginghamDark;
    return {
        StyleSheet: { hairlineWidth: 1, create: (factory: any) => factory(dark) },
        useUnistyles: () => ({ theme: dark }),
    };
});
vi.mock('@/text', () => ({ t: (key: string, params?: unknown) => params ? `${key}:${JSON.stringify(params)}` : key }));
vi.mock('@/modal', () => ({ Modal: { confirm: async () => true } }));
vi.mock('@/sync/storage', () => ({
    useSession: () => mocks.session,
    useMachine: () => null,
    storage: (selector: any) => selector({ sessions: mocks.sessions, profile: { id: 'acct-1' } }),
}));
vi.mock('@/sync/apiDelegation', () => ({
    listDelegationRoles: mocks.list, saveDelegationRole: mocks.save, deleteDelegationRole: mocks.remove,
    readDelegatedTask: mocks.read, cancelDelegatedTask: mocks.cancel, resolveDelegatedTaskGate: mocks.resolveGate,
}));
vi.mock('../RightSwipePanelHost', () => ({ useRightSwipePanel: () => null }));
vi.mock('../codingAgents/CodingAgentIcon', () => ({ CodingAgentIcon: 'CodingAgentIcon' }));
vi.mock('../subagent/SubagentActivityGroup', () => ({ SubagentActivityGroup: 'SubagentActivityGroup' }));
vi.mock('../DesktopReadingWidth', () => ({ useDesktopReadingWidth: () => 960 }));

const role: DelegationRole = { id: 'writer', name: 'Writer', description: 'Write clear documentation', agent: 'antigravity', model: 'recorded-model',
    autoDelegate: true, createdAt: 1, updatedAt: 2 };
const task: DelegatedTask = { id: 'task-a', parentSessionId: 'parent-a', title: 'Write the README', roleId: role.id, roleName: role.name,
    agent: role.agent, model: role.model, version: 3, status: 'completed', startedAt: 1, updatedAt: 30, finishedAt: 30,
    prompt: 'Make it shorter', history: [{ version: 1, prompt: 'Write a README', status: 'completed', startedAt: 1, updatedAt: 10, result: { text: 'First result' } }],
    result: { text: 'Third result', truncated: true }, resultAvailable: true };
const roleSelection: SubagentInspectorSelection = { kind: 'agent-roles', id: 'agent-roles', roleId: role.id, title: 'Assistants', status: 'completed' };
const taskSelection: SubagentInspectorSelection = { kind: 'delegated-task', id: task.id, title: task.title, status: 'completed' };

describe('real delegation panels', () => {
    let renderer: any;
    let inspector: SubagentInspectorContextValue;
    function Probe() { inspector = useSubagentInspector()!; return null; }
    const element = (selection: SubagentInspectorSelection, sessionId = 'parent-a') => <SubagentInspectorProvider sessionId={sessionId}>
        <Probe /><DelegationInspectorPanel sessionId={sessionId} selection={selection} onBack={() => {}} onCompose={mocks.compose} />
    </SubagentInspectorProvider>;
    const render = async (selection: SubagentInspectorSelection) => {
        await act(async () => { renderer = TestRenderer.create(element(selection)); });
    };
    const button = (testID: string) => renderer.root.findAllByType('Pressable').find((node: any) => node.props.testID === testID);
    const press = async (testID: string) => { await act(async () => { button(testID).props.onPress(); }); };
    const input = (testID: string) => renderer.root.findAllByType('TextInput').find((node: any) => node.props.testID === testID);
    const textContent = () => renderer.root.findAllByType('Text').map((node: any) => node.children.join(''));

    beforeEach(() => {
        (globalThis as any).IS_REACT_ACT_ENVIRONMENT = true;
        vi.clearAllMocks();
        resetStewardBotsListCacheForTest();
        mocks.sessions = {};
        mocks.session = { metadata: { machineId: 'machine-1', flavor: 'codex', capabilities: { delegation: 1 }, delegationRoles: [role], delegatedTasks: [task] } };
        mocks.list.mockResolvedValue([role]); mocks.read.mockResolvedValue(task);
        mocks.save.mockResolvedValue({ ...role, updatedAt: 3 }); mocks.remove.mockResolvedValue([]);
    });
    afterEach(() => { if (renderer) act(() => renderer.unmount()); renderer = undefined; });

    it('preserves unsaved fields after a rejected save and only updates roles after acknowledgement', async () => {
        await render(roleSelection);
        inspector!.roleDrafts!.current.set('new', { id: 'other-draft', name: 'Keep this new role', description: 'Unrelated unsaved role', agent: 'codex', model: 'another-model', autoDelegate: false });
        act(() => input('delegation-role-name').props.onChangeText('Edited writer'));
        mocks.save.mockRejectedValueOnce(new Error('Model unavailable'));
        await press('delegation-role-save');
        expect(input('delegation-role-name').props.value).toBe('Edited writer');
        expect(inspector!.roleDrafts!.current.get(role.id)?.name).toBe('Edited writer');
        expect(renderer.root.findByProps({ testID: 'delegation-role-error' }).children.join('')).toBe('Model unavailable');
        expect(renderer.root.findAllByProps({ testID: 'delegation-role-saved' })).toHaveLength(0);
        expect(inspector!.delegationRoles?.[0].name).toBe('Writer');
        mocks.save.mockResolvedValueOnce({ ...role, name: 'Edited writer', updatedAt: 4 });
        await press('delegation-role-save');
        expect(inspector!.delegationRoles?.[0].name).toBe('Edited writer');
        expect(inspector!.roleDrafts!.current.get('new')?.name).toBe('Keep this new role');
        expect(mocks.session.metadata.delegatedTasks[0].model).toBe('recorded-model');
        expect(button('delegation-role-use').props.disabled).toBe(false);
        await press('delegation-role-use');
        expect(mocks.compose).toHaveBeenCalledExactlyOnceWith(expect.stringContaining('"id":"writer"'));
        expect(mocks.read).not.toHaveBeenCalled();
    });

    it('uses real version numbers and appends through the composer without executing a task', async () => {
        await render(taskSelection);
        await press('delegation-result-tab');
        expect(button('delegation-version-1')).toBeDefined();
        expect(button('delegation-version-3')).toBeDefined();
        expect(button('delegation-version-2')).toBeUndefined();
        expect(renderer.root.findByProps({ testID: 'delegation-result-text' }).children.join('')).toBe('Third result');
        await press('delegation-version-1');
        expect(renderer.root.findByProps({ testID: 'delegation-result-text' }).children.join('')).toBe('First result');
        expect(inspector!.taskViews!.current.get(task.id)).toEqual({ tab: 'result', version: 1 });
        await press('delegation-task-append');
        expect(mocks.compose).toHaveBeenCalledExactlyOnceWith(expect.stringContaining('"id":"task-a"'));
        expect(mocks.read).toHaveBeenCalledTimes(1);
        expect(mocks.save).not.toHaveBeenCalled();
    });

    it('reads once per opening and waits for explicit refresh after metadata changes', async () => {
        await render(taskSelection);
        mocks.session = { metadata: { ...mocks.session.metadata, delegatedTasks: [{ ...task, version: 4, updatedAt: 40, status: 'running' }] } };
        act(() => renderer.update(element(taskSelection)));
        expect(mocks.read).toHaveBeenCalledTimes(1);
        expect(renderer.root.findAllByType('Text').some((node: any) => node.children.join('') === 'delegation.updateAvailable')).toBe(true);
        await press('delegation-task-refresh');
        expect(mocks.read).toHaveBeenCalledTimes(2);
    });

    it('opens a continuation source task read-only without composing into the new parent', async () => {
        await act(async () => { renderer = TestRenderer.create(element({ ...taskSelection, parentSessionId: 'parent-a' }, 'new-parent')); });
        expect(mocks.read).toHaveBeenCalledExactlyOnceWith('parent-a', task.id);
        expect(button('delegation-task-append').props.disabled).toBe(true);
        await press('delegation-task-append');
        expect(mocks.compose).not.toHaveBeenCalled();
    });

    it('opens an anchored task with its source parent and excludes foreign summaries', async () => {
        await act(async () => { renderer = TestRenderer.create(<SubagentInspectorProvider sessionId="new-parent"><Probe />
            <DelegatedTaskGroup sessionId="parent-a" tasks={[task, { ...task, id: 'foreign', parentSessionId: 'other' }]} />
        </SubagentInspectorProvider>); });
        const group = renderer.root.findByType('SubagentActivityGroup');
        expect(group.props.activities.map((activity: any) => activity.id)).toEqual([task.id]);
        act(() => group.props.onOpen(group.props.activities[0]));
        expect(inspector!.selection).toMatchObject({ kind: 'delegated-task', id: task.id, parentSessionId: 'parent-a' });
    });

    it('resolves Steward Bot mascot/avatar from child session metadata and reactively falls back to stewardBotsListStore via botId', async () => {
        mocks.sessions = {
            'child-bot-1': {
                id: 'child-bot-1',
                metadata: {
                    stewardBot: {
                        botId: 'visual-creator',
                        scope: 'global',
                        name: 'Jacky 视频工作室',
                        avatar: 'steward',
                        mascot: 'creator',
                        delegatedBot: true,
                    },
                },
            },
            'child-plain-1': {
                id: 'child-plain-1',
                metadata: {},
            },
        };
        const botTask = { ...task, id: 'task-bot', childSessionId: 'child-bot-1', roleName: 'Jacky 视频工作室' };
        const fallbackBotTask = { ...task, id: 'task-bot-fallback', botId: 'visual-creator', childSessionId: undefined, roleName: 'Jacky 视频工作室' };
        const plainTask = { ...task, id: 'task-plain', childSessionId: 'child-plain-1', roleName: 'Writer' };
        await act(async () => {
            renderer = TestRenderer.create(
                <SubagentInspectorProvider sessionId="parent-a">
                    <Probe />
                    <DelegatedTaskGroup sessionId="parent-a" tasks={[botTask, fallbackBotTask, plainTask]} />
                </SubagentInspectorProvider>,
            );
        });
        let group = renderer.root.findByType('SubagentActivityGroup');
        expect(group.props.activities[0]).toMatchObject({ id: 'task-bot', botAvatar: 'creator' });
        expect(group.props.activities[1].botAvatar).toBeUndefined();
        expect(group.props.activities[2].botAvatar).toBeUndefined();

        // Once the bots cache populates, the task.botId fallback updates reactively without re-mounting.
        await act(async () => {
            const entry = getOrCreateStewardBotsEntry('acct-1', 'machine-1');
            updateEntrySnapshot(entry, {
                bots: [{
                    botId: 'visual-creator',
                    scope: 'global',
                    name: 'Jacky 视频工作室',
                    avatar: 'steward',
                    mascot: 'designer',
                    templateId: 'staged-creation',
                    defaultAgent: 'antigravity',
                    scopePath: '/tmp/bots/visual-creator',
                    proactivePush: true,
                    initialized: true,
                    updatedAt: 100,
                }],
            });
        });
        group = renderer.root.findByType('SubagentActivityGroup');
        expect(group.props.activities[1]).toMatchObject({ id: 'task-bot-fallback', botAvatar: 'designer' });
        expect(group.props.activities[2].botAvatar).toBeUndefined();
    });

    it('keeps handoff context scoped to the selected version, including an absent historical context', async () => {
        const versionedTask = { ...task, version: 4, context: 'Fourth handoff', history: [
            ...task.history,
            { version: 2, prompt: 'Revise the README', context: 'Second handoff', status: 'completed' as const, startedAt: 11, updatedAt: 20 },
        ] };
        mocks.session.metadata.delegatedTasks = [versionedTask];
        mocks.read.mockResolvedValueOnce(versionedTask);
        await render(taskSelection);
        await press('delegation-result-tab');
        await press('delegation-version-1');
        await press('delegation-context-tab');
        expect(textContent()).toContain('Write a README');
        expect(textContent()).toContain('delegation.noContext');
        expect(textContent()).not.toContain('Fourth handoff');
        await press('delegation-result-tab');
        await press('delegation-version-2');
        await press('delegation-context-tab');
        expect(textContent()).toContain('Second handoff');
        expect(textContent()).not.toContain('Fourth handoff');
        await press('delegation-result-tab');
        await press('delegation-version-4');
        await press('delegation-context-tab');
        expect(textContent()).toContain('Fourth handoff');
    });

    it('requires the current parent worker capability for composer dispatch', async () => {
        mocks.session.metadata.capabilities = {};
        mocks.session.metadata.delegationProtocol = 1;
        await render(roleSelection);
        expect(button('delegation-role-use').props.disabled).toBe(true);
        expect(button('delegation-role-save').props.disabled).toBe(true);
        expect(button('delegation-role-delete').props.disabled).toBe(true);
        expect(button('delegation-roles-refresh').props.disabled).toBe(true);
        await press('delegation-role-save');
        await press('delegation-role-delete');
        await press('delegation-roles-refresh');
        expect(mocks.list).not.toHaveBeenCalled();
        expect(mocks.save).not.toHaveBeenCalled();
        expect(mocks.remove).not.toHaveBeenCalled();
        await act(async () => renderer.update(element(taskSelection)));
        expect(button('delegation-task-append').props.disabled).toBe(true);
        await press('delegation-result-tab');
        expect(renderer.root.findByProps({ testID: 'delegation-result-text' }).children.join('')).toBe('Third result');
        expect(mocks.compose).not.toHaveBeenCalled();
    });

    it('keeps a published running task inspectable while disabling cancellation and append without a worker capability', async () => {
        const running = { ...task, status: 'running' as const, finishedAt: undefined };
        mocks.session.metadata = { ...mocks.session.metadata, capabilities: {}, delegationProtocol: 1, delegatedTasks: [running] };
        mocks.read.mockResolvedValueOnce(running);
        await render(taskSelection);
        await press('delegation-result-tab');
        expect(renderer.root.findByProps({ testID: 'delegation-result-text' }).children.join('')).toBe('Third result');
        expect(button('delegation-task-append').props.disabled).toBe(true);
        expect(button('delegation-task-cancel').props.disabled).toBe(true);
        await press('delegation-task-cancel');
        expect(mocks.read).toHaveBeenCalledTimes(1);
        expect(mocks.cancel).not.toHaveBeenCalled();
        expect(mocks.compose).not.toHaveBeenCalled();
    });

    it.each(['cancelled', 'completed', 'failed', 'interrupted'] as const)('clears the pending cancellation notice when the daemon confirms %s, even with the retained request marker', async terminalStatus => {
        const running = { ...task, status: 'running' as const, updatedAt: 20, finishedAt: undefined };
        mocks.session.metadata.delegatedTasks = [running];
        mocks.read.mockResolvedValueOnce(running);
        mocks.cancel.mockResolvedValueOnce({ ...running, cancelRequested: true, updatedAt: 21 });
        await render(taskSelection);
        await press('delegation-task-cancel');
        expect(mocks.cancel).toHaveBeenCalledExactlyOnceWith('parent-a', task.id);
        expect(renderer.root.findByProps({ testID: 'delegation-task-status' }).children.join('')).toBe('delegation.running');
        expect(button('delegation-task-cancel').props.disabled).toBe(true);
        expect(textContent()).toContain('delegation.cancelRequested');
        const terminal = { ...running, status: terminalStatus, cancelRequested: true, updatedAt: 22 };
        mocks.session = { metadata: { ...mocks.session.metadata, delegatedTasks: [terminal] } };
        act(() => renderer.update(element(taskSelection)));
        expect(renderer.root.findByProps({ testID: 'delegation-task-status' }).children.join('')).toBe(`delegation.${terminalStatus}`);
        expect(textContent()).not.toContain('delegation.cancelRequested');
        mocks.read.mockResolvedValueOnce(terminal);
        await press('delegation-task-refresh');
        expect(renderer.root.findByProps({ testID: 'delegation-task-status' }).children.join('')).toBe(`delegation.${terminalStatus}`);
        expect(textContent()).not.toContain('delegation.cancelRequested');
        expect(button('delegation-task-cancel')).toBeUndefined();
    });

    it('deletes an acknowledged role without rewriting any task route snapshots', async () => {
        await render(roleSelection);
        await press('delegation-role-delete');
        expect(mocks.remove).toHaveBeenCalledExactlyOnceWith('parent-a', role.id);
        expect(inspector!.delegationRoles).toEqual([]);
        expect(input('delegation-role-name').props.value).toBe('');
        expect(mocks.session.metadata.delegatedTasks[0]).toEqual(task);
    });

    it('renders inline decision gate banner in DelegatedTaskGroup and resolves gate via human-app RPC under ginghamDark theme tokens', async () => {
        const { appThemes } = await import('@/themePacks');
        const dark = appThemes.ginghamDark;
        mocks.session = {
            metadata: {
                flavor: 'antigravity',
                capabilities: { delegation: 1, delegationRoutes: 1, delegationGovernance: 1 },
                delegationRoles: [role],
                delegatedTasks: [task],
                delegationGovernanceV1: {
                    version: 1,
                    tasks: [{
                        taskId: task.id,
                        parentSessionId: 'parent-a',
                        version: 3,
                        maxVersions: 3,
                        maxRevisions: 2,
                        approvedExtraRevisions: 0,
                        severityGate: 'p0-p1-block',
                        awaitingDecision: true,
                        gateId: 'gate-1',
                        gateReason: 'revision-limit-reached',
                        gateHeadline: 'Revision budget reached (v3/3) with 1 P1.',
                        recommendedAction: 'accept',
                        verdictCounts: { p0: 0, p1: 1, p2: 0 },
                        updatedAt: 50,
                    }],
                },
            },
        };

        await act(async () => {
            renderer = TestRenderer.create(<SubagentInspectorProvider sessionId="parent-a"><Probe />
                <DelegatedTaskGroup sessionId="parent-a" tasks={[task]} />
            </SubagentInspectorProvider>);
        });
        const banner = renderer.root.findByProps({ testID: `delegation-gate-banner-${task.id}` });
        expect(banner.props.style.backgroundColor).toBe(dark.colors.box.warning.background);
        expect(banner.props.style.borderColor).toBe(dark.colors.box.warning.border);
        await press(`delegation-gate-open-${task.id}`);
        expect(inspector!.selection).toMatchObject({ kind: 'delegated-task', id: task.id, parentSessionId: 'parent-a' });
        act(() => renderer.unmount());
        renderer = undefined;

        const gatedTask: DelegatedTask = {
            ...task,
            budget: { maxRevisions: 2, approvedExtraRevisions: 0, severityGate: 'p0-p1-block' },
            effectiveMaxVersions: 3,
            diffStats: { filesChanged: 2, insertions: 120, deletions: 15 },
            decisionGate: {
                gateId: 'gate-1',
                reason: 'revision-limit-reached',
                headline: 'Revision budget reached (v3/3) with 1 P1.',
                checks: { build: 'pass', typecheck: 'pass', tests: 'pass', testSummary: '42/42 passed' },
                blockingFindings: [{ id: 'P1-1', severity: 'P1', title: 'Reconnect dedupe', impact: 'Minor duplicate card on flaky network' }],
                recommendedAction: 'accept',
                createdAt: 50,
            },
        };
        mocks.read.mockResolvedValueOnce(gatedTask);
        mocks.resolveGate.mockResolvedValueOnce({
            ...gatedTask,
            effectiveMaxVersions: 4,
            budget: { maxRevisions: 2, approvedExtraRevisions: 1, severityGate: 'p0-p1-block' },
            decisionGate: {
                ...gatedTask.decisionGate!,
                resolvedAt: 60,
                resolution: { action: 'grant-revision', note: 'Fix only P1-1', resolvedBy: 'human-app' },
            },
        });

        await render(taskSelection);
        expect(renderer.root.findByProps({ testID: 'delegation-task-budget' }).children.join('')).toBe('v3/3');
        expect(renderer.root.findByProps({ testID: 'delegation-gate-headline' }).children.join('')).toBe('Revision budget reached (v3/3) with 1 P1.');
        const acceptStyle = button('delegation-gate-accept').props.style({ pressed: false });
        expect(acceptStyle).toContainEqual(expect.objectContaining({ backgroundColor: dark.colors.surfaceSelected }));

        act(() => input('delegation-gate-note').props.onChangeText('Fix only P1-1'));
        await press('delegation-gate-grant');
        expect(mocks.resolveGate).toHaveBeenCalledExactlyOnceWith('parent-a', task.id, 'gate-1', 'grant-revision', 'Fix only P1-1');
        expect(renderer.root.findByProps({ testID: 'delegation-task-budget' }).children.join('')).toBe('v3/4');
        expect(renderer.root.findByProps({ testID: 'delegation-gate-resolved' })).toBeDefined();
        expect(mocks.compose).not.toHaveBeenCalled();
    });

    it('supports embeddedInPane mode with compact header, collapsible long prompt, live child session tab, and smart default tabs', async () => {
        const longPrompt = Array.from({ length: 12 }, (_, idx) => `Requirement line ${idx + 1}: check invariant and verify no regressions.`).join('\n');
        const runningTask: DelegatedTask = {
            ...task,
            id: 'task-live',
            childSessionId: 'child-live-1',
            status: 'running',
            resultAvailable: false,
            result: undefined,
            prompt: longPrompt,
        };
        mocks.session = {
            id: 'child-live-1',
            metadata: { flavor: 'codex', capabilities: { delegation: 1 }, delegationRoles: [role], delegatedTasks: [runningTask] },
        };
        mocks.read.mockResolvedValueOnce(runningTask);

        const renderLiveChild = vi.fn((childId: string) => React.createElement('View', { testID: `embedded-child-${childId}` }));
        await act(async () => {
            renderer = TestRenderer.create(
                <SubagentInspectorProvider sessionId="parent-a">
                    <Probe />
                    <DelegationInspectorPanel
                        embeddedInPane
                        sessionId="parent-a"
                        selection={{ kind: 'delegated-task', id: 'task-live', parentSessionId: 'parent-a', title: 'Live Task', status: 'running' }}
                        onBack={() => {}}
                        onCompose={mocks.compose}
                        renderLiveChildSession={renderLiveChild}
                    />
                </SubagentInspectorProvider>,
            );
        });

        // No duplicate back header; shows compact meta bar and auto-selects Live session while running
        expect(renderer.root.findAllByProps({ testID: 'delegation-panel-back' })).toHaveLength(0);
        expect(renderer.root.findByProps({ testID: 'delegation-pane-meta' })).toBeDefined();
        expect(renderer.root.findByProps({ testID: 'delegation-live-session' })).toBeDefined();
        expect(renderLiveChild).toHaveBeenCalledWith('child-live-1', { active: true });

        // Switching to Task tab reveals collapsed long prompt with expand/collapse toggle
        await press('delegation-task-tab');
        const promptNode = renderer.root.findByProps({ testID: 'delegation-task-prompt' });
        expect(promptNode.props.numberOfLines).toBe(6);
        await press('delegation-prompt-toggle');
        expect(renderer.root.findByProps({ testID: 'delegation-task-prompt' }).props.numberOfLines).toBeUndefined();
    });
});
