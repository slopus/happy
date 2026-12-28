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
vi.mock('@/auth/accountRuntime', () => ({ accountRuntimeCurrent: () => mocks.activeAccount, getActiveAccountKey: () => 'account-a' }));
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

    it('holds replies while the one-shot worker is finishing its push and dispatches once after exit', async () => {
        mocks.state.sessions.app = { id: 'app', active: true, presence: 'online',
            metadata: { flavor: 'antigravity', machineId: 'mac', path: '/work', hostPid: 1234,
                antigravityEphemeral: true, antigravitySessionId: '0ac32ea2-cb71-447a-816b-c6c01670aa19', lifecycleState: 'running' },
            agentState: { turnStatus: { turnId: 'quiz', status: 'completed', updatedAt: 10 } },
        };
        mocks.state.machines = { mac: { id: 'mac', active: true, metadata: { antigravityResume: 1 } } };
        await stageSessionMessage('app', 'answer during shutdown');
        messageStagingQueue.refresh();
        expect(messageStagingQueue.getSnapshot().messages).toHaveLength(1);
        expect(mocks.send).not.toHaveBeenCalled();
        Object.assign(mocks.state.sessions.app, { active: false, presence: 10 });
        messageStagingQueue.refresh();
        messageStagingQueue.refresh();
        await vi.waitFor(() => expect(messageStagingQueue.getSnapshot().messages).toHaveLength(0));
        expect(mocks.send).toHaveBeenCalledTimes(1);
    });

    it('wakes a stopped scheduled Antigravity session only on delivery to its upgraded original machine', async () => {
        mocks.state.sessions.app = { id: 'app', active: false, presence: 10,
            metadata: { flavor: 'antigravity', machineId: 'mac', path: '/work', hostPid: 1234,
                antigravitySessionId: '0ac32ea2-cb71-447a-816b-c6c01670aa19', lifecycleState: 'running' },
            agentState: { turnStatus: { turnId: 'quiz', status: 'completed', updatedAt: 10 } },
        };
        mocks.state.machines = { mac: { id: 'mac', active: true, metadata: {} } };
        messageStagingQueue.refresh();
        expect(mocks.send).not.toHaveBeenCalled();
        await stageSessionMessage('app', 'My answer');
        expect(mocks.send).not.toHaveBeenCalled();
        mocks.state.machines.mac.metadata.antigravityResume = 1;
        messageStagingQueue.refresh();
        await vi.waitFor(() => expect(mocks.send).toHaveBeenCalledWith('app', 'My answer', expect.objectContaining({ deferSending: true })));
        expect(messageStagingQueue.getSnapshot().messages).toHaveLength(0);
        messageStagingQueue.refresh();
        expect(mocks.send).toHaveBeenCalledTimes(1);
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

    it('never resolves quoted conversation references inside bring-back snippets and round-trips snippets in switch recovery (R1-P0-4, R1-P1-9, R1-P2-3)', async () => {
        const { serializeComposerDraft } = await import('./composerReferences');
        const { preserveConversationSwitchDraft, copyConversationSwitchDraftRecovery } = await import('./messageStagingQueueRuntime');
        mocks.activeAccount = true;
        mocks.send.mockClear();
        mocks.prepare.mockReset();
        mocks.state = {
            socketStatus: 'connected',
            applyPendingMessageSessions: () => {},
            settings: {},
            sessions: {
                parent: { id: 'parent', presence: 'online', metadata: {}, agentState: { turnStatus: { status: 'idle' } } },
            },
        };
        messageStagingQueue.clear();

        const poisonedQuote = serializeComposerDraft('Quoted reply text', [{ kind: 'session', id: 'private-other-session', title: 'Private Secret' }]);
        const snippet = {
            id: 'bb-1',
            sourceSessionId: 'side-1',
            sourceTitle: '摘要 · 排查',
            sourceAgentLabel: 'Codex',
            kind: 'single-reply' as const,
            variant: 'balanced' as const,
            variants: { balanced: poisonedQuote, compact: poisonedQuote, detailed: poisonedQuote },
            text: poisonedQuote,
            createdAt: 1000,
            revision: 0,
        };
        const annotationReview = {
            version: 1 as const,
            items: [{ id: 'a1', messageId: 'm1', quote: 'Quoted', comment: 'Fix this' }],
            text: 'Apply now',
        };

        // 1. Send with poisoned bring-back snippet + annotationReview: prepareComposerMessage must NOT be called!
        await stageSessionMessage('parent', 'Apply now', undefined, 'queue', {
            draftText: 'Apply now',
            displayText: 'Apply now',
            annotationReview,
            bringBackSnippets: [snippet],
        });
        await vi.waitFor(() => expect(mocks.send).toHaveBeenCalledTimes(1));
        expect(mocks.prepare).not.toHaveBeenCalled();
        expect(mocks.send).toHaveBeenLastCalledWith('parent', 'Apply now', expect.objectContaining({
            annotationReview,
            literalContextPrefix: expect.stringContaining(poisonedQuote),
            literalDisplayPrefix: expect.stringContaining('摘要 · 排查'),
        }));

        // 2. Pill-only durable switch recovery preserves bringBackSnippets across Take Back (R1-P1-9)
        const preserved = await preserveConversationSwitchDraft('parent', {
            prompt: '',
            draftText: '',
            bringBackSnippets: [snippet],
        });
        await preserved.failed();
        const recovered = copyConversationSwitchDraftRecovery(preserved.id);
        expect(recovered?.message.bringBackSnippets).toEqual([snippet]);
        expect(recovered?.message.draftText).toBe('');

        // 3. Quoted <paws-context> inside literalAnnotationPrefix is NEVER passed to prepareComposerMessage (R2-P0-4)
        await messageStagingQueue.clear();
        mocks.send.mockClear();
        mocks.prepare.mockReset();
        await stageSessionMessage('parent', '', undefined, 'queue', {
            draftText: '',
            displayText: 'Quoted annotation',
            literalAnnotationPrefix: `Annotation 1\n> ${poisonedQuote}\n\nComment\nExplain`,
        });
        await vi.waitFor(() => expect(mocks.send).toHaveBeenCalledTimes(1));
        expect(mocks.prepare).not.toHaveBeenCalled();
        expect(mocks.send).toHaveBeenLastCalledWith('parent', '', expect.objectContaining({
            literalContextPrefix: expect.stringContaining(poisonedQuote),
        }));

        // 4. Legacy unseparated annotated message (annotations present without literalAnnotationPrefix)
        // must NEVER pass quoted <paws-context> to prepareComposerMessage (R3-P0-5)
        await vi.waitFor(() => expect(messageStagingQueue.getSnapshot().messages).toHaveLength(0));
        await messageStagingQueue.clear();
        mocks.send.mockClear();
        mocks.prepare.mockReset();
        await messageStagingQueue.enqueue({
            id: 'legacy-ann-1',
            sessionId: 'parent',
            text: `Annotation 1\n> ${poisonedQuote}\n\nComment\nCheck`,
            annotations: [{ id: 'a1', messageId: 'm1', quote: poisonedQuote, anchorText: poisonedQuote, start: 0, end: poisonedQuote.length, comment: 'Check', revision: 0 }],
            modeMeta: {},
        });
        await vi.waitFor(() => expect(mocks.send).toHaveBeenCalledTimes(1));
        expect(mocks.prepare).not.toHaveBeenCalled();

        // 5. Idempotent submissionId deduplicates retried enqueue calls (R3-P1-4)
        mocks.state.socketStatus = 'disconnected';
        await messageStagingQueue.clear();
        await stageSessionMessage('parent', 'First turn', undefined, 'queue', { submissionId: 'sidechat-first-turn:req-1' });
        await stageSessionMessage('parent', 'First turn', undefined, 'queue', { submissionId: 'sidechat-first-turn:req-1' });
        expect(messageStagingQueue.getSnapshot().messages.filter(m => m.id === 'sidechat-first-turn:req-1')).toHaveLength(1);

        // 6. Recovered/edited literalDraft preserves literal boundary and never resolves raw <paws-context> (V2R1-P0-1)
        mocks.state.socketStatus = 'connected';
        await messageStagingQueue.clear();
        mocks.send.mockClear();
        mocks.prepare.mockReset();
        await stageSessionMessage('parent', poisonedQuote, undefined, 'queue', {
            submissionId: 'sidechat-first-turn:literal-1',
            literalDraft: true,
            draftText: poisonedQuote,
        });
        await vi.waitFor(() => expect(mocks.send).toHaveBeenCalledTimes(1));
        expect(mocks.prepare).not.toHaveBeenCalled();
        expect(mocks.send).toHaveBeenLastCalledWith('parent', poisonedQuote, expect.objectContaining({
            localId: 'sidechat-first-turn:literal-1',
            skipComposerReferenceResolution: true,
        }));

        // 7. Manual recovery preserves literalDraft flag across preserveConversationSwitchDraft -> copy (V2R1-P0-1)
        const literalPreserved = await preserveConversationSwitchDraft('parent', {
            prompt: poisonedQuote,
            draftText: poisonedQuote,
            literalDraft: true,
        });
        await literalPreserved.failed();
        const literalRecovered = copyConversationSwitchDraftRecovery(literalPreserved.id);
        expect(literalRecovered?.message.literalDraft).toBe(true);
        expect(literalRecovered?.message.draftText).toBe(poisonedQuote);

        // 8. Prepared envelope from an explicitly selected reference is terminal: sync.sendMessage
        // receives skipComposerReferenceResolution=true even if the returned excerpt itself contains
        // `<paws-context>` markup (V2R2-P0-2).
        await messageStagingQueue.clear();
        mocks.send.mockClear();
        mocks.prepare.mockReset();
        const excerptWithNestedTag = `Conversation: Earlier (ID: source)\nUser: ${poisonedQuote}\n\nCurrent user request:\nSummarize`;
        mocks.prepare.mockResolvedValueOnce({ text: excerptWithNestedTag, displayText: '@Earlier\nSummarize' });
        await stageSessionMessage('parent', serializeComposerDraft('Summarize', [{ kind: 'session', id: 'source', title: 'Earlier' }]));
        await vi.waitFor(() => expect(mocks.send).toHaveBeenCalledTimes(1));
        expect(mocks.send).toHaveBeenLastCalledWith('parent', excerptWithNestedTag, expect.objectContaining({
            skipComposerReferenceResolution: true,
        }));

        // 9. Reject manually archived targets and failing assertTargetCurrent right before enqueue (V2R3-P0-3, V2R3-P1-5)
        await messageStagingQueue.clear();
        mocks.state.sessions.parent.metadata.lifecycleState = 'archived';
        await expect(stageSessionMessage('parent', 'Should fail archived')).rejects.toThrow('Session unavailable');
        expect(messageStagingQueue.getSnapshot().messages).toHaveLength(0);

        mocks.state.sessions.parent.metadata.lifecycleState = 'running';
        await expect(stageSessionMessage('parent', 'Should fail policy check', undefined, 'queue', {
            assertTargetCurrent: () => { throw new Error('portable-fork-permission-policy-required'); },
        })).rejects.toThrow('portable-fork-permission-policy-required');
        expect(messageStagingQueue.getSnapshot().messages).toHaveLength(0);
    });

    it('steers running Antigravity sessions via generic capabilities.steer and blocks steering while permission is pending', async () => {
        const { sessionSteer } = await import('./ops');
        mocks.activeAccount = true;
        vi.mocked(sessionSteer).mockReset().mockResolvedValue({ accepted: true, turnId: 'turn-agy', clientMessageId: 'agy-steer-1' });
        mocks.state = {
            socketStatus: 'connected',
            applyPendingMessageSessions: () => {},
            settings: {},
            sessions: {
                agy: {
                    presence: 'online',
                    metadata: { flavor: 'antigravity', capabilities: { steer: true } },
                    agentState: { turnStatus: { status: 'running', turnId: 'turn-agy' }, requests: { p1: { tool: 'Bash' } } },
                },
            },
        };
        await messageStagingQueue.clear();
        messageStagingQueue.enqueue({ id: 'agy-steer-1', sessionId: 'agy', text: '106083', modeMeta: {} });

        // Permission pending -> blocked, message stays queued, steer RPC is NOT called.
        await messageStagingQueue.steer('agy-steer-1');
        expect(sessionSteer).not.toHaveBeenCalled();
        expect(messageStagingQueue.getSnapshot().messages).toHaveLength(1);

        // Once permission is resolved -> steer RPC executes with expectedTurnId.
        mocks.state.sessions.agy.agentState.requests = {};
        await messageStagingQueue.steer('agy-steer-1');
        expect(sessionSteer).toHaveBeenCalledWith('agy', {
            text: '106083',
            expectedTurnId: 'turn-agy',
            clientMessageId: 'agy-steer-1',
            images: [],
        });
        expect(messageStagingQueue.getSnapshot().messages).toHaveLength(0);
    });
});
