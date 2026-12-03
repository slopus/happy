import * as React from 'react';
import { act } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

// @ts-expect-error react-test-renderer has no declarations in this workspace.
import TestRenderer from 'react-test-renderer';
import { TranscriptGroupExpansionContext } from './transcriptReading';
const grouping = vi.hoisted(() => ({ nested: [] as any[], messageRenders: [] as string[] }));
const navigation = vi.hoisted(() => ({ push: vi.fn(), openFile: vi.fn() }));

vi.mock('react-native', () => ({
    ActivityIndicator: 'ActivityIndicator',
    Platform: { OS: 'web', select: (options: Record<string, unknown>) => options.web ?? options.default },
    Pressable: 'Pressable',
    Text: 'Text',
    View: 'View',
    useWindowDimensions: () => ({ height: 800 }),
}));
vi.mock('./WorkGroupViewport', () => import('./WorkGroupViewport.web'));
vi.mock('@expo/vector-icons', () => ({ Ionicons: 'Ionicons', Octicons: 'Octicons' }));
vi.mock('@/hooks/useGroupedMessages', () => ({
    formatWorkDuration: () => '1s',
    generateGroupSummary: () => 'Read file',
    groupToolCallsForDisplay: () => grouping.nested,
}));
vi.mock('@/hooks/useElapsedTime', () => ({ useElapsedTime: () => 1 }));
vi.mock('@/text', () => ({ t: (key: string) => key }));
vi.mock('expo-router', () => ({ useRouter: () => ({ push: navigation.push }) }));
vi.mock('@/hooks/useOpenSessionFile', () => ({ useOpenSessionFile: () => navigation.openFile }));
vi.mock('./MessageView', () => ({ MessageView: (props: any) => {
    grouping.messageRenders.push(props.message.id);
    return React.createElement('MessageView', props);
} }));
vi.mock('./layout', () => ({ layout: { maxWidth: 800 } }));
vi.mock('./tools/views/MCPToolView', () => ({ formatMCPTitle: (name: string) => name }));
vi.mock('./ConversationActivityStrip', () => ({
    ConversationActivityStrip: 'ConversationActivityStrip',
    ConversationActivitySuppressedContext: React.createContext(false),
}));

const { theme } = vi.hoisted(() => ({ theme: {
    colors: {
        divider: '#333',
        surfacePressed: '#292929',
        text: '#fff',
        textSecondary: '#aaa',
    },
} }));
vi.mock('react-native-unistyles', () => ({
    useUnistyles: () => ({ theme }),
    StyleSheet: { create: (factory: any) => factory(theme) },
}));

import { AgentWorkGroupView, ToolGroupView } from './ToolGroupView';

describe('AgentWorkGroupView', () => {
    beforeEach(() => {
        grouping.nested = [];
        grouping.messageRenders = [];
        navigation.push.mockClear();
        navigation.openFile.mockClear();
        (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
    });

    afterEach(() => {
        delete (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT;
    });

    it.each(['Edit', 'MultiEdit', 'Write'].flatMap(name => ['inputBlob', 'outputBlob', 'inline'].flatMap(field =>
        ['header', 'expanded-row'].map(entry => [name, field, entry]))))
    ('opens historical %s with %s from %s and retains inline file navigation', (name, field, entry) => {
        const blob = { version: 1, encoding: 'json', ref: 'sessions/s1/attachments/tool.enc', byteLength: 9000, sha256: 'a'.repeat(64) };
        const message = { kind: 'tool-call', id: 'tool-message', localId: null, createdAt: 1, children: [],
            tool: { name, input: { file_path: '/tmp/historical.ts' }, state: 'completed', ...(field === 'inline' ? {} : { [field]: blob }) } } as any;
        let renderer: any;
        act(() => { renderer = TestRenderer.create(<ToolGroupView group={{ type: 'tool-group', id: 'nested-edit', messages: [message],
            hasRunning: false, hasPendingPermission: false }} metadata={null} sessionId="session-1" nested
            hideSingleToolChildren={entry === 'header'} expanded={entry === 'expanded-row'} onToggle={() => {}} />); });
        const action = renderer.root.findAllByType('Pressable').find((node: any) => entry === 'header'
            ? node.props.testID === 'conversation-tool-group-toggle' : !node.props.testID);
        act(() => action.props.onPress());
        if (field === 'inline') {
            expect(navigation.openFile).toHaveBeenCalledExactlyOnceWith('/tmp/historical.ts');
            expect(navigation.push).not.toHaveBeenCalled();
        } else {
            expect(navigation.push).toHaveBeenCalledExactlyOnceWith('/session/session-1/message/tool-message');
            expect(navigation.openFile).not.toHaveBeenCalled();
        }
        act(() => renderer.unmount());
    });

    it('shows the summary category icon beside the disclosure chevron', () => {
        let renderer: any;
        act(() => {
            renderer = TestRenderer.create(
                <AgentWorkGroupView
                    group={{
                        type: 'agent-work-group',
                        id: 'work-1',
                        messages: [{
                            id: 'read-1',
                            kind: 'tool-call',
                            createdAt: 1,
                            tool: { name: 'Read', input: { file_path: '/tmp/a.ts' }, state: 'completed' },
                        }] as any,
                        hasRunning: false,
                        hasPendingPermission: false,
                        startedAt: 1_000,
                        completedAt: 2_000,
                    }}
                    metadata={null}
                    expanded={false}
                    onToggle={() => undefined}
                />,
            );
        });

        const toggle = renderer.root.findByProps({ testID: 'conversation-agent-work-toggle' });
        expect(toggle.findByProps({ testID: 'conversation-tool-summary-icon' }).findByType('Octicons').props.name).toBe('eye');
        expect(toggle.findByProps({ testID: 'conversation-collapse-chevron' }).props.name).toBe('chevron-forward');

        act(() => renderer.unmount());
    });

    it('never mounts closed nested tool output during history discovery', () => {
        const messages = ['one', 'two'].map(id => ({ id, kind: 'agent-text', text: id, createdAt: 1, localId: null }));
        const render = () => <AgentWorkGroupView group={{ type: 'agent-work-group', id: 'work',
            messages: [...messages] as any, hasRunning: false, hasPendingPermission: false,
            startedAt: 1, completedAt: 2 }} metadata={null} expanded onToggle={() => {}} />;
        let renderer: any;
        act(() => { renderer = TestRenderer.create(render()); });
        grouping.nested = [{ type: 'tool-group', id: 'historical-tools', messages,
            hasRunning: false, hasPendingPermission: false }];
        act(() => renderer.update(render()));
        expect(grouping.messageRenders).toEqual([]);
        act(() => renderer.root.findByProps({ testID: 'conversation-tool-group-toggle' }).props.onPress());
        expect(renderer.root.findAllByType('MessageView')).toHaveLength(2);
        act(() => renderer.unmount());
    });

    it('restores nested tool-group expansion from the durable reading context', () => {
        const messages = ['one', 'two'].map(id => ({ id, kind: 'agent-text', text: id, createdAt: 1, localId: null }));
        grouping.nested = [{ type: 'tool-group', id: 'replayed-group', messages, hasRunning: false, hasPendingPermission: false }];
        let renderer: any;
        act(() => { renderer = TestRenderer.create(<TranscriptGroupExpansionContext.Provider value={{ isExpanded: () => true, toggle: vi.fn() }}>
            <AgentWorkGroupView group={{ type: 'agent-work-group', id: 'work', messages: messages as any, hasRunning: false,
                hasPendingPermission: false, startedAt: 1, completedAt: 2 }} metadata={null} expanded onToggle={() => {}} />
        </TranscriptGroupExpansionContext.Provider>); });
        expect(renderer.root.findAllByType('MessageView')).toHaveLength(2);
        act(() => renderer.unmount());
    });

    it('bounds mounted rows when an expanded work group contains hundreds of tool groups', () => {
        grouping.nested = Array.from({ length: 300 }, (_, index) => ({ type: 'tool-group', id: `tools-${index}`,
            messages: [{ id: `message-${index}`, kind: 'tool-call', createdAt: index,
                tool: { name: 'Read', input: { file_path: `/tmp/${index}.ts` }, state: 'completed' } }],
            hasRunning: false, hasPendingPermission: false }));
        let renderer: any;
        act(() => { renderer = TestRenderer.create(<AgentWorkGroupView group={{ type: 'agent-work-group', id: 'large-work',
            messages: grouping.nested.flatMap(item => item.messages), hasRunning: false, hasPendingPermission: false,
            startedAt: 1, completedAt: 2 }} metadata={null} expanded onToggle={() => {}} />); });
        expect(renderer.root.findAllByType('Pressable').filter((node: any) => node.props.testID === 'conversation-tool-group-toggle').length).toBeLessThan(24);
        act(() => renderer.unmount());
    });
});

vi.mock('@/hooks/useDesktopFileWorkspaceAvailable', () => ({ useDesktopFileWorkspaceAvailable: () => false }));
