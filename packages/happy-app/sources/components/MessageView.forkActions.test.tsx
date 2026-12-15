import * as React from 'react';
import { act } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

// react-test-renderer does not publish TypeScript declarations in this workspace.
// @ts-expect-error The test only uses create and unmount.
import TestRenderer from 'react-test-renderer';

import { StewardOptionRecommendationContext } from './steward/StewardOptionContext';
import { MessageView } from './MessageView';
import { SideChatMessageContext } from './sideChat/SideChatMessageContext';
import { TranscriptReadOnlyContext, TranscriptRestrictedContentContext, TranscriptMessageOptionsContext } from './TranscriptReadOnlyContext';
import * as Clipboard from 'expo-clipboard';
import { Platform } from 'react-native';
import { Modal } from '@/modal';
import type { ReplyAgentRelay } from '@/utils/replyAgentRelay';

vi.mock('react-native', () => ({
    ActivityIndicator: 'ActivityIndicator',
    Platform: { OS: 'web', select: (options: Record<string, unknown>) => options.web ?? options.default },
    Pressable: 'Pressable',
    ScrollView: 'ScrollView',
    Text: 'Text',
    TextInput: 'TextInput',
    View: 'View',
}));
vi.mock('@expo/vector-icons', () => ({ Ionicons: 'Ionicons' }));
vi.mock('expo-clipboard', () => ({ setStringAsync: vi.fn() }));
vi.mock('./DesktopDialogFrame', () => ({ DesktopDialogFrame: 'DesktopDialogFrame' }));
vi.mock('./markdown/MarkdownView', () => ({ MarkdownView: 'MarkdownView' }));
vi.mock('./annotations/AnnotationReviewMessage', () => ({ AnnotationReviewMessage: 'AnnotationReviewMessage' }));
vi.mock('./tools/ToolView', () => ({ ToolView: 'ToolView' }));
vi.mock('./ConversationActivityStrip', () => ({ ConversationActivityStrip: 'ConversationActivityStrip' }));
vi.mock('./DesktopShortcutTooltip', () => ({ DesktopShortcutTooltip: 'DesktopShortcutTooltip' }));
vi.mock('./codingAgents/CodingAgentIcon', () => ({ CodingAgentIcon: 'CodingAgentIcon' }));
vi.mock('./layout', () => ({ layout: { maxWidth: 900 } }));
const syncMocks = vi.hoisted(() => ({
    sendMessage: vi.fn(), recordMessageOptionResponse: vi.fn(),
    getMessageWireId: vi.fn(), getMessageWireBlockKey: vi.fn(),
}));
vi.mock('@/sync/sync', () => ({ sync: syncMocks }));
vi.mock('@/modal', () => ({ Modal: { alert: vi.fn() } }));
vi.mock('@/text', () => ({
    t: (key: string, params?: { agent?: string }) => ({
        'common.copy': 'Copy',
        'common.copied': 'Copied',
        'common.loading': 'Loading',
        'session.forkFromHere': 'Fork from here',
        'session.replyRelayAction': `Ask ${params?.agent} to continue thinking`,
        'session.replyRelayUnavailable': `${params?.agent} is currently unavailable`,
    })[key] ?? key,
}));
vi.mock('react-native-unistyles', () => {
    const nestedTheme = new Proxy({}, {
        get: (_target, property) => property === 'toString' ? () => '#000000' : nestedTheme,
    });
    return {
        StyleSheet: {
            hairlineWidth: 1,
            create: (factory: (theme: object) => object) => factory({ colors: nestedTheme }),
        },
        useUnistyles: () => ({ theme: { colors: nestedTheme } }),
    };
});

const agentMessage = {
    kind: 'agent-text' as const,
    id: 'agent-1',
    localId: null,
    createdAt: 2,
    text: 'A response that can be forked.',
};

const forkTarget = {
    messageId: 'user-1',
    messageText: 'Original prompt',
    messageCreatedAt: 1,
    rewindPointId: 'item-1',
};

function flattenStyle(style: unknown): Record<string, unknown> {
    return Object.assign({}, ...(Array.isArray(style) ? style : [style]).filter(Boolean));
}

describe('MessageView fork action feedback', () => {
    it('renders saved structured annotations while copying the full readable message', () => {
        const review = { version: 1 as const, text: 'Also explain the daemon.', items: [
            { id: 'a', messageId: 'source', quote: 'A long passage with complete context.', comment: 'What does this mean?' },
        ] };
        const message = { kind: 'user-text' as const, id: 'annotation-send', localId: null, createdAt: 1,
            text: 'Full provider prompt', displayText: 'Full readable quote and comment', meta: { annotationReview: review } };
        let renderer: any;
        act(() => { renderer = TestRenderer.create(<MessageView message={message} metadata={null} showUserMessageActions />); });
        expect(renderer.root.findByType('AnnotationReviewMessage').props.review).toEqual(review);
        expect(renderer.root.findAllByType('MarkdownView')).toHaveLength(0);
        act(() => renderer.root.findByProps({ testID: 'message-user-copy-annotation-send' }).props.onPress());
        expect(Clipboard.setStringAsync).toHaveBeenCalledWith(message.displayText);
        act(() => renderer.unmount());
    });

    it('upgrades historical annotation templates and leaves ordinary quotes as Markdown', () => {
        const message = { kind: 'user-text' as const, id: 'legacy-annotation', localId: null, createdAt: 1,
            text: '请结合各条所选原文，逐条回答下面的批注。\n\n批注 1\n所选文本\n> 完整原文\n\n用户评论\n这是什么意思？\n\n补充说明\n请举例。' };
        let renderer: any;
        act(() => { renderer = TestRenderer.create(<MessageView message={message} metadata={null} />); });
        expect(renderer.root.findByType('AnnotationReviewMessage').props.review).toMatchObject({
            items: [{ quote: '完整原文', comment: '这是什么意思？' }], text: '请举例。',
        });
        act(() => renderer.update(<MessageView message={{ ...message, text: '> Ordinary quotation\n\nMy question' }} metadata={null} />));
        expect(renderer.root.findAllByType('AnnotationReviewMessage')).toHaveLength(0);
        expect(renderer.root.findByType('MarkdownView').props.markdown).toBe('> Ordinary quotation\n\nMy question');
        act(() => renderer.unmount());
    });

    it('places the user avatar after the message while keeping the Paws avatar before its reply', () => {
        const avatar = { id: 'jacky', imageUrl: null };
        const userMessage = { kind: 'user-text' as const, id: 'user-avatar', localId: null, createdAt: 1, text: 'Hello' };
        let renderer: any;
        act(() => { renderer = TestRenderer.create(<MessageView message={userMessage} metadata={null} turnAvatar={avatar} />); });
        const userStyle = flattenStyle(renderer.root.findByProps({ testID: 'dreamskin-turn-avatar-user-avatar' }).props.style);
        expect(userStyle.right).toBe(-36);
        expect(userStyle.left).toBeUndefined();

        act(() => renderer.update(<MessageView message={agentMessage} metadata={null} turnAvatar={avatar} />));
        const agentStyle = flattenStyle(renderer.root.findByProps({ testID: 'dreamskin-turn-avatar-agent-1' }).props.style);
        expect(agentStyle.left).toBe(-36);
        expect(agentStyle.right).toBeUndefined();
        act(() => renderer.unmount());
    });

    it('keeps history source identity but disables options and user/agent mutation actions', () => {
        const onFork = vi.fn();
        const onEdit = vi.fn();
        for (const message of [agentMessage, { ...agentMessage, kind: 'user-text' as const }]) {
            let renderer: any;
            act(() => {
                renderer = TestRenderer.create(<TranscriptReadOnlyContext.Provider value={true}>
                    <MessageView message={message} metadata={null} sessionId="original-session"
                        showAgentMessageActions showUserMessageActions canEditUserMessage
                        agentForkTarget={forkTarget} onForkFromMessage={onFork} onEditUserMessage={onEdit} />
                </TranscriptReadOnlyContext.Provider>);
            });
            expect(renderer.root.findByType('MarkdownView').props.sessionId).toBe('original-session');
            expect(renderer.root.findByType('MarkdownView').props.onOptionPress).toBeUndefined();
            const copyId = message.kind === 'user-text' ? `message-user-copy-${message.id}` : `message-agent-copy-${message.id}`;
            act(() => renderer.root.findByProps({ testID: copyId }).props.onPress());
            expect(Clipboard.setStringAsync).toHaveBeenCalledWith(message.text);
            expect(renderer.root.findAllByProps({ testID: `message-user-edit-${message.id}` })).toHaveLength(0);
            expect(renderer.root.findAllByType('Pressable').filter((node: any) =>
                node.props.onLongPress || node.props.testID?.startsWith('message-agent-fork'))).toHaveLength(0);
            expect(renderer.root.findAllByType('TextInput')).toHaveLength(0);
            expect(onFork).not.toHaveBeenCalled();
            expect(onEdit).not.toHaveBeenCalled();
            act(() => renderer.unmount());
        }
    });

    it('preserves inert external Markdown without restricting ordinary history formatting', () => {
        for (const restricted of [false, true]) {
            let renderer: any;
            act(() => {
                renderer = TestRenderer.create(<TranscriptReadOnlyContext.Provider value={true}>
                    <TranscriptRestrictedContentContext.Provider value={restricted}>
                        <MessageView message={agentMessage} metadata={null} />
                    </TranscriptRestrictedContentContext.Provider>
                </TranscriptReadOnlyContext.Provider>);
            });
            expect(renderer.root.findByType('MarkdownView').props.readOnly).toBe(restricted);
            act(() => renderer.unmount());
        }
    });

    it('passes the next question as an excluded boundary when its fork button is clicked', () => {
        const onFork = vi.fn();
        let renderer: any;
        act(() => {
            renderer = TestRenderer.create(<MessageView message={agentMessage} metadata={null}
                showAgentMessageActions agentForkTarget={{ ...forkTarget, rewindPointId: 'next-item',
                    messageText: 'Next question', excludeSelectedPrompt: true }} onForkFromMessage={onFork} />);
        });
        act(() => renderer.root.findByProps({ testID: 'message-agent-fork-agent-1' }).props.onPress());
        expect(onFork).toHaveBeenCalledWith('user-1', 'next-item', 'Next question', false, 1, true);
        act(() => renderer.unmount());
    });
    let consoleErrorSpy: ReturnType<typeof vi.spyOn>;

    beforeEach(() => {
        (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
        consoleErrorSpy = vi.spyOn(console, 'error').mockImplementation(() => {});
    });

    afterEach(() => consoleErrorSpy.mockRestore());

    it('selects chat typography for user and agent Markdown', () => {
        let renderer: any;
        const userMessage = {
            kind: 'user-text' as const,
            id: 'user-1',
            localId: null,
            createdAt: 1,
            text: 'Use `pnpm test`.',
        };

        act(() => {
            renderer = TestRenderer.create(<MessageView message={userMessage} metadata={null} />);
        });
        expect(renderer.root.findByType('MarkdownView').props.typography).toBe('chatMono');

        act(() => renderer.update(<MessageView message={agentMessage} metadata={null} />));
        expect(renderer.root.findByType('MarkdownView').props.typography).toBe('chatMono');

        act(() => renderer.unmount());
    });

    it.each(['user-text', 'agent-text'] as const)('renders long %s prompts in full with options and copy actions', (kind) => {
        const text = [
            '风格提示词 / Style prompt:',
            ...Array.from({ length: 32 }, (_, index) => `第 ${index} 条：保持纸张纹理、克制构图与自然阴影。Preserve the complete instructions and all details.`),
            '<options><option>Continue</option></options>',
            'Final instruction must remain visible.',
        ].join('\n');
        const message = { ...agentMessage, kind, text };
        let renderer: any;
        act(() => {
            renderer = TestRenderer.create(<MessageView message={message} metadata={null} sessionId="s1"
                showUserMessageActions showAgentMessageActions />);
        });
        expect(renderer.root.findByType('MarkdownView').props).toMatchObject({ markdown: text, typography: 'chatMono', sessionId: 's1' });
        expect(renderer.root.findByType('MarkdownView').props.variant).toBeUndefined();
        expect(renderer.root.findByType('MarkdownView').props.onOptionPress).toBeTypeOf('function');
        const copyId = kind === 'user-text' ? 'message-user-copy-agent-1' : 'message-agent-copy-agent-1';
        act(() => renderer.root.findByProps({ testID: copyId }).props.onPress());
        expect(Clipboard.setStringAsync).toHaveBeenCalledWith(text);

        act(() => renderer.update(<TranscriptReadOnlyContext.Provider value={true}>
            <MessageView message={message} metadata={null} sessionId="s1" />
        </TranscriptReadOnlyContext.Provider>));
        expect(renderer.root.findByType('MarkdownView').props.markdown).toBe(text);
        expect(renderer.root.findByType('MarkdownView').props.onOptionPress).toBeUndefined();
        act(() => renderer.unmount());
    });

    it('uses the inline Skills activity for standalone Ego calls without hiding pending permission', () => {
        const message: any = { kind: 'tool-call', id: 'ego', localId: null, createdAt: 1, children: [],
            tool: { name: 'Skill', input: { skill: 'ego-browser' }, state: 'completed', createdAt: 1, startedAt: 1, completedAt: 1, description: null } };
        let renderer: any;
        act(() => { renderer = TestRenderer.create(<MessageView message={message} metadata={null} sessionId="s1" />); });
        expect(renderer.root.findByType('ConversationActivityStrip').props.messages).toEqual([message]);
        expect(renderer.root.findAllByType('ToolView')).toHaveLength(0);
        act(() => renderer.update(<MessageView message={{ ...message, tool: { ...message.tool, permission: { status: 'pending' } } }} metadata={null} sessionId="s1" />));
        expect(renderer.root.findAllByType('ToolView')).toHaveLength(1);
        act(() => renderer.unmount());
    });

    it('keeps the action strip inside the message hover boundary', () => {
        let renderer: any;
        act(() => {
            renderer = TestRenderer.create(
                <MessageView
                    message={agentMessage}
                    metadata={null}
                    showAgentMessageActions
                    agentForkTarget={forkTarget}
                    onForkFromMessage={() => {}}
                />,
            );
        });

        const message = renderer.root.findByProps({ testID: 'message-agent-agent-1' });
        const actions = renderer.root.findByProps({ testID: 'message-agent-actions-agent-1' });
        const messageStyle = flattenStyle(message.props.style);
        const actionsStyle = flattenStyle(actions.props.style);

        expect(messageStyle.paddingBottom).toBeGreaterThanOrEqual(28);
        expect(actionsStyle.bottom).toBe(0);

        act(() => renderer.unmount());
    });

    it('replaces the fork icon with a disabled busy indicator while the request is pending', () => {
        let renderer: any;
        act(() => {
            renderer = TestRenderer.create(
                <MessageView
                    message={agentMessage}
                    metadata={null}
                    showAgentMessageActions
                    agentForkTarget={forkTarget}
                    onForkFromMessage={() => {}}
                    forkingFromMessageId="user-1"
                />,
            );
        });

        const forkButton = renderer.root.findByProps({ testID: 'message-agent-fork-agent-1' });
        expect(forkButton.props.disabled).toBe(true);
        expect(forkButton.props.accessibilityLabel).toBe('Loading');
        expect(forkButton.props.accessibilityState).toEqual({ busy: true, disabled: true });
        expect(forkButton.findAllByType('ActivityIndicator')).toHaveLength(1);
        expect(forkButton.findAllByType('Ionicons')).toHaveLength(0);

        act(() => renderer.unmount());
    });

    it('does not show the pending indicator on another message action', () => {
        let renderer: any;
        act(() => {
            renderer = TestRenderer.create(
                <MessageView
                    message={agentMessage}
                    metadata={null}
                    showAgentMessageActions
                    agentForkTarget={forkTarget}
                    onForkFromMessage={() => {}}
                    forkingFromMessageId="another-user-message"
                />,
            );
        });

        const forkButton = renderer.root.findByProps({ testID: 'message-agent-fork-agent-1' });
        expect(forkButton.props.disabled).toBe(false);
        expect(forkButton.props.accessibilityLabel).toBe('Fork from here');
        expect(forkButton.findAllByType('ActivityIndicator')).toHaveLength(0);
        expect(forkButton.findAllByType('Ionicons')).toHaveLength(1);

        act(() => renderer.unmount());
    });

    it('routes a typed interactive preview event through the normal tool message path', () => {
        const tool = {
            name: 'interactive-preview', state: 'completed', createdAt: 1, startedAt: 1, completedAt: 1,
            input: { version: 1, id: '11111111-1111-4111-8111-111111111111', title: 'Toolbar', state: 'ready', url: 'https://draft.example' },
            description: null,
        } as any;
        let renderer: any;
        act(() => {
            renderer = TestRenderer.create(<MessageView
                message={{ kind: 'tool-call', id: 'preview-message', localId: null, createdAt: 1, tool, children: [] }}
                metadata={null}
            />);
        });

        expect(renderer.root.findByType('ToolView').props).toMatchObject({
            tool: expect.objectContaining({ name: 'interactive-preview', input: expect.objectContaining({ state: 'ready' }) }),
            messageId: 'preview-message',
        });
        act(() => renderer.unmount());
    });
});



describe('MessageView reply agent relay actions', () => {
    let renderer: any;
    let consoleErrorSpy: ReturnType<typeof vi.spyOn>;
    const relay = (overrides: Partial<ReplyAgentRelay> = {}): ReplyAgentRelay => ({
        messageId: agentMessage.id,
        agents: [
            { key: 'antigravity', label: 'AGY', available: true },
            { key: 'claude', label: 'Claude Code', available: false },
        ],
        busyAgent: null,
        onRelay: vi.fn().mockResolvedValue(true),
        ...overrides,
    });
    const button = (agent: string) => renderer.root.findByProps({ testID: `message-agent-relay-${agent}-${agentMessage.id}` });
    const mount = (config: ReplyAgentRelay, props: Partial<React.ComponentProps<typeof MessageView>> = {},
        context: { readOnly?: boolean; restricted?: boolean } = {}) => {
        act(() => {
            renderer = TestRenderer.create(<TranscriptReadOnlyContext.Provider value={Boolean(context.readOnly)}>
                <TranscriptRestrictedContentContext.Provider value={Boolean(context.restricted)}>
                    <MessageView message={agentMessage} metadata={null} sessionId="session"
                        showAgentMessageActions replyAgentRelay={config} {...props} />
                </TranscriptRestrictedContentContext.Provider>
            </TranscriptReadOnlyContext.Provider>);
        });
    };
    beforeEach(() => {
        (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
        Platform.OS = 'web';
        consoleErrorSpy = vi.spyOn(console, 'error').mockImplementation(() => {});
        vi.mocked(Clipboard.setStringAsync).mockClear();
    });
    afterEach(() => {
        if (renderer) act(() => renderer.unmount());
        renderer = undefined;
        Platform.OS = 'web';
        consoleErrorSpy.mockRestore();
    });

    it.each(['android', 'ios'] as const)('shows copy and relay controls without hover on %s', async platform => {
        Platform.OS = platform;
        const config = relay();
        mount(config);
        const actions = renderer.root.findByProps({ testID: 'message-agent-actions-agent-1' });
        expect(actions.props.pointerEvents).toBe('auto');
        expect(flattenStyle(actions.props.style).opacity).toBe(1);
        expect(button('antigravity').props).toMatchObject({
            accessibilityRole: 'button', accessibilityLabel: 'Ask AGY to continue thinking', disabled: false,
        });
        const tooltip = button('antigravity').parent.findByType('DesktopShortcutTooltip');
        expect(tooltip.props.visible).toBe(false);
        await act(async () => renderer.root.findByProps({ testID: 'message-agent-copy-agent-1' }).props.onPress());
        expect(Clipboard.setStringAsync).toHaveBeenCalledExactlyOnceWith(agentMessage.text);
        await act(async () => button('antigravity').props.onPress());
        expect(config.onRelay).toHaveBeenCalledExactlyOnceWith('antigravity');
    });

    it('keeps the desktop relay reachable at rest and labels it on keyboard focus', () => {
        mount(relay());
        expect(renderer.root.findByProps({ testID: 'message-agent-actions-agent-1' }).props.pointerEvents).toBe('auto');
        expect(button('antigravity').parent.findByType('DesktopShortcutTooltip').props.visible).toBe(false);
        act(() => button('antigravity').props.onFocus());
        expect(button('antigravity').parent.findByType('DesktopShortcutTooltip').props).toMatchObject({
            visible: true, label: 'Ask AGY to continue thinking',
        });
        act(() => button('antigravity').props.onBlur());
        expect(button('antigravity').parent.findByType('DesktopShortcutTooltip').props.visible).toBe(false);
    });

    it.each(['read-only', 'restricted', 'inactive', 'different-message'] as const)('hides relay controls for %s content', reason => {
        mount(relay(reason === 'different-message' ? { messageId: 'historical-answer' } : {}),
            { optionsInactive: reason === 'inactive' },
            { readOnly: reason === 'read-only', restricted: reason === 'restricted' });
        expect(renderer.root.findAllByType('CodingAgentIcon')).toHaveLength(0);
        expect(renderer.root.findAllByProps({ testID: 'message-agent-relay-antigravity-agent-1' })).toHaveLength(0);
    });

    it('retains an unavailable agent as a grey disabled control with an accessible reason', () => {
        const config = relay();
        mount(config);
        const unavailable = button('claude');
        expect(unavailable.props).toMatchObject({
            disabled: true,
            accessibilityLabel: 'Claude Code is currently unavailable',
            accessibilityState: { disabled: true, busy: false },
        });
        expect(flattenStyle(unavailable.props.style({ pressed: false })).opacity).toBeLessThan(1);
        expect(unavailable.findByType('CodingAgentIcon').props.agent).toBe('claude');
        expect(config.onRelay).not.toHaveBeenCalled();
    });

    it('locks every relay destination while showing the selected target as busy', () => {
        const config = relay({ busyAgent: 'antigravity' });
        mount(config);
        expect(button('antigravity').props).toMatchObject({ disabled: true, accessibilityState: { disabled: true, busy: true } });
        expect(button('antigravity').findAllByType('ActivityIndicator')).toHaveLength(1);
        expect(button('antigravity').findAllByType('CodingAgentIcon')).toHaveLength(0);
        expect(button('claude').props).toMatchObject({ disabled: true, accessibilityState: { disabled: true, busy: false } });
        expect(config.onRelay).not.toHaveBeenCalled();
    });
});


describe('native user message editing', () => {
    const message = { kind: 'user-text' as const, id: 'native-prompt', localId: 'local-prompt', createdAt: 1, text: 'Original prompt' };
    let renderer: any;
    beforeEach(() => {
        (globalThis as any).IS_REACT_ACT_ENVIRONMENT = true;
        Platform.OS = 'android';
    });
    afterEach(() => {
        if (renderer) act(() => renderer.unmount());
        renderer = undefined;
        Platform.OS = 'web';
        vi.clearAllMocks();
    });
    const render = (edit: (id: string, text: string) => Promise<void>, canEdit = true, readOnly = false) => act(() => {
        const element = <TranscriptReadOnlyContext.Provider value={readOnly}>
            <MessageView message={message} metadata={{ flavor: 'codex' } as any}
                showUserMessageActions canEditUserMessage={canEdit} onEditUserMessage={edit} />
        </TranscriptReadOnlyContext.Provider>;
        if (renderer) renderer.update(element); else renderer = TestRenderer.create(element);
    });
    const button = (action: string) => renderer.root.findByProps({ testID: `message-user-${action}-${message.id}` });
    const open = () => act(() => button('edit').props.onPress());

    it.each(['android', 'ios'] as const)('edits and resends the stopped prompt on %s', async platform => {
        Platform.OS = platform;
        const edit = vi.fn().mockResolvedValue(undefined);
        render(edit, false);
        expect(renderer.root.findAllByProps({ testID: 'message-user-edit-native-prompt' })).toHaveLength(0);
        render(edit); open();
        expect(button('edit-input').props.value).toBe('Original prompt');
        act(() => button('edit-input').props.onChangeText('  Revised prompt  '));
        await act(async () => button('edit-send').props.onPress());
        expect(edit).toHaveBeenCalledExactlyOnceWith('local-prompt', 'Revised prompt');
        expect(renderer.root.findAllByType('TextInput')).toHaveLength(0);
    });

    it('cancels without sending and restores the original text when reopened', () => {
        const edit = vi.fn(); render(edit); open();
        act(() => button('edit-input').props.onChangeText('Changed draft'));
        act(() => button('edit-cancel').props.onPress());
        expect(edit).not.toHaveBeenCalled();
        expect(renderer.root.findByType('MarkdownView').props.markdown).toBe(message.text);
        open(); expect(button('edit-input').props.value).toBe(message.text);
    });

    it('keeps the draft and reports a failed send so it can be retried', async () => {
        const edit = vi.fn().mockRejectedValueOnce(new Error('Offline')).mockResolvedValue(undefined);
        render(edit); open();
        act(() => button('edit-input').props.onChangeText('Keep this draft'));
        await act(async () => button('edit-send').props.onPress());
        expect(button('edit-input').props.value).toBe('Keep this draft');
        expect(button('edit-send').props.disabled).toBe(false);
        expect(Modal.alert).toHaveBeenCalled();
        await act(async () => button('edit-send').props.onPress());
        expect(edit).toHaveBeenLastCalledWith('local-prompt', 'Keep this draft');
        expect(renderer.root.findAllByType('TextInput')).toHaveLength(0);
    });

    it('blocks sending if the session resumes while the editor is open', async () => {
        const edit = vi.fn(); render(edit); open();
        render(edit, false);
        expect(button('edit-send').props.disabled).toBe(true);
        await act(async () => button('edit-send').props.onPress());
        expect(edit).not.toHaveBeenCalled();
        expect(button('edit-input').props.value).toBe(message.text);
    });

    it('submits only once when send is tapped twice before the first receipt', async () => {
        let finish!: () => void;
        const edit = vi.fn(() => new Promise<void>(resolve => { finish = resolve; }));
        render(edit); open();
        const send = button('edit-send').props.onPress;
        act(() => { send(); send(); });
        expect(edit).toHaveBeenCalledTimes(1);
        expect(button('edit-send').props.disabled).toBe(true);
        await act(async () => finish());
        expect(renderer.root.findAllByType('TextInput')).toHaveLength(0);
    });

    it('does not expose editing in a read-only transcript', () => {
        render(vi.fn(), true, true);
        expect(renderer.root.findAllByProps({ testID: 'message-user-edit-native-prompt' })).toHaveLength(0);
    });
});

describe('native async question rendering', () => {
    it('shows one structured card instead of repeating the question as Markdown', () => {
        const message = { ...agentMessage, asyncQuestion: { id: 'question-item', questions: [{ title: 'Screenshots?', options: ['Yes', 'No'] }] } };
        let renderer: any;
        act(() => { renderer = TestRenderer.create(<MessageView message={message} metadata={{ path: '/project', host: 'machine', capabilities: { codexAsyncQuestions: true } }} sessionId="session" />); });
        expect(renderer.root.findAllByType('MarkdownView')).toHaveLength(0);
        expect(renderer.root.findAllByProps({ testID: 'async-question-card' }).filter((node: any) => typeof node.type === 'string')).toHaveLength(1);
        act(() => renderer.unmount());
    });
});


describe('MessageView persistent option receipts', () => {
    beforeEach(() => {
        (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
        syncMocks.sendMessage.mockReset().mockResolvedValue(undefined);
        syncMocks.recordMessageOptionResponse.mockReset().mockResolvedValue(undefined);
        syncMocks.getMessageWireId.mockReset().mockReturnValue('wire-question');
        syncMocks.getMessageWireBlockKey.mockReset().mockReturnValue('text:2');
    });

    function mount(props: Record<string, unknown> = {}, context?: React.ContextType<typeof TranscriptMessageOptionsContext>) {
        let renderer: any;
        act(() => {
            const message = <MessageView message={agentMessage} metadata={null} sessionId="session" {...props} />;
            renderer = TestRenderer.create(context ? <TranscriptMessageOptionsContext.Provider value={context}>
                <React.Fragment>{message}</React.Fragment>
            </TranscriptMessageOptionsContext.Provider> : message);
        });
        return renderer;
    }

    it('uses sync wire/block identity and forwards metadata receipts to Markdown', () => {
        const responses = { 'saved-key': { status: 'answered' as const, answer: 'A', updatedAt: 3 } };
        const renderer = mount({ metadata: { path: '/project', host: 'machine', messageOptionResponses: responses } });
        const markdown = renderer.root.findByType('MarkdownView');
        expect(syncMocks.getMessageWireId).toHaveBeenCalledWith('session', 'agent-1');
        expect(syncMocks.getMessageWireBlockKey).toHaveBeenCalledWith('session', 'agent-1');
        expect(markdown.props.optionKey).toBe(JSON.stringify(['wire-question', 'text:2']));
        expect(markdown.props.optionResponses).toBe(responses);
        act(() => renderer.unmount());
    });

    it('does not persist the card while the message acknowledgement is outstanding', async () => {
        let accept!: () => void;
        syncMocks.sendMessage.mockImplementationOnce(() => new Promise<void>(resolve => { accept = resolve; }));
        const renderer = mount();
        const pending = renderer.root.findByType('MarkdownView').props.onOptionPress({ title: 'A', responseKey: 'key:0' });
        await Promise.resolve();
        expect(syncMocks.recordMessageOptionResponse).not.toHaveBeenCalled();
        accept();
        await pending;
        expect(syncMocks.recordMessageOptionResponse).toHaveBeenCalledOnce();
        act(() => renderer.unmount());
    });

    it('finishes on server acknowledgement even while optional card metadata is delayed', async () => {
        let finish!: () => void;
        syncMocks.recordMessageOptionResponse.mockImplementationOnce(() => new Promise<void>(resolve => { finish = resolve; }));
        const renderer = mount();
        const received = vi.fn();
        const sending = renderer.root.findByType('MarkdownView').props.onOptionPress({ title: 'A', responseKey: 'key:0' }).then(received);
        try {
            await new Promise(resolve => setTimeout(resolve, 0));
            expect(syncMocks.recordMessageOptionResponse).toHaveBeenCalledOnce();
            expect(received).toHaveBeenCalledOnce();
        } finally {
            finish();
            await sending;
            act(() => renderer.unmount());
        }
    });

    it('does not show a send failure when recommendation feedback throws after acknowledgement', async () => {
        const feedback = vi.fn(() => { throw new Error('recommendation unavailable'); });
        let renderer: any;
        act(() => {
            renderer = TestRenderer.create(<StewardOptionRecommendationContext.Provider value={{
                stableTurnId: 'wire-question:text:2',
                recommendation: { optionIndex: 0, optionText: 'A', basis: 'test' },
                onOptionAnswered: feedback,
            }}>
                <MessageView message={agentMessage} metadata={null} sessionId="session" />
            </StewardOptionRecommendationContext.Provider>);
        });
        await expect(renderer.root.findByType('MarkdownView').props.onOptionPress({ title: 'A', responseKey: 'key:0' })).resolves.toBeUndefined();
        expect(feedback).toHaveBeenCalledOnce();
        expect(syncMocks.recordMessageOptionResponse).toHaveBeenCalledOnce();
        act(() => renderer.unmount());
    });

    it('resolves after an accepted send even when saving its receipt fails', async () => {
        syncMocks.recordMessageOptionResponse.mockRejectedValueOnce(new Error('receipt unavailable'));
        const renderer = mount();
        const choose = renderer.root.findByType('MarkdownView').props.onOptionPress;
        await expect(choose({ title: 'A', responseKey: 'stable-key:0' })).resolves.toBeUndefined();
        expect(syncMocks.sendMessage).toHaveBeenCalledExactlyOnceWith('session', 'A', { source: 'option', optionResponseKey: 'stable-key:0' });
        expect(syncMocks.recordMessageOptionResponse).toHaveBeenCalledExactlyOnceWith('session', 'stable-key:0', {
            status: 'answered', answer: 'A', updatedAt: expect.any(Number),
        });
        expect(syncMocks.sendMessage.mock.invocationCallOrder[0]).toBeLessThan(syncMocks.recordMessageOptionResponse.mock.invocationCallOrder[0]);
        act(() => renderer.unmount());
    });

    it('rejects a failed send without recording a completed answer', async () => {
        syncMocks.sendMessage.mockRejectedValueOnce(new Error('outbox unavailable'));
        const renderer = mount();
        await expect(renderer.root.findByType('MarkdownView').props.onOptionPress({ title: 'A', responseKey: 'key:0' }))
            .rejects.toThrow('outbox unavailable');
        expect(syncMocks.recordMessageOptionResponse).not.toHaveBeenCalled();
        act(() => renderer.unmount());
    });

    it('rejects a failed dismiss receipt so the card can remain available', async () => {
        syncMocks.recordMessageOptionResponse.mockRejectedValueOnce(new Error('receipt unavailable'));
        const renderer = mount();
        await expect(renderer.root.findByType('MarkdownView').props.onOptionDismiss('stable-key:0'))
            .rejects.toThrow('receipt unavailable');
        expect(syncMocks.recordMessageOptionResponse).toHaveBeenCalledExactlyOnceWith('session', 'stable-key:0', {
            status: 'dismissed', updatedAt: expect.any(Number),
        });
        expect(syncMocks.sendMessage).not.toHaveBeenCalled();
        act(() => renderer.unmount());
    });

    it('records a successful dismissal without sending a new chat message', async () => {
        const renderer = mount();
        await expect(renderer.root.findByType('MarkdownView').props.onOptionDismiss('stable-key:0')).resolves.toBeUndefined();
        expect(syncMocks.recordMessageOptionResponse).toHaveBeenCalledExactlyOnceWith('session', 'stable-key:0', {
            status: 'dismissed', updatedAt: expect.any(Number),
        });
        expect(syncMocks.sendMessage).not.toHaveBeenCalled();
        act(() => renderer.unmount());
    });

    it.each(['answered', 'dismissed'] as const)('passes a %s context receipt into nested message rows and blocks another send', async status => {
        const response = { status, updatedAt: 3, ...(status === 'answered' ? { answer: 'A' } : {}) };
        const renderer = mount({}, { responses: new Map([['agent-1', response]]), inactive: false });
        const markdown = renderer.root.findByType('MarkdownView');
        expect(markdown.props.optionResponse).toBe(response);
        await markdown.props.onOptionPress({ title: 'A', responseKey: 'stable-key:0' });
        expect(syncMocks.sendMessage).not.toHaveBeenCalled();
        expect(syncMocks.recordMessageOptionResponse).not.toHaveBeenCalled();
        act(() => renderer.unmount());
    });

    it('passes inactive context into nested rows and blocks both mutation paths', async () => {
        const renderer = mount({}, { responses: new Map(), inactive: true });
        const markdown = renderer.root.findByType('MarkdownView');
        expect(markdown.props.optionsInactive).toBe(true);
        await markdown.props.onOptionPress({ title: 'A', responseKey: 'stable-key:0' });
        await expect(markdown.props.onOptionDismiss('stable-key:0')).rejects.toThrow('Read-only transcript');
        expect(syncMocks.sendMessage).not.toHaveBeenCalled();
        expect(syncMocks.recordMessageOptionResponse).not.toHaveBeenCalled();
        act(() => renderer.unmount());
    });
});


describe('MessageView structured handoff compatibility', () => {
    const text = '<analysis>\nStill needs verification.\n</analysis>\n<summary>\n## Changes\nCandidate built.\n</summary>';
    it.each(['web', 'android'])('opens a handoff dialog on %s while keeping original copy text', async platform => {
        const { Platform } = await import('react-native');
        const original = Platform.OS;
        Object.assign(Platform, { OS: platform });
        let renderer: any;
        try {
            act(() => { renderer = TestRenderer.create(<MessageView message={{ ...agentMessage, text }} metadata={null} showAgentMessageActions />); });
            const toggle = () => renderer.root.findByProps({ testID: 'structured-summary-toggle' });
            expect(toggle().props.accessibilityState.expanded).toBe(false);
            expect(toggle().props['aria-expanded']).toBe(false);
            expect(renderer.root.findAllByType('MarkdownView')).toHaveLength(0);
            expect(renderer.root.findAllByType('DesktopDialogFrame')).toHaveLength(0);
            act(() => toggle().props.onPress());
            expect(toggle().props.accessibilityState.expanded).toBe(true);
            expect(toggle().props['aria-expanded']).toBe(true);
            expect(renderer.root.findAllByType('MarkdownView').map((n: any) => n.props.markdown))
                .toEqual(['Still needs verification.', '## Changes\nCandidate built.']);
            const header = renderer.root.findByType('DesktopDialogFrame').props.headerActions;
            act(() => header.props.onPress());
            expect(Clipboard.setStringAsync).toHaveBeenCalledWith(text);
            const dialog = renderer.root.findByType('DesktopDialogFrame');
            expect(dialog.props.title).toBe('message.structuredSummaryTitle');
            act(() => dialog.props.onClose());
            expect(renderer.root.findAllByType('DesktopDialogFrame')).toHaveLength(0);
            expect(renderer.root.findAllByType('MarkdownView')).toHaveLength(0);
            act(() => toggle().props.onPress());
            expect(renderer.root.findAllByType('DesktopDialogFrame')).toHaveLength(1);
        } finally {
            if (renderer) act(() => renderer.unmount());
            Object.assign(Platform, { OS: original });
        }
    });
    it('keeps code examples and incomplete streamed messages in the ordinary renderer', () => {
        for (const markdown of ['```xml\n' + text + '\n```', text.slice(0, -10), 'Normal response']) {
            let renderer: any;
            act(() => { renderer = TestRenderer.create(<MessageView message={{ ...agentMessage, text: markdown }} metadata={null} />); });
            expect(renderer.root.findAllByProps({ testID: 'structured-summary-toggle' })).toHaveLength(0);
            expect(renderer.root.findByType('MarkdownView').props.markdown).toBe(markdown);
            act(() => renderer.unmount());
        }
    });
    it.each([false, true])('keeps summary dialogs read-only even when transcript restricted=%s', restricted => {
        let renderer: any;
        act(() => { renderer = TestRenderer.create(
            <TranscriptReadOnlyContext.Provider value={restricted}>
                <TranscriptRestrictedContentContext.Provider value={restricted}>
                    <MessageView message={{ ...agentMessage, text }} metadata={null} sessionId="original-session" />
                </TranscriptRestrictedContentContext.Provider>
            </TranscriptReadOnlyContext.Provider>,
        ); });
        act(() => renderer.root.findByProps({ testID: 'structured-summary-toggle' }).props.onPress());
        const blocks = renderer.root.findAllByType('MarkdownView');
        expect(blocks).toHaveLength(2);
        for (const block of blocks) {
            expect(block.props.readOnly).toBe(true);
            expect(block.props.optionsInactive).toBe(true);
            expect(block.props.onOptionPress).toBeUndefined();
            expect(block.props.onOptionDismiss).toBeUndefined();
            expect(block.props.sessionId).toBe('original-session');
        }
        act(() => renderer.unmount());
    });
    it('forks with the original tagged reply rather than the displayed sections', () => {
        const onFork = vi.fn();
        let renderer: any;
        act(() => { renderer = TestRenderer.create(<MessageView message={{ ...agentMessage, text }} metadata={null}
            showAgentMessageActions agentForkTarget={{ ...forkTarget, messageText: text }} onForkFromMessage={onFork} />); });
        act(() => renderer.root.findByProps({ testID: 'message-agent-fork-agent-1' }).props.onPress());
        expect(onFork.mock.calls[0][2]).toBe(text);
        act(() => renderer.unmount());
    });
    it('does not expose native thinking as a structured handoff', () => {
        let renderer: any;
        act(() => { renderer = TestRenderer.create(<MessageView message={{ ...agentMessage, text, isThinking: true }} metadata={null} />); });
        expect(renderer.root.findAllByProps({ testID: 'structured-summary-toggle' })).toHaveLength(0);
        expect(renderer.root.findAllByType('MarkdownView')).toHaveLength(0);
        act(() => renderer.unmount());
    });
});

describe('portable Agent message forks', () => {
    it.each(['gemini', 'antigravity'])('exposes the %s user long-press fork with its exact app message id', flavor => {
        (globalThis as any).IS_REACT_ACT_ENVIRONMENT = true;
        const fork = vi.fn();
        const message = { kind: 'user-text' as const, id: 'portable-question', localId: null, createdAt: 3, text: 'Continue here' };
        let renderer: any;
        act(() => { renderer = TestRenderer.create(<MessageView message={message} metadata={{ flavor } as any} onForkFromMessage={fork} />); });
        const surface = renderer.root.findAllByType('Pressable').find((node: any) => typeof node.props.onLongPress === 'function');
        expect(surface).toBeDefined();
        act(() => surface.props.onLongPress());
        expect(fork).toHaveBeenCalledWith('portable-question', 'portable-question', 'Continue here', undefined, 3);
        act(() => renderer.unmount());
    });

    it('renders single-reply bring-back action inside an embedded Side Chat on Web', () => {
        (globalThis as any).IS_REACT_ACT_ENVIRONMENT = true;
        const onBringSingleMessage = vi.fn();
        const message = { kind: 'agent-text' as const, id: 'side-reply-1', localId: null, createdAt: 10, text: 'Use 256KB chunks in fileIO.ts.' };
        let renderer: any;
        act(() => {
            renderer = TestRenderer.create(
                <SideChatMessageContext.Provider value={{
                    parentSessionId: 'parent-1',
                    sideSessionId: 'side-1',
                    sideChatTitle: 'Socket debug',
                    sideChatAgentLabel: 'Codex',
                    onBringSingleMessage,
                }}>
                    <MessageView message={message} metadata={null} sessionId="side-1" showAgentMessageActions />
                </SideChatMessageContext.Provider>,
            );
        });
        const bringBack = renderer.root.findByProps({ testID: 'message-agent-bring-back-side-reply-1' });
        act(() => bringBack.props.onPress());
        expect(onBringSingleMessage).toHaveBeenCalledWith(message);
        act(() => renderer.unmount());
    });
});
