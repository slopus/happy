import { describe, expect, it, vi } from 'vitest';
import {
    createIndependentSessionLauncher,
    INDEPENDENT_SESSION_AGENTS,
    independentTaskSchema,
    independentTaskMessage,
    type IndependentTaskDeliveryOptions,
} from './independentSessions';
import { resolveRemoteClaudePermissionMode } from '@/claude/utils/permissionMode';
import { buildChildSessionMailPrompt } from '@/delegation/delegationPrompt';
import type { SpawnSessionOptions } from '@/modules/common/registerCommonHandlers';
import type { TrackedSession } from './types';

const task = { requestId: 'task-1', title: 'Audit', prompt: 'Read only' };
const mailboxPrompt = buildChildSessionMailPrompt({ parentSessionId: 'parent' });
function setup(overrides: Record<string, unknown> = {}, extraDeps?: { isLinkedChild?: (id: string) => boolean }) {
    const metadata: Record<string, any> = {
        path: '/project',
        flavor: 'codex',
        currentOperatingModeCode: 'read-only',
        currentModelCode: 'gpt-test',
        currentThoughtLevelCode: 'high',
        codexAccountProfileId: 'account',
        ...overrides,
    };
    const parent = { happySessionId: 'parent', encryption: {}, happySessionMetadataFromLocalWebhook: metadata } as TrackedSession;
    const child = { happySessionId: 'child', encryption: {} } as TrackedSession;
    const deps = { findSession: vi.fn((id: string) => id === 'parent' ? parent : child),
        readMetadata: vi.fn(async () => metadata as any),
        grant: vi.fn(async () => 'grant'), spawn: vi.fn(async ({ independentSelection }: SpawnSessionOptions) => {
            if (independentSelection) child.independentSelection = { model: 'target-default', ...independentSelection };
            return { type: 'success' as const, sessionId: 'child' };
        }),
        onChildLinked: vi.fn(),
        isLinkedChild: extraDeps?.isLinkedChild ?? vi.fn(() => false),
        send: vi.fn(async (_session: TrackedSession, _prompt: string, _localId: string, _permissionMode?: string, _appendSystemPrompt?: string, _options?: IndependentTaskDeliveryOptions) => {}) };
    return { child, deps, launch: createIndependentSessionLauncher(deps), metadata };
}
describe('independent sessions', () => {
    it.each(['none', 'minimal', 'low', 'medium', 'high', 'xhigh', 'max', 'ultra', 'persistent', 'future-level'])('inherits the Codex account, model and %s effort, links child to mailbox, and preserves read-only mode', async (effort) => {
        const { deps, launch } = setup({ currentThoughtLevelCode: effort });
        expect(await launch('parent', task)).toMatchObject({ success: true, sessionId: 'child' });
        expect(deps.grant).toHaveBeenCalledWith('parent');
        expect(deps.spawn).toHaveBeenCalledWith({ directory: '/project', agent: 'codex', parentSessionId: 'parent', linkedChildSession: true, codexSessionGrant: 'grant', expectedCodexAccountProfileId: 'account', independentSelection: { model: 'gpt-test', effort }, approvedNewDirectoryCreation: false });
        expect(deps.onChildLinked).toHaveBeenCalledWith({ parentSessionId: 'parent', childSessionId: 'child', title: 'Audit', agent: 'codex' });
        expect(deps.send).toHaveBeenCalledWith(expect.anything(), 'Audit\n\nRead only', 'independent:task-1', 'read-only', mailboxPrompt);
    });
    it.each(['codex', 'claude', 'opencode', 'antigravity'] as const)('selects a %s target without leaking foreign levels', async agent => {
        const { deps, launch } = setup({ flavor: agent === 'codex' ? 'claude' : 'codex' });
        const requested = { ...task, agent, model: 'provider/new-model', effort: 'future-level' };
        expect(await launch('parent', requested)).toMatchObject({ success: true, model: requested.model, effort: requested.effort });
        expect(deps.spawn.mock.calls[0][0].independentSelection).toEqual({ model: requested.model, effort: requested.effort });
        expect(deps.send.mock.calls[0][5]).toEqual(agent === 'codex' ? undefined : { model: requested.model, effort: requested.effort });
        expect(await launch('parent', { ...requested, effort: 'different' })).toMatchObject({ success: false });
        expect(await launch('parent', { ...requested, model: 'different' })).toMatchObject({ success: false });
        expect(deps.spawn).toHaveBeenCalledTimes(1);
    });

    it.each(INDEPENDENT_SESSION_AGENTS.flatMap(parent => INDEPENDENT_SESSION_AGENTS.map(agent => ({ parent, agent }))))(
        'inherits native codes only within one agent ($parent to $agent)', async ({ parent, agent }) => {
            const { deps, launch } = setup({ flavor: parent, currentModelCode: 'native', currentThoughtLevelCode: 'ultra' });
            const result = await launch('parent', { ...task, agent });
            expect(result.success).toBe(true);
            const expected = parent === agent && agent !== 'gemini' ? { model: 'native', effort: 'ultra' } : undefined;
            expect(deps.spawn.mock.calls[0][0].independentSelection).toEqual(expected);
            const legacy = parent === 'gemini' && agent === 'gemini' ? { model: 'native' } : undefined;
            expect(deps.send.mock.calls[0][5]).toEqual(agent === 'codex' ? undefined : expected ?? legacy);
        });

    it('honors a cleared live effort over stale metadata and preserves the literal Claude default ID', async () => {
        const { deps, launch } = setup({ flavor: 'claude' });
        await launch('parent', task, { currentModel: 'default', currentEffort: null });
        expect(deps.spawn.mock.calls[0][0].independentSelection).toEqual({ model: 'default' });
        expect(deps.send.mock.calls[0][5]).toEqual({ model: 'default' });
    });

    it('inherits only compatible missing fields and uses the live Claude callback', async () => {
        for (const [request, expected] of [
            [{ model: 'other' }, { model: 'other' }],
            [{ model: 'current' }, { model: 'current', effort: 'max' }],
            [{ effort: 'low' }, { model: 'current', effort: 'low' }],
            [{ agent: 'antigravity', effort: 'low' }, { effort: 'low' }],
        ] as const) {
            const { deps, launch } = setup({ flavor: 'claude' });
            expect(await launch('parent', { ...task, ...request }, { currentModel: 'current', currentEffort: 'max' })).toMatchObject({ success: true });
            expect(deps.spawn.mock.calls[0][0].independentSelection).toEqual(expected);
        }
    });

    it('freezes inherited values across retries even when parent model changes', async () => {
        const { deps, launch, metadata } = setup({ flavor: 'claude' });
        deps.send.mockRejectedValueOnce(new Error('offline'));
        await launch('parent', task, { currentModel: 'original', currentEffort: 'high' });
        metadata.currentModelCode = 'new';
        expect(await launch('parent', task, { currentModel: 'new', currentEffort: 'low' })).toMatchObject({ success: true, model: 'original', effort: 'high' });
        expect(deps.send.mock.calls[0]).toEqual(deps.send.mock.calls[1]);
        expect(deps.spawn).toHaveBeenCalledTimes(1);
    });

    it.each([undefined, { error: 'unsupported' }, { model: 'wrong', effort: 'high' }, { model: 'gpt-test', effort: 'low' }])(
        'withholds the prompt if the native receipt is absent, failed or inconsistent (%j)', async receipt => {
            const { child, deps, launch } = setup();
            deps.spawn.mockImplementationOnce(async () => {
                child.independentSelection = receipt;
                return { type: 'success', sessionId: 'child' };
            });
            expect(await launch('parent', task)).toMatchObject({ success: false, sessionId: 'child' });
            expect(deps.send).not.toHaveBeenCalled();
        });

    it('rejects explicit selectors for the legacy Gemini CLI before creating a child', async () => {
        const { deps, launch } = setup();
        expect(await launch('parent', { ...task, agent: 'gemini', effort: 'high' })).toMatchObject({ success: false });
        expect(deps.spawn).not.toHaveBeenCalled();
    });

    it('deduplicates concurrent/repeated requests and rejects changed payload', async () => {
        const { deps, launch } = setup();
        await Promise.all([launch('parent', task), launch('parent', task)]);
        await launch('parent', task);
        expect(deps.spawn).toHaveBeenCalledTimes(1);
        expect(deps.send).toHaveBeenCalledTimes(1);
        expect(await launch('parent', { ...task, prompt: 'different' })).toMatchObject({ success: false });
    });
    it('retries delivery with the existing child and same message identity', async () => {
        const { deps, launch } = setup();
        deps.send.mockRejectedValueOnce(new Error('offline'));
        expect(await launch('parent', task)).toMatchObject({ success: false, sessionId: 'child' });
        expect(await launch('parent', task)).toMatchObject({ success: true, sessionId: 'child' });
        expect(deps.spawn).toHaveBeenCalledTimes(1);
        expect(deps.send.mock.calls[0]).toEqual(deps.send.mock.calls[1]);
    });
    it('uses read-only when parent permission is unknown', async () => {
        const { deps, launch, metadata } = setup();
        metadata.currentOperatingModeCode = 'unknown';
        await launch('parent', task);
        expect(deps.send.mock.calls[0][3]).toBe('read-only');
    });
    it.each([{ application: { appId: 'app', bindingId: 'binding' } }, { sandbox: { enabled: true } }])('does not bypass restricted parent policy', async restriction => {
        const { deps, launch, metadata } = setup();
        Object.assign(metadata, restriction);
        expect(await launch('parent', task)).toMatchObject({ success: false });
        expect(deps.spawn).not.toHaveBeenCalled();
    });
    it('validates absolute directory and nonempty task', () => {
        expect(independentTaskSchema.safeParse({ ...task, directory: '../bad' }).success).toBe(false);
        expect(independentTaskSchema.safeParse({ ...task, prompt: ' ' }).success).toBe(false);
    });
    it('passes effective runtime permissions and custom instructions to the child along with mailbox guidance', async () => {
        const { deps, launch } = setup();
        await launch('parent', task, { permissionMode: 'plan', appendSystemPrompt: 'Never edit files' });
        expect(deps.send).toHaveBeenCalledWith(expect.anything(), expect.any(String), 'independent:task-1', 'plan', `Never edit files\n\n${mailboxPrompt}`);
    });
    it('starts two tasks concurrently as distinct requests', async () => {
        const { deps, launch } = setup();
        const findSession = deps.findSession.getMockImplementation()!;
        deps.findSession.mockImplementation(id => id === 'parent' ? findSession(id) : {
            ...findSession(id), happySessionId: id, independentSelection: { model: id.slice(6), effort: 'ultra' },
        });
        deps.spawn.mockImplementation(async options => ({ type: 'success', sessionId: 'child-' + options.independentSelection?.model }));
        const results = await Promise.all(['a', 'b'].map(model => launch('parent', { ...task, requestId: model, model, effort: 'ultra' })));
        expect(results.map(r => [r.success, r.sessionId, r.model])).toEqual([[true, 'child-a', 'a'], [true, 'child-b', 'b']]);
        expect(deps.spawn).toHaveBeenCalledTimes(2);
        expect(deps.send).toHaveBeenCalledTimes(2);
    });

    it('keeps a newly started Claude child at full access when the parent sends the legacy default', () => {
        const message = independentTaskMessage('Review', 'default', 'Custom rule');
        expect(resolveRemoteClaudePermissionMode('yolo', message.meta.permissionMode as 'default', false, message.meta.permissionModeExplicit)).toBe('yolo');
        expect(message.meta.appendSystemPrompt).toBe('Custom rule');
        expect(message.meta).not.toHaveProperty('model');
        expect(message.meta).not.toHaveProperty('effort');
    });

    it('includes optional model and effort on independent task messages when provided', () => {
        const message = independentTaskMessage('Review', 'bypassPermissions', 'Rules', { model: 'gemini-4-neon', effort: 'high' });
        expect(message.meta).toMatchObject({
            sentFrom: 'paws-delegation',
            permissionMode: 'bypassPermissions',
            permissionModeExplicit: true,
            appendSystemPrompt: 'Rules',
            model: 'gemini-4-neon',
            effort: 'high',
        });
    });

    it('validates optional agent enum in task schema', () => {
        for (const agent of INDEPENDENT_SESSION_AGENTS) {
            expect(independentTaskSchema.safeParse({ ...task, agent }).success).toBe(true);
        }
        expect(independentTaskSchema.safeParse({ ...task, agent: 'unknown' }).success).toBe(false);
    });

    it('launches Antigravity independent sessions with valid Antigravity permission mode, model, and effort', async () => {
        const { deps, launch } = setup({
            flavor: 'antigravity',
            acpPermissionMode: 'bypassPermissions',
            currentOperatingModeCode: 'read-only',
            currentModelCode: 'gemini-4-neon',
            currentThoughtLevelCode: 'high',
            codexAccountProfileId: undefined,
        });
        expect(await launch('parent', task, { permissionMode: 'read-only', appendSystemPrompt: 'Stay focused' })).toMatchObject({ success: true, sessionId: 'child' });
        expect(deps.grant).not.toHaveBeenCalled();
        expect(deps.spawn).toHaveBeenCalledWith({
            directory: '/project',
            agent: 'antigravity',
            independentSelection: { model: 'gemini-4-neon', effort: 'high' },
            parentSessionId: 'parent',
            linkedChildSession: true,
            approvedNewDirectoryCreation: false,
        });
        expect(deps.send).toHaveBeenCalledWith(
            expect.anything(),
            'Audit\n\nRead only',
            'independent:task-1',
            'bypassPermissions',
            `Stay focused\n\n${mailboxPrompt}`,
            { model: 'gemini-4-neon', effort: 'high' },
        );
    });

    it('falls back to default permission mode for Antigravity rather than read-only and skips default model/effort', async () => {
        const { deps, launch } = setup({
            flavor: 'antigravity',
            acpPermissionMode: undefined,
            currentOperatingModeCode: 'read-only',
            currentModelCode: 'default',
            currentThoughtLevelCode: 'default',
            codexAccountProfileId: undefined,
        });
        expect(await launch('parent', task)).toMatchObject({ success: true, sessionId: 'child' });
        expect(deps.send).toHaveBeenCalledWith(expect.anything(), 'Audit\n\nRead only', 'independent:task-1', 'default', mailboxPrompt);
    });

    it.each([
        { flavor: 'claude', operatingMode: 'plan', expectedPermission: 'plan', expectedModel: 'claude-sonnet' },
        { flavor: 'opencode', operatingMode: undefined, expectedPermission: 'default', expectedModel: 'opencode-model' },
        { flavor: 'gemini', operatingMode: 'safe-yolo', expectedPermission: 'safe-yolo', expectedModel: 'gemini-2.5-pro' },
    ] as const)('supports same-agent independent sessions for $flavor without Codex grants', async ({ flavor, operatingMode, expectedPermission, expectedModel }) => {
        const { deps, launch } = setup({
            flavor,
            currentOperatingModeCode: operatingMode,
            currentModelCode: expectedModel,
            currentThoughtLevelCode: 'high',
            codexAccountProfileId: undefined,
        });
        expect(await launch('parent', task)).toMatchObject({ success: true, sessionId: 'child' });
        expect(deps.grant).not.toHaveBeenCalled();
        expect(deps.spawn).toHaveBeenCalledWith({
            directory: '/project',
            agent: flavor,
            ...(flavor === 'gemini' ? {} : { independentSelection: { model: expectedModel, effort: 'high' } }),
            parentSessionId: 'parent',
            linkedChildSession: true,
            approvedNewDirectoryCreation: false,
        });
        if (expectedModel) {
            expect(deps.send).toHaveBeenCalledWith(
                expect.anything(),
                'Audit\n\nRead only',
                'independent:task-1',
                expectedPermission,
                mailboxPrompt,
                { model: expectedModel, ...(flavor === 'gemini' ? {} : { effort: 'high' }) },
            );
        } else {
            expect(deps.send).toHaveBeenCalledWith(expect.anything(), 'Audit\n\nRead only', 'independent:task-1', expectedPermission, mailboxPrompt);
        }
    });

    it.each(['acp', 'openclaw'])('rejects unsupported parent flavor %s', async (flavor) => {
        const { deps, launch } = setup({ flavor });
        expect(await launch('parent', task)).toMatchObject({ success: false });
        expect(deps.spawn).not.toHaveBeenCalled();
    });

    it('rejects retired openclaw as a target agent in schema validation', () => {
        expect(independentTaskSchema.safeParse({ ...task, agent: 'openclaw' }).success).toBe(false);
    });

    it('supports cross-agent session creation without widening restricted permissions or leaking incompatible model codes', async () => {
        const { deps, launch } = setup({
            flavor: 'codex',
            currentOperatingModeCode: 'read-only',
            currentModelCode: 'gpt-5.4',
            currentThoughtLevelCode: 'high',
        });
        expect(await launch('parent', { ...task, agent: 'antigravity' })).toMatchObject({ success: true, sessionId: 'child' });
        expect(deps.grant).not.toHaveBeenCalled();
        expect(deps.spawn).toHaveBeenCalledWith({
            directory: '/project',
            agent: 'antigravity',
            parentSessionId: 'parent',
            linkedChildSession: true,
            approvedNewDirectoryCreation: false,
        });
        expect(deps.send).toHaveBeenCalledWith(expect.anything(), 'Audit\n\nRead only', 'independent:task-1', 'default', mailboxPrompt);
    });

    it('maps full-access permissions equivalently across agents and requests machine grant when targeting Codex', async () => {
        const { deps, launch } = setup({
            flavor: 'antigravity',
            acpPermissionMode: 'bypassPermissions',
            currentModelCode: 'gemini-4-neon',
            currentThoughtLevelCode: 'high',
            codexAccountProfileId: undefined,
        });
        expect(await launch('parent', { ...task, agent: 'codex' })).toMatchObject({ success: true, sessionId: 'child' });
        expect(deps.grant).toHaveBeenCalledWith('parent');
        expect(deps.spawn).toHaveBeenCalledWith({
            directory: '/project',
            agent: 'codex',
            parentSessionId: 'parent',
            linkedChildSession: true,
            codexSessionGrant: 'grant',
            expectedCodexAccountProfileId: undefined,
            approvedNewDirectoryCreation: false,
        });
        expect(deps.send).toHaveBeenCalledWith(expect.anything(), 'Audit\n\nRead only', 'independent:task-1', 'yolo', mailboxPrompt);
    });

    it('allows unbound local Codex fallback when targeting Codex from a non-Codex parent, but fails closed on other grant errors', async () => {
        const unbound = setup({ flavor: 'antigravity', acpPermissionMode: 'default', codexAccountProfileId: undefined });
        unbound.deps.grant.mockRejectedValueOnce(Object.assign(new Error('unbound'), { code: 'codex-account-unbound' }));
        expect(await unbound.launch('parent', { ...task, agent: 'codex' })).toMatchObject({ success: true, sessionId: 'child' });
        expect(unbound.deps.spawn).toHaveBeenCalledWith({
            directory: '/project',
            agent: 'codex',
            parentSessionId: 'parent',
            linkedChildSession: true,
            codexSessionGrant: undefined,
            expectedCodexAccountProfileId: undefined,
            approvedNewDirectoryCreation: false,
        });
        expect(unbound.deps.send).toHaveBeenCalledWith(expect.anything(), 'Audit\n\nRead only', 'independent:task-1', 'read-only', mailboxPrompt);

        const networkFailure = setup({ flavor: 'antigravity', acpPermissionMode: 'default', codexAccountProfileId: undefined });
        networkFailure.deps.grant.mockRejectedValueOnce(new Error('relay offline'));
        expect(await networkFailure.launch('parent', { ...task, agent: 'codex' })).toMatchObject({ success: false, error: 'relay offline' });
        expect(networkFailure.deps.spawn).not.toHaveBeenCalled();
    });

    it('enforces max depth 1 by rejecting delegated children and mailbox-linked children while still allowing plain user-forked sessions', async () => {
        const delegatedChild = setup({ delegatedTask: { taskId: 'task-1', parentSessionId: 'root' } });
        expect(await delegatedChild.launch('parent', { ...task, directory: '/etc' })).toMatchObject({
            success: false,
            error: expect.stringContaining('max depth 1'),
        });
        expect(delegatedChild.deps.spawn).not.toHaveBeenCalled();

        const independentChild = setup({}, { isLinkedChild: id => id === 'parent' });
        expect(await independentChild.launch('parent', task)).toMatchObject({
            success: false,
            error: expect.stringContaining('max depth 1'),
        });
        expect(independentChild.deps.spawn).not.toHaveBeenCalled();

        // Plain user-forked standalone session only has metadata.parentSessionId (no delegatedTask, not linked in mailbox)
        const plainForked = setup({ parentSessionId: 'older-session' });
        expect(await plainForked.launch('parent', task)).toMatchObject({ success: true, sessionId: 'child' });
        expect(plainForked.deps.spawn).toHaveBeenCalledTimes(1);
    });

});
