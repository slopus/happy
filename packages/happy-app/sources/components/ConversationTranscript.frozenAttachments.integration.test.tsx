import * as React from 'react';
import { act } from 'react';
import { afterEach, beforeAll, beforeEach, expect, it, vi } from 'vitest';
// @ts-expect-error react-test-renderer has no declarations in this workspace.
import TestRenderer from 'react-test-renderer';
import type { Message } from '@/sync/typesMessage';
import { ConversationTranscript } from './ConversationTranscript';
import { useContinuationHistory } from '@/hooks/useContinuationHistory';
import { composeContinuationItems } from './continuationTranscript';
import { readFrozenPrefix } from '@/sync/sessionContextHandoff';
import { storage } from '@/sync/storage';
import { imageViewer, useImageViewerStore } from '@/sync/imageViewer';
import type { PortableContextArchive } from '@slopus/happy-wire';
import { frozenAttachmentDescriptor } from '@/sync/frozenAttachmentDescriptor';
import { openDocumentAttachment } from '@/sync/openDocumentAttachment';

// Render list items rather than only inspecting FlatList.data. Grouping,
// MessageView routing, activity aggregation, context and progress actions are real.
vi.mock('react-native', () => ({
    AppState: { addEventListener: () => ({ remove: vi.fn() }) },
    ActivityIndicator: 'ActivityIndicator',
    FlatList: (props: any) => <>{props.data.map((item: any) =>
        <React.Fragment key={props.keyExtractor(item)}>{props.renderItem({ item })}</React.Fragment>)}</>,
    Platform: { OS: 'web', select: (options: any) => options.web ?? options.default },
    Pressable: 'Pressable', Text: 'Text', View: 'View', TextInput: 'TextInput', ScrollView: 'ScrollView',
    useWindowDimensions: () => ({ width: 1200, height: 800 }),
}));
vi.mock('@/realtime/RealtimeSession', () => ({ RealtimeSession: {} }));
vi.mock('react-native-device-info', () => ({ getDeviceType: () => 'Desktop' }));
vi.mock('@expo/vector-icons', () => ({ Octicons: 'Octicons', Ionicons: 'Ionicons' }));
vi.mock('./codingAgents/CodingAgentIcon', () => ({ CodingAgentIcon: 'CodingAgentIcon' }));
vi.mock('@/components/mascots', () => ({
    getMascotImage: (id: string) => ({ uri: `mascot://${id}` }),
    getStewardMascotImage: () => ({ uri: 'mascot://paws-steward' }),
}));
vi.mock('react-native-reanimated', () => ({
    default: { View: 'AnimatedView' }, FadeIn: { duration: vi.fn() }, FadeOut: { duration: vi.fn() },
}));
const { theme } = vi.hoisted(() => ({ theme: { colors: {
    divider: '#444', shadow: { color: '#000', opacity: 0.2 }, surface: '#111', surfaceHigh: '#222',
    surfaceHighest: '#333', surfacePressed: '#444', text: '#fff', textSecondary: '#aaa',
    fab: { background: '#fff' }, input: { text: '#fff', placeholder: '#aaa' },
    box: { error: { background: '#422', border: '#844', text: '#faa' } },
} } }));
vi.mock('react-native-unistyles', () => ({
    StyleSheet: { create: (factory: any) => factory(theme) }, useUnistyles: () => ({ theme }),
}));
vi.mock('@/navigation/desktopModalRouter', () => ({ getDesktopModalBackgroundPath: () => null }));
vi.mock('expo-router', () => ({ useRouter: () => ({ push: vi.fn() }) }));
vi.mock('expo-clipboard', () => ({ setStringAsync: vi.fn() }));
vi.mock('@/sync/sync', () => ({ sync: {
    encryption: { getMachineEncryption: () => ({}) }, ensureMessagesLoaded: vi.fn().mockResolvedValue(undefined),
    loadOlderMessages: vi.fn(), loadNewerMessages: vi.fn(), jumpToLatestMessages: vi.fn(), getHistoryBoundarySeq: () => null,
} }));
vi.mock('@/sync/storage', async () => ({ storage: (await import('zustand')).create(() => ({ sessions: {}, sessionMessages: {} })),
    useSetting: () => true, useLocalSetting: () => 'default', useProfile: () => ({ id: 'test' }), useSession: () => null }));
vi.mock('@/sync/sessionContextHandoff', () => ({ readFrozenPrefix: vi.fn() }));
vi.mock('@/sync/ensureSessionHydratedWithRetry', () => ({ ensureSessionHydratedWithRetry: vi.fn().mockResolvedValue(true) }));
vi.mock('@/auth/accountRuntime', () => ({ accountRuntimeCurrent: () => true }));
vi.mock('@/sync/attachmentCacheContext', () => ({ subscribeAttachmentCache: () => () => {} }));
vi.mock('@/sync/openDocumentAttachment', () => ({ openDocumentAttachment: vi.fn() }));
vi.mock('./tools/views/MediaAttachmentPlayer', () => ({ MediaAttachmentPlayer: 'MediaAttachmentPlayer' }));
const runtime = vi.hoisted(() => ({ resolve: vi.fn() }));
// Projection, grouping, transcript routing and clickable attachment controls
// are real; byte IO, rich message/work bodies and native hosts are test seams.
vi.mock('@/sync/frozenContextAttachments', () => ({ createFrozenAttachmentReader: (_targetId: string, archive: PortableContextArchive) => ({
    isCurrent: () => true, resolve: runtime.resolve,
    list: (messageId: string) => archive.snapshot.items.filter(item => messageId === `frozen:${archive.snapshot.id}:${item.id}`)
        .flatMap(item => (item.attachments ?? []).map(attachment => frozenAttachmentDescriptor(item, attachment))),
}) }));
vi.mock('./MessageView', () => ({ MessageView: 'MessageView' }));
vi.mock('./WorkGroupViewport', () => ({
    WorkGroupViewport: (props: any) => <>{props.items.map((item: any) =>
        <React.Fragment key={props.getKey(item)}>{props.renderItem(item)}</React.Fragment>)}</>,
    useWorkGroupViewportIdentity: () => ({ keyFor: (id: string) => id, stateKeys: () => [], ownerKey: 'test' }),
}));
vi.mock('@/hooks/useOpenSessionFile', () => ({ useOpenSessionFile: () => vi.fn() }));
vi.mock('./delegation/DelegatedTaskGroup', () => ({ DelegatedTaskGroup: () => null }));
vi.mock('@/modal', () => ({ Modal: {} }));
vi.mock('@/modal/components/BaseModal', () => ({ BaseModal: 'BaseModal' }));
vi.mock('@/text', () => ({ t: (key: string) => key }));
vi.mock('@/hooks/useElapsedTime', () => ({ useElapsedTime: () => 0 }));
vi.mock('@/utils/messageForkPoint', () => ({
    getAgentMessageForkTargets: () => new Map(), getUserMessageForkRewindPointId: () => undefined,
}));
vi.mock('./tools/knownTools', () => ({ knownTools: {} }));
vi.mock('./tools/ToolView', () => ({ ToolView: 'ToolView' }));
vi.mock('./tools/views/MCPToolView', () => ({ formatMCPTitle: (name: string) => name }));
vi.mock('./markdown/MarkdownView', () => ({ MarkdownView: 'MarkdownView' }));
vi.mock('./DesktopShortcutTooltip', () => ({ DesktopShortcutTooltip: 'DesktopShortcutTooltip' }));
vi.mock('./AttachmentGalleryView', () => ({ AttachmentGalleryView: 'AttachmentGalleryView' }));
vi.mock('./AnchorListSheet', () => ({ AnchorListSheet: 'AnchorListSheet' }));
vi.mock('./rightPanel/BrowserStepsPopover', () => ({ BrowserStepsPopover: 'BrowserStepsPopover' }));
vi.mock('./haptics', () => ({ hapticsLight: vi.fn() }));
vi.mock('./layout', () => ({ layout: { maxWidth: 800 } }));

const store = storage as any;
const attachment = { id: 'source/8/0/attachment', sourceSessionId: 'source', ref: 'sessions/source/attachments/image.png',
    storage: { sessionId: 'target', ref: 'sessions/target/attachments/retained-image' },
    name: 'reference.png', size: 3, kind: 'image' as const, mimeType: 'image/png', encrypted: true };
// Matches the sanitized six-item QA archive structure. All text is synthetic;
// original message bodies, attachment locators and private keys stay outside Git.
function archive(emptyAttachmentText = false): PortableContextArchive {
    return { snapshot: { version: 1, id: 'saved-snapshot', rootSessionId: 'source', sourceSessionId: 'source',
        heads: [{ sessionId: 'source', afterSeq: 0, throughSeq: 11 }], items: [
            { id: 'source/1/0', sourceSessionId: 'source', seq: 1, role: 'user', text: 'u'.repeat(123) },
            { id: 'source/5/0', sourceSessionId: 'source', seq: 5, role: 'assistant', text: 'a'.repeat(23) },
            { id: 'source/8/0', sourceSessionId: 'source', seq: 8, role: 'tool', text: emptyAttachmentText ? '' : 't'.repeat(153), attachments: [attachment] },
            { id: 'source/8/1', sourceSessionId: 'source', seq: 8, role: 'tool', text: 't'.repeat(79) },
            { id: 'source/9/0', sourceSessionId: 'source', seq: 9, role: 'user', text: 'u'.repeat(51) },
            { id: 'source/11/0', sourceSessionId: 'source', seq: 11, role: 'assistant', text: 'a'.repeat(23) },
        ] }, blobKeys: {} };
}
let projected: ReturnType<typeof composeContinuationItems>;
function Pipeline({ groupTools }: { groupTools: boolean }) {
    const history = useContinuationHistory('target');
    projected = composeContinuationItems(history.sections, 'target', groupTools, false);
    return <ConversationTranscript metadata={null} sessionId="target" messages={history.sections.flatMap(section => section.messages)}
        scopedItems={projected} groupToolCalls={groupTools} isAtLatest={false} showMessageActions />;
}
let renderer: any;
beforeAll(async () => { await import('./FrozenAttachmentList'); });
beforeEach(() => {
    (globalThis as any).IS_REACT_ACT_ENVIRONMENT = true;
    vi.clearAllMocks(); renderer = null;
    runtime.resolve.mockResolvedValue({ uri: 'blob:verified-original', headers: {}, isCurrent: () => true, release: vi.fn() });
    imageViewer.close(); imageViewer.clear();
    store.setState({ sessions: { target: { id: 'target', metadata: { machineId: 'machine', path: '/project',
        continuationOfSessionId: 'source', portableContext: { id: 'saved-snapshot', sha256: 'a'.repeat(64), sourceSessionId: 'source' } } } },
        sessionMessages: { target: { messages: [], isLoaded: true, hasMoreOlder: false, hasMoreNewer: false } },
        machines: { machine: { id: 'machine' } }, machinesStatus: 'ready', socketStatus: 'connected' });
});
afterEach(() => { if (renderer) act(() => renderer.unmount()); delete (globalThis as any).IS_REACT_ACT_ENVIRONMENT; });
it.each([
    { groupTools: true, emptyText: false }, { groupTools: false, emptyText: false },
    { groupTools: true, emptyText: true }, { groupTools: false, emptyText: true },
])('renders and opens the inherited image through archive projection and grouping (%j)', async ({ groupTools, emptyText }) => {
    vi.mocked(readFrozenPrefix).mockResolvedValue(archive(emptyText));
    await act(async () => { renderer = TestRenderer.create(<Pipeline groupTools={groupTools} />); });
    const buttons = renderer.root.findAll((node: any) => node.type === 'Pressable' && node.props.testID === 'frozen-attachment-source/8/0/attachment');
    expect(buttons).toHaveLength(1);
    expect(JSON.stringify(renderer.toJSON())).toContain('reference.png');
    expect(runtime.resolve).not.toHaveBeenCalled();
    const inheritedId = 'frozen:saved-snapshot:source/8/0';
    const containing = projected.find(item => (item.type === 'message' ? [item.message] : item.messages).some(message => message.id === inheritedId));
    expect(containing).toBeDefined();
    if (groupTools && !emptyText) {
        expect(containing?.type).toBe('agent-work-group');
        expect(renderer.root.findAll((node: any) => node.type === 'Pressable' && node.props.testID === 'conversation-agent-work-toggle')[0].props.accessibilityState.expanded).toBe(false);
    }
    for (const row of renderer.root.findAllByType('MessageView')) {
        expect(row.props.showUserMessageActions).toBe(false);
        expect(row.props.onForkFromMessage).toBeUndefined();
    }
    await act(async () => buttons[0].props.onPress());
    expect(runtime.resolve).toHaveBeenCalledWith('source/8/0/attachment');
    expect(useImageViewerStore.getState()).toMatchObject({ visible: true, sources: [{ uri: 'blob:verified-original', filename: 'reference.png' }] });
});
it.each(['tool-group', 'agent-work-group', 'image-group'] as const)('keeps a grouped frozen attachment outside collapsed %s content', async type => {
    const message: Message = { kind: 'agent-text', id: 'frozen:snapshot:item', localId: null, createdAt: 1, text: 'Evidence' };
    const reader = { list: (id: string) => id === message.id ? [attachment] : [], resolve: runtime.resolve, isCurrent: () => true };
    const item: any = { type, id: 'scoped-group', messages: [message], hasRunning: false, hasPendingPermission: false,
        startedAt: 1, completedAt: 2, presentation: 'compact', pendingCount: 0,
        source: { sessionId: 'frozen:target:snapshot', metadata: null, readOnly: true, attachments: reader } };
    await act(async () => { renderer = TestRenderer.create(<ConversationTranscript metadata={null} sessionId="target" messages={[]}
        scopedItems={[item]} isAtLatest={false} />); });
    expect(renderer.root.findAll((node: any) => node.type === 'Pressable' && node.props.testID === 'frozen-attachment-source/8/0/attachment')).toHaveLength(1);
    expect(runtime.resolve).not.toHaveBeenCalled();
});

it.each([true, false])('keeps internal JSON with its tool details while ordinary images remain visible (grouping=%s)', async groupTools => {
    const value = archive();
    const item = value.snapshot.items[2];
    const payload = { ...attachment, id: `${item.id}/output-json`, kind: 'file' as const,
        name: 'tool-output.json', mimeType: 'application/json', size: 10655 };
    item.attachments!.push(payload);
    vi.mocked(readFrozenPrefix).mockResolvedValue(value);
    await act(async () => { renderer = TestRenderer.create(<Pipeline groupTools={groupTools} />); });
    const buttons = (id: string) => renderer.root.findAll((node: any) => node.type === 'Pressable'
        && node.props.testID === `frozen-attachment-${id}`);
    expect(buttons(attachment.id)).toHaveLength(1);
    expect(buttons(payload.id)).toHaveLength(groupTools ? 0 : 1);
    expect(runtime.resolve).not.toHaveBeenCalled();
    if (groupTools) {
        await act(async () => { renderer.root.findAll((node: any) => node.type === 'Pressable'
            && node.props.testID === 'conversation-agent-work-toggle')[0].props.onPress(); });
    }
    expect(buttons(payload.id)).toHaveLength(1);
    await act(async () => buttons(payload.id)[0].props.onPress());
    expect(runtime.resolve).toHaveBeenCalledWith(payload.id);
    expect(openDocumentAttachment).toHaveBeenCalledWith('blob:verified-original', 'tool-output.json', 'application/json');
    if (groupTools) {
        await act(async () => { renderer.root.findAll((node: any) => node.type === 'Pressable'
            && node.props.testID === 'conversation-agent-work-toggle')[0].props.onPress(); });
        expect(buttons(payload.id)).toHaveLength(0);
        expect(buttons(attachment.id)).toHaveLength(1);
    }
});

it.each([true, false])('keeps an empty historical tool result with its JSON original reachable (grouping=%s)', async groupTools => {
    const value = archive(true);
    const item = value.snapshot.items[2];
    const payload = { ...attachment, id: `${item.id}/output-json`, kind: 'file' as const,
        name: 'tool-output.json', mimeType: 'application/json', size: 10655 };
    item.attachments = [payload];
    vi.mocked(readFrozenPrefix).mockResolvedValue(value);
    await act(async () => { renderer = TestRenderer.create(<Pipeline groupTools={groupTools} />); });
    const button = renderer.root.findAll((node: any) => node.type === 'Pressable'
        && node.props.testID === `frozen-attachment-${payload.id}`);
    expect(button).toHaveLength(1);
    expect(runtime.resolve).not.toHaveBeenCalled();
    await act(async () => button[0].props.onPress());
    expect(runtime.resolve).toHaveBeenCalledWith(payload.id);
    expect(openDocumentAttachment).toHaveBeenCalledWith('blob:verified-original', 'tool-output.json', 'application/json');
});
