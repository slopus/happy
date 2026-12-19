import * as React from 'react';
import { act } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
// @ts-expect-error narrow renderer harness
import TestRenderer from 'react-test-renderer';

const mocks = vi.hoisted(() => ({
    sessions: [] as any[],
    machines: [] as any[],
    bulkRestore: vi.fn(),
    bulkDelete: vi.fn(),
    refreshSessions: vi.fn(),
    confirm: vi.fn(),
    alert: vi.fn(),
    lastListProps: null as any,
}));

vi.mock('react-native', () => ({
    ActivityIndicator: 'ActivityIndicator',
    Platform: { OS: 'ios', select: (v: Record<string, unknown>) => v.ios ?? v.default },
    Pressable: 'Pressable',
    ScrollView: 'ScrollView',
    Text: 'Text',
    View: 'View',
}));
vi.mock('@expo/vector-icons', () => ({ Ionicons: 'Ionicons' }));
vi.mock('@/constants/Typography', () => ({ Typography: { default: () => ({}) } }));
vi.mock('@/components/layout', () => ({ layout: { maxWidth: 960 } }));
vi.mock('react-native-unistyles', () => ({
    StyleSheet: { hairlineWidth: 1, create: (fn: any) => fn({ colors: {} }) },
    useUnistyles: () => ({
        theme: {
            colors: {
                surface: '#111',
                surfaceHigh: '#181818',
                surfacePressed: '#222',
                surfaceSelected: '#283544',
                divider: '#333',
                text: '#fff',
                textSecondary: '#aaa',
                textLink: '#6ea8fe',
                textDestructive: '#ff6b6b',
                accent: '#00ff88',
                groupped: { background: '#0c0c0c' },
                modal: { backdrop: 'rgba(0,0,0,0.4)', border: '#444' },
            },
        },
    }),
}));
vi.mock('@/components/SessionHistoryList', () => ({
    SessionHistoryList: (props: any) => {
        mocks.lastListProps = props;
        return React.createElement('SessionHistoryList', props, props.sessionsOverride?.length === 0 ? props.emptyFallback : null);
    },
}));
vi.mock('@/hooks/useConversationSessions', () => ({
    useConversationSessions: () => mocks.sessions,
}));
vi.mock('@/sync/storage', () => ({
    useAllMachines: () => mocks.machines,
}));
vi.mock('@/hooks/bulkSessionActions', () => ({
    bulkRestoreSessions: mocks.bulkRestore,
    bulkDeleteSessions: mocks.bulkDelete,
}));
vi.mock('@/sync/sync', () => ({
    sync: { refreshSessions: mocks.refreshSessions },
}));
vi.mock('@/modal', () => ({
    Modal: {
        confirm: mocks.confirm,
        alert: mocks.alert,
    },
}));
vi.mock('@/text', () => ({
    getCurrentLanguage: () => 'zh-Hans',
    t: (key: string) => key,
}));
vi.mock('@/utils/machineUtils', () => ({
    isMachineOnline: (machine: any) => Boolean(machine?.active),
}));

import { ArchivedSessionsSettingsView } from './ArchivedSessionsSettingsView';

function findHostByTestID(root: any, testID: string) {
    return root.find((node: any) => typeof node.type === 'string' && node.props.testID === testID);
}

describe('ArchivedSessionsSettingsView', () => {
    let renderer: TestRenderer.ReactTestRenderer | undefined;

    beforeEach(() => {
        (globalThis as any).IS_REACT_ACT_ENVIRONMENT = true;
        vi.clearAllMocks();
        mocks.lastListProps = null;
        mocks.bulkRestore.mockResolvedValue(undefined);
        mocks.bulkDelete.mockResolvedValue(undefined);
        mocks.refreshSessions.mockResolvedValue(undefined);
        mocks.confirm.mockResolvedValue(true);
        mocks.machines = [
            { id: 'm1', active: true, metadata: { displayName: 'Jacky Mac', host: 'mac.local' } },
            { id: 'm2', active: false, metadata: { displayName: 'Mac Mini', host: 'mini.local' } },
        ];
        mocks.sessions = [
            { id: 'active-1', updatedAt: 500, metadata: { lifecycleState: 'running', path: '/Users/jacky/happy', machineId: 'm1' } },
            { id: 'arch-happy', updatedAt: 400, metadata: { lifecycleState: 'archived', path: '/Users/jacky/happy', homeDir: '/Users/jacky', machineId: 'm1' } },
            { id: 'arch-skills', updatedAt: 300, metadata: { lifecycleState: 'archived', path: '/Users/jacky/jacky-skills', homeDir: '/Users/jacky', machineId: 'm2' } },
            { id: 'arch-noproj', updatedAt: 200, metadata: { lifecycleState: 'archived', path: '', machineId: 'm1' } },
        ];
    });

    afterEach(() => {
        act(() => renderer?.unmount());
        renderer = undefined;
    });

    it('filters archived sessions by project and machine via compact dropdown selectors and resets empty filters', () => {
        act(() => { renderer = TestRenderer.create(<ArchivedSessionsSettingsView />); });
        expect(mocks.lastListProps.sessionsOverride.map((s: any) => s.id)).toEqual(['arch-happy', 'arch-skills', 'arch-noproj']);

        // Open project dropdown and select "happy"
        act(() => findHostByTestID(renderer!.root, 'archive-project-select').props.onPress());
        act(() => findHostByTestID(renderer!.root, 'archive-project-option-happy').props.onPress());
        expect(mocks.lastListProps.sessionsOverride.map((s: any) => s.id)).toEqual(['arch-happy']);

        // Combine with machine m2 -> 0 matches, shows reset button
        act(() => findHostByTestID(renderer!.root, 'archive-machine-select').props.onPress());
        act(() => findHostByTestID(renderer!.root, 'archive-machine-option-m2').props.onPress());
        expect(mocks.lastListProps.sessionsOverride).toHaveLength(0);
        expect(findHostByTestID(renderer!.root, 'archive-filtered-empty')).toBeDefined();

        // Reset restores all archived sessions
        act(() => findHostByTestID(renderer!.root, 'archive-reset-filters').props.onPress());
        expect(mocks.lastListProps.sessionsOverride.map((s: any) => s.id)).toEqual(['arch-happy', 'arch-skills', 'arch-noproj']);

        // Select "No project"
        act(() => findHostByTestID(renderer!.root, 'archive-project-select').props.onPress());
        act(() => findHostByTestID(renderer!.root, 'archive-project-option-none').props.onPress());
        expect(mocks.lastListProps.sessionsOverride.map((s: any) => s.id)).toEqual(['arch-noproj']);
    });

    it('supports batch selection, prunes hidden selections on filter change, and runs bulk restore & confirmed bulk delete', async () => {
        act(() => { renderer = TestRenderer.create(<ArchivedSessionsSettingsView />); });

        act(() => findHostByTestID(renderer!.root, 'archive-selection-toggle').props.onPress());
        expect(mocks.lastListProps.selectionMode).toBe(true);

        // Select all 3 archived sessions
        act(() => findHostByTestID(renderer!.root, 'archive-select-all').props.onPress());
        expect(mocks.lastListProps.selectedIds.size).toBe(3);

        // Filter to machine m1 -> selection must prune arch-skills (belongs to m2)
        act(() => findHostByTestID(renderer!.root, 'archive-machine-select').props.onPress());
        act(() => findHostByTestID(renderer!.root, 'archive-machine-option-m1').props.onPress());
        expect(Array.from(mocks.lastListProps.selectedIds)).toEqual(['arch-happy', 'arch-noproj']);

        // Bulk restore only restores currently visible selected sessions
        await act(async () => {
            await findHostByTestID(renderer!.root, 'archive-bulk-restore').props.onPress();
        });
        expect(mocks.bulkRestore).toHaveBeenCalledOnce();
        expect(mocks.bulkRestore.mock.calls[0][0].map((s: any) => s.id)).toEqual(['arch-happy', 'arch-noproj']);
        expect(mocks.refreshSessions).toHaveBeenCalledOnce();
        expect(mocks.lastListProps.selectionMode).toBe(false);

        // Enter selection mode again and bulk delete with confirmation
        act(() => findHostByTestID(renderer!.root, 'archive-selection-toggle').props.onPress());
        act(() => mocks.lastListProps.onToggleSelection('arch-happy'));
        mocks.confirm.mockResolvedValueOnce(false);
        await act(async () => {
            await findHostByTestID(renderer!.root, 'archive-bulk-delete').props.onPress();
        });
        expect(mocks.bulkDelete).not.toHaveBeenCalled();

        mocks.confirm.mockResolvedValueOnce(true);
        await act(async () => {
            await findHostByTestID(renderer!.root, 'archive-bulk-delete').props.onPress();
        });
        expect(mocks.bulkDelete).toHaveBeenCalledOnce();
        expect(mocks.bulkDelete.mock.calls[0][0].map((s: any) => s.id)).toEqual(['arch-happy']);
    });
});
