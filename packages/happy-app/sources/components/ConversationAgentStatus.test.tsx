import * as React from 'react';
import { act } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
// @ts-expect-error react-test-renderer does not publish declarations.
import TestRenderer from 'react-test-renderer';
import { beginConversationSwitchActivity } from '@/sync/conversationSwitchActivity';
import { ConversationAgentStatus } from './ConversationAgentStatus';

const mocks = vi.hoisted(() => ({ sessions: {} as Record<string, any>, jobs: [] as any[], recover: vi.fn(), alert: vi.fn() }));
vi.mock('react-native', () => ({ View: 'View', Text: 'Text', Pressable: 'Pressable',
    Platform: { OS: 'web', select: (values: any) => values.web ?? values.default } }));
vi.mock('react-native-unistyles', () => ({ StyleSheet: { create: (factory: any) => factory({ colors: {
    textSecondary: 'secondary', textLink: 'link', surface: 'surface', surfacePressed: 'hover',
} }) } }));
vi.mock('@/sync/storage', () => ({ useSession: (id: string) => mocks.sessions[id] ?? null }));
vi.mock('@/sync/conversationSubmissionRuntime', () => ({
    getConversationSubmissions: () => mocks.jobs, subscribeConversationSubmissions: () => () => {},
}));
vi.mock('@/sync/conversationSwitch', () => ({ recoverConversationSwitch: (...args: any[]) => mocks.recover(...args) }));
vi.mock('@/modal', () => ({ Modal: { alert: (...args: any[]) => mocks.alert(...args) } }));
vi.mock('@/text', () => ({ t: (key: string, args?: { agent: string }) => ({
    'session.agentStarting': `正在启动 ${args?.agent}`,
    'session.agentStartConfirming': `正在确认 ${args?.agent} 启动状态`,
    'session.agentStartNeedsRecovery': `${args?.agent} 启动需要恢复`,
    'common.retry': '重试', 'common.error': '错误',
}[key] ?? key) }));
vi.mock('./codingAgents/CodingAgentIcon', () => ({ CodingAgentIcon: 'CodingAgentIcon' }));
vi.mock('./DesktopReadingWidth', () => ({ useDesktopReadingWidth: () => 800 }));

describe('ConversationAgentStatus', () => {
    let renderer: any;
    let finishes: Array<() => void>;
    beforeEach(() => {
        (globalThis as any).IS_REACT_ACT_ENVIRONMENT = true;
        mocks.sessions = { root: { id: 'root', metadata: { flavor: 'codex' } } };
        mocks.jobs = []; mocks.recover.mockReset().mockResolvedValue(true); mocks.alert.mockReset(); finishes = [];
    });
    afterEach(() => {
        act(() => { renderer?.unmount(); finishes.forEach(finish => finish()); });
        renderer = undefined; delete (globalThis as any).IS_REACT_ACT_ENVIRONMENT;
    });
    const render = (sessionId = 'root') => act(() => {
        const element = <ConversationAgentStatus sessionId={sessionId} />;
        if (renderer) renderer.update(element); else renderer = TestRenderer.create(element);
    });
    const start = (agent = 'antigravity', requestId?: string) => act(() => {
        finishes.push(beginConversationSwitchActivity('root', 'root', agent, requestId));
    });
    const pending = (targetSessionId?: string) => {
        mocks.sessions.root.metadata.conversationSwitch = { id: 'request', sourceSessionId: 'root', ...(targetSessionId ? { targetSessionId } : {}) };
    };
    const texts = () => renderer.root.findAllByType('Text').map((node: any) => node.props.children);
    const retries = () => renderer.root.findAllByType('Pressable');

    it('shows the selected target before a reservation exists without a banner or spinner', () => {
        render(); expect(renderer.toJSON()).toBeNull();
        start();
        expect(texts()).toContain('正在启动 Antigravity');
        expect(renderer.root.findByType('CodingAgentIcon').props.agent).toBe('antigravity');
        expect(retries()).toHaveLength(0);
        expect(renderer.root.findAllByProps({ testID: 'conversation-switch-pending' })).toHaveLength(0);
        expect(renderer.root.findAllByType('ActivityIndicator')).toHaveLength(0);
    });

    it('confirms the target on another client without assuming its startup failed', async () => {
        pending('candidate'); mocks.sessions.candidate = { id: 'candidate', metadata: { flavor: 'claude' } };
        render();
        expect(texts()).toContain('正在确认 Claude Code 启动状态');
        await act(async () => retries()[0].props.onPress());
        expect(mocks.recover).toHaveBeenCalledExactlyOnceWith('root');
    });

    it('offers one guarded retry for an unknown receipt while retaining operation ownership', async () => {
        pending(); mocks.jobs = [{ id: 'request', rootId: 'root', sourceId: 'root', status: 'unknown', args: { agent: 'antigravity' } }];
        start(); render();
        expect(texts()).toContain('正在确认 Antigravity 启动状态');
        let resolve!: () => void; mocks.recover.mockReturnValueOnce(new Promise<void>(done => { resolve = done; }));
        let retry!: Promise<void>;
        act(() => { retry = retries()[0].props.onPress(); retries()[0].props.onPress(); });
        expect(mocks.recover).toHaveBeenCalledOnce();
        expect(retries()[0].props.disabled).toBe(true);
        await act(async () => { resolve(); await retry; });
        expect(retries()[0].props.disabled).toBe(false);
    });

    it('does not mislabel a foreign pending request with an old local job or the source Agent', () => {
        pending(); mocks.jobs = [{ id: 'old-request', rootId: 'root', sourceId: 'root', status: 'unknown', args: { agent: 'antigravity' } }];
        render();
        expect(texts()).toContain('正在确认 Agent 启动状态');
        expect(renderer.root.findAllByType('CodingAgentIcon')).toHaveLength(0);
    });

    it.each([undefined, 'old-request'])('ignores activity retained for a different pending request (bound=%s)', requestId => {
        pending(); mocks.jobs = [{ id: 'old-request', rootId: 'root', sourceId: 'root', status: 'unknown', args: { agent: 'antigravity' } }];
        start('antigravity', requestId); render();
        expect(texts()).toContain('正在确认 Agent 启动状态');
        expect(retries()).toHaveLength(1);
        expect(renderer.root.findAllByType('CodingAgentIcon')).toHaveLength(0);
    });

    it('removes startup after completion and never leaks an old source activity into its new target', () => {
        start(); pending('candidate'); render();
        delete mocks.sessions.root.metadata.conversationSwitch;
        mocks.sessions.root.metadata.conversationActiveSessionId = 'candidate';
        mocks.sessions.candidate = { id: 'candidate', metadata: { flavor: 'antigravity', conversationRootSessionId: 'root' } };
        render('candidate'); expect(renderer.toJSON()).toBeNull();
        act(() => finishes.forEach(finish => finish()));
        render(); expect(renderer.toJSON()).toBeNull();
    });

    it('reports recovery failures without dismissing the status or sending a new prompt', async () => {
        pending(); mocks.jobs = [{ id: 'request', rootId: 'root', sourceId: 'root', status: 'failed', args: { agent: 'antigravity' } }];
        render(); mocks.recover.mockRejectedValueOnce(new Error('原回执待确认'));
        await act(async () => retries()[0].props.onPress());
        expect(mocks.alert).toHaveBeenCalledWith('错误', '原回执待确认');
        expect(texts()).toContain('Antigravity 启动需要恢复');
        expect(retries()[0].props.disabled).toBe(false);
    });
});
