// @vitest-environment jsdom
import * as React from 'react';
import { act } from 'react';
// @ts-expect-error react-test-renderer has no declarations in this workspace.
import TestRenderer from 'react-test-renderer';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { DecryptedScheduledTask, ScheduledTasksSnapshot } from '@/sync/scheduledTasks';
import type { Session } from '@/sync/storageTypes';
import { SessionAutomationsSection } from './SessionAutomationsSection';

const mocks = vi.hoisted(() => ({
    snapshot: null as unknown as ScheduledTasksSnapshot,
    listeners: new Set<() => void>(),
    releaseVisible: vi.fn(),
    retainVisible: vi.fn(),
    toggle: vi.fn().mockResolvedValue(undefined),
    runNow: vi.fn().mockResolvedValue({ id: 'run-1' }),
    push: vi.fn(),
    editorProps: null as Record<string, unknown> | null,
}));

vi.mock('react-native', () => ({
    ActivityIndicator: 'ActivityIndicator',
    View: 'View',
    Text: 'Text',
    Pressable: 'Pressable',
    Platform: { OS: 'web' },
}));
vi.mock('@expo/vector-icons', () => ({ Ionicons: 'Ionicons' }));
vi.mock('expo-clipboard', () => ({ setStringAsync: vi.fn().mockResolvedValue(true) }));
// Use a non-default dark theme token palette to verify zero hardcoded hex values
vi.mock('react-native-unistyles', () => {
    const theme = {
        dark: true,
        colors: {
            text: 'dark-text',
            textSecondary: 'dark-muted',
            textLink: 'dark-link',
            textDestructive: 'dark-danger',
            divider: 'dark-divider',
            surface: 'dark-surface',
            surfacePressed: 'dark-pressed',
            success: 'dark-success',
            warning: 'dark-warning',
            status: { connected: 'dark-connected' },
        },
    };
    return {
        StyleSheet: { create: (factory: (theme: unknown) => unknown) => factory(theme), hairlineWidth: 1 },
        useUnistyles: () => ({ theme }),
    };
});
vi.mock('expo-router', () => ({ useRouter: () => ({ push: mocks.push }) }));
vi.mock('@/components/Switch', () => ({ Switch: 'Switch' }));
vi.mock('@/modal', () => ({ Modal: { alert: vi.fn() } }));
vi.mock('@/text', () => ({ t: (key: string) => key }));
vi.mock('./TaskEditor', () => ({
    TaskEditor: (props: Record<string, unknown>) => {
        mocks.editorProps = props;
        return React.createElement('MockTaskEditor', { testID: 'mock-task-editor' });
    },
}));
vi.mock('@/sync/storage', () => ({ useMachine: () => null }));
vi.mock('@/sync/sync', () => ({
    sync: {
        scheduledTasks: {
            subscribe: (listener: () => void) => { mocks.listeners.add(listener); return () => mocks.listeners.delete(listener); },
            getSnapshot: () => mocks.snapshot,
            retainVisible: () => { mocks.retainVisible(); return mocks.releaseVisible; },
            toggle: mocks.toggle,
            runNow: mocks.runNow,
        },
    },
}));

const session = {
    id: 'session-cr-1',
    updatedAt: 1000,
    metadata: { machineId: 'machine-1', path: '/repo', name: '帮我看下目前的 CR', flavor: 'claude' },
} as unknown as Session;

function makeTask(id: string, overrides: Partial<DecryptedScheduledTask> = {}): DecryptedScheduledTask {
    return {
        id,
        machineId: 'machine-1',
        rule: { type: 'interval', minutes: 5, anchor: Date.now() + 300_000, timezone: 'UTC' },
        encryptedConfig: 'cipher',
        enabled: true,
        newChatEachRun: false,
        notificationPolicy: 'important',
        version: 1,
        nextAt: Date.now() + 300_000,
        createdAt: 1,
        updatedAt: 1,
        activeRunId: null,
        bindingVersion: 0,
        conversationSessionId: 'session-cr-1',
        lastRunStatus: 'completed',
        config: { title: '监控 PR ACI', prompt: 'Check ACI', directory: '/repo', agent: 'claude', permissionMode: 'read-only' },
        ...overrides,
    };
}

let renderer: ReturnType<typeof TestRenderer.create> | undefined;

beforeEach(() => {
    (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
    vi.clearAllMocks();
    mocks.editorProps = null;
    mocks.snapshot = {
        tasks: [
            makeTask('task-bound-1'),
            makeTask('task-other', { conversationSessionId: 'session-other', lastRunSessionId: 'session-other' }),
        ],
        loading: false,
        error: null,
        revision: 1,
        accountGeneration: 1,
        histories: {},
    };
});

afterEach(async () => {
    await act(async () => renderer?.unmount());
    renderer = undefined;
    mocks.listeners.clear();
});

describe('SessionAutomationsSection', () => {
    it('retains visibility, shows only bound tasks, edits in-place without navigating away, and runs/toggles inline', async () => {
        await act(async () => {
            renderer = TestRenderer.create(<SessionAutomationsSection session={session} />);
        });
        expect(mocks.retainVisible).toHaveBeenCalledOnce();
        expect(renderer!.root.findAllByProps({ testID: 'session-automation-row-task-bound-1' })).toHaveLength(1);
        expect(renderer!.root.findAllByProps({ testID: 'session-automation-row-task-other' })).toHaveLength(0);

        // Verify zero hardcoded hex colors in rendered styles
        const treeJson = JSON.stringify(renderer!.toJSON());
        expect(treeJson).not.toMatch(/#[0-9a-fA-F]{3,8}/);

        // Edit in-place opens TaskEditor dialog overlay without leaving chat
        const editBtn = renderer!.root.findAllByType('Pressable').find(
            (node: { props: { testID?: string } }) => node.props.testID === 'session-automation-edit-task-bound-1',
        )!;
        await act(async () => editBtn.props.onPress());
        expect(mocks.push).not.toHaveBeenCalled();
        expect(mocks.editorProps?.task).toMatchObject({ id: 'task-bound-1' });

        // Run now inline
        const runBtn = renderer!.root.findAllByType('Pressable').find(
            (node: { props: { testID?: string } }) => node.props.testID === 'session-automation-run-task-bound-1',
        )!;
        await act(async () => runBtn.props.onPress());
        expect(mocks.runNow).toHaveBeenCalledWith('task-bound-1', expect.any(String), 'session-cr-1');

        // Toggle inline
        const toggleSwitch = renderer!.root.findAllByType('Switch')[0];
        await act(async () => toggleSwitch.props.onValueChange(false));
        expect(mocks.toggle).toHaveBeenCalledWith(expect.objectContaining({ id: 'task-bound-1' }), false);

        // Settings button navigates to /scheduled-tasks
        const manageBtn = renderer!.root.findAllByType('Pressable').find(
            (node: { props: { testID?: string } }) => node.props.testID === 'session-automations-manage',
        )!;
        await act(async () => manageBtn.props.onPress());
        expect(mocks.push).toHaveBeenCalledWith('/scheduled-tasks');

        await act(async () => renderer!.unmount());
        renderer = undefined;
        expect(mocks.releaseVisible).toHaveBeenCalledOnce();
    });

    it('passes initialSession for active Antigravity sessions and omits it for stopped Antigravity sessions', async () => {
        const activeAgy = {
            id: 'session-agy-live',
            active: true,
            updatedAt: 2000,
            metadata: { machineId: 'machine-1', path: '/repo', name: 'Live AGY', flavor: 'antigravity' },
        } as unknown as Session;
        await act(async () => {
            renderer = TestRenderer.create(<SessionAutomationsSection session={activeAgy} />);
        });
        const addBtn = renderer!.root.findAllByType('Pressable').find(
            (node: { props: { testID?: string } }) => node.props.testID === 'session-automations-add',
        )!;
        await act(async () => addBtn.props.onPress());
        expect((mocks.editorProps?.initialSession as { id?: string } | undefined)?.id).toBe('session-agy-live');

        await act(async () => renderer!.unmount());
        renderer = undefined;
        mocks.editorProps = null;

        const stoppedAgy = { ...activeAgy, id: 'session-agy-dead', active: false } as unknown as Session;
        await act(async () => {
            renderer = TestRenderer.create(<SessionAutomationsSection session={stoppedAgy} />);
        });
        const addBtnStopped = renderer!.root.findAllByType('Pressable').find(
            (node: { props: { testID?: string } }) => node.props.testID === 'session-automations-add',
        )!;
        await act(async () => addBtnStopped.props.onPress());
        const stoppedEditorProps = mocks.editorProps as Record<string, unknown> | null;
        expect(stoppedEditorProps?.initialSession).toBeUndefined();
    });
});
