vi.mock('@/hooks/useWebPopoverDismiss', () => ({ useWebPopoverDismiss: (options: any) => { dismissOptions = options; } }));
let dismissOptions: any;
vi.mock('./ComposerReferenceChips', () => ({ ComposerReferenceChips: 'ComposerReferenceChips' }));
vi.mock('./ComposerContextPicker', () => ({ ComposerContextPicker: 'ComposerContextPicker' }));
vi.mock('./DiscussionModeButton', () => ({ DiscussionModeButton: 'DiscussionModeButton' }));
vi.mock('./SessionComposerPermissionSelector', () => ({ SessionComposerPermissionSelector: 'SessionComposerPermissionSelector' }));
vi.mock('react-native-svg', () => ({ default: 'Svg', Path: 'Path', Rect: 'Rect', Circle: 'Circle' }));
vi.mock('@/voice/volcengineDictationClient', () => ({ volcengineDictationClient: { start: vi.fn() } }));
import * as React from 'react';
import { act } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

// @ts-expect-error react-test-renderer has no declarations in this workspace.
import TestRenderer from 'react-test-renderer';

const mocks = vi.hoisted(() => ({
    suggestions: [] as any[], hapticsLight: vi.fn(), liveText: '', write: vi.fn(), triggerFocus: vi.fn(), width: 390, hasGit: false, platformOS: 'ios', enterToSend: false, workspace: null as any,
}));

vi.mock('react-native', async () => {
    const ReactModule = await import('react');
    const Pressable = ReactModule.forwardRef<any, any>((props, ref) => {
        ReactModule.useImperativeHandle(ref, () => ({
            focus: mocks.triggerFocus,
            measureInWindow: (callback: (x: number, y: number, width: number, height: number) => void) => {
                callback(120, 700, 40, 32);
            },
        }));
        return ReactModule.createElement('Pressable', props, props.children);
    });
    return {
        ActivityIndicator: 'ActivityIndicator',
        Platform: {
            get OS() { return mocks.platformOS; },
            select: (values: Record<string, unknown>) => values.ios ?? values.default,
        },
        Pressable,
        Text: 'Text',
        View: 'View',
        useWindowDimensions: () => ({ width: mocks.width, height: 844 }),
    };
});
vi.mock('@expo/vector-icons', () => ({ Ionicons: 'Ionicons', Octicons: 'Octicons' }));
vi.mock('./AgentInputAttachmentStrip', () => ({ AgentInputAttachmentStrip: 'AgentInputAttachmentStrip' }));
vi.mock('./MultiTextInput', async () => {
    const ReactModule = await import('react');
    return {
        MULTI_TEXT_INPUT_FONT_SIZE: 16,
        MULTI_TEXT_INPUT_LINE_HEIGHT: 22,
        MultiTextInput: ReactModule.forwardRef<any, any>((props, ref) => {
            ReactModule.useImperativeHandle(ref, () => ({
                getText: () => mocks.liveText,
                setTextAndSelection: mocks.write,
                focus: vi.fn(),
            }));
            return ReactModule.createElement('MultiTextInput', props);
        }),
    };
});
vi.mock('@/constants/Typography', () => ({ Typography: { default: () => ({}) } }));
vi.mock('./haptics', () => ({ hapticsLight: mocks.hapticsLight, hapticsError: vi.fn() }));
vi.mock('./Shaker', async () => {
    const ReactModule = await import('react');
    return {
        Shaker: ReactModule.forwardRef<any, any>((props, ref) => {
            ReactModule.useImperativeHandle(ref, () => ({ shake: vi.fn() }));
            return ReactModule.createElement('Shaker', props, props.children);
        }),
    };
});
vi.mock('./StatusDot', () => ({ StatusDot: 'StatusDot' }));

vi.mock('./autocomplete/useActiveSuggestions', () => ({
    useActiveSuggestions: (query: string | null) => [query ? mocks.suggestions : [], -1, vi.fn(), vi.fn()],
}));
vi.mock('./AgentInputAutocomplete', () => ({ AgentInputAutocomplete: 'AgentInputAutocomplete' }));
vi.mock('./GitStatusBadge', () => ({ GitStatusBadge: 'GitStatusBadge', useHasMeaningfulGitStatus: () => mocks.hasGit }));
vi.mock('@/sync/storage', () => ({ useSetting: (key: string) => key === 'agentInputEnterToSend' ? mocks.enterToSend : false }));
vi.mock('./layout', () => ({ layout: { maxWidth: 800 } }));
vi.mock('@/modal', () => ({ Modal: { alert: vi.fn() } }));
vi.mock('@/text', () => ({ t: (key: string) => key }));
vi.mock('@/utils/desktopNavigationLayout', () => ({ supportsDesktopComposerModeSelector: () => false }));
vi.mock('./SessionComposerModeSelector', () => ({ SessionComposerModeSelector: 'SessionComposerModeSelector' }));
vi.mock('./LegacySessionComposerModeSelector', () => ({ SessionComposerModeSelector: 'SessionComposerModeSelector' }));
vi.mock('./SessionComposerPermissionSelector', () => ({ SessionComposerPermissionSelector: 'SessionComposerPermissionSelector' }));
vi.mock('./SessionComposerDirectorySelector', () => ({ SessionComposerDirectorySelector: 'SessionComposerDirectorySelector' }));
vi.mock('./composerPrimaryAction', () => ({ resolveComposerPrimaryAction: () => 'send' }));
vi.mock('@/hooks/useComposerAbortConfirmation', () => ({
    useComposerAbortConfirmation: () => ({ confirm: vi.fn(), handleEscape: vi.fn(), isArmed: false }),
}));
vi.mock('react-native-unistyles', () => {
    const theme = {
        dark: true,
        colors: {
            button: {
                composer: { background: '#fff', disabled: '#777', tint: '#000' },
                primary: { background: '#fff', disabled: '#777', tint: '#000' },
                secondary: { tint: '#fff' },
            },
            divider: '#444',
            input: { background: '#111' },
            radio: { active: '#f90' },
            shadow: { color: '#000', opacity: 0.2 },
            success: '#0f0',
            surfaceHigh: '#222',
            surfacePressed: '#333',
            text: '#fff',
            textDestructive: '#f00',
            textSecondary: '#aaa',
            warning: '#f90',
            warningCritical: '#f00',
        },
    };
    return {
        StyleSheet: {
            hairlineWidth: 1,
            create: (factory: any) => typeof factory === 'function' ? factory(theme, {}) : factory,
        },
        useUnistyles: () => ({ theme }),
    };
});

import { MessageComposer } from './MessageComposer';
import { ComposerAgentAction } from './ComposerAgentAction';
import { FileWorkspaceContext } from './fileWorkspace/context';

describe('MessageComposer unified context entry', () => {
    let renderer: any;
    beforeEach(() => { vi.clearAllMocks(); mocks.liveText = ''; mocks.width = 390; mocks.hasGit = false; mocks.platformOS = 'ios'; mocks.enterToSend = false; mocks.workspace = null; (globalThis as any).IS_REACT_ACT_ENVIRONMENT = true; });
    afterEach(() => { if (renderer) act(() => renderer.unmount()); });
    const mount = (props: any = {}) => act(() => { renderer = TestRenderer.create(<FileWorkspaceContext.Provider value={mocks.workspace}><MessageComposer mode="home" initialValue="" placeholder="Message" onSend={vi.fn()} {...props} /></FileWorkspaceContext.Provider>); });
    const input = () => renderer.root.findByType('MultiTextInput');
    const type = (text: string, cursor = text.length) => act(() => {
        mocks.liveText = text;
        input().props.onStateChange({ text, selection: { start: cursor, end: cursor } });
        input().props.onChangeText(text);
    });
    const menu = () => renderer.root.findByType('ComposerContextPicker');
    it('keeps a stable + focus owner before opening association management and leaves the draft intact', () => {
        mocks.platformOS = 'web';
        const send = vi.fn(), add = vi.fn();
        mount({ associationMenuSection: React.createElement('AssociationSection', { onAddGoal: add } as any), onSend: send });
        type('Keep this @unfinished');
        expect(menu().props.associationSection).toBeUndefined();
        act(() => renderer.root.findByProps({ testID: 'composer-context-trigger' }).props.onPress());
        // First click closes the existing mention picker; the next explicitly opens +.
        act(() => renderer.root.findByProps({ testID: 'composer-context-trigger' }).props.onPress());
        expect(menu().props.query).toBe('');
        expect(menu().props.canAssociateMotionProject).toBe(false);
        const section = menu().props.associationSection;
        act(() => { section.props.onBeforeAction(); section.props.onAddGoal(); });
        expect(mocks.triggerFocus).toHaveBeenCalledOnce();
        expect(add).toHaveBeenCalledOnce(); expect(send).not.toHaveBeenCalled();
        expect(mocks.liveText).toBe('Keep this @unfinished');
        expect(renderer.root.findAllByType('ComposerContextPicker')).toHaveLength(0);
    });
    it('opens film association from + without changing the draft, sending, or switching its session', () => {
        mocks.platformOS = 'web';
        const associate = vi.fn(), send = vi.fn(), change = vi.fn(), newSession = vi.fn();
        mocks.workspace = { sessionId: 's', root: '/work', requestMotionAssociation: associate };
        mount({ mode: 'session', sessionId: 's', onSend: send, onChangeText: change, onNewSession: newSession });
        type('Keep this unfinished sentence');
        change.mockClear(); mocks.write.mockClear();
        act(() => renderer.root.findByProps({ testID: 'composer-context-trigger' }).props.onPress());
        expect(menu().props.canAssociateMotionProject).toBe(true);
        act(() => menu().props.onSelect({ action: 'associate-motion-project', text: '' }));
        expect(associate).toHaveBeenCalledExactlyOnceWith();
        expect(mocks.liveText).toBe('Keep this unfinished sentence');
        expect(mocks.write).not.toHaveBeenCalled(); expect(change).not.toHaveBeenCalled();
        expect(send).not.toHaveBeenCalled(); expect(newSession).not.toHaveBeenCalled();
        expect(renderer.root.findAllByType('ComposerContextPicker')).toHaveLength(0);
    });
    it.each(['android', 'ios', 'home', 'other-session', 'read-only', 'mention'])('does not route a film-association action from an unsupported %s composer state', state => {
        mocks.platformOS = state === 'android' || state === 'ios' ? state : 'web';
        const associate = vi.fn();
        mocks.workspace = { sessionId: state === 'other-session' ? 'other' : 's', root: '/work', readOnly: state === 'read-only', requestMotionAssociation: associate };
        mount({ mode: state === 'home' ? 'home' : 'session', sessionId: 's' });
        if (state === 'mention') type('@film');
        else act(() => renderer.root.findByProps({ testID: 'composer-context-trigger' }).props.onPress());
        expect(menu().props.canAssociateMotionProject).toBe(false);
        act(() => menu().props.onSelect({ action: 'associate-motion-project', text: '' }));
        expect(associate).not.toHaveBeenCalled(); expect(mocks.write).not.toHaveBeenCalled();
    });
    it('keeps ordinary send and the explicit new-session action independently clickable', () => {
        mocks.platformOS = 'web';
        const send = vi.fn();
        const newSession = vi.fn();
        mount({ mode: 'session', sessionId: 's', newSessionAgent: 'claude', onSend: send, onNewSession: newSession });
        type('Continue the task');
        const sendButton = renderer.root.findByProps({ testID: 'message-composer-send-button' });
        expect(sendButton.props.accessibilityLabel).toBe('keyboardShortcuts.sendMessage');
        act(() => sendButton.props.onPress());
        expect(send).toHaveBeenCalledOnce();
        expect(newSession).not.toHaveBeenCalled();
        act(() => renderer.root.findByProps({ testID: 'message-composer-new-session-button' }).props.onPress());
        expect(newSession).toHaveBeenCalledOnce();
        expect(send).toHaveBeenCalledOnce();
    });
    it.each(['android', 'ios'])('keeps native pending-Agent send in the existing action without a new-session button or permission bar on %s', platform => {
        mocks.platformOS = platform;
        const send = vi.fn(), newSession = vi.fn();
        mount({ mode: 'session', sessionId: 's', newSessionAgent: 'claude', onSend: send, onNewSession: newSession,
            permissionSelector: { online: true, supported: true, supportsAutomatic: true, currentMode: 'default',
                level: 'workspace', onLevelChange: vi.fn() } });
        type('Synthetic explicit native handoff');
        expect(renderer.root.findAllByProps({ testID: 'message-composer-new-session-button' })).toHaveLength(0);
        expect(renderer.root.findAllByType('SessionComposerPermissionSelector')).toHaveLength(0);
        act(() => renderer.root.findByProps({ testID: 'message-composer-send-button' }).props.onPress());
        expect(send).toHaveBeenCalledOnce(); expect(newSession).not.toHaveBeenCalled();
    });
    it('uses Enter for ordinary send and never creates a session from Enter or Tab', () => {
        mocks.platformOS = 'web';
        mocks.enterToSend = true;
        const send = vi.fn();
        const newSession = vi.fn();
        mount({ mode: 'session', sessionId: 's', newSessionAgent: 'claude', onSend: send, onNewSession: newSession });
        type('Continue the task');
        act(() => { expect(input().props.onKeyPress({ key: 'Enter' })).toBe(true); });
        expect(send).toHaveBeenCalledOnce();
        act(() => { expect(input().props.onKeyPress({ key: 'Tab' })).toBe(false); });
        expect(newSession).not.toHaveBeenCalled();
    });
    it('keeps ordinary empty send disabled while the explicit new-session action stays available', () => {
        mocks.platformOS = 'web';
        const send = vi.fn();
        const newSession = vi.fn();
        mount({ mode: 'session', sessionId: 's', newSessionAgent: 'claude', onSend: send, onNewSession: newSession });
        const sendButton = renderer.root.findByProps({ testID: 'message-composer-send-button' });
        expect(sendButton.props.disabled).toBe(true);
        act(() => sendButton.props.onPress());
        expect(send).not.toHaveBeenCalled();
        const newButton = renderer.root.findByProps({ testID: 'message-composer-new-session-button' });
        expect(newButton.props.disabled).toBe(false);
        act(() => newButton.props.onPress());
        expect(newSession).toHaveBeenCalledOnce();
    });
    it('blocks both actions while a switch is being sent', () => {
        mocks.platformOS = 'web';
        const send = vi.fn();
        const newSession = vi.fn();
        mount({ mode: 'session', sessionId: 's', newSessionAgent: 'claude', onSend: send, onNewSession: newSession, isSending: true });
        type('Continue the task');
        const sendButton = renderer.root.findByProps({ testID: 'message-composer-send-button' });
        const newButton = renderer.root.findByProps({ testID: 'message-composer-new-session-button' });
        expect(sendButton.props.disabled).toBe(true);
        expect(newButton.props.disabled).toBe(true);
        act(() => { sendButton.props.onPress(); newButton.props.onPress(); });
        expect(send).not.toHaveBeenCalled();
        expect(newSession).not.toHaveBeenCalled();
    });
    it.each(['in-chat', 'new-session'])('only animates the requested action while keeping both locked (%s)', sendingAction => {
        mocks.platformOS = 'web';
        mount({ mode: 'session', sessionId: 's', newSessionAgent: 'antigravity', onNewSession: vi.fn(), isSending: true, sendingAction });
        const send = renderer.root.findByProps({ testID: 'message-composer-send-button' });
        const create = renderer.root.findByProps({ testID: 'message-composer-new-session-button' });
        expect(send.props.disabled).toBe(true); expect(create.props.disabled).toBe(true);
        expect(send.findAllByType('ActivityIndicator')).toHaveLength(sendingAction === 'in-chat' ? 1 : 0);
        const action = create.findByType(ComposerAgentAction);
        expect(action.props.busy).toBe(sendingAction === 'new-session');
    });
    it('dismisses slash suggestions on outside and Escape without changing draft, and reopens after typing', () => {
        mocks.suggestions = [{ key: 'compact', text: '/compact', component: () => null }];
        mount({ autocompletePrefixes: ['/'] });
        type('/co');
        expect(renderer.root.findAllByType('AgentInputAutocomplete')).toHaveLength(1);
        expect(dismissOptions.enabled).toBe(true);
        act(() => dismissOptions.onDismiss());
        expect(renderer.root.findAllByType('AgentInputAutocomplete')).toHaveLength(0);
        expect(mocks.liveText).toBe('/co');
        type('/com'); expect(renderer.root.findAllByType('AgentInputAutocomplete')).toHaveLength(1);
        type('/co'); expect(renderer.root.findAllByType('AgentInputAutocomplete')).toHaveLength(1);
        type('/com');
        act(() => { expect(input().props.onKeyPress({ key: 'Escape' })).toBe(true); });
        expect(renderer.root.findAllByType('AgentInputAutocomplete')).toHaveLength(0);
        expect(mocks.liveText).toBe('/com');
        mocks.suggestions = [];
    });
    it('reopens @ context after editing away from and back to a previously dismissed query', () => {
        mount(); type('@a');
        act(() => menu().props.onClose(false));
        expect(renderer.root.findAllByType('ComposerContextPicker')).toHaveLength(0);
        type('@ab'); expect(renderer.root.findAllByType('ComposerContextPicker')).toHaveLength(1);
        type('@a'); expect(renderer.root.findAllByType('ComposerContextPicker')).toHaveLength(1);
    });
    it.each(['home', 'session'])('places the discussion icon beside content selection inside the %s input panel on web', mode => {
        mocks.platformOS = 'web';
        mount({
            mode,
            discussionMode: { active: true, onToggle: vi.fn() },
            permissionSelector: {},
            ...(mode === 'home'
                ? { trailingControls: React.createElement('ModelPillStub', { testID: 'web-model-pill' }) }
                : { modeSelector: { online: true, model: null, modelOptions: [], effort: null, effortOptions: [], onModelChange: vi.fn(), onEffortChange: vi.fn() } }),
        });
        const panel = renderer.root.findByProps({ testID: 'composer-input-panel' });
        const button = renderer.root.findByType('DiscussionModeButton');
        expect(panel.findByType('DiscussionModeButton')).toBe(button);
        expect(button.parent.findByProps({ testID: 'composer-context-trigger' })).toBeTruthy();
        expect(renderer.root.findAllByType('SessionComposerPermissionSelector')).toHaveLength(0);
        const row = renderer.root.findByProps({ testID: 'composer-actions-row' });
        const rightGroup = row.children[1];
        if (mode === 'home') {
            expect(rightGroup.findByProps({ testID: 'web-model-pill' })).toBeTruthy();
        } else {
            expect(rightGroup.findByType('SessionComposerModeSelector')).toBeTruthy();
        }
    });
    it.each(['ios', 'android'] as const)('hides the discussion button and places the model selector beside + in home and session on %s', platform => {
        mocks.platformOS = platform;
        mount({
            mode: 'home',
            discussionMode: { active: false, onToggle: vi.fn() },
            trailingControls: React.createElement('ModelPillStub', { testID: 'native-model-pill' }),
        });
        expect(renderer.root.findAllByType('DiscussionModeButton')).toHaveLength(0);
        let row = renderer.root.findByProps({ testID: 'composer-actions-row' });
        expect(row.children[0].findByProps({ testID: 'composer-context-trigger' })).toBeTruthy();
        expect(row.children[0].findByProps({ testID: 'native-model-pill' })).toBeTruthy();
        expect(row.children[1].findAllByProps({ testID: 'native-model-pill' })).toHaveLength(0);

        act(() => renderer.unmount());
        mount({
            mode: 'session',
            discussionMode: { active: false, onToggle: vi.fn() },
            modeSelector: { online: true, model: null, modelOptions: [], effort: null, effortOptions: [], onModelChange: vi.fn(), onEffortChange: vi.fn() },
        });
        expect(renderer.root.findAllByType('DiscussionModeButton')).toHaveLength(0);
        row = renderer.root.findByProps({ testID: 'composer-actions-row' });
        expect(row.children[0].findByType('SessionComposerModeSelector')).toBeTruthy();
        expect(row.children[1].findAllByType('SessionComposerModeSelector')).toHaveLength(0);
    });
    it.each([390, 900])('omits the Git action from the composer at width %s', width => {
        mocks.width = width;
        mocks.hasGit = true;
        mount({ mode: 'session', sessionId: 'session', discussionMode: { active: false, onToggle: vi.fn() } });
        expect(renderer.root.findAllByProps({ testID: 'composer-git-trigger' })).toHaveLength(0);
        expect(renderer.root.findAllByType('GitStatusBadge')).toHaveLength(0);
    });
    it.each(['home', 'session'])('opens @ without files or autocomplete props in %s', mode => {
        mount({ mode }); type('@'); expect(menu().props.query).toBe('');
    });
    it('opens + without changing the draft or directly picking a file', () => {
        const pick = vi.fn(); mount({ onPickImages: pick });
        act(() => renderer.root.findByProps({ testID: 'composer-context-trigger' }).props.onPress());
        expect(menu()).toBeTruthy(); expect(pick).not.toHaveBeenCalled(); expect(mocks.write).not.toHaveBeenCalled();
    });
    it('opens role settings without modifying or sending the existing draft', () => {
        const manage = vi.fn(), send = vi.fn();
        mount({ onManageDelegationRoles: manage, onSend: send }); type('Keep this @writer after', 17);
        act(() => menu().props.onSelect({ action: 'manage-roles', text: '' }));
        expect(manage).toHaveBeenCalledOnce();
        expect(mocks.write).not.toHaveBeenCalled();
        expect(send).not.toHaveBeenCalled();
        expect(renderer.root.findAllByType('ComposerContextPicker')).toHaveLength(0);
    });
    it('inserts an explicit role request at the cursor and waits for user send', () => {
        const send = vi.fn(); mount({ onSend: send }); type('Before @writer after', 14);
        act(() => menu().props.onSelect({ category: 'agents', text: 'Call writer-role-1' }));
        expect(mocks.write.mock.calls.at(-1)![0]).toBe('Before Call writer-role-1 after');
        expect(send).not.toHaveBeenCalled();
    });
    it('Escape closes and suppresses the same @ token, typing reopens', () => {
        mount(); type('@');
        act(() => { expect(input().props.onKeyPress({ key: 'Escape' })).toBe(true); });
        expect(renderer.root.findAllByType('ComposerContextPicker')).toHaveLength(0);
        type('@s'); expect(menu().props.query).toBe('s');
    });
    it('replaces only the active @ query and preserves following text', () => {
        mount(); type('Before @sess after', 12);
        act(() => menu().props.onSelect({ text: '@Review [session:other]' }));
        expect(mocks.write.mock.calls[0][0]).toBe('Before @Review [session:other] after');
    });
    it('upload selection removes only its @ query and preserves surrounding draft', () => {
        mount(); type('Before @up after', 10);
        act(() => menu().props.onSelect({ text: '', action: 'upload' }));
        expect(mocks.write.mock.calls[0][0]).toBe('Before  after');
    });
    it('does not intercept an email address', () => {
        mount(); type('hello@example.com'); expect(renderer.root.findAllByType('ComposerContextPicker')).toHaveLength(0);
    });
    it('renders restored context as a removable chip and keeps the textarea free of metadata', () => {
        const raw = 'Question\n<paws-context>{"version":1,"references":[{"kind":"session","id":"source","title":"Earlier discussion"}]}</paws-context>';
        const change = vi.fn();
        mount({ initialValue: raw, onChangeText: change });
        expect(input().props.defaultValue).toBe('Question');
        const chips = renderer.root.findByType('ComposerReferenceChips');
        expect(chips.props.references[0]).toMatchObject({ kind: 'session', id: 'source' });
        mocks.liveText = 'Question';
        act(() => chips.props.onRemove(chips.props.references[0]));
        expect(change).toHaveBeenLastCalledWith('Question');
    });
    it('selects a conversation chip instead of inserting its raw ID into visible text', () => {
        const change = vi.fn(); mount({ onChangeText: change });type('@design');
        act(() => menu().props.onSelect({ text: '', reference: { kind: 'session', id: 'source', title: 'Design discussion' } }));
        expect(mocks.write.mock.calls.at(-1)![0]).toBe('');
        expect(renderer.root.findByType('ComposerReferenceChips').props.references[0].title).toBe('Design discussion');
        act(() => input().props.onChangeText('Use that'));
        expect(change.mock.calls.at(-1)![0]).toContain('<paws-context>');
        expect(change.mock.calls.at(-1)![0]).toContain('source');
    });

    it('keeps the native popup after and outside the clipped input panel on an initial @ draft', () => {
        mount({ initialValue: '@', mode: 'session' });
        const panel = renderer.root.findByProps({ testID: 'composer-input-panel' });
        let ancestor = menu().parent;
        while (ancestor) { expect(ancestor.props.testID).not.toBe('composer-input-panel'); ancestor = ancestor.parent; }
        expect(panel.parent.props.style.overflow).toBe('visible');
        expect(panel.parent.children[0]).toBe(panel);
    });

    it('preserves literal <paws-context> text verbatim when disableContextPicker is set (V2R1-P2-3)', () => {
        const emptyRefBlock = 'Notes\n<paws-context>{"version":1,"references":[]}</paws-context>';
        const nonemptyRefBlock = 'Quoted\n<paws-context>{"version":1,"references":[{"kind":"session","id":"secret","title":"Private"}]}</paws-context>';
        const ref = React.createRef<any>();
        const change = vi.fn();
        act(() => {
            renderer = TestRenderer.create(
                <MessageComposer
                    ref={ref}
                    mode="session"
                    initialValue={emptyRefBlock}
                    placeholder="Message"
                    onSend={vi.fn()}
                    onChangeText={change}
                    disableContextPicker
                />,
            );
        });
        expect(input().props.defaultValue).toBe(emptyRefBlock);
        expect(renderer.root.findAllByType('ComposerReferenceChips')).toHaveLength(0);
        mocks.liveText = emptyRefBlock;
        expect(ref.current.getText()).toBe(emptyRefBlock);
        expect(ref.current.getSubmissionState()).toMatchObject({
            rawText: emptyRefBlock,
            references: [],
            literalDraft: true,
        });

        act(() => ref.current.setTextAndSelection(nonemptyRefBlock, { start: 0, end: 0 }));
        expect(mocks.write).toHaveBeenLastCalledWith(nonemptyRefBlock, { start: 0, end: 0 });
        expect(renderer.root.findAllByType('ComposerReferenceChips')).toHaveLength(0);
    });

    it('preserves literal provenance via setLiteralTextAndSelection without converting <paws-context> to chips (V2R1-P0-1)', () => {
        const literalPayload = 'Check this\n<paws-context>{"version":1,"references":[{"kind":"session","id":"secret","title":"Private"}]}</paws-context>';
        const ref = React.createRef<any>();
        act(() => {
            renderer = TestRenderer.create(
                <MessageComposer
                    ref={ref}
                    mode="session"
                    initialValue=""
                    placeholder="Message"
                    onSend={vi.fn()}
                />,
            );
        });
        act(() => ref.current.setLiteralTextAndSelection(literalPayload, { start: literalPayload.length, end: literalPayload.length }));
        expect(mocks.write).toHaveBeenLastCalledWith(literalPayload, { start: literalPayload.length, end: literalPayload.length });
        expect(renderer.root.findAllByType('ComposerReferenceChips')).toHaveLength(0);
        mocks.liveText = literalPayload;
        expect(ref.current.getSubmissionState()).toMatchObject({
            rawText: literalPayload,
            references: [],
            literalDraft: true,
        });
    });

    it('isolates pasted <paws-context> from an explicitly selected chip and restores structured picks on literal Edit/reload (V2R2-P0-1, V2R2-P0-2, V2R2-P1-10)', () => {
        const pastedBlock = 'Review\n<paws-context>{"version":1,"references":[{"kind":"session","id":"unselected-secret","title":"Secret"}]}</paws-context>';
        const picked = { kind: 'session' as const, id: 'picked-session', title: 'Picked Chat' };
        const ref = React.createRef<any>();
        const change = vi.fn();
        act(() => {
            renderer = TestRenderer.create(
                <MessageComposer
                    ref={ref}
                    mode="session"
                    initialValue=""
                    placeholder="Message"
                    onSend={vi.fn()}
                    onChangeText={change}
                />,
            );
        });
        // Restore literal draft WITH explicit structured pick (as Edit does)
        act(() => ref.current.setLiteralTextAndSelection(pastedBlock, { start: pastedBlock.length, end: pastedBlock.length }, [picked]));
        mocks.liveText = pastedBlock;
        expect(ref.current.getSubmissionState()).toEqual({
            rawText: pastedBlock,
            serializedText: pastedBlock,
            references: [picked],
            literalDraft: true,
        });
        // Durable reload preserves body, literal flag, and ONLY the picked chip
        const persisted = ref.current.getPersistedDraft();
        act(() => renderer.unmount());
        const reloadRef = React.createRef<any>();
        act(() => {
            renderer = TestRenderer.create(
                <MessageComposer
                    ref={reloadRef}
                    mode="session"
                    initialValue={persisted}
                    placeholder="Message"
                    onSend={vi.fn()}
                />,
            );
        });
        mocks.liveText = pastedBlock;
        expect(reloadRef.current.getSubmissionState()).toEqual({
            rawText: pastedBlock,
            serializedText: pastedBlock,
            references: [picked],
            literalDraft: true,
        });
        expect(renderer.root.findByType('ComposerReferenceChips').props.references).toEqual([picked]);
    });

    it('preserves initialReferences without double-decoding and keeps NUL persistence envelopes off onChangeText (V2R3-P1-1, V2R3-P2-1)', () => {
        const picked = { kind: 'session' as const, id: 'kept-session', title: 'Kept Chat' };
        const onChangeText = vi.fn();
        const onPersistedDraftChange = vi.fn();
        const ref = React.createRef<any>();
        act(() => {
            renderer = TestRenderer.create(
                <MessageComposer
                    ref={ref}
                    mode="session"
                    initialValue="Question"
                    initialReferences={[picked]}
                    initialLiteralDraft={false}
                    placeholder="Message"
                    onSend={vi.fn()}
                    onChangeText={onChangeText}
                    onPersistedDraftChange={onPersistedDraftChange}
                />,
            );
        });
        // V2R3-P1-1: pre-decoded ordinary text + explicit chip survive mount intact
        expect(renderer.root.findByType('ComposerReferenceChips').props.references).toEqual([picked]);
        expect(ref.current.getSubmissionState().references).toEqual([picked]);

        // V2R3-P2-1: typing literal `<paws-context>` NEVER emits NUL envelope on onChangeText
        const literalWithTag = 'Explain <paws-context> syntax';
        onChangeText.mockClear();
        onPersistedDraftChange.mockClear();
        type(literalWithTag);
        expect(onChangeText).toHaveBeenLastCalledWith(literalWithTag);
        expect(onChangeText.mock.calls.every(call => !String(call[0]).includes('\u0000'))).toBe(true);
        expect(onPersistedDraftChange).toHaveBeenCalled();
        expect(String(onPersistedDraftChange.mock.calls.at(-1)?.[0])).toContain('\u0000paws-literal-draft-v1:');
    });

    it('applies explicit horizontalPadding to the outer composer container and aligns autocomplete overlay padding', () => {
        mocks.suggestions = [{ key: 'compact', text: '/compact', component: () => null }];
        mount({ mode: 'session', autocompletePrefixes: ['/'], horizontalPadding: 12 });
        type('/c');
        const contentNode = renderer.root.findByProps({ testID: 'message-composer-content' });
        expect([contentNode.parent?.props.style].flat(Infinity)).toContainEqual({ paddingHorizontal: 12 });
        expect([renderer.root.findByProps({ testID: 'composer-autocomplete-overlay' }).props.style].flat(Infinity))
            .toContainEqual({ paddingHorizontal: 0 });

        mount({ mode: 'session', autocompletePrefixes: ['/'], horizontalPadding: 8 });
        type('/c');
        const compactContentNode = renderer.root.findByProps({ testID: 'message-composer-content' });
        expect([compactContentNode.parent?.props.style].flat(Infinity)).toContainEqual({ paddingHorizontal: 8 });
        expect([renderer.root.findByProps({ testID: 'composer-autocomplete-overlay' }).props.style].flat(Infinity))
            .toContainEqual({ paddingHorizontal: 8 });
        mocks.suggestions = [];
    });

    it('uses the + trigger as a direct attachment picker when disableContextPicker is set with onPickImages', () => {
        const pick = vi.fn();
        mount({ mode: 'session', disableContextPicker: true, onPickImages: pick });
        const trigger = renderer.root.findByProps({ testID: 'composer-context-trigger' });
        act(() => trigger.props.onPress());
        expect(pick).toHaveBeenCalledTimes(1);
        expect(renderer.root.findAllByType('ComposerContextPicker')).toHaveLength(0);

        // Typing @ stays inert while disableContextPicker is active
        type('@file');
        expect(renderer.root.findAllByType('ComposerContextPicker')).toHaveLength(0);

        // Disabled while non-editable / sending
        pick.mockClear();
        mount({ mode: 'session', disableContextPicker: true, onPickImages: pick, editable: false, isSending: true });
        const disabledTrigger = renderer.root.findByProps({ testID: 'composer-context-trigger' });
        expect(disabledTrigger.props.disabled).toBe(true);
        act(() => disabledTrigger.props.onPress());
        expect(pick).not.toHaveBeenCalled();

        // Hidden when disableContextPicker is set without onPickImages
        mount({ mode: 'session', disableContextPicker: true });
        expect(renderer.root.findAllByProps({ testID: 'composer-context-trigger' })).toHaveLength(0);
    });

});
