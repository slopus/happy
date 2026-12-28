import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
    account: { key: 'acc-1', generation: 1, serverUrl: 'https://test.paws' },
    accountCurrent: true,
    machines: {} as Record<string, any>,
    sessions: {} as Record<string, any>,
    localSettings: { sessionDiscussionModes: {} as Record<string, boolean> },
    settings: {},
    applyLocalSettings: vi.fn(),
    machineSpawnNewSession: vi.fn(),
    ensureSessionHydratedWithRetry: vi.fn(),
    configureSpawnedSession: vi.fn(),
    bindGoalSessionAssociation: vi.fn(),
    sendMessage: vi.fn(),
    awaitLocalMessageProjection: vi.fn(),
    writeProjectCache: vi.fn(),
    readProjectCache: vi.fn((..._args: any[]) => null),
    modalAlert: vi.fn(),
    modalConfirm: vi.fn().mockResolvedValue(false),
    routerPush: vi.fn(),
    discussionMessage: vi.fn((p: string, _scope?: any) => `[discuss] ${p}`),
}));

vi.mock('@/auth/accountRuntime', () => ({
    accountRuntimeCurrent: () => mocks.accountCurrent,
    getRuntimeAccountSelection: () => mocks.account,
}));
vi.mock('@/sync/serverConfig', () => ({
    getServerUrl: () => mocks.account.serverUrl,
}));
vi.mock('@/sync/storage', () => ({
    storage: {
        getState: () => ({
            machines: mocks.machines,
            sessions: mocks.sessions,
            localSettings: mocks.localSettings,
            settings: mocks.settings,
            applyLocalSettings: mocks.applyLocalSettings,
        }),
    },
}));
vi.mock('@/sync/ops', () => ({
    machineSpawnNewSession: (...args: any[]) => mocks.machineSpawnNewSession(...args),
}));
vi.mock('@/sync/ensureSessionHydratedWithRetry', () => ({
    ensureSessionHydratedWithRetry: (...args: any[]) => mocks.ensureSessionHydratedWithRetry(...args),
}));
vi.mock('@/hooks/useSpawnSession', () => ({
    configureSpawnedSession: (...args: any[]) => mocks.configureSpawnedSession(...args),
}));
vi.mock('@/sync/goalSessionAssociation', () => ({
    bindGoalSessionAssociation: (...args: any[]) => mocks.bindGoalSessionAssociation(...args),
}));
vi.mock('@/sync/sync', () => ({
    sync: {
        sendMessage: (...args: any[]) => mocks.sendMessage(...args),
        awaitLocalMessageProjection: (...args: any[]) => mocks.awaitLocalMessageProjection(...args),
    },
}));
vi.mock('@/sync/projectWorkspaceCache', () => ({
    projectCacheKey: (...parts: string[]) => parts.join(':'),
    projectHistorySchema: {},
    readProjectCache: (...args: any[]) => mocks.readProjectCache(...args),
    writeProjectCache: (...args: any[]) => mocks.writeProjectCache(...args),
}));
vi.mock('@/sync/discussionMode', () => ({
    discussionMessage: (p: string, scope?: any) => mocks.discussionMessage(p, scope),
    discussionModeMeta: () => ({ discussion: true }),
}));
vi.mock('@/sync/messageMeta', () => ({
    resolveMessageModeMeta: () => ({}),
}));
vi.mock('@/modal', () => ({
    Modal: {
        alert: (...args: any[]) => mocks.modalAlert(...args),
        confirm: (...args: any[]) => mocks.modalConfirm(...args),
    },
}));
vi.mock('@/text', () => ({
    t: (key: string) => key,
    getCurrentLanguage: () => 'zh-Hans',
}));
vi.mock('expo-router', () => ({
    router: { push: (...args: any[]) => mocks.routerPush(...args) },
}));

import {
    buildGoalDraftScopeKey,
    canSubmitGoalDraft,
    completeGoalDraftSubmissionManually,
    dismissGoalDraftSubmission,
    getGoalDraftAttachmentEpoch,
    getGoalDraftEditorState,
    getGoalDraftSubmission,
    invalidateGoalDraftAttachmentEpoch,
    resetGoalDraftRuntimeForTests,
    restoreGoalDraftSubmission,
    retryGoalDraftSubmission,
    setGoalDraftText,
    submitGoalDraft,
    subscribeGoalDraftScopeReady,
    subscribeGoalDraftSessionCreated,
    type GoalDraftTarget,
} from './goalDraftRuntime';

const projectTarget: GoalDraftTarget = {
    kind: 'project',
    projectPath: '/goals/visual-ops',
    projectTitle: '前端视觉 OPS',
    featurePath: '/goals/visual-ops',
    directory: '/goals/visual-ops',
};

const taskTarget: GoalDraftTarget = {
    kind: 'task',
    projectPath: '/goals/visual-ops',
    projectTitle: '前端视觉 OPS',
    featurePath: '/goals/visual-ops/features/hairline',
    featureTitle: 'Hairline',
    taskId: 'GFT-abcd1234',
    taskTitle: '实验对比',
    directory: '/goals/visual-ops/features/hairline/tasks/01',
};

describe('goalDraftRuntime', () => {
    beforeEach(() => {
        vi.clearAllMocks();
        resetGoalDraftRuntimeForTests();
        mocks.account = { key: 'acc-1', generation: 1, serverUrl: 'https://test.paws' };
        mocks.accountCurrent = true;
        mocks.machines = { m1: { id: 'm1', active: true, metadata: { goalAssociations: 1 } } };
        mocks.sessions = { 'sess-1': { id: 'sess-1', metadata: { path: '/goals/visual-ops', machineId: 'm1' } } };
        mocks.machineSpawnNewSession.mockResolvedValue({ type: 'success', sessionId: 'sess-1' });
        mocks.ensureSessionHydratedWithRetry.mockResolvedValue(true);
        mocks.bindGoalSessionAssociation.mockResolvedValue({ bound: true });
        mocks.sendMessage.mockResolvedValue({ type: 'queued', sessionId: 'sess-1', localIds: ['loc-1'] });
        mocks.awaitLocalMessageProjection.mockResolvedValue(true);
    });

    it('isolates draft text per project/task scope without cross-contamination', () => {
        const keyA = buildGoalDraftScopeKey('m1', projectTarget);
        const keyB = buildGoalDraftScopeKey('m1', taskTarget);
        setGoalDraftText(keyA, '项目 A 草稿');
        setGoalDraftText(keyB, '任务 B 草稿');
        expect(getGoalDraftEditorState(keyA).text).toBe('项目 A 草稿');
        expect(getGoalDraftEditorState(keyB).text).toBe('任务 B 草稿');
    });

    it.each(['antigravity', 'codex', 'claude', 'opencode'] as const)(
        'lazily spawns %s on first submit, binds Goal association, sends first message, caches history, and notifies ready',
        async agent => {
            const scopeKey = buildGoalDraftScopeKey('m1', taskTarget);
            const onReleased = vi.fn();
            const onAccepted = vi.fn();
            const globalCreated = vi.fn();
            const scopeReady = vi.fn();
            const unsubGlobal = subscribeGoalDraftSessionCreated(globalCreated);
            const unsubScope = subscribeGoalDraftScopeReady(scopeKey, scopeReady);

            const ok = await submitGoalDraft({
                scopeKey,
                machineId: 'm1',
                target: taskTarget,
                text: '帮我分析当前任务',
                prompt: '帮我分析当前任务',
                agent,
                permissionMode: 'default',
                modelMode: agent === 'antigravity' ? 'gemini-4-neon' : 'default',
                effortLevel: 'high',
                images: [],
                onReleased,
                onAccepted,
            });

            unsubGlobal();
            unsubScope();

            expect(ok).toBe(true);
            expect(onReleased).toHaveBeenCalledTimes(1);
            expect(onAccepted).toHaveBeenCalledTimes(1);
            expect(mocks.machineSpawnNewSession).toHaveBeenCalledWith(expect.objectContaining({
                machineId: 'm1',
                directory: taskTarget.directory,
                agent,
                approvedNewDirectoryCreation: false,
            }));
            expect(mocks.configureSpawnedSession).toHaveBeenCalledWith('sess-1', expect.objectContaining({
                permissionMode: 'default',
                effortLevel: 'high',
            }));
            expect(mocks.bindGoalSessionAssociation).toHaveBeenCalledWith(
                'sess-1',
                'm1',
                taskTarget.directory,
                expect.objectContaining({
                    kind: 'task',
                    projectPath: taskTarget.projectPath,
                    featurePath: taskTarget.featurePath,
                    taskId: 'GFT-abcd1234',
                }),
                expect.any(Function),
            );
            expect(mocks.sendMessage).toHaveBeenCalledWith('sess-1', '帮我分析当前任务', expect.objectContaining({ source: 'new_session' }));
            expect(mocks.writeProjectCache).toHaveBeenCalled();
            expect(globalCreated).toHaveBeenCalledWith(expect.objectContaining({
                machineId: 'm1',
                session: expect.objectContaining({ sessionId: 'sess-1', title: '帮我分析当前任务' }),
            }));
            expect(scopeReady).toHaveBeenCalledTimes(1);
            // Completed submission clears so re-opening this scope later always starts a clean draft.
            expect(getGoalDraftSubmission(scopeKey)).toBeNull();
        },
    );

    it('retries from bind failure without spawning a duplicate session', async () => {
        const scopeKey = buildGoalDraftScopeKey('m1', projectTarget);
        mocks.bindGoalSessionAssociation.mockRejectedValueOnce(new Error('temporary RPC timeout'));

        const first = await submitGoalDraft({
            scopeKey,
            machineId: 'm1',
            target: projectTarget,
            text: '整理目标',
            prompt: '整理目标',
            agent: 'antigravity',
            images: [],
        });

        expect(first).toBe(false);
        expect(getGoalDraftSubmission(scopeKey)).toMatchObject({
            phase: 'failed',
            failure: 'bind',
            retry: 'bind',
            sessionId: 'sess-1',
        });
        expect(mocks.machineSpawnNewSession).toHaveBeenCalledTimes(1);

        mocks.bindGoalSessionAssociation.mockResolvedValueOnce({ bound: true });
        const second = await retryGoalDraftSubmission(scopeKey);
        expect(second).toBe(true);
        // No duplicate spawn occurred on retry!
        expect(mocks.machineSpawnNewSession).toHaveBeenCalledTimes(1);
        expect(mocks.sendMessage).toHaveBeenCalledTimes(1);
        expect(getGoalDraftSubmission(scopeKey)).toBeNull();
    });

    it('restores user text and attachments back to editor when spawn fails', async () => {
        const scopeKey = buildGoalDraftScopeKey('m1', projectTarget);
        mocks.machineSpawnNewSession.mockResolvedValueOnce({
            type: 'error',
            errorMessage: 'Codex account unbound',
            codexAccountErrorCode: 'codex-account-unbound',
        });
        const img = { id: 'img-1', name: 'a.png', uri: 'file:///a.png', width: 10, height: 10 } as any;

        const ok = await submitGoalDraft({
            scopeKey,
            machineId: 'm1',
            target: projectTarget,
            text: '不要丢掉这段草稿',
            prompt: '不要丢掉这段草稿',
            agent: 'codex',
            images: [img],
        });

        expect(ok).toBe(false);
        expect(getGoalDraftSubmission(scopeKey)).toMatchObject({ phase: 'failed', failure: 'spawn' });
        const restored = restoreGoalDraftSubmission(scopeKey);
        expect(restored).toBe('不要丢掉这段草稿');
        expect(getGoalDraftEditorState(scopeKey).text).toBe('不要丢掉这段草稿');
        expect(getGoalDraftEditorState(scopeKey).images).toHaveLength(1);
        expect(getGoalDraftSubmission(scopeKey)).toBeNull();
    });

    it('completes in background and updates sidebar listeners even when scope composer unmounted mid-spawn', async () => {
        const scopeKey = buildGoalDraftScopeKey('m1', projectTarget);
        let finishSpawn!: (v: any) => void;
        mocks.machineSpawnNewSession.mockReturnValueOnce(new Promise(resolve => { finishSpawn = resolve; }));

        const globalCreated = vi.fn();
        const scopeReady = vi.fn();
        const unsubGlobal = subscribeGoalDraftSessionCreated(globalCreated);
        const unsubScope = subscribeGoalDraftScopeReady(scopeKey, scopeReady);

        const pending = submitGoalDraft({
            scopeKey,
            machineId: 'm1',
            target: projectTarget,
            text: '后台继续完成',
            prompt: '后台继续完成',
            agent: 'antigravity',
            images: [],
        });

        // User switched away to another project mid-spawn: composer unmounts and unsubscribes scopeReady.
        unsubScope();

        finishSpawn({ type: 'success', sessionId: 'sess-bg' });
        mocks.sendMessage.mockResolvedValueOnce({ type: 'queued', sessionId: 'sess-bg', localIds: ['loc-bg'] });
        await pending;
        unsubGlobal();

        expect(scopeReady).not.toHaveBeenCalled();
        expect(globalCreated).toHaveBeenCalledWith(expect.objectContaining({
            session: expect.objectContaining({ sessionId: 'sess-bg' }),
        }));
        expect(getGoalDraftSubmission(scopeKey)).toBeNull();
    });

    it('dismisses a failed submission cleanly', async () => {
        const scopeKey = buildGoalDraftScopeKey('m1', projectTarget);
        mocks.machineSpawnNewSession.mockResolvedValueOnce({ type: 'error', errorMessage: 'offline' });
        await submitGoalDraft({
            scopeKey,
            machineId: 'm1',
            target: projectTarget,
            text: 'hi',
            prompt: 'hi',
            agent: 'claude',
            images: [],
        });
        expect(getGoalDraftSubmission(scopeKey)?.phase).toBe('failed');
        dismissGoalDraftSubmission(scopeKey);
        expect(getGoalDraftSubmission(scopeKey)).toBeNull();
    });

    it('passes authoritative Goal scope to discussionMessage when discussing is enabled', async () => {
        const scopeKey = buildGoalDraftScopeKey('m1', taskTarget);
        const ok = await submitGoalDraft({
            scopeKey,
            machineId: 'm1',
            target: taskTarget,
            text: '先讨论方案',
            prompt: '先讨论方案',
            agent: 'codex',
            discussing: true,
            images: [],
        });
        expect(ok).toBe(true);
        expect(mocks.discussionMessage).toHaveBeenCalledWith('先讨论方案', {
            featurePath: taskTarget.featurePath,
            taskId: taskTarget.taskId,
        });
    });

    it('handles requestToApproveDirectoryCreation by confirming and retrying with approvedNewDirectoryCreation=true', async () => {
        const scopeKey = buildGoalDraftScopeKey('m1', projectTarget);
        mocks.machineSpawnNewSession
            .mockResolvedValueOnce({ type: 'requestToApproveDirectoryCreation', directory: projectTarget.directory })
            .mockResolvedValueOnce({ type: 'success', sessionId: 'sess-dir' });
        mocks.modalConfirm.mockResolvedValueOnce(true);
        mocks.sendMessage.mockResolvedValueOnce({ type: 'queued', sessionId: 'sess-dir', localIds: ['loc-dir'] });

        const ok = await submitGoalDraft({
            scopeKey,
            machineId: 'm1',
            target: projectTarget,
            text: '创建目录后启动',
            prompt: '创建目录后启动',
            agent: 'codex',
            images: [],
        });

        expect(ok).toBe(true);
        expect(mocks.modalConfirm).toHaveBeenCalledTimes(1);
        expect(mocks.machineSpawnNewSession).toHaveBeenNthCalledWith(1, expect.objectContaining({ approvedNewDirectoryCreation: false }));
        expect(mocks.machineSpawnNewSession).toHaveBeenNthCalledWith(2, expect.objectContaining({ approvedNewDirectoryCreation: true }));
    });

    it('blocks duplicate spawn once a failed submission has sessionId and guards manual completion', async () => {
        const scopeKey = buildGoalDraftScopeKey('m1', projectTarget);
        mocks.bindGoalSessionAssociation.mockRejectedValueOnce(new Error('bind timeout'));

        await submitGoalDraft({
            scopeKey,
            machineId: 'm1',
            target: projectTarget,
            text: '防重复',
            prompt: '防重复',
            agent: 'antigravity',
            images: [],
        });

        const failed = getGoalDraftSubmission(scopeKey);
        expect(failed?.sessionId).toBe('sess-1');
        expect(canSubmitGoalDraft(failed)).toBe(false);

        // Fresh submit while failed sessionId exists must refuse to spawn a duplicate
        const dup = await submitGoalDraft({
            scopeKey,
            machineId: 'm1',
            target: projectTarget,
            text: '再发一次',
            prompt: '再发一次',
            agent: 'antigravity',
            images: [],
        });
        expect(dup).toBe(false);
        expect(mocks.machineSpawnNewSession).toHaveBeenCalledTimes(1);

        // Wrong sessionId is rejected
        expect(completeGoalDraftSubmissionManually(scopeKey, 'sess-wrong')).toBeNull();
        expect(getGoalDraftSubmission(scopeKey)?.sessionId).toBe('sess-1');

        // Matching sessionId completes with executed=false (failed before send/project)
        const completed = completeGoalDraftSubmissionManually(scopeKey, 'sess-1');
        expect(completed?.session).toMatchObject({ sessionId: 'sess-1', executed: false });
        expect(getGoalDraftSubmission(scopeKey)).toBeNull();
    });

    it('evicts cached editor drafts, attachment epochs, and submissions when switching accounts', async () => {
        const scopeA = buildGoalDraftScopeKey('m1', projectTarget);
        setGoalDraftText(scopeA, '账号 A 草稿');
        invalidateGoalDraftAttachmentEpoch(scopeA);
        expect(getGoalDraftAttachmentEpoch(scopeA)).toBe(1);

        mocks.account = { key: 'acc-2', generation: 2, serverUrl: 'https://test.paws' };
        expect(getGoalDraftEditorState(scopeA).text).toBe('');
        expect(getGoalDraftAttachmentEpoch(scopeA)).toBe(0);
    });
});
