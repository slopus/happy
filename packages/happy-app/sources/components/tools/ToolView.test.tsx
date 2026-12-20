vi.mock('@/sync/roleConfigurationHandoff', () => ({ recordRoleConfigurationSavedResult: vi.fn() }));
import * as React from 'react';
import { act } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
// @ts-expect-error react-test-renderer has no declarations in this workspace.
import TestRenderer from 'react-test-renderer';
import { ToolView } from './ToolView';
import { TranscriptReadOnlyContext } from '../TranscriptReadOnlyContext';

vi.mock('react-native', () => ({
    ActivityIndicator: 'ActivityIndicator',
    Platform: { OS: 'android', select: (values: Record<string, unknown>) => values.android ?? values.default },
    Text: 'Text', TouchableOpacity: 'TouchableOpacity', View: 'View',
}));
vi.mock('react-native-unistyles', () => {
    const theme: Record<string, any> = { colors: { surfaceHigh: '#111', surfaceHighest: '#222', text: '#fff', textSecondary: '#aaa', warning: '#f90' } };
    return {
        StyleSheet: { create: (factory: unknown) => typeof factory === 'function' ? (factory as (value: typeof theme) => object)(theme) : factory },
        useUnistyles: () => ({ theme }),
    };
});
vi.mock('@expo/vector-icons', () => ({ Ionicons: 'Ionicons', Octicons: 'Octicons' }));
const routerPush = vi.hoisted(() => vi.fn());
const openFile = vi.hoisted(() => vi.fn());
vi.mock('expo-router', () => ({ useRouter: () => ({ push: routerPush }) }));
vi.mock('@/hooks/useOpenSessionFile', () => ({ useOpenSessionFile: () => openFile }));
vi.mock('@/text', () => ({ t: (key: string) => key }));
vi.mock('@/hooks/useElapsedTime', () => ({ useElapsedTime: () => 1 }));
vi.mock('@/utils/toolDisplay', () => ({
    getTerminalToolCommand: () => null,
    isInlineAudioFileTool: (tool: { name?: string; input?: { kind?: string } }) => tool.name === 'file' && tool.input?.kind === 'audio',
    isInlineImageFileTool: () => false,
    isInlineVideoFileTool: () => false,
    isInlineHtmlRenderTool: (tool: { name?: string }) => tool.name === 'html-render',
    shouldRenderToolCardHeader: () => true,
}));
vi.mock('./views/_all', () => ({ getToolViewComponent: () => null }));
vi.mock('./views/MCPToolView', () => ({ formatMCPTitle: () => 'Demo App' }));
vi.mock('./knownTools', () => ({ knownTools: {} }));
vi.mock('@/components/tools/knownTools', () => ({ knownTools: {} }));
vi.mock('@/utils/toolErrorParser', () => ({ parseToolUseError: () => ({ isToolUseError: false }) }));
vi.mock('./PermissionFooter', () => ({ PermissionFooter: 'PermissionFooter' }));
vi.mock('./ToolError', () => ({ ToolError: 'ToolError' }));
vi.mock('../CodeView', () => ({ CodeView: 'CodeView' }));
vi.mock('./ToolSectionView', () => ({ ToolSectionView: 'ToolSectionView' }));
vi.mock('./McpAppHost', () => ({ McpAppHost: 'McpAppHost' }));
vi.mock('./views/AgentRoleResultView', () => ({ AgentRoleResultView: 'AgentRoleResultView' }));

const baseTool = {
    callId: 'secret-call-id',
    name: 'mcp__demo__show',
    state: 'running' as const,
    input: { city: 'Hangzhou' },
    createdAt: 1,
    startedAt: 1,
    completedAt: null,
    description: 'Show demo',
};

describe('ToolView MCP App presentation', () => {
    let consoleErrorSpy: ReturnType<typeof vi.spyOn>;
    beforeEach(() => {
        routerPush.mockClear();
        openFile.mockClear();
        (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
        consoleErrorSpy = vi.spyOn(console, 'error').mockImplementation(() => {});
    });
    afterEach(() => consoleErrorSpy.mockRestore());

    it.each(['Edit', 'MultiEdit', 'Write'].flatMap(name => ['inputBlob', 'outputBlob', 'inline'].map(field => [name, field])))
    ('opens the historical detail for %s with %s and retains inline file navigation', (name, field) => {
        const blob = { version: 1 as const, encoding: 'json' as const, ref: 'sessions/s1/attachments/tool.enc',
            byteLength: 9000, sha256: 'a'.repeat(64) };
        const tool = { ...baseTool, name, input: { file_path: '/tmp/historical.ts' },
            ...(field === 'inline' ? {} : { [field]: blob }) };
        let renderer: any;
        act(() => { renderer = TestRenderer.create(<ToolView metadata={null} tool={tool} sessionId="session-1" messageId="message-1" />); });
        const action = renderer.root.findAllByType('TouchableOpacity').find((node: any) => Boolean(node.props.onPress));
        act(() => action.props.onPress());
        if (field === 'inline') {
            expect(openFile).toHaveBeenCalledExactlyOnceWith('/tmp/historical.ts');
            expect(routerPush).not.toHaveBeenCalled();
        } else {
            expect(routerPush).toHaveBeenCalledExactlyOnceWith('/session/session-1/message/message-1');
            expect(openFile).not.toHaveBeenCalled();
        }
        act(() => renderer.unmount());
    });

    it('disables historical approvals and interactive MCP apps while retaining detail navigation', () => {
        const tool = { ...baseTool, permission: { id: 'approval-1', status: 'pending' as const },
            mcpApp: { version: 1 as const, server: 'demo', resourceUri: 'ui://demo/view.html' } };
        let renderer: any;
        act(() => { renderer = TestRenderer.create(<ToolView metadata={null} tool={tool} sessionId="old" messageId="message-1" />); });
        expect(renderer.root.findAllByType('PermissionFooter')).toHaveLength(1);
        expect(renderer.root.findAllByType('McpAppHost')).toHaveLength(1);
        act(() => { renderer.update(<TranscriptReadOnlyContext.Provider value={true}>
            <ToolView metadata={null} tool={tool} sessionId="old" messageId="message-1" />
        </TranscriptReadOnlyContext.Provider>); });
        expect(renderer.root.findAllByType('PermissionFooter')).toHaveLength(0);
        expect(renderer.root.findAllByType('McpAppHost')).toHaveLength(0);
        const detailLink = renderer.root.findAllByType('TouchableOpacity').find((node: any) => Boolean(node.props.onPress));
        act(() => detailLink.props.onPress());
        expect(routerPush).toHaveBeenCalledWith('/session/old/message/message-1');
        act(() => renderer.unmount());
    });

    it('retains the existing title/status header and mounts App content beneath it', () => {
        const tool = {
            ...baseTool,
            mcpApp: { version: 1 as const, server: 'secret-server', resourceUri: 'ui://secret/view.html' },
        };
        let renderer: any;
        act(() => {
            renderer = TestRenderer.create(<ToolView metadata={null} tool={tool} sessionId="session-1" />);
        });

        expect(renderer.root.findByProps({ testID: 'tool-card-header' })).toBeTruthy();
        expect(renderer.root.findByProps({ testID: 'mcp-app-content' })).toBeTruthy();
        const host = renderer.root.findByType('McpAppHost');
        expect(host.props).toMatchObject({ sessionId: 'session-1', toolCall: tool, presentation: tool.mcpApp });
        const ownedViews = renderer.root.findAllByType('View').filter((node: any) => node.props.testID);
        expect(ownedViews.map((node: any) => node.props.testID)).toEqual(['tool-card-header', 'mcp-app-content']);
        expect(ownedViews.some((node: any) => (
            'callId' in node.props || 'server' in node.props || 'resourceUri' in node.props
        ))).toBe(false);

        act(() => renderer.unmount());
    });

    it('keeps the old compact MCP fallback when no App presentation exists', () => {
        let renderer: any;
        act(() => {
            renderer = TestRenderer.create(<ToolView metadata={null} tool={baseTool} sessionId="session-1" />);
        });

        expect(renderer.root.findByProps({ testID: 'tool-card-header' })).toBeTruthy();
        expect(renderer.root.findAllByProps({ testID: 'mcp-app-content' })).toHaveLength(0);
        expect(renderer.root.findAllByType('McpAppHost')).toHaveLength(0);
        act(() => renderer.unmount());
    });

    it('removes the protocol-level tool header around inline audio output', () => {
        const tool = {
            ...baseTool,
            name: 'file',
            state: 'completed' as const,
            input: { kind: 'audio', name: 'voice.mp3', ref: 'voice-ref' },
        };
        let renderer: any;
        act(() => {
            renderer = TestRenderer.create(<ToolView metadata={null} tool={tool} sessionId="session-1" />);
        });

        expect(renderer.root.findAllByProps({ testID: 'tool-card-header' })).toHaveLength(0);
        act(() => renderer.unmount());
    });

    it('omits the generic tool card header for inline TodoWrite checklists and retains it on errors', () => {
        const checklistTool = {
            ...baseTool,
            name: 'TodoWrite',
            state: 'completed' as const,
            input: { todos: [{ content: 'Step 1', status: 'in_progress' }] },
            result: { oldTodos: [], newTodos: [{ content: 'Step 1', status: 'in_progress' }] },
        };
        let renderer: any;
        act(() => {
            renderer = TestRenderer.create(<ToolView metadata={null} tool={checklistTool} sessionId="session-1" />);
        });
        expect(renderer.root.findAllByProps({ testID: 'tool-card-header' })).toHaveLength(0);
        act(() => renderer.unmount());

        const erroredTool = { ...checklistTool, state: 'error' as const, input: {}, result: 'Validation failed' };
        act(() => {
            renderer = TestRenderer.create(<ToolView metadata={null} tool={erroredTool} sessionId="session-1" />);
        });
        expect(renderer.root.findAllByProps({ testID: 'tool-card-header' })).toHaveLength(1);
        expect(renderer.root.findAllByProps({ message: 'Validation failed' })).toHaveLength(1);
        act(() => renderer.unmount());

        const cancelledTool = { ...checklistTool, state: 'cancelled' as const, result: undefined };
        act(() => {
            renderer = TestRenderer.create(<ToolView metadata={null} tool={cancelledTool} sessionId="session-1" />);
        });
        expect(renderer.root.findAllByProps({ testID: 'tool-card-header' })).toHaveLength(1);
        act(() => renderer.unmount());
    });
});

vi.mock('@/hooks/useDesktopFileWorkspaceAvailable', () => ({ useDesktopFileWorkspaceAvailable: () => false }));
