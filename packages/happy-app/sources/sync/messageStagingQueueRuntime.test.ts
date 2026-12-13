vi.mock('./roleConfigurationHandoff', () => ({ prepareRoleConfigurationSessionMessage: () => null }));
// This suite exercises staging policy; native file bytes/GC have their own
// FileSystem-backed runtime cases in stagedAttachmentStorage.native.test.ts.
vi.mock('./stagedAttachmentStorage', () => ({
    persistStagedAttachments: async (_namespace: string, attachments: unknown[]) => attachments,
    restoreStagedAttachments: async (_namespace: string, snapshot: unknown) => ({ snapshot, availableBlobUris: new Set<string>() }),
    deleteStagedAttachments: async () => {}, clearStagedAttachments: async () => {},
}));
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { isSessionArchived } from '@/utils/sessionLifecycle';

const mocks = vi.hoisted(() => ({
    state: {} as any,
    credentials: { token: 'owner' },
    send: vi.fn(async () => undefined),
    prepare: vi.fn(),
    activeAccount: true,
}));
vi.mock('@/auth/accountRuntime', () => ({ accountRuntimeCurrent: () => mocks.activeAccount }));
vi.mock('react-native-unistyles', () => ({ useUnistyles: () => ({ theme: { colors: {} } }) }));
vi.mock('@/text', () => ({ t: (key: string) => key }));
vi.mock('./messageStagingQueuePersistence', () => ({
    messageStagingPersistence: { load: () => ({ messages: [], barriers: {} }), save: () => {} },
    initializeMessageStagingPersistence: async () => {}, clearMessageStagingStorage: () => {},
    getMessageStagingNamespace: () => 'account-a-tab',
}));
vi.mock('./storage', () => ({ storage: { getState: () => mocks.state } }));
vi.mock('./sync', () => ({ sync: { getCredentials: () => mocks.credentials,
    sendMessage: async (...args: any[]) => (await (mocks.send as any)(...args)) ?? { type: 'queued', sessionId: args[0], localIds: ['original'], transportEnvelope: 'sealed-proof' },
    deliverStagedOutbox: async () => {}, discardBlockedStagedOutbox: async () => {}, discardDeferredStagedOutbox: () => {},
    prepareComposerMessage: mocks.prepare } }));
vi.mock('./ops', () => ({ sessionSteer: vi.fn() }));
vi.mock('./messageMeta', () => ({ resolveMessageModeMeta: () => ({}) }));

import { stageSessionMessage, messageStagingQueue } from './messageStagingQueueRuntime';

describe('archive behavior of the wired message staging runtime', () => {
    beforeEach(() => {
        mocks.send.mockReset();
        mocks.send.mockResolvedValue(undefined);
        mocks.activeAccount = true;
        mocks.state = { socketStatus: 'connected', applyPendingMessageSessions: (ids: Set<string>) => {
            for (const [id, session] of Object.entries(mocks.state.sessions)) {
                (session as any).hasPendingLocalMessages = ids.has(id);
            }
        }, sessions: { app: {
            metadata: { path: '/app', host: 'mac', lifecycleState: 'running', application: { appId: 'advisor', bindingId: 'binding' } },
            presence: 'online', thinking: false,
            agentState: { turnStatus: { status: 'completed', turnId: 'previous', updatedAt: 10 } },
        } } };
        messageStagingQueue.clear();
    });

    it('snapshots discussion policy, preserves visible text and restores ordinary permissions after exit', async () => {
        mocks.state.localSettings = { sessionDiscussionModes: { app: true } };
        mocks.state.sessions.app.metadata.flavor = 'codex';
        mocks.state.sessions.app.metadata.goalBoard = { featurePath: '/project', taskId: 'task-1' };
        mocks.state.socketStatus = 'disconnected';
        await stageSessionMessage('app', 'Help me clarify');
        mocks.state.localSettings.sessionDiscussionModes.app = false;
        const queued = messageStagingQueue.getSnapshot().messages[0];
        expect(queued.modeMeta).toMatchObject({ permissionMode: 'read-only', permissionModeExplicit: true });
        expect(queued.text).toContain('Current task: task-1');
        expect(queued.displayText).toBe('Help me clarify');
        expect(queued.draftText).toBe('Help me clarify');
        await stageSessionMessage('app', 'Now implement');
        const next = messageStagingQueue.getSnapshot().messages[1];
        expect(next.modeMeta).toEqual({});
        expect(next.text).toContain('Discussion mode is now off');
        expect(next.displayText).toBe('Now implement');
    });

    it('delivers to the main worker without waiting for a running reviewer', async () => {
        const parent = mocks.state.sessions.app;
        parent.id = 'app';
        delete parent.metadata.application;
        parent.metadata.delegationV2 = { version: 2, roles: [], tasks: [
            { id: 'task', version: 1, status: 'running', parentSessionId: 'app', title: 'Round 2 review' },
        ] };
        await stageSessionMessage('app', 'Any news?');
        await vi.waitFor(() => expect(mocks.send).toHaveBeenCalledWith('app', 'Any news?', expect.objectContaining({ source: 'chat' })));
        await vi.waitFor(() => expect(messageStagingQueue.getSnapshot().messages).toHaveLength(0));
    });

    it('sends a followup directly to an auto-archived warm session', async () => {
        expect(isSessionArchived(mocks.state.sessions.app)).toBe(true);
        messageStagingQueue.enqueue({ id: 'followup', sessionId: 'app', text: 'continue', modeMeta: {} });
        await vi.waitFor(() => expect(mocks.send).toHaveBeenCalledTimes(1));
        expect(mocks.send).toHaveBeenCalledWith('app', 'continue', expect.objectContaining({ source: 'chat' }));
        await vi.waitFor(() => expect(messageStagingQueue.getSnapshot().messages).toHaveLength(0));
        // The old completed outcome must not hide an accepted, not yet started followup.
        expect(isSessionArchived(mocks.state.sessions.app)).toBe(false);
        mocks.state.sessions.app.agentState.turnStatus = { status: 'completed', turnId: 'next', updatedAt: 20 };
        messageStagingQueue.refresh();
        expect(isSessionArchived(mocks.state.sessions.app)).toBe(true);
    });

    it('keeps offline and failed submissions current until the user resolves them', async () => {
        mocks.state.socketStatus = 'disconnected';
        messageStagingQueue.enqueue({ id: 'followup', sessionId: 'app', text: 'continue', modeMeta: {} });
        expect(mocks.send).not.toHaveBeenCalled();
        expect(isSessionArchived(mocks.state.sessions.app)).toBe(false);
        mocks.send.mockRejectedValueOnce(new Error('offline'));
        mocks.state.socketStatus = 'connected';
        messageStagingQueue.refresh();
        await vi.waitFor(() => expect(messageStagingQueue.getSnapshot().messages[0]?.status).toBe('failed'));
        expect(isSessionArchived(mocks.state.sessions.app)).toBe(false);
        messageStagingQueue.remove('followup');
        expect(isSessionArchived(mocks.state.sessions.app)).toBe(true);
    });

    it.each(['archiveRequested', 'archived'])('keeps a manual %s session blocked until restored', async (lifecycleState) => {
        mocks.state.sessions.app.metadata.lifecycleState = lifecycleState;
        messageStagingQueue.enqueue({ id: 'followup', sessionId: 'app', text: 'continue', modeMeta: {} });
        await new Promise(resolve => setTimeout(resolve, 0));
        expect(mocks.send).not.toHaveBeenCalled();
        mocks.state.sessions.app.metadata.lifecycleState = 'running';
        messageStagingQueue.refresh();
        await vi.waitFor(() => expect(mocks.send).toHaveBeenCalledTimes(1));
    });
});

describe('workspace context in the real staging runtime', () => {
    it('retains original input and file identity when recovering a queued model payload', async () => {
        mocks.activeAccount = true;
        mocks.state = { socketStatus: 'connected', applyPendingMessageSessions: () => {}, settings: {}, sessions: { workspace: { id: 'workspace', presence: 'online', metadata: {}, agentState: { turnStatus: { status: 'running', turnId: 'busy' } } } } };
        const { stageSessionMessage } = await import('./messageStagingQueueRuntime');
        const fileReference = { path: '/work/方案.md', hash: 'baseline' };
        await stageSessionMessage('workspace', 'original\n[Workspace file context]', undefined, 'queue', { draftText: 'original', fileReference });
        const queued = messageStagingQueue.getSnapshot().messages.find(message => message.sessionId === 'workspace');
        expect(queued?.text).toContain('[Workspace file context]');
        const recovered = await messageStagingQueue.take(queued!.id);
        expect(recovered).toMatchObject({ draftText: 'original', fileReference });
    });
});

it('uses the existing displayText contract so workspace hashes stay out of visible chat', async () => {
    mocks.activeAccount = true; mocks.send.mockClear();
    mocks.state = { socketStatus: 'connected', applyPendingMessageSessions: () => {}, settings: {}, sessions: { 'workspace-display': { id: 'workspace-display', presence: 'online', metadata: {}, agentState: { turnStatus: { status: 'idle' } } } } };
    const { stageSessionMessage } = await import('./messageStagingQueueRuntime');
    await stageSessionMessage('workspace-display', 'visible\n[Workspace file context] hash=private-baseline', undefined, 'queue', { draftText: 'visible', fileReference: { path: '/work/file.md', hash: 'private-baseline' } });
    await new Promise(resolve => setTimeout(resolve, 0));
    expect(mocks.send).toHaveBeenCalledWith('workspace-display', expect.stringContaining('[Workspace file context]'), expect.objectContaining({ displayText: 'visible' }));
});

it('preserves editable file annotations in the queue and sends a clean display separately', async () => {
    const { fileAnnotationSourceId, createAnnotationDraftStore } = await import('@/components/annotations/annotationDraft');
    const { createAnnotationReview } = await import('@/components/annotations/annotationMessage');
    const { stageSessionMessage } = await import('./messageStagingQueueRuntime');
    mocks.activeAccount = true; mocks.send.mockClear();
    mocks.state = { socketStatus: 'connected', applyPendingMessageSessions: () => {}, settings: {}, sessions: { annotated: { presence: 'online', metadata: {}, agentState: { turnStatus: { status: 'running', turnId: 'busy' } } } } };
    const file = { path: '/work/doc.md', hash: 'baseline' };
    const store = createAnnotationDraftStore({ read: () => undefined, write: () => {}, newId: () => 'annotation' });
    const item = store.add('annotated', { messageId: fileAnnotationSourceId(file), file, quote: 'Original', anchorText: 'Original', start: 0, end: 8 });
    store.update('annotated', item.id, 'Make this concrete');
    const annotationReview = createAnnotationReview('', store.getSnapshot('annotated'), { explain: 'Explain' });
    await stageSessionMessage('annotated', 'model payload baseline', undefined, 'queue', { draftText: '', displayText: 'doc.md: Original — Make this concrete', annotations: store.getSnapshot('annotated'), annotationReview });
    const queued = messageStagingQueue.getSnapshot().messages.find(m => m.sessionId === 'annotated')!;
    expect(queued.annotations?.[0]).toMatchObject({ file, comment: 'Make this concrete' });
    expect(queued.draftText).toBe('');
    expect(queued.annotationReview).toEqual(annotationReview);
    mocks.state.sessions.annotated.agentState.turnStatus = { status: 'idle' };
    messageStagingQueue.refresh();
    await vi.waitFor(() => expect(mocks.send).toHaveBeenCalledWith('annotated', 'model payload baseline', expect.objectContaining({ displayText: 'doc.md: Original — Make this concrete', annotationReview })));
});


describe('wired selected-reference delivery', () => {
    it('keeps annotation details while replacing draft reference metadata in the supplemental text', async () => {
        const { serializeComposerDraft } = await import('./composerReferences');
        mocks.activeAccount = true; mocks.send.mockClear();
        mocks.state = { socketStatus: 'connected', applyPendingMessageSessions: () => {}, settings: {}, sessions: { selected: { presence: 'online', metadata: {}, agentState: { turnStatus: { status: 'idle' } } } } };
        messageStagingQueue.clear();
        const raw = serializeComposerDraft('Apply together', [{ kind: 'session', id: 'source', title: 'Earlier' }]);
        const annotationReview = { version: 1 as const, items: [{ id: 'a', messageId: 'reply', quote: 'Original', comment: 'Explain' }], text: raw };
        mocks.prepare.mockResolvedValue({ text: 'ACTUAL SELECTED CONTEXT\nAnnotation prompt', displayText: '@Earlier\nAnnotation prompt' });
        await stageSessionMessage('selected', serializeComposerDraft('Annotation prompt', [{ kind: 'session', id: 'source', title: 'Earlier' }]), undefined, 'queue', { annotationReview });
        await vi.waitFor(() => expect(mocks.send).toHaveBeenCalled());
        expect(mocks.send).toHaveBeenLastCalledWith('selected', 'ACTUAL SELECTED CONTEXT\nAnnotation prompt', expect.objectContaining({
            annotationReview: { ...annotationReview, text: '@Earlier\nApply together' },
        }));
    });
    it('expands a queued reference before the real send boundary and keeps draft identity', async () => {
        const { serializeComposerDraft } = await import('./composerReferences');
        mocks.activeAccount = true; mocks.send.mockClear();
        mocks.state = { socketStatus: 'connected', applyPendingMessageSessions: () => {}, settings: {}, sessions: { selected: { presence: 'online', metadata: {}, agentState: { turnStatus: { status: 'idle' } } } } };
        messageStagingQueue.clear();
        mocks.prepare.mockResolvedValue({ text: 'ACTUAL SELECTED CONTEXT\nQuestion', displayText: '@Earlier\nQuestion' });
        const raw = serializeComposerDraft('Question', [{ kind: 'session', id: 'source', title: 'Earlier' }]);
        messageStagingQueue.enqueue({ id: 'ref-send', sessionId: 'selected', text: raw, modeMeta: {} });
        await vi.waitFor(() => expect(mocks.send).toHaveBeenCalled());
        expect(mocks.send).toHaveBeenLastCalledWith('selected', 'ACTUAL SELECTED CONTEXT\nQuestion', expect.objectContaining({ displayText: '@Earlier\nQuestion' }));
        await vi.waitFor(() => expect(messageStagingQueue.getSnapshot().messages).toHaveLength(0));
    });
    it('reuses one expanded text at the steer RPC boundary after ACK loss', async () => {
        const { serializeComposerDraft } = await import('./composerReferences');
        const { sessionSteer } = await import('./ops');
        mocks.activeAccount = true; mocks.prepare.mockClear();
        mocks.state = { socketStatus: 'connected', applyPendingMessageSessions: () => {}, settings: {}, sessions: { selected: { presence: 'online', metadata: { capabilities: { codexSteer: true } }, agentState: { turnStatus: { status: 'running', turnId: 'turn-a' } } } } };
        messageStagingQueue.clear();
        mocks.prepare.mockResolvedValueOnce({ text: 'FROZEN SOURCE', displayText: '@Earlier' }).mockResolvedValue({ text: 'CHANGED SOURCE' });
        vi.mocked(sessionSteer).mockReset();vi.mocked(sessionSteer).mockRejectedValueOnce(new Error('ACK lost')).mockResolvedValue({ accepted: true, turnId: 'turn-a', clientMessageId: 'ref-steer' });
        messageStagingQueue.enqueue({ id: 'ref-steer', sessionId: 'selected', text: serializeComposerDraft('Question', [{ kind: 'session', id: 'source', title: 'Earlier' }]), modeMeta: {} });
        await messageStagingQueue.steer('ref-steer');
        expect(messageStagingQueue.getSnapshot().messages[0].preparedText).toBe('FROZEN SOURCE');
        await messageStagingQueue.steer('ref-steer');
        expect(mocks.prepare).toHaveBeenCalledOnce();
        expect(vi.mocked(sessionSteer).mock.calls.map(call => call[1].text)).toEqual(['FROZEN SOURCE', 'FROZEN SOURCE']);
    });
});
