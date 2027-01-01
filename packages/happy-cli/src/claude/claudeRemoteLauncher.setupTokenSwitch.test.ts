import { randomUUID, createHash } from 'node:crypto';
import { TurnInputEvidence, type EvidenceBatch } from '@/api/turnInputEvidence';
import { closeClaudeTurnWithStatus, mapClaudeLogMessageToSessionEnvelopes, mapClaudeChannelFinalAnswer,
    failClaudeLaunchTurn, type ClaudeSessionProtocolState } from './utils/sessionProtocolMapper';
import { createEnvelope, type SessionEnvelope, type SessionTurnEndStatus, type InputEvidenceV1 } from '@slopus/happy-wire';
import type { RawJSONLines } from './types';
import { formatSetupTokenBinding, sharedMachineSetupTokenAuthority } from '@/daemon/sessionEnv';
import { readPersonalClaudeCredential } from './personalClaudeCredential';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { query, type SDKUserMessage } from '@anthropic-ai/claude-agent-sdk';
import { BACKGROUND_WORK_STOPPED_FOR_RESTART_NOTICE, CREDENTIAL_RESTART_EXIT_BUDGET_MS, claudeRemoteLauncher } from './claudeRemoteLauncher';
import type { Session } from './session';
import type { EnhancedMode } from './loop';
import { MessageQueue2 } from '@/utils/MessageQueue2';
import { hashObject } from '@/utils/deterministicJson';
import { requestSetupTokenCapacity, requestSetupTokenStart, requestSetupTokenRebind, requestSetupTokenRelease, reportSetupTokenActivity, reportSetupTokenUsage, requestSetupTokenAvailability, returnFromPersonalClaude } from '@/daemon/controlClient';
import { wrapClientTurnPrompt } from '@slopus/happy-wire';
import { APPLY_REQUIRED_NOTICE, CONTINUE_PROMPT, RESUME_REBOUND_NOTICE, START_BUDGET_SWITCHED_NOTICE, SWITCHED_NOTICE, UNASSIGNED_NOTICE, USAGE_LIMIT_STOPPED_NOTICE } from './setupTokenAccountSwitching';
import { PERSONAL_RECHECK_NOTICE, PERSONAL_RENEWED_CONTINUE_PROMPT } from './personalClaudeFallback';
import { claudeCheckSession } from './utils/claudeCheckSession';
import { CAPACITY_RESTART_NOTICE, describeClaudeLaunchFailure, PERSONAL_CLAUDE_BLOCKED_NOTICE } from './utils/launchFailureMessage';
import { configuration } from '@/configuration';
import { mkdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';

vi.mock('@anthropic-ai/claude-agent-sdk', async (original) => ({
    ...await original<typeof import('@anthropic-ai/claude-agent-sdk')>(),
    query: vi.fn(),
}));
// The Claude conversation file lives in the provider's config directory, which a test does not have.
vi.mock('./utils/claudeCheckSession', () => ({ claudeCheckSession: vi.fn(() => true) }));
vi.mock('@/daemon/controlClient', async (original) => ({
    ...await original<typeof import('@/daemon/controlClient')>(),
    requestSetupTokenStart: vi.fn(async () => ({ state: 'allowed', validForMs: 15000 })),
    requestSetupTokenCapacity: vi.fn(),
    requestSetupTokenAvailability: vi.fn(), returnFromPersonalClaude: vi.fn(),
    requestSetupTokenRelease: vi.fn(async () => ({ ok: false, reason: 'ASSIGNED' })),
    reportSetupTokenUsage: vi.fn(async () => {}),
    reportSetupTokenActivity: vi.fn(async () => ({ ok: true })),
    requestSetupTokenRebind: vi.fn(async () => ({ ok: true, environment: {
        CLAUDE_CODE_OAUTH_TOKEN: 'sk-ant-oat01-second', HAPPY_AI_AUTH_SETUP_TOKEN_BINDING: '{"account":"second"}' } })),
}));

vi.mock('./personalClaudeCredential', () => ({ readPersonalClaudeCredential: vi.fn() }));
const saved = { source: process.env.HAPPY_AI_AUTH_SOURCE, token: process.env.CLAUDE_CODE_OAUTH_TOKEN, binding: process.env.HAPPY_AI_AUTH_SETUP_TOKEN_BINDING };
beforeEach(() => {
    process.env.CLAUDE_CODE_OAUTH_TOKEN = 'sk-ant-oat01-first';
    process.env.HAPPY_AI_AUTH_SETUP_TOKEN_BINDING = '{"account":"first"}';
});
afterEach(() => {
    for (const [key, value] of [['HAPPY_AI_AUTH_SOURCE', saved.source], ['CLAUDE_CODE_OAUTH_TOKEN', saved.token], ['HAPPY_AI_AUTH_SETUP_TOKEN_BINDING', saved.binding]] as const) {
        if (value === undefined) delete process.env[key]; else process.env[key] = value;
    }
    vi.clearAllMocks();
});

const assistant = (id: string) => ({ type: 'assistant', uuid: `uuid-${id}`, session_id: 'claude-1', parent_tool_use_id: null,
    message: { id, role: 'assistant', model: 'claude-sonnet-5', content: [{ type: 'text', text: 'hi' }], usage: { input_tokens: 1, output_tokens: 1 } } });
const refused = { type: 'rate_limit_event', uuid: 'rl-1', session_id: 'claude-1',
    rate_limit_info: { status: 'rejected', rateLimitType: 'five_hour', resetsAt: Math.floor(Date.now() / 1000) + 3600 } };

function attachInputEvidence(client: {
    sendClaudeSessionMessage: ReturnType<typeof vi.fn>; setPendingTurnRequestId: ReturnType<typeof vi.fn>;
    sendFinalAnswerForChannelTurn: ReturnType<typeof vi.fn>; closeClaudeSessionTurn: ReturnType<typeof vi.fn>;
    failClaudeLaunchTurn?: ReturnType<typeof vi.fn>;
}) {
    const events: SessionEnvelope[] = [];
    const tracker = new TurnInputEvidence('host', event => events.push(event));
    const state: ClaudeSessionProtocolState = { currentTurnId: null };
    const accept = (envelopes: SessionEnvelope[]) => {
        for (const envelope of envelopes) {
            events.push(tracker.stamp(envelope));
        }
    };
    Object.assign(client, {
        inputEvidence: tracker,
        startClaudeInputEvidence: (batch: EvidenceBatch) => { tracker.setPending(batch); },
        continueClaudeInputEvidence: (kind: InputEvidenceV1['continuation']['kind']) => { tracker.continuePending(kind); },
    });
    client.setPendingTurnRequestId.mockImplementation((id: string | null) => { state.pendingRequestId = id; });
    client.sendClaudeSessionMessage.mockImplementation((body: RawJSONLines) => accept(mapClaudeLogMessageToSessionEnvelopes(body, state).envelopes));
    client.sendFinalAnswerForChannelTurn.mockImplementation((text: string) => {
        const mapped = mapClaudeChannelFinalAnswer(state, text).envelopes;
        accept(mapped.length || !text.trim() ? mapped : (state.currentTurnId ? [createEnvelope('agent', { t: 'final-answer', text }, { turn: state.currentTurnId })] : [tracker.unmappedFinalEvidence()]));
    });
    client.closeClaudeSessionTurn.mockImplementation((status: SessionTurnEndStatus) => {
        const mapped = closeClaudeTurnWithStatus(state, status).envelopes;
        if (!mapped.length) tracker.setPending(null);
        accept(mapped);
    });
    client.failClaudeLaunchTurn?.mockImplementation(() => {
        const mapped = failClaudeLaunchTurn(state).envelopes;
        accept(mapped);
    });
    return { events, tracker };
}

describe('setup-token account switch in the remote launcher (Saycode specs/claude-setup-token-account-selection)', () => {
    // Saycode specs/managed-account-session-continuation — the daemon moved this conversation at resume.
    it('records once that a resumed conversation moved onto another organization account', async () => {
        process.env.HAPPY_SETUP_TOKEN_RESUME_REBOUND = '1';
        const queue = new MessageQueue2<EnhancedMode>(hashObject);
        const handlers = new Map<string, () => Promise<unknown>>();
        const client = {
            sessionId: 'happy-session-1',
            rpcHandlerManager: { registerHandler: (name: string, handler: () => Promise<unknown>) => handlers.set(name, handler) },
            updateAgentState: vi.fn(), updateMetadata: vi.fn(), getMetadata: () => ({}),
            setClaudeRuntimeAccount: vi.fn(), sendClaudeSessionMessage: vi.fn(), sendStreamDelta: vi.fn(),
            setPendingTurnRequestId: vi.fn(), sendFinalAnswerForChannelTurn: vi.fn(),
            applyClaudeTurnResult: vi.fn(), noteContextUsageSignal: vi.fn(), closeClaudeSessionTurn: vi.fn(), sendSessionEvent: vi.fn(),
        };
        vi.mocked(query).mockImplementation(({ prompt }) => Object.assign((async function* () {
            yield { type: 'system', subtype: 'init', session_id: '', tools: [], mcp_servers: [], apiKeySource: 'none' };
            for await (const _message of prompt as AsyncIterable<SDKUserMessage>) {
                yield assistant('msg-1');
                yield { type: 'result', subtype: 'success', result: 'done', is_error: false, uuid: 'result-1' };
                void handlers.get('switch')!();
                return;
            }
        })(), { mcpServerStatus: async () => [], setPermissionMode: async () => {} }) as unknown as ReturnType<typeof query>);
        queue.push('hello', { permissionMode: 'default', model: 'claude-sonnet-5' });
        const session = {
            lessonReviewLifecycle: { controller: new AbortController(), completedAssistantTurns: 0 }, cancelLessonReview: vi.fn(),
            sessionId: 'claude-1', path: process.cwd(), queue, client, mcpServers: {},
            api: { push: () => ({ sendSessionNotification: vi.fn() }) },
            consumeOneTimeFlags: vi.fn(), onThinkingChange: vi.fn(), onAbort: vi.fn(),
        };

        await claudeRemoteLauncher(session as unknown as Session);

        const notices = client.sendSessionEvent.mock.calls.filter(([event]) => event.setupTokenRotation?.state === 'resume-rebound');
        expect(notices).toEqual([[{ type: 'message', message: RESUME_REBOUND_NOTICE, setupTokenRotation: { version: 1, state: 'resume-rebound' } }]]);
        expect(process.env.HAPPY_SETUP_TOKEN_RESUME_REBOUND).toBeUndefined();
    });
    it.each([false, true])('holds the actual SDK input until start admission is granted (wait=%s)', async (waiting) => {
        let admit!: (value: { state: 'allowed'; validForMs: number }) => void;
        if (waiting) vi.mocked(requestSetupTokenStart).mockResolvedValueOnce({ state: 'wait', retryAfterMs: 15, preferredAccountIds: [] });
        vi.mocked(requestSetupTokenStart).mockImplementationOnce(() => new Promise(resolve => { admit = resolve; }));
        const inputs = vi.fn();
        const queue = new MessageQueue2<EnhancedMode>(hashObject);
        const handlers = new Map<string, () => Promise<unknown>>();
        const client = {
            sessionId: 'happy-session-1',
            rpcHandlerManager: { registerHandler: (name: string, handler: () => Promise<unknown>) => handlers.set(name, handler) },
            updateAgentState: vi.fn(), updateMetadata: vi.fn(), getMetadata: () => ({}),
            setClaudeRuntimeAccount: vi.fn(), sendClaudeSessionMessage: vi.fn(), sendStreamDelta: vi.fn(),
            setPendingTurnRequestId: vi.fn(), sendFinalAnswerForChannelTurn: vi.fn(),
            applyClaudeTurnResult: vi.fn(), noteContextUsageSignal: vi.fn(), closeClaudeSessionTurn: vi.fn(), sendSessionEvent: vi.fn(),
        };
        vi.mocked(query).mockImplementation(({ prompt }) => Object.assign((async function* () {
            yield { type: 'system', subtype: 'init', session_id: '', tools: [], mcp_servers: [], apiKeySource: 'none' };
            for await (const _message of prompt as AsyncIterable<SDKUserMessage>) {
                inputs();
                yield assistant('msg-1');
                yield { type: 'result', subtype: 'success', result: 'done', is_error: false, uuid: 'result-1' };
                void handlers.get('switch')!();
                return;
            }
        })(), { mcpServerStatus: async () => [], setPermissionMode: async () => {} }) as unknown as ReturnType<typeof query>);
        queue.push('hello', { permissionMode: 'default', model: 'claude-sonnet-5' });
        const session = {
            lessonReviewLifecycle: { controller: new AbortController(), completedAssistantTurns: 0 }, cancelLessonReview: vi.fn(),
            sessionId: 'claude-1', path: process.cwd(), queue, client, mcpServers: {},
            api: { push: () => ({ sendSessionNotification: vi.fn() }) },
            consumeOneTimeFlags: vi.fn(), onThinkingChange: vi.fn(), onAbort: vi.fn(),
        };

        const running = claudeRemoteLauncher(session as unknown as Session);
        await vi.waitFor(() => expect(requestSetupTokenStart).toHaveBeenCalledTimes(waiting ? 2 : 1));
        const progress = () => client.sendSessionEvent.mock.calls.map(([event]) => event.setupTokenAdmission).filter(Boolean);
        expect(progress()).toEqual(waiting ? ['start-budget'] : []);
        expect(inputs).not.toHaveBeenCalled();
        admit({ state: 'allowed', validForMs: 15000 });
        await running;
        expect(inputs).toHaveBeenCalledTimes(1);
        expect(progress()).toEqual(waiting ? ['start-budget', 'clear'] : []);
    });
    // Saycode specs/shared-pc-start-budget — an unbound shared-PC session asks with its shared-account authority.
    function sharedSessionFixture(inputs: () => void) {
        delete process.env.HAPPY_AI_AUTH_SETUP_TOKEN_BINDING;
        process.env.HAPPY_AI_AUTH_SETUP_TOKEN_LEGACY_SHARED = '1';
        process.env.HAPPY_AI_AUTH_SETUP_TOKEN_SHARED_ACCOUNT = '00000000-0000-4000-8000-00000000000a';
        const queue = new MessageQueue2<EnhancedMode>(hashObject);
        const handlers = new Map<string, () => Promise<unknown>>();
        const client = {
            sessionId: 'happy-session-1', rpcHandlerManager: { registerHandler: (name: string, handler: () => Promise<unknown>) => handlers.set(name, handler) },
            updateAgentState: vi.fn(), updateMetadata: vi.fn(), getMetadata: () => ({}),
            setClaudeRuntimeAccount: vi.fn(), sendClaudeSessionMessage: vi.fn(), sendStreamDelta: vi.fn(),
            setPendingTurnRequestId: vi.fn(), sendFinalAnswerForChannelTurn: vi.fn(),
            failClaudeLaunchTurn: vi.fn(() => { void handlers.get('switch')!(); }),
            applyClaudeTurnResult: vi.fn(), noteContextUsageSignal: vi.fn(), closeClaudeSessionTurn: vi.fn(), sendSessionEvent: vi.fn(),
        };
        vi.mocked(query).mockImplementation(({ prompt }) => Object.assign((async function* () {
            yield { type: 'system', subtype: 'init', session_id: '', tools: [], mcp_servers: [], apiKeySource: 'none' };
            for await (const _message of prompt as AsyncIterable<SDKUserMessage>) {
                inputs();
                yield assistant('msg-1');
                yield { type: 'result', subtype: 'success', result: 'done', is_error: false, uuid: 'result-1' };
                // Leave the remote launcher once the turn is done, as a user switching to local mode would.
                void handlers.get('switch')!();
                return;
            }
        })(), { mcpServerStatus: async () => [], setPermissionMode: async () => {} }) as unknown as ReturnType<typeof query>);
        queue.push('hello', { permissionMode: 'default', model: 'claude-sonnet-5' });
        return {
            lessonReviewLifecycle: { controller: new AbortController(), completedAssistantTurns: 0 }, cancelLessonReview: vi.fn(),
            sessionId: 'claude-1', path: process.cwd(), queue, client, mcpServers: {},
            api: { push: () => ({ sendSessionNotification: vi.fn() }) },
            consumeOneTimeFlags: vi.fn(), onThinkingChange: vi.fn(), onAbort: vi.fn(),
        };
    }
    it.each([false, true])('claims a proved human input before SDK startup and bypasses the old start budget (capacity wait: %s)', async (waiting) => {
        const inputs = vi.fn(), session = sharedSessionFixture(inputs);
        const actor = { companyId: 'org-a', machineId: 'pc-a', sessionId: session.client.sessionId,
            requestId: randomUUID(), contentHash: createHash('sha256').update('hello').digest('hex'), proof: 'signed.proof' };
        session.queue.queue.length = 0;
        session.queue.push('hello', { permissionMode: 'default', setupTokenCapacityActor: actor });
        let reserves = 0;
        // The policy is on: the combined turn admission answers `required` and the input goes through reserve and claim.
        vi.mocked(requestSetupTokenCapacity).mockImplementation(async (_session, _binding, operation, _actor, _runtime, extra) => {
            if (operation === 'turn') return { state: 'required' };
            if (operation === 'reserve' && waiting && !reserves++) return { state: 'wait', reason: 'capacity', retryAfterMs: 10 };
            if (operation === 'reserve') return { state: 'reserved', managedAccountId: '00000000-0000-4000-8000-00000000000a', credentialGeneration: 1, epoch: 1, validForMs: 15000 };
            return { state: operation === 'claim' ? 'claimed' : operation === 'finish' ? 'finished' : String(extra?.deliveryState) };
        });
        try {
            await claudeRemoteLauncher(session as unknown as Session);
            expect(inputs).toHaveBeenCalledOnce();
            const progress = session.client.sendSessionEvent.mock.calls.map(([event]) => event.setupTokenAdmission).filter(Boolean);
            expect(progress).toEqual(waiting ? ['capacity', 'clear'] : []);
            expect(requestSetupTokenStart).not.toHaveBeenCalled();
            const calls = vi.mocked(requestSetupTokenCapacity).mock.calls;
            expect(calls.map(call => call[2])).toEqual(['turn', ...(waiting ? ['reserve'] : []), 'reserve', 'claim', 'delivery', 'delivery', 'finish']);
            const claim = calls.findIndex(call => call[2] === 'claim');
            expect(vi.mocked(requestSetupTokenCapacity).mock.invocationCallOrder[claim]).toBeLessThan(vi.mocked(query).mock.invocationCallOrder[0]);
        } finally {
            delete process.env.HAPPY_AI_AUTH_SETUP_TOKEN_LEGACY_SHARED;
            delete process.env.HAPPY_AI_AUTH_SETUP_TOKEN_SHARED_ACCOUNT;
        }
    });
    // A daemon restart made one background capacity report fail; every later turn of the conversation failed on it.
    it('admits the next turn after a background capacity report failed once', async () => {
        const inputs = vi.fn(), session = sharedSessionFixture(inputs);
        const actor = (text: string) => ({ companyId: 'org-a', machineId: 'pc-a', sessionId: session.client.sessionId,
            requestId: randomUUID(), contentHash: createHash('sha256').update(text).digest('hex'), proof: 'signed.proof' });
        session.queue.queue.length = 0;
        session.queue.push('hello', { permissionMode: 'default', setupTokenCapacityActor: actor('hello') });
        let reportFailed = false;
        vi.mocked(requestSetupTokenCapacity).mockImplementation(async (_session, _binding, operation, _actor, _runtime, extra) => {
            if (operation === 'reserve') return { state: 'reserved', managedAccountId: '00000000-0000-4000-8000-00000000000a', credentialGeneration: 1, epoch: 1, validForMs: 15000 };
            if (operation === 'delivery' && extra?.deliveryState === 'result' && !reportFailed) { reportFailed = true; throw new Error('CAPACITY_UNAVAILABLE'); }
            return { state: operation === 'claim' ? 'claimed' : operation === 'finish' ? 'finished' : String(extra?.deliveryState) };
        });
        vi.mocked(query).mockImplementation(({ prompt }) => Object.assign((async function* () {
            yield { type: 'system', subtype: 'init', session_id: '', tools: [], mcp_servers: [], apiKeySource: 'none' };
            for await (const _message of prompt as AsyncIterable<SDKUserMessage>) {
                inputs();
                yield assistant(`msg-${inputs.mock.calls.length}`);
                yield { type: 'result', subtype: 'success', result: 'done', is_error: false, uuid: `result-${inputs.mock.calls.length}` };
                // Claude Code is idle again: the turn's capacity run is finished.
                yield { type: 'system', subtype: 'background_tasks_changed', tasks: [] };
                if (inputs.mock.calls.length === 1) session.queue.push('next', { permissionMode: 'default', setupTokenCapacityActor: actor('next') });
                else { void handlers.get('switch')!(); return; }
            }
        })(), { mcpServerStatus: async () => [], setPermissionMode: async () => {} }) as unknown as ReturnType<typeof query>);
        const handlers = new Map<string, () => Promise<unknown>>();
        session.client.rpcHandlerManager = { registerHandler: (name: string, handler: () => Promise<unknown>) => handlers.set(name, handler) };
        session.client.failClaudeLaunchTurn = vi.fn(() => { void handlers.get('switch')!(); });
        try {
            await claudeRemoteLauncher(session as unknown as Session);
            expect(reportFailed).toBe(true);
            expect(inputs).toHaveBeenCalledTimes(2);
            expect(session.client.failClaudeLaunchTurn).not.toHaveBeenCalled();
        } finally {
            delete process.env.HAPPY_AI_AUTH_SETUP_TOKEN_LEGACY_SHARED;
            delete process.env.HAPPY_AI_AUTH_SETUP_TOKEN_SHARED_ACCOUNT;
        }
    });
    // aplus-dev-studio specs/setup-token-turn-admission: one round trip instead of reserve, start, observe and delivery.
    it('starts the provider after one combined turn admission when the policy is off', async () => {
        const inputs = vi.fn(), session = sharedSessionFixture(inputs);
        const actor = { companyId: 'org-a', machineId: 'pc-a', sessionId: session.client.sessionId,
            requestId: randomUUID(), contentHash: createHash('sha256').update('hello').digest('hex'), proof: 'signed.proof' };
        session.queue.queue.length = 0;
        session.queue.push('hello', { permissionMode: 'default', setupTokenCapacityActor: actor });
        vi.mocked(requestSetupTokenCapacity).mockImplementation(async (_session, _binding, operation, _actor, _runtime, extra) =>
            operation === 'turn' ? { state: 'attempting', validForMs: 15000, seq: extra?.seq as number }
                : { state: operation === 'finish' ? 'finished' : String(extra?.deliveryState) });
        try {
            await claudeRemoteLauncher(session as unknown as Session);
            expect(inputs).toHaveBeenCalledOnce();
            expect(requestSetupTokenStart).not.toHaveBeenCalled();
            const calls = vi.mocked(requestSetupTokenCapacity).mock.calls;
            expect(calls.map(call => call[2])).toEqual(['turn', 'delivery', 'finish']);
            expect(vi.mocked(requestSetupTokenCapacity).mock.invocationCallOrder[0]).toBeLessThan(vi.mocked(query).mock.invocationCallOrder[0]);
        } finally {
            delete process.env.HAPPY_AI_AUTH_SETUP_TOKEN_LEGACY_SHARED;
            delete process.env.HAPPY_AI_AUTH_SETUP_TOKEN_SHARED_ACCOUNT;
        }
    });
    it('moves off an exhausted account on a combined turn refusal and runs the input once on the next one', async () => {
        const inputs = vi.fn(), session = sharedSessionFixture(inputs);
        delete process.env.HAPPY_AI_AUTH_SETUP_TOKEN_LEGACY_SHARED;
        delete process.env.HAPPY_AI_AUTH_SETUP_TOKEN_SHARED_ACCOUNT;
        process.env.HAPPY_AI_AUTH_SETUP_TOKEN_BINDING = '{"account":"first"}';
        const providers: Array<string | undefined> = [];
        const original = vi.mocked(query).getMockImplementation()!;
        vi.mocked(query).mockImplementation(options => { providers.push(process.env.CLAUDE_CODE_OAUTH_TOKEN); return original(options); });
        const actor = { companyId: 'org-a', machineId: 'pc-a', sessionId: session.client.sessionId,
            requestId: randomUUID(), contentHash: createHash('sha256').update('hello').digest('hex'), proof: 'signed.proof' };
        session.queue.queue.length = 0;
        session.queue.push('hello', { permissionMode: 'default', setupTokenCapacityActor: actor });
        vi.mocked(requestSetupTokenCapacity)
            .mockResolvedValueOnce({ state: 'refused', stage: 'start', error: 'START_ACCOUNT_EXHAUSTED', status: 409 } as never)
            .mockImplementation(async (_session, _binding, operation, _actor, _runtime, extra) =>
                operation === 'turn' ? { state: 'attempting', validForMs: 15000, seq: extra?.seq as number }
                    : { state: operation === 'finish' ? 'finished' : String(extra?.deliveryState) });
        await claudeRemoteLauncher(session as unknown as Session);
        expect(requestSetupTokenRebind).toHaveBeenCalledWith('happy-session-1', '{"account":"first"}', undefined, expect.any(AbortSignal), { startExhausted: true });
        const calls = vi.mocked(requestSetupTokenCapacity).mock.calls;
        expect(calls.filter(call => call[2] === 'turn').map(call => call[1])).toEqual(['{"account":"first"}', '{"account":"second"}']);
        expect(requestSetupTokenStart).not.toHaveBeenCalled();
        expect(providers).toEqual(['sk-ant-oat01-second']);
        expect(inputs).toHaveBeenCalledOnce();
    });
    it('reuses the warm provider across turns that differ only in setupTokenCapacityActor', async () => {
        const inputs = vi.fn(), session = sharedSessionFixture(inputs);
        const actor = (text: string) => ({ companyId: 'org-a', machineId: 'pc-a', sessionId: session.client.sessionId,
            requestId: randomUUID(), contentHash: createHash('sha256').update(text).digest('hex'), proof: 'signed.proof' });
        session.queue.queue.length = 0;
        session.queue.push('hello', { permissionMode: 'default', model: 'claude-sonnet-5', setupTokenCapacityActor: actor('hello') });
        vi.mocked(requestSetupTokenCapacity).mockImplementation(async (_session, _binding, operation, _actor, _runtime, extra) => {
            if (operation === 'reserve') return { state: 'reserved', managedAccountId: '00000000-0000-4000-8000-00000000000a', credentialGeneration: 1, epoch: 1, validForMs: 15000 };
            return { state: operation === 'claim' ? 'claimed' : operation === 'finish' ? 'finished' : String(extra?.deliveryState) };
        });
        const handlers = new Map<string, () => Promise<unknown>>();
        session.client.rpcHandlerManager = { registerHandler: (name: string, handler: () => Promise<unknown>) => handlers.set(name, handler) };
        vi.mocked(query).mockImplementation(({ prompt }) => Object.assign((async function* () {
            yield { type: 'system', subtype: 'init', session_id: '', tools: [], mcp_servers: [], apiKeySource: 'none' };
            for await (const _message of prompt as AsyncIterable<SDKUserMessage>) {
                inputs();
                yield assistant(`msg-${inputs.mock.calls.length}`);
                yield { type: 'result', subtype: 'success', result: 'done', is_error: false, uuid: `result-${inputs.mock.calls.length}` };
                yield { type: 'system', subtype: 'background_tasks_changed', tasks: [] };
                if (inputs.mock.calls.length === 1) session.queue.push('next', { permissionMode: 'default', model: 'claude-sonnet-5', setupTokenCapacityActor: actor('next') });
                else { void handlers.get('switch')!(); return; }
            }
        })(), { mcpServerStatus: async () => [], setPermissionMode: async () => {} }) as unknown as ReturnType<typeof query>);
        try {
            await claudeRemoteLauncher(session as unknown as Session);
            expect(inputs).toHaveBeenCalledTimes(2);
            expect(query).toHaveBeenCalledTimes(1);
        } finally {
            delete process.env.HAPPY_AI_AUTH_SETUP_TOKEN_LEGACY_SHARED;
            delete process.env.HAPPY_AI_AUTH_SETUP_TOKEN_SHARED_ACCOUNT;
        }
    });
    it('holds a shared-PC turn until Studio admits its start, asked with the shared-account authority', async () => {
        let admit!: (value: { state: 'allowed'; validForMs: number }) => void;
        vi.mocked(requestSetupTokenStart).mockImplementationOnce(() => new Promise(resolve => { admit = resolve; }));
        const inputs = vi.fn();
        try {
            const running = claudeRemoteLauncher(sharedSessionFixture(inputs) as unknown as Session);
            await vi.waitFor(() => expect(requestSetupTokenStart).toHaveBeenCalledTimes(1));
            expect(vi.mocked(requestSetupTokenStart).mock.calls[0][1]).toBe(sharedMachineSetupTokenAuthority(process.env));
            expect(inputs).not.toHaveBeenCalled();
            admit({ state: 'allowed', validForMs: 15000 });
            await running;
            expect(inputs).toHaveBeenCalledTimes(1);
        } finally {
            delete process.env.HAPPY_AI_AUTH_SETUP_TOKEN_LEGACY_SHARED;
            delete process.env.HAPPY_AI_AUTH_SETUP_TOKEN_SHARED_ACCOUNT;
        }
    });
    it('does not start the SDK when a shared-PC decision cannot be obtained', async () => {
        vi.mocked(requestSetupTokenStart).mockRejectedValueOnce(new Error('SETUP_TOKEN_START_UNAVAILABLE'));
        const inputs = vi.fn();
        try {
            const session = sharedSessionFixture(inputs);
            await claudeRemoteLauncher(session as unknown as Session);
            expect(inputs).not.toHaveBeenCalled();
            expect(query).not.toHaveBeenCalled();
            expect(session.client.failClaudeLaunchTurn).toHaveBeenCalledOnce();
        } finally {
            delete process.env.HAPPY_AI_AUTH_SETUP_TOKEN_LEGACY_SHARED;
            delete process.env.HAPPY_AI_AUTH_SETUP_TOKEN_SHARED_ACCOUNT;
        }
    });
    // 2026-11-10: the PC's organization assignment was removed. Every running conversation kept the old authority in
    // its environment and failed each message with CAPACITY_HTTP_403 until its process was killed by hand.
    const capacityActor = (text: string) => ({ companyId: 'org-a', machineId: 'pc-a', sessionId: 'happy-session-1',
        requestId: randomUUID(), contentHash: createHash('sha256').update(text).digest('hex'), proof: 'signed.proof' });
    const actorMode = (actor: ReturnType<typeof capacityActor>): EnhancedMode => ({ permissionMode: 'default', setupTokenCapacityActor: actor });
    function capacityRefusedSession(reason: string) {
        const session = sharedSessionFixture(vi.fn());
        session.queue.queue.length = 0;
        session.queue.push('hello', actorMode(capacityActor('hello')));
        vi.mocked(requestSetupTokenCapacity).mockRejectedValue(new Error(reason));
        return session;
    }
    const refusedRequestIds = () => vi.mocked(requestSetupTokenCapacity).mock.calls.map(call => (call[3] as { requestId: string }).requestId);
    it('admits input that arrives while a refused generation ends, and ends the process after refusing it', async () => {
        try {
            const session = capacityRefusedSession('CAPACITY_HTTP_403');
            session.client.failClaudeLaunchTurn = vi.fn();
            const second = capacityActor('second');
            // Flushing the refused turn's pending request is part of the generation's teardown.
            session.client.setPendingTurnRequestId = vi.fn(() => {
                if (session.queue.size() === 0 && !refusedRequestIds().includes(second.requestId)) session.queue.push('second', actorMode(second));
            });
            await expect(claudeRemoteLauncher(session as unknown as Session)).resolves.toBe('exit');
            expect(refusedRequestIds()).toContain(second.requestId);
            expect(session.queue.size()).toBe(0);
            expect(session.client.failClaudeLaunchTurn).toHaveBeenCalledTimes(2);
        } finally {
            delete process.env.HAPPY_AI_AUTH_SETUP_TOKEN_LEGACY_SHARED;
            delete process.env.HAPPY_AI_AUTH_SETUP_TOKEN_SHARED_ACCOUNT;
        }
    });
    it('refuses each queued input once before ending the process', async () => {
        try {
            const session = capacityRefusedSession('CAPACITY_HTTP_403');
            session.client.failClaudeLaunchTurn = vi.fn();
            session.queue.push('second', actorMode(capacityActor('second')));
            await expect(claudeRemoteLauncher(session as unknown as Session)).resolves.toBe('exit');
            expect(session.queue.size()).toBe(0);
            expect(session.client.failClaudeLaunchTurn).toHaveBeenCalledTimes(2);
            expect(session.client.sendSessionEvent.mock.calls.filter(([event]) => event.message?.includes(CAPACITY_RESTART_NOTICE))).toHaveLength(1);
        } finally {
            delete process.env.HAPPY_AI_AUTH_SETUP_TOKEN_LEGACY_SHARED;
            delete process.env.HAPPY_AI_AUTH_SETUP_TOKEN_SHARED_ACCOUNT;
        }
    });
    it('ends a running conversation whose next input is refused after the PC assignment changed', async () => {
        try {
            const inputs = vi.fn();
            const session = sharedSessionFixture(inputs);
            session.client.failClaudeLaunchTurn = vi.fn();
            const second = capacityActor('second');
            session.queue.queue.length = 0;
            session.queue.push('hello', actorMode(capacityActor('hello')));
            vi.mocked(requestSetupTokenCapacity).mockImplementation(async (_session, _binding, operation, actor, _runtime, extra) => {
                if ((actor as { requestId: string }).requestId === second.requestId) throw new Error('CAPACITY_HTTP_403');
                if (operation === 'reserve') return { state: 'reserved', managedAccountId: '00000000-0000-4000-8000-00000000000a', credentialGeneration: 1, epoch: 1, validForMs: 15000 };
                return { state: operation === 'claim' ? 'claimed' : operation === 'finish' ? 'finished' : String(extra?.deliveryState) };
            });
            vi.mocked(query).mockImplementation(({ prompt }) => Object.assign((async function* () {
                yield { type: 'system', subtype: 'init', session_id: '', tools: [], mcp_servers: [], apiKeySource: 'none' };
                for await (const _message of prompt as AsyncIterable<SDKUserMessage>) {
                    inputs();
                    yield assistant('msg-1');
                    yield { type: 'result', subtype: 'success', result: 'done', is_error: false, uuid: 'result-1' };
                    session.queue.push('second', actorMode(second));
                }
            })(), { mcpServerStatus: async () => [], setPermissionMode: async () => {} }) as unknown as ReturnType<typeof query>);
            await expect(claudeRemoteLauncher(session as unknown as Session)).resolves.toBe('exit');
            expect(inputs).toHaveBeenCalledOnce();
            expect(session.client.failClaudeLaunchTurn).toHaveBeenCalledOnce();
            expect(session.client.sendSessionEvent).toHaveBeenCalledWith(expect.objectContaining({
                isError: true, message: expect.stringContaining(CAPACITY_RESTART_NOTICE) }));
        } finally {
            delete process.env.HAPPY_AI_AUTH_SETUP_TOKEN_LEGACY_SHARED;
            delete process.env.HAPPY_AI_AUTH_SETUP_TOKEN_SHARED_ACCOUNT;
        }
    });
    it.each(['CAPACITY_HTTP_403', 'CAPACITY_STALE_BINDING'])('ends this process after a %s refusal so the next message resolves the account again', async (reason) => {
        try {
            const session = capacityRefusedSession(reason);
            await expect(claudeRemoteLauncher(session as unknown as Session)).resolves.toBe('exit');
            expect(query).not.toHaveBeenCalled();
            expect(session.client.failClaudeLaunchTurn).toHaveBeenCalledOnce();
            expect(session.client.sendSessionEvent).toHaveBeenCalledWith(expect.objectContaining({
                isError: true, message: expect.stringContaining(CAPACITY_RESTART_NOTICE) }));
        } finally {
            delete process.env.HAPPY_AI_AUTH_SETUP_TOKEN_LEGACY_SHARED;
            delete process.env.HAPPY_AI_AUTH_SETUP_TOKEN_SHARED_ACCOUNT;
        }
    });
    it('keeps this process after a capacity refusal that the same authority may pass later', async () => {
        try {
            const session = capacityRefusedSession('CAPACITY_UNAVAILABLE');
            await expect(claudeRemoteLauncher(session as unknown as Session)).resolves.toBe('switch');
            expect(session.client.sendSessionEvent).not.toHaveBeenCalledWith(expect.objectContaining({
                message: expect.stringContaining(CAPACITY_RESTART_NOTICE) }));
        } finally {
            delete process.env.HAPPY_AI_AUTH_SETUP_TOKEN_LEGACY_SHARED;
            delete process.env.HAPPY_AI_AUTH_SETUP_TOKEN_SHARED_ACCOUNT;
        }
    });
    it('runs a start-budget-waiting shared-PC input once on the account it moved to', async () => {
        const B = '00000000-0000-4000-8000-00000000000b';
        vi.mocked(requestSetupTokenStart)
            .mockResolvedValueOnce({ state: 'wait', retryAfterMs: 600000, preferredAccountIds: [B] })
            .mockResolvedValueOnce({ state: 'allowed', validForMs: 15000 });
        vi.mocked(requestSetupTokenRebind).mockResolvedValueOnce({ ok: true, environment: {
            CLAUDE_CODE_OAUTH_TOKEN: 'sk-ant-oat01-shared-b', HAPPY_AI_AUTH_SETUP_TOKEN_LEGACY_SHARED: '1', HAPPY_AI_AUTH_SETUP_TOKEN_SHARED_ACCOUNT: B } });
        const inputs = vi.fn();
        const providers: Array<string | undefined> = [];
        try {
            const fixture = sharedSessionFixture(inputs);
            const first = sharedMachineSetupTokenAuthority(process.env);
            const original = vi.mocked(query).getMockImplementation()!;
            vi.mocked(query).mockImplementation(options => { providers.push(process.env.CLAUDE_CODE_OAUTH_TOKEN); return original(options); });
            await claudeRemoteLauncher(fixture as unknown as Session);
            expect(requestSetupTokenRebind).toHaveBeenCalledWith('happy-session-1', first, undefined, expect.any(AbortSignal), { startBudget: true });
            expect(vi.mocked(requestSetupTokenStart).mock.calls.map(call => call[1])).toEqual([first, sharedMachineSetupTokenAuthority({ HAPPY_AI_AUTH_SETUP_TOKEN_LEGACY_SHARED: '1', HAPPY_AI_AUTH_SETUP_TOKEN_SHARED_ACCOUNT: B })]);
            expect(providers).toEqual(['sk-ant-oat01-shared-b']);
            expect(inputs).toHaveBeenCalledTimes(1);
        } finally {
            delete process.env.HAPPY_AI_AUTH_SETUP_TOKEN_LEGACY_SHARED;
            delete process.env.HAPPY_AI_AUTH_SETUP_TOKEN_SHARED_ACCOUNT;
        }
    });
    it.each(['startBudget','startExhausted'] as const)('runs a held input once after %s moves the account and requests admission again', async reason => {
        vi.mocked(requestSetupTokenStart).mockReset();
        if (reason === 'startExhausted') vi.mocked(requestSetupTokenStart).mockRejectedValueOnce(new Error('SETUP_TOKEN_START_ACCOUNT_EXHAUSTED'));
        else vi.mocked(requestSetupTokenStart).mockResolvedValueOnce({ state: 'wait', retryAfterMs: 600000, preferredAccountIds: ['second'] });
        vi.mocked(requestSetupTokenStart).mockResolvedValue({ state: 'allowed', validForMs: 15000 });
        const inputs: Array<string | undefined> = [];
        const providers: Array<string | undefined> = [];
        const queue = new MessageQueue2<EnhancedMode>(hashObject);
        const handlers = new Map<string, () => Promise<unknown>>();
        const client = {
            sessionId: 'happy-session-1',
            rpcHandlerManager: { registerHandler: (name: string, handler: () => Promise<unknown>) => handlers.set(name, handler) },
            updateAgentState: vi.fn(), updateMetadata: vi.fn(), getMetadata: () => ({}),
            setClaudeRuntimeAccount: vi.fn(), sendClaudeSessionMessage: vi.fn(), sendStreamDelta: vi.fn(),
            setPendingTurnRequestId: vi.fn(), sendFinalAnswerForChannelTurn: vi.fn(),
            applyClaudeTurnResult: vi.fn(), noteContextUsageSignal: vi.fn(), closeClaudeSessionTurn: vi.fn(), sendSessionEvent: vi.fn(),
        };
        vi.mocked(query).mockImplementation(({ prompt }) => Object.assign((async function* () {
            const token = process.env.CLAUDE_CODE_OAUTH_TOKEN;
            providers.push(token);
            yield { type: 'system', subtype: 'init', session_id: '', tools: [], mcp_servers: [], apiKeySource: 'none' };
            for await (const _message of prompt as AsyncIterable<SDKUserMessage>) {
                inputs.push(token);
                yield assistant('msg-1');
                yield { type: 'result', subtype: 'success', result: 'done', is_error: false, uuid: 'result-1' };
                void handlers.get('switch')!();
                return;
            }
        })(), { mcpServerStatus: async () => [], setPermissionMode: async () => {} }) as unknown as ReturnType<typeof query>);
        queue.push('hello', { permissionMode: 'default', model: 'claude-sonnet-5' });
        const session = {
            lessonReviewLifecycle: { controller: new AbortController(), completedAssistantTurns: 0 }, cancelLessonReview: vi.fn(),
            sessionId: 'claude-1', path: process.cwd(), queue, client, mcpServers: {},
            api: { push: () => ({ sendSessionNotification: vi.fn() }) },
            consumeOneTimeFlags: vi.fn(), onThinkingChange: vi.fn(), onAbort: vi.fn(),
        };

        await claudeRemoteLauncher(session as unknown as Session);

        expect(requestSetupTokenRebind).toHaveBeenCalledWith('happy-session-1', '{"account":"first"}', undefined, expect.any(AbortSignal), { [reason]: true });
        expect(vi.mocked(requestSetupTokenStart).mock.calls.map(call => call[1])).toEqual(['{"account":"first"}', '{"account":"second"}']);
        // Admission precedes the provider: none starts on the used-up token, and the same input runs once on the second.
        expect(providers).toEqual(['sk-ant-oat01-second']);
        expect(inputs).toEqual(['sk-ant-oat01-second']);
        const messages = client.sendSessionEvent.mock.calls.map(([event]) => event.message);
        expect(messages).toContain(reason === 'startBudget' ? START_BUDGET_SWITCHED_NOTICE : SWITCHED_NOTICE);
        expect(messages.some(message => String(message).includes('기다리고 있습니다'))).toBe(false);
    });
    it.each(['startBudget','startExhausted'] as const)('restarts a running provider after %s before the next message, keeping it once', async reason => {
        vi.mocked(requestSetupTokenStart).mockReset().mockResolvedValueOnce({ state: 'allowed', validForMs: 15000 });
        if (reason === 'startExhausted') vi.mocked(requestSetupTokenStart).mockRejectedValueOnce(new Error('SETUP_TOKEN_START_ACCOUNT_EXHAUSTED'));
        else vi.mocked(requestSetupTokenStart).mockResolvedValueOnce({ state: 'wait', retryAfterMs: 600000, preferredAccountIds: ['second'] });
        vi.mocked(requestSetupTokenStart).mockResolvedValueOnce({ state: 'allowed', validForMs: 15000 });
        const inputs: Array<[string | undefined, string]> = [];
        const queue = new MessageQueue2<EnhancedMode>(hashObject);
        const handlers = new Map<string, () => Promise<unknown>>();
        const client = {
            sessionId: 'happy-session-1',
            rpcHandlerManager: { registerHandler: (name: string, handler: () => Promise<unknown>) => handlers.set(name, handler) },
            updateAgentState: vi.fn(), updateMetadata: vi.fn(), getMetadata: () => ({}),
            setClaudeRuntimeAccount: vi.fn(), sendClaudeSessionMessage: vi.fn(), sendStreamDelta: vi.fn(),
            setPendingTurnRequestId: vi.fn(), sendFinalAnswerForChannelTurn: vi.fn(),
            applyClaudeTurnResult: vi.fn(), noteContextUsageSignal: vi.fn(), closeClaudeSessionTurn: vi.fn(), sendSessionEvent: vi.fn(),
        };
        const text = (message: SDKUserMessage) => JSON.stringify(message);
        vi.mocked(query).mockImplementation(({ prompt }) => Object.assign((async function* () {
            const token = process.env.CLAUDE_CODE_OAUTH_TOKEN;
            yield { type: 'system', subtype: 'init', session_id: '', tools: [], mcp_servers: [], apiKeySource: 'none' };
            for await (const message of prompt as AsyncIterable<SDKUserMessage>) {
                inputs.push([token, text(message)]);
                yield assistant(`msg-${inputs.length}`);
                yield { type: 'result', subtype: 'success', result: 'done', is_error: false, uuid: `result-${inputs.length}` };
                if (inputs.length === 1) queue.push('second message', { permissionMode: 'default', model: 'claude-sonnet-5' });
                else { void handlers.get('switch')!(); return; }
            }
        })(), { mcpServerStatus: async () => [], setPermissionMode: async () => {} }) as unknown as ReturnType<typeof query>);
        queue.push('first message', { permissionMode: 'default', model: 'claude-sonnet-5' });
        const session = {
            lessonReviewLifecycle: { controller: new AbortController(), completedAssistantTurns: 0 }, cancelLessonReview: vi.fn(),
            sessionId: 'claude-1', path: process.cwd(), queue, client, mcpServers: {},
            api: { push: () => ({ sendSessionNotification: vi.fn() }) },
            consumeOneTimeFlags: vi.fn(), onThinkingChange: vi.fn(), onAbort: vi.fn(),
        };

        await claudeRemoteLauncher(session as unknown as Session);

        expect(inputs.map(([token]) => token)).toEqual(['sk-ant-oat01-first', 'sk-ant-oat01-second']);
        expect(inputs[1][1]).toContain('second message');
        expect(requestSetupTokenRebind).toHaveBeenCalledTimes(1);
        expect(requestSetupTokenRebind).toHaveBeenCalledWith('happy-session-1', '{"account":"first"}', undefined, expect.any(AbortSignal), { [reason]: true });
        expect(vi.mocked(requestSetupTokenStart).mock.calls.map(call => call[1])).toEqual(['{"account":"first"}', '{"account":"first"}', '{"account":"second"}']);
    });
    it.each(['abort', 'switch'])('handles a budget-waiting input without execution on %s', async action => {
        vi.mocked(requestSetupTokenStart).mockImplementationOnce((_session, _binding, _request, signal) => new Promise(resolve => {
            signal.addEventListener('abort', () => resolve({ state: 'allowed', validForMs: 15000 }), { once: true });
        }));
        const inputs = vi.fn();
        const queue = new MessageQueue2<EnhancedMode>(hashObject);
        const handlers = new Map<string, () => Promise<unknown>>();
        const client = {
            sessionId: 'happy-session-1',
            rpcHandlerManager: { registerHandler: (name: string, handler: () => Promise<unknown>) => handlers.set(name, handler) },
            updateAgentState: vi.fn(), updateMetadata: vi.fn(), getMetadata: () => ({}),
            setClaudeRuntimeAccount: vi.fn(), sendClaudeSessionMessage: vi.fn(), sendStreamDelta: vi.fn(),
            setPendingTurnRequestId: vi.fn(), sendFinalAnswerForChannelTurn: vi.fn(),
            applyClaudeTurnResult: vi.fn(), noteContextUsageSignal: vi.fn(), closeClaudeSessionTurn: vi.fn(), sendSessionEvent: vi.fn(),
        };
        vi.mocked(query).mockImplementation(({ prompt }) => Object.assign((async function* () {
            yield { type: 'system', subtype: 'init', session_id: '', tools: [], mcp_servers: [], apiKeySource: 'none' };
            for await (const _message of prompt as AsyncIterable<SDKUserMessage>) {
                inputs();
                yield assistant('msg-1');
                yield { type: 'result', subtype: 'success', result: 'done', is_error: false, uuid: 'result-1' };
                void handlers.get('switch')!();
                return;
            }
        })(), { mcpServerStatus: async () => [], setPermissionMode: async () => {} }) as unknown as ReturnType<typeof query>);
        queue.push('hello', { permissionMode: 'default', model: 'claude-sonnet-5' });
        const session = {
            lessonReviewLifecycle: { controller: new AbortController(), completedAssistantTurns: 0 }, cancelLessonReview: vi.fn(),
            sessionId: 'claude-1', path: process.cwd(), queue, client, mcpServers: {},
            api: { push: () => ({ sendSessionNotification: vi.fn() }) },
            consumeOneTimeFlags: vi.fn(), onThinkingChange: vi.fn(), onAbort: vi.fn(),
        };

        const running = claudeRemoteLauncher(session as unknown as Session);
        await vi.waitFor(() => expect(requestSetupTokenStart).toHaveBeenCalledTimes(1));
        expect(inputs).not.toHaveBeenCalled();
        await handlers.get(action)!();
        await new Promise(resolve => setTimeout(resolve, 100));
        if (action === 'abort') await handlers.get('switch')!();
        await running;
        expect(queue.size()).toBe(action === 'switch' ? 1 : 0);
        expect(inputs).not.toHaveBeenCalled();
        expect(requestSetupTokenStart).toHaveBeenCalledTimes(1);
    });
    it('reports a start admission failure on a later turn instead of dropping the message silently', async () => {
        vi.mocked(requestSetupTokenStart)
            .mockResolvedValueOnce({ state: 'allowed', validForMs: 15000 })
            .mockRejectedValueOnce(new Error('SETUP_TOKEN_START_UNAVAILABLE'));
        const queue = new MessageQueue2<EnhancedMode>(hashObject);
        const handlers = new Map<string, () => Promise<unknown>>();
        const client = {
            sessionId: 'happy-session-1',
            rpcHandlerManager: { registerHandler: (name: string, handler: () => Promise<unknown>) => handlers.set(name, handler) },
            updateAgentState: vi.fn(), updateMetadata: vi.fn(), getMetadata: () => ({}),
            setClaudeRuntimeAccount: vi.fn(), sendClaudeSessionMessage: vi.fn(), sendStreamDelta: vi.fn(),
            setPendingTurnRequestId: vi.fn(), sendFinalAnswerForChannelTurn: vi.fn(),
            failClaudeLaunchTurn: vi.fn(() => { void handlers.get('switch')!(); }),
            applyClaudeTurnResult: vi.fn(), noteContextUsageSignal: vi.fn(), closeClaudeSessionTurn: vi.fn(), sendSessionEvent: vi.fn(),
        };
        const prompts: string[] = [];
        vi.mocked(query).mockImplementation(({ prompt }) => Object.assign((async function* () {
            yield { type: 'system', subtype: 'init', session_id: '', tools: [], mcp_servers: [], apiKeySource: 'none' };
            for await (const message of prompt as AsyncIterable<SDKUserMessage>) {
                prompts.push(JSON.stringify(message.message.content));
                yield assistant(`msg-${prompts.length}`);
                yield { type: 'result', subtype: 'success', result: 'done', is_error: false, uuid: `result-${prompts.length}` };
                if (prompts.length === 1) queue.push('second message', { permissionMode: 'default', model: 'claude-sonnet-5' });
            }
        })(), { mcpServerStatus: async () => [], setPermissionMode: async () => {} }) as unknown as ReturnType<typeof query>);
        queue.push('first message', { permissionMode: 'default', model: 'claude-sonnet-5' });
        const session = {
            lessonReviewLifecycle: { controller: new AbortController(), completedAssistantTurns: 0 }, cancelLessonReview: vi.fn(),
            sessionId: 'claude-1', path: process.cwd(), queue, client, mcpServers: {},
            api: { push: () => ({ sendSessionNotification: vi.fn() }) },
            consumeOneTimeFlags: vi.fn(), onThinkingChange: vi.fn(), onAbort: vi.fn(),
        };

        const running = claudeRemoteLauncher(session as unknown as Session);
        await vi.waitFor(() => expect(client.failClaudeLaunchTurn).toHaveBeenCalledTimes(1), { timeout: 3000 });
        await running;

        expect(prompts).toHaveLength(1);
        expect(prompts[0]).toContain('first message');
        expect(requestSetupTokenStart).toHaveBeenCalledTimes(2);
        expect(client.sendSessionEvent).toHaveBeenCalledWith({ type: 'message',
            message: describeClaudeLaunchFailure(new Error('SETUP_TOKEN_START_UNAVAILABLE')), isError: true });
        // An organization start refusal is not a crash: no closed reason is guessed for it.
        expect(client.failClaudeLaunchTurn).toHaveBeenCalledWith(undefined);
    });
    it('queues a batch held back after start admission once when switching to local mode', async () => {
        vi.mocked(requestSetupTokenStart)
            .mockResolvedValueOnce({ state: 'allowed', validForMs: 15000 })
            .mockImplementationOnce(async () => {
                // Another turn boundary rebinds the account while this turn waits for admission.
                process.env.HAPPY_AI_AUTH_SETUP_TOKEN_BINDING = '{"account":"second"}';
                return { state: 'allowed', validForMs: 15000 };
            });
        const queue = new MessageQueue2<EnhancedMode>(hashObject);
        const handlers = new Map<string, () => Promise<unknown>>();
        const client = {
            sessionId: 'happy-session-1',
            rpcHandlerManager: { registerHandler: (name: string, handler: () => Promise<unknown>) => handlers.set(name, handler) },
            updateAgentState: vi.fn(), updateMetadata: vi.fn(), getMetadata: () => ({}),
            setClaudeRuntimeAccount: vi.fn(), sendClaudeSessionMessage: vi.fn(), sendStreamDelta: vi.fn(),
            setPendingTurnRequestId: vi.fn(), sendFinalAnswerForChannelTurn: vi.fn(),
            applyClaudeTurnResult: vi.fn(), noteContextUsageSignal: vi.fn(), closeClaudeSessionTurn: vi.fn(), sendSessionEvent: vi.fn(),
        };
        const prompts: string[] = [];
        vi.mocked(query).mockImplementation(({ prompt }) => Object.assign((async function* () {
            yield { type: 'system', subtype: 'init', session_id: '', tools: [], mcp_servers: [], apiKeySource: 'none' };
            for await (const message of prompt as AsyncIterable<SDKUserMessage>) {
                prompts.push(JSON.stringify(message.message.content));
                yield assistant('msg-1');
                yield { type: 'result', subtype: 'success', result: 'done', is_error: false, uuid: 'result-1' };
                queue.push('second message', { permissionMode: 'default', model: 'claude-sonnet-5' });
            }
            // The input ended for the stale provider; the user switches to local mode while it still exits.
            void handlers.get('switch')!();
            await new Promise(resolve => setTimeout(resolve, 200));
        })(), { mcpServerStatus: async () => [], setPermissionMode: async () => {} }) as unknown as ReturnType<typeof query>);
        queue.push('first message', { permissionMode: 'default', model: 'claude-sonnet-5' });
        const session = {
            lessonReviewLifecycle: { controller: new AbortController(), completedAssistantTurns: 0 }, cancelLessonReview: vi.fn(),
            sessionId: 'claude-1', path: process.cwd(), queue, client, mcpServers: {},
            api: { push: () => ({ sendSessionNotification: vi.fn() }) },
            consumeOneTimeFlags: vi.fn(), onThinkingChange: vi.fn(), onAbort: vi.fn(),
        };

        await claudeRemoteLauncher(session as unknown as Session);

        expect(prompts).toHaveLength(1);
        expect(queue.size()).toBe(1);
    });

    it.each(['result', 'exception', 'auth-result', 'auth-exception', 'auth-continuation', 'auth-fresh', 'auth-thrown', 'auth-refresh'])('restarts the same conversation after a known account refusal (%s) and prioritizes the queued user message', async failure => {
        const queue = new MessageQueue2<EnhancedMode>(hashObject);
        const handlers = new Map<string, () => Promise<unknown>>();
        const client = {
            sessionId: 'happy-session-1',
            rpcHandlerManager: { registerHandler: (name: string, handler: () => Promise<unknown>) => handlers.set(name, handler) },
            updateAgentState: vi.fn(), updateMetadata: vi.fn(), getMetadata: () => ({}),
            setClaudeRuntimeAccount: vi.fn(), sendClaudeSessionMessage: vi.fn(), sendStreamDelta: vi.fn(),
            setPendingTurnRequestId: vi.fn(), sendFinalAnswerForChannelTurn: vi.fn(),
            failClaudeLaunchTurn: vi.fn(() => { void handlers.get('switch')!(); }),
            applyClaudeTurnResult: vi.fn(), noteContextUsageSignal: vi.fn(), closeClaudeSessionTurn: vi.fn(), sendSessionEvent: vi.fn(),
        };
        const generations: Array<{ token?: string; resume?: string; prompts: string[] }> = [];
        vi.mocked(query).mockImplementation(({ prompt, options }) => {
            const generation = { token: options?.env?.CLAUDE_CODE_OAUTH_TOKEN, resume: options?.resume, prompts: [] as string[] };
            generations.push(generation);
            const first = generations.length === 1;
            const response = (async function* () {
                // An empty id: a reported id makes claudeRemote wait for the transcript file on disk.
                yield { type: 'system', subtype: 'init', session_id: '', tools: [], mcp_servers: [], apiKeySource: 'none' };
                for await (const message of prompt as AsyncIterable<SDKUserMessage>) {
                    generation.prompts.push(JSON.stringify(message.message.content));
                    if (first) {
                        // The user queued another message while the refused turn ran.
                        if (!['auth-continuation', 'auth-fresh', 'auth-thrown', 'auth-refresh'].includes(failure)) queue.push('queued while refused', { permissionMode: 'default', model: 'claude-sonnet-5' });
                        if (failure === 'auth-thrown') throw new Error('Failed to authenticate: OAuth token revoked. Please log in again or contact your administrator.');
                        if (failure === 'auth-exception') yield { ...assistant('auth'), error: 'authentication_failed' };
                        else if (!failure.startsWith('auth')) yield refused;
                        if (failure === 'exception' || failure === 'auth-exception') throw new Error('Provider exited after known account-wide quota refusal');
                        yield { type: 'result', subtype: 'success', result: failure === 'auth-refresh' ? 'Failed to authenticate: OAuth session expired and could not be refreshed' : failure.startsWith('auth') ? 'Failed to authenticate: OAuth token revoked. Please log in again or contact your administrator.' : 'Claude AI usage limit reached', is_error: true, uuid: 'result-1' };
                        continue;
                    }
                    yield assistant(`msg-${generation.prompts.length + 1}`);
                    yield { type: 'result', subtype: 'success', result: 'done', is_error: false, uuid: `result-${generation.prompts.length + 1}` };
                    if (generation.prompts.length < 1) continue;
                    void handlers.get('switch')!();
                    return;
                }
            })();
            return Object.assign(response, { mcpServerStatus: async () => [], setPermissionMode: async () => {} }) as unknown as ReturnType<typeof query>;
        });
        queue.push('hello', { permissionMode: 'default', model: 'claude-sonnet-5' }, failure === 'auth-fresh' ? [{ data: new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10]), mimeType: 'image/png', name: 'example.png' }] : undefined);
        const session: Record<string, unknown> = {
            lessonReviewLifecycle: { controller: new AbortController(), completedAssistantTurns: 0 },
            cancelLessonReview: vi.fn(),
            // A failed first request may not have created a native conversation yet.
            sessionId: failure === 'auth-fresh' ? null : 'claude-1', path: process.cwd(), queue, client, mcpServers: {},
            api: { push: () => ({ sendSessionNotification: vi.fn() }) },
            consumeOneTimeFlags: vi.fn(), onThinkingChange: vi.fn(), onAbort: vi.fn(),
        };

        await claudeRemoteLauncher(session as unknown as Session);

        expect(generations.map(generation => generation.token)).toEqual(['sk-ant-oat01-first', 'sk-ant-oat01-second']);
        const activeBindings = vi.mocked(reportSetupTokenActivity).mock.calls.filter(c => c[2].state === 'active').map(c => c[1]);
        expect(activeBindings).toContain('{"account":"first"}');
        expect(activeBindings.at(-1)).toBe('{"account":"second"}');
        expect(vi.mocked(reportSetupTokenActivity).mock.calls.at(-1)?.[2].state).toBe('finished');
        expect(client.setClaudeRuntimeAccount.mock.calls.map(([binding]) => JSON.parse(String(binding)).account)).toEqual(['first', 'second']);
        expect(generations.map(generation => generation.resume)).toEqual(failure === 'auth-fresh' ? [undefined, undefined] : ['claude-1', 'claude-1']);
        // A queued user turn replaces automatic continuation and runs alone on the new account.
        const automaticallyContinued = ['auth-continuation', 'auth-thrown', 'auth-refresh'].includes(failure);
        expect(generations[1].prompts[0]).toContain(failure === 'auth-fresh' ? 'hello' : automaticallyContinued ? CONTINUE_PROMPT : 'queued while refused');
        if (!automaticallyContinued) expect(generations[1].prompts[0]).not.toContain(CONTINUE_PROMPT);
        if (failure === 'auth-fresh') expect(generations[1].prompts[0]).toContain('iVBORw0KGgo=');
        expect(requestSetupTokenRebind).toHaveBeenCalledWith('happy-session-1', '{"account":"first"}', ['auth-refresh', 'auth-exception'].includes(failure) ? undefined : expect.objectContaining({ reason: failure.startsWith('auth') ? 'authentication-failed' : 'rate-limited' }), expect.any(AbortSignal));
        if (!failure.startsWith('auth')) expect(reportSetupTokenUsage).toHaveBeenCalledWith('happy-session-1', '{"account":"first"}', expect.objectContaining({ reason: failure.startsWith('auth') ? 'authentication-failed' : 'rate-limited' }), expect.any(AbortSignal));
        expect(client.sendSessionEvent).toHaveBeenCalledWith({ type: 'message', message: failure.startsWith('auth') ? 'This organization Claude account could not authenticate, so the session moved to another organization account.' : SWITCHED_NOTICE, setupTokenRotation: { version: 1, state: 'switched' } });
        expect(requestSetupTokenRebind).toHaveBeenCalledTimes(1);
        expect(generations[0].prompts).toHaveLength(1);
        expect(generations[1].prompts).toHaveLength(1);
        // A restarted provider is not enough: the new reply must reach the user's session once.
        const replies = client.sendClaudeSessionMessage.mock.calls.flatMap(([body]) =>
            body.type === 'assistant' && body.message.id !== 'auth' ? [body.message] : []);
        expect(replies).toEqual([
            expect.objectContaining({ id: 'msg-2', content: [{ type: 'text', text: 'hi' }] }),
        ]);
        const successfulResults = client.applyClaudeTurnResult.mock.calls.flatMap(([result]) =>
            result.is_error === false ? [result.uuid] : []);
        expect(successfulResults).toEqual(['result-2']);
    });

    // Saycode specs/cli-usage-limits-snapshot R8-b, R8-c — the switch and the session's usage snapshot read the same event.
    it('switches on a refusal while publishing usage limits, and drops the left account\'s late reading', async () => {
        const queue = new MessageQueue2<EnhancedMode>(hashObject);
        const handlers = new Map<string, () => Promise<unknown>>();
        let agentState: Record<string, unknown> = {};
        const client = {
            sessionId: 'happy-session-1',
            rpcHandlerManager: { registerHandler: (name: string, handler: () => Promise<unknown>) => handlers.set(name, handler) },
            updateAgentState: vi.fn((update: (current: Record<string, unknown>) => Record<string, unknown>) => { agentState = update(agentState); }),
            updateMetadata: vi.fn(), getMetadata: () => ({}),
            setClaudeRuntimeAccount: vi.fn(), sendClaudeSessionMessage: vi.fn(), sendStreamDelta: vi.fn(),
            setPendingTurnRequestId: vi.fn(), sendFinalAnswerForChannelTurn: vi.fn(), failClaudeLaunchTurn: vi.fn(),
            applyClaudeTurnResult: vi.fn(), noteContextUsageSignal: vi.fn(), closeClaudeSessionTurn: vi.fn(), sendSessionEvent: vi.fn(),
        };
        let answerFirstSeed!: (value: unknown) => void;
        const seeds = [
            vi.fn(() => new Promise((resolve) => { answerFirstSeed = resolve; })),
            vi.fn(async () => ({ rate_limits_available: true, rate_limits: { five_hour: { utilization: 3, resets_at: '2026-01-01T05:00:00Z' } } })),
        ];
        const tokens: Array<string | undefined> = [];
        vi.mocked(query).mockImplementation(({ prompt, options }) => {
            const generation = tokens.push(options?.env?.CLAUDE_CODE_OAUTH_TOKEN) - 1;
            const response = (async function* () {
                yield { type: 'system', subtype: 'init', session_id: '', tools: [], mcp_servers: [], apiKeySource: 'none' };
                for await (const _message of prompt as AsyncIterable<SDKUserMessage>) {
                    if (generation === 0) {
                        yield refused;
                        yield { type: 'result', subtype: 'success', result: 'Claude AI usage limit reached', is_error: true, uuid: 'result-1' };
                        continue;
                    }
                    yield assistant('msg-2');
                    yield { type: 'result', subtype: 'success', result: 'done', is_error: false, uuid: 'result-2' };
                    await vi.waitFor(() => expect(agentState.usageLimits).toBeDefined());
                    void handlers.get('switch')!();
                    return;
                }
            })();
            return Object.assign(response, { mcpServerStatus: async () => [], setPermissionMode: async () => {},
                usage_EXPERIMENTAL_MAY_CHANGE_DO_NOT_RELY_ON_THIS_API_YET: seeds[generation] }) as unknown as ReturnType<typeof query>;
        });
        queue.push('hello', { permissionMode: 'default', model: 'claude-sonnet-5' });
        const session: Record<string, unknown> = {
            lessonReviewLifecycle: { controller: new AbortController(), completedAssistantTurns: 0 }, cancelLessonReview: vi.fn(),
            sessionId: 'claude-1', path: process.cwd(), queue, client, mcpServers: {},
            api: { push: () => ({ sendSessionNotification: vi.fn() }) },
            consumeOneTimeFlags: vi.fn(), onThinkingChange: vi.fn(), onAbort: vi.fn(),
        };

        await claudeRemoteLauncher(session as unknown as Session);

        expect(tokens).toEqual(['sk-ant-oat01-first', 'sk-ant-oat01-second']);
        expect(requestSetupTokenRebind).toHaveBeenCalledWith('happy-session-1', '{"account":"first"}', expect.objectContaining({ reason: 'rate-limited' }), expect.any(AbortSignal));
        const fresh = { capturedAt: expect.any(Number), windows: [{ id: 'five_hour', status: 'allowed', utilization: 3, resetsAt: '2026-01-01T05:00:00.000Z' }] };
        expect(agentState.usageLimits).toEqual(fresh);
        // The first account's seed answers only now: its refused five-hour window must not come back.
        answerFirstSeed({ rate_limits_available: true, rate_limits: { five_hour: { utilization: 100, resets_at: null } } });
        await new Promise((resolve) => setTimeout(resolve, 0));
        expect(seeds[0]).toHaveBeenCalledWith({ skipBehaviors: true });
        expect(agentState.usageLimits).toEqual(fresh);
    });

    // Saycode specs/cli-usage-limits-snapshot R8-b — the session leaves remote mode and comes back with a new launcher.
    it('drops a late usage reading from a query of an earlier remote launcher of the same session', async () => {
        const queue = new MessageQueue2<EnhancedMode>(hashObject);
        const handlers = new Map<string, () => Promise<unknown>>();
        let agentState: Record<string, unknown> = {};
        const client = {
            sessionId: 'happy-session-1',
            rpcHandlerManager: { registerHandler: (name: string, handler: () => Promise<unknown>) => handlers.set(name, handler) },
            updateAgentState: vi.fn((update: (current: Record<string, unknown>) => Record<string, unknown>) => { agentState = update(agentState); }),
            updateMetadata: vi.fn(), getMetadata: () => ({}),
            setClaudeRuntimeAccount: vi.fn(), sendClaudeSessionMessage: vi.fn(), sendStreamDelta: vi.fn(),
            setPendingTurnRequestId: vi.fn(), sendFinalAnswerForChannelTurn: vi.fn(), failClaudeLaunchTurn: vi.fn(),
            applyClaudeTurnResult: vi.fn(), noteContextUsageSignal: vi.fn(), closeClaudeSessionTurn: vi.fn(), sendSessionEvent: vi.fn(),
        };
        let answerFirstSeed!: (value: unknown) => void;
        const seeds = [
            vi.fn(() => new Promise((resolve) => { answerFirstSeed = resolve; })),
            vi.fn(async () => ({ rate_limits_available: true, rate_limits: { five_hour: { utilization: 3, resets_at: null } } })),
        ];
        let generation = 0;
        vi.mocked(query).mockImplementation(({ prompt }) => {
            const current = generation++;
            const response = (async function* () {
                yield { type: 'system', subtype: 'init', session_id: '', tools: [], mcp_servers: [], apiKeySource: 'none' };
                for await (const _message of prompt as AsyncIterable<SDKUserMessage>) {
                    yield assistant(`msg-${current}`);
                    yield { type: 'result', subtype: 'success', result: 'done', is_error: false, uuid: `result-${current}` };
                    if (current === 1) await vi.waitFor(() => expect(agentState.usageLimits).toBeDefined());
                    void handlers.get('switch')!();
                    return;
                }
            })();
            return Object.assign(response, { mcpServerStatus: async () => [], setPermissionMode: async () => {},
                usage_EXPERIMENTAL_MAY_CHANGE_DO_NOT_RELY_ON_THIS_API_YET: seeds[current] }) as unknown as ReturnType<typeof query>;
        });
        const session: Record<string, unknown> = {
            lessonReviewLifecycle: { controller: new AbortController(), completedAssistantTurns: 0 }, cancelLessonReview: vi.fn(),
            sessionId: 'claude-1', path: process.cwd(), queue, client, mcpServers: {},
            api: { push: () => ({ sendSessionNotification: vi.fn() }) },
            consumeOneTimeFlags: vi.fn(), onThinkingChange: vi.fn(), onAbort: vi.fn(),
        };

        queue.push('first', { permissionMode: 'default', model: 'claude-sonnet-5' });
        await claudeRemoteLauncher(session as unknown as Session);
        queue.push('back in remote mode', { permissionMode: 'default', model: 'claude-sonnet-5' });
        await claudeRemoteLauncher(session as unknown as Session);

        const fresh = { capturedAt: expect.any(Number), windows: [{ id: 'five_hour', status: 'allowed', utilization: 3, resetsAt: null }] };
        expect(agentState.usageLimits).toEqual(fresh);
        answerFirstSeed({ rate_limits_available: true, rate_limits: { five_hour: { utilization: 100, resets_at: null } } });
        await new Promise((resolve) => setTimeout(resolve, 0));
        expect(seeds[0]).toHaveBeenCalledOnce();
        expect(agentState.usageLimits).toEqual(fresh);
    });

    // Saycode specs/shared-pc-session-account-continuation — a shared PC session has no Studio binding.
    it('moves an unbound shared-PC session off a used-up account and continues the refused turn', async () => {
        const SHARED_A = '0b6f2c1e-1111-4a2b-8c3d-000000000001';
        const SHARED_B = '0b6f2c1e-1111-4a2b-8c3d-000000000002';
        delete process.env.HAPPY_AI_AUTH_SETUP_TOKEN_BINDING;
        process.env.HAPPY_AI_AUTH_SETUP_TOKEN_LEGACY_SHARED = '1';
        process.env.HAPPY_AI_AUTH_SETUP_TOKEN_SHARED_ACCOUNT = SHARED_A;
        vi.mocked(requestSetupTokenRebind).mockResolvedValueOnce({ ok: true, environment: {
            CLAUDE_CODE_OAUTH_TOKEN: 'sk-ant-oat01-second', HAPPY_AI_AUTH_SETUP_TOKEN_LEGACY_SHARED: '1', HAPPY_AI_AUTH_SETUP_TOKEN_SHARED_ACCOUNT: SHARED_B } });
        try {
            const queue = new MessageQueue2<EnhancedMode>(hashObject);
            const handlers = new Map<string, () => Promise<unknown>>();
            const client = {
                sessionId: 'happy-session-1',
                rpcHandlerManager: { registerHandler: (name: string, handler: () => Promise<unknown>) => handlers.set(name, handler) },
                updateAgentState: vi.fn(), updateMetadata: vi.fn(), getMetadata: () => ({}),
                setClaudeRuntimeAccount: vi.fn(), sendClaudeSessionMessage: vi.fn(), sendStreamDelta: vi.fn(),
                setPendingTurnRequestId: vi.fn(), sendFinalAnswerForChannelTurn: vi.fn(),
                applyClaudeTurnResult: vi.fn(), noteContextUsageSignal: vi.fn(), closeClaudeSessionTurn: vi.fn(), sendSessionEvent: vi.fn(),
            };
            const witness = attachInputEvidence(client);
            const generations: Array<{ token?: string; resume?: string; prompts: string[] }> = [];
            vi.mocked(query).mockImplementation(({ prompt, options }) => {
                const generation = { token: options?.env?.CLAUDE_CODE_OAUTH_TOKEN, resume: options?.resume, prompts: [] as string[] };
                generations.push(generation);
                const first = generations.length === 1;
                const response = (async function* () {
                    yield { type: 'system', subtype: 'init', session_id: '', tools: [], mcp_servers: [], apiKeySource: 'none' };
                    for await (const message of prompt as AsyncIterable<SDKUserMessage>) {
                        generation.prompts.push(JSON.stringify(message.message.content));
                        if (first) {
                            yield refused;
                            yield { type: 'result', subtype: 'success', result: 'Claude AI usage limit reached', is_error: true, uuid: 'result-1' };
                            continue;
                        }
                        yield assistant('msg-2');
                        yield { type: 'result', subtype: 'success', result: 'done', is_error: false, uuid: 'result-2' };
                        void handlers.get('switch')!();
                        return;
                    }
                })();
                return Object.assign(response, { mcpServerStatus: async () => [], setPermissionMode: async () => {} }) as unknown as ReturnType<typeof query>;
            });
            queue.push('hello', { permissionMode: 'default', model: 'claude-sonnet-5' }, undefined, undefined, undefined, undefined,
                { ref: { kind: 'rest', serverMessageId: 'original-input', serverSeq: 1 } });
            const session: Record<string, unknown> = {
                lessonReviewLifecycle: { controller: new AbortController(), completedAssistantTurns: 0 },
                cancelLessonReview: vi.fn(),
                sessionId: 'claude-1', path: process.cwd(), queue, client, mcpServers: {},
                api: { push: () => ({ sendSessionNotification: vi.fn() }) },
                consumeOneTimeFlags: vi.fn(), onThinkingChange: vi.fn(), onAbort: vi.fn(),
            };

            await claudeRemoteLauncher(session as unknown as Session);

            expect(generations.map(generation => generation.token)).toEqual(['sk-ant-oat01-first', 'sk-ant-oat01-second']);
        expect(reportSetupTokenActivity).not.toHaveBeenCalled();
            expect(generations.map(generation => generation.resume)).toEqual(['claude-1', 'claude-1']);
            expect(generations[1].prompts[0]).toContain(CONTINUE_PROMPT);
            const ends = witness.events.filter(event => event.ev.t === 'turn-end');
            expect(ends[0].ev).toMatchObject({ inputEvidence: { terminal: true,
                continuation: { kind: 'none', state: 'none' } } });
            expect(ends.at(-1)?.ev).toMatchObject({ inputEvidence: { inputCount: 1,
                inputs: [{ kind: 'unidentified' }],
                terminal: true, continuation: { kind: 'none', state: 'none' } } });
            const running = `shared-machine:${SHARED_A}`;
            expect(requestSetupTokenRebind).toHaveBeenCalledWith('happy-session-1', running, expect.objectContaining({ reason: 'rate-limited' }), expect.any(AbortSignal));
            expect(reportSetupTokenUsage).toHaveBeenCalledWith('happy-session-1', running, expect.objectContaining({ reason: 'rate-limited' }), expect.any(AbortSignal));
            // The organization account shown for a session still comes only from a signed binding.
            expect(client.setClaudeRuntimeAccount.mock.calls).toEqual([[undefined], [undefined]]);
            expect(client.sendSessionEvent).toHaveBeenCalledWith({ type: 'message', message: SWITCHED_NOTICE, setupTokenRotation: { version: 1, state: 'switched' } });
        } finally {
            delete process.env.HAPPY_AI_AUTH_SETUP_TOKEN_LEGACY_SHARED;
            delete process.env.HAPPY_AI_AUTH_SETUP_TOKEN_SHARED_ACCOUNT;
        }
    });

    // The note that continues a refused turn is not the turn its one-turn block was written for: the block
    // (a guide for that question) goes neither in front of the note nor into the next provider's prompt.
    it('continues a refused turn without the one-turn prompt block that turn carried', async () => {
        const guide = wrapClientTurnPrompt('DESKTOP GUIDE PROMPT')!;
        const token = guide.split('\n')[0].replace('<!-- saycode:client-turn-prompt:', '').replace(':start -->', '');
        const queue = new MessageQueue2<EnhancedMode>(hashObject);
        const handlers = new Map<string, () => Promise<unknown>>();
        const client = {
            sessionId: 'happy-session-1',
            rpcHandlerManager: { registerHandler: (name: string, handler: () => Promise<unknown>) => handlers.set(name, handler) },
            updateAgentState: vi.fn(), updateMetadata: vi.fn(), getMetadata: () => ({}),
            setClaudeRuntimeAccount: vi.fn(), sendClaudeSessionMessage: vi.fn(), sendStreamDelta: vi.fn(),
            setPendingTurnRequestId: vi.fn(), sendFinalAnswerForChannelTurn: vi.fn(),
            applyClaudeTurnResult: vi.fn(), noteContextUsageSignal: vi.fn(), closeClaudeSessionTurn: vi.fn(), sendSessionEvent: vi.fn(),
        };
        attachInputEvidence(client);
        const generations: Array<{ appended: string; prompts: string[] }> = [];
        vi.mocked(query).mockImplementation(({ prompt, options }) => {
            const generation = { appended: (options?.systemPrompt as { append?: string } | undefined)?.append ?? '', prompts: [] as string[] };
            generations.push(generation);
            const first = generations.length === 1;
            const response = (async function* () {
                yield { type: 'system', subtype: 'init', session_id: '', tools: [], mcp_servers: [], apiKeySource: 'none' };
                for await (const message of prompt as AsyncIterable<SDKUserMessage>) {
                    generation.prompts.push(String(message.message.content));
                    if (first) {
                        yield refused;
                        yield { type: 'result', subtype: 'success', result: 'Claude AI usage limit reached', is_error: true, uuid: 'result-1' };
                        continue;
                    }
                    yield assistant('msg-2');
                    yield { type: 'result', subtype: 'success', result: 'done', is_error: false, uuid: 'result-2' };
                    void handlers.get('switch')!();
                    return;
                }
            })();
            return Object.assign(response, { mcpServerStatus: async () => [], setPermissionMode: async () => {} }) as unknown as ReturnType<typeof query>;
        });
        queue.push('how do I open settings?', { permissionMode: 'default', model: 'claude-sonnet-5', appendSystemPrompt: `USER CONTEXT\n\n${guide}`, turnOnlyPromptTokens: [token] },
            undefined, undefined, undefined, undefined, { ref: { kind: 'rest', serverMessageId: 'original-input', serverSeq: 1 } });

        await claudeRemoteLauncher({
            lessonReviewLifecycle: { controller: new AbortController(), completedAssistantTurns: 0 },
            cancelLessonReview: vi.fn(),
            sessionId: 'claude-1', path: process.cwd(), queue, client, mcpServers: {},
            api: { push: () => ({ sendSessionNotification: vi.fn() }) },
            consumeOneTimeFlags: vi.fn(), onThinkingChange: vi.fn(), onAbort: vi.fn(),
        } as unknown as Session);

        expect(generations[0].prompts).toEqual([`${guide}\n\nhow do I open settings?`]);
        expect(generations[1].prompts).toEqual([CONTINUE_PROMPT]);
        expect(generations.map(generation => generation.appended.includes('DESKTOP GUIDE PROMPT'))).toEqual([false, false]);
        expect(generations[1].appended).toContain('USER CONTEXT');
    });

    it('closes a refused turn as failed when the provider throws and rebind fails', async () => {
        vi.mocked(requestSetupTokenRebind).mockResolvedValueOnce({ ok: false, reason: 'FORBIDDEN' });
        const queue = new MessageQueue2<EnhancedMode>(hashObject);
        const handlers = new Map<string, () => Promise<unknown>>();
        const client = {
            sessionId: 'happy-session-1',
            rpcHandlerManager: { registerHandler: (name: string, handler: () => Promise<unknown>) => handlers.set(name, handler) },
            updateAgentState: vi.fn(), updateMetadata: vi.fn(), getMetadata: () => ({}),
            setClaudeRuntimeAccount: vi.fn(), sendClaudeSessionMessage: vi.fn(), sendStreamDelta: vi.fn(),
            setPendingTurnRequestId: vi.fn(), sendFinalAnswerForChannelTurn: vi.fn(),
            applyClaudeTurnResult: vi.fn(), noteContextUsageSignal: vi.fn(), closeClaudeSessionTurn: vi.fn(), sendSessionEvent: vi.fn(),
            failClaudeLaunchTurn: vi.fn(),
        };
        vi.mocked(query).mockImplementation(({ prompt }) => Object.assign((async function* () {
            yield { type: 'system', subtype: 'init', session_id: '', tools: [], mcp_servers: [], apiKeySource: 'none' };
            for await (const _message of prompt as AsyncIterable<SDKUserMessage>) {
                yield refused;
                throw new Error('Provider exited after refusal');
            }
        })(), { mcpServerStatus: async () => [], setPermissionMode: async () => {} }) as unknown as ReturnType<typeof query>);
        queue.push('hello', { permissionMode: 'default', model: 'claude-sonnet-5' });
        const session = {
            lessonReviewLifecycle: { controller: new AbortController(), completedAssistantTurns: 0 }, cancelLessonReview: vi.fn(),
            sessionId: 'claude-1', path: process.cwd(), queue, client, mcpServers: {},
            api: { push: () => ({ sendSessionNotification: vi.fn() }) },
            consumeOneTimeFlags: vi.fn(), onThinkingChange: vi.fn(), onAbort: vi.fn(),
        };
        const launched = claudeRemoteLauncher(session as unknown as Session);
        try {
            await vi.waitFor(() => expect(client.failClaudeLaunchTurn).toHaveBeenCalledTimes(1));
            expect(requestSetupTokenRebind).toHaveBeenCalledTimes(1);
            expect(query).toHaveBeenCalledTimes(1);
        } finally { await handlers.get('switch')?.(); await launched; }
    });

    // prod 2026-11-18: the org account hit its usage limit, no other account had quota, and the turn closed with
    // "Claude Code could not start on this machine" — which reads as a broken PC.
    it('closes a refused turn with the usage-limit notice, not the launch failure, when no account is left', async () => {
        vi.mocked(requestSetupTokenRebind).mockResolvedValueOnce({ ok: false, reason: 'NO_ACCOUNT' });
        const queue = new MessageQueue2<EnhancedMode>(hashObject);
        const handlers = new Map<string, () => Promise<unknown>>();
        const client = {
            sessionId: 'happy-session-1',
            rpcHandlerManager: { registerHandler: (name: string, handler: () => Promise<unknown>) => handlers.set(name, handler) },
            updateAgentState: vi.fn(), updateMetadata: vi.fn(), getMetadata: () => ({}),
            setClaudeRuntimeAccount: vi.fn(), sendClaudeSessionMessage: vi.fn(), sendStreamDelta: vi.fn(),
            setPendingTurnRequestId: vi.fn(), sendFinalAnswerForChannelTurn: vi.fn(),
            applyClaudeTurnResult: vi.fn(), noteContextUsageSignal: vi.fn(), closeClaudeSessionTurn: vi.fn(), sendSessionEvent: vi.fn(),
            failClaudeLaunchTurn: vi.fn(),
        };
        const exit = new Error('Claude Code process exited with code 1');
        vi.mocked(query).mockImplementation(({ prompt }) => Object.assign((async function* () {
            yield { type: 'system', subtype: 'init', session_id: '', tools: [], mcp_servers: [], apiKeySource: 'none' };
            for await (const _message of prompt as AsyncIterable<SDKUserMessage>) {
                yield refused;
                throw exit;
            }
        })(), { mcpServerStatus: async () => [], setPermissionMode: async () => {} }) as unknown as ReturnType<typeof query>);
        queue.push('hello', { permissionMode: 'default', model: 'claude-sonnet-5' });
        const session = {
            lessonReviewLifecycle: { controller: new AbortController(), completedAssistantTurns: 0 }, cancelLessonReview: vi.fn(),
            sessionId: 'claude-1', path: process.cwd(), queue, client, mcpServers: {},
            api: { push: () => ({ sendSessionNotification: vi.fn() }) },
            consumeOneTimeFlags: vi.fn(), onThinkingChange: vi.fn(), onAbort: vi.fn(),
        };
        const launched = claudeRemoteLauncher(session as unknown as Session);
        try {
            await vi.waitFor(() => expect(client.failClaudeLaunchTurn).toHaveBeenCalledTimes(1));
            const errors = client.sendSessionEvent.mock.calls.map(([event]) => event).filter(event => event.isError);
            expect(errors).toEqual([{ type: 'message', message: USAGE_LIMIT_STOPPED_NOTICE, isError: true }]);
            expect(errors[0].message).not.toBe(describeClaudeLaunchFailure(exit));
            // Saycode specs/channel-turn-failure-reasons — the messenger hears the limit, not a crash.
            expect(client.failClaudeLaunchTurn).toHaveBeenCalledWith({ failureReason: 'usage_limit' });
        } finally { await handlers.get('switch')?.(); await launched; }
    });

    // PR #1288 review: with no account left, an answered turn must not gain a second, failed turn saying the request stopped.
    it('does not close an answered turn as stopped when the refusal finds no other account', async () => {
        vi.mocked(requestSetupTokenRebind).mockResolvedValueOnce({ ok: false, reason: 'NO_ACCOUNT' });
        const queue = new MessageQueue2<EnhancedMode>(hashObject);
        const handlers = new Map<string, () => Promise<unknown>>();
        const client = {
            sessionId: 'happy-session-1',
            rpcHandlerManager: { registerHandler: (name: string, handler: () => Promise<unknown>) => handlers.set(name, handler) },
            updateAgentState: vi.fn(), updateMetadata: vi.fn(), getMetadata: () => ({}),
            setClaudeRuntimeAccount: vi.fn(), sendClaudeSessionMessage: vi.fn(), sendStreamDelta: vi.fn(),
            setPendingTurnRequestId: vi.fn(), sendFinalAnswerForChannelTurn: vi.fn(),
            applyClaudeTurnResult: vi.fn(), noteContextUsageSignal: vi.fn(), closeClaudeSessionTurn: vi.fn(), sendSessionEvent: vi.fn(),
            failClaudeLaunchTurn: vi.fn(),
        };
        const generations: Array<{ prompts: string[] }> = [];
        vi.mocked(query).mockImplementation(({ prompt }) => {
            const generation = { prompts: [] as string[] };
            generations.push(generation);
            const first = generations.length === 1;
            return Object.assign((async function* () {
                yield { type: 'system', subtype: 'init', session_id: '', tools: [], mcp_servers: [], apiKeySource: 'none' };
                for await (const message of prompt as AsyncIterable<SDKUserMessage>) {
                    generation.prompts.push(JSON.stringify(message.message.content));
                    yield assistant(`msg-${generations.length}`);
                    if (first) yield refused;
                    yield { type: 'result', subtype: 'success', result: 'done', is_error: false, uuid: `result-${generations.length}` };
                    if (first) throw new Error('Claude Code process exited with code 1');
                }
            })(), { mcpServerStatus: async () => [], setPermissionMode: async () => {} }) as unknown as ReturnType<typeof query>;
        });
        queue.push('hello', { permissionMode: 'default', model: 'claude-sonnet-5' });
        const session = {
            lessonReviewLifecycle: { controller: new AbortController(), completedAssistantTurns: 0 }, cancelLessonReview: vi.fn(),
            sessionId: 'claude-1', path: process.cwd(), queue, client, mcpServers: {},
            api: { push: () => ({ sendSessionNotification: vi.fn() }) },
            consumeOneTimeFlags: vi.fn(), onThinkingChange: vi.fn(), onAbort: vi.fn(),
        };
        const launched = claudeRemoteLauncher(session as unknown as Session);
        try {
            await vi.waitFor(() => expect(requestSetupTokenRebind).toHaveBeenCalledTimes(1));
            queue.push('next', { permissionMode: 'default', model: 'claude-sonnet-5' });
            await vi.waitFor(() => expect(generations[1]?.prompts.join('\n')).toContain('next'));
            expect(client.failClaudeLaunchTurn).not.toHaveBeenCalled();
            expect(client.sendSessionEvent.mock.calls.map(([event]) => event).filter(event => event.isError)).toEqual([]);
        } finally { await handlers.get('switch')?.(); await launched; }
    });

    // walter-gpu 2026-11-09 17:35: the turn succeeded, then the provider died on a background-task
    // notification while the account was refused. Continuing it re-sent an answered input.
    it('does not continue an answered turn when the provider exits after its successful result under a refusal', async () => {
        const queue = new MessageQueue2<EnhancedMode>(hashObject);
        const handlers = new Map<string, () => Promise<unknown>>();
        const client = {
            sessionId: 'happy-session-1',
            rpcHandlerManager: { registerHandler: (name: string, handler: () => Promise<unknown>) => handlers.set(name, handler) },
            updateAgentState: vi.fn(), updateMetadata: vi.fn(), getMetadata: () => ({}),
            setClaudeRuntimeAccount: vi.fn(), sendClaudeSessionMessage: vi.fn(), sendStreamDelta: vi.fn(),
            setPendingTurnRequestId: vi.fn(), sendFinalAnswerForChannelTurn: vi.fn(),
            applyClaudeTurnResult: vi.fn(), noteContextUsageSignal: vi.fn(), closeClaudeSessionTurn: vi.fn(), sendSessionEvent: vi.fn(),
            failClaudeLaunchTurn: vi.fn(),
        };
        const generations: Array<{ prompts: string[] }> = [];
        vi.mocked(query).mockImplementation(({ prompt }) => {
            const generation = { prompts: [] as string[] };
            generations.push(generation);
            const first = generations.length === 1;
            return Object.assign((async function* () {
                yield { type: 'system', subtype: 'init', session_id: '', tools: [], mcp_servers: [], apiKeySource: 'none' };
                for await (const message of prompt as AsyncIterable<SDKUserMessage>) {
                    generation.prompts.push(JSON.stringify(message.message.content));
                    yield assistant(`msg-${generations.length}`);
                    if (first) yield refused;
                    yield { type: 'result', subtype: 'success', result: 'done', is_error: false, uuid: `result-${generations.length}` };
                    if (first) throw new Error('Claude Code process exited with code 1');
                }
            })(), { mcpServerStatus: async () => [], setPermissionMode: async () => {} }) as unknown as ReturnType<typeof query>;
        });
        queue.push('hello', { permissionMode: 'default', model: 'claude-sonnet-5' });
        const session = {
            lessonReviewLifecycle: { controller: new AbortController(), completedAssistantTurns: 0 }, cancelLessonReview: vi.fn(),
            sessionId: 'claude-1', path: process.cwd(), queue, client, mcpServers: {},
            api: { push: () => ({ sendSessionNotification: vi.fn() }) },
            consumeOneTimeFlags: vi.fn(), onThinkingChange: vi.fn(), onAbort: vi.fn(),
        };
        const launched = claudeRemoteLauncher(session as unknown as Session);
        try {
            // The refusal still moves the session to another account.
            await vi.waitFor(() => expect(requestSetupTokenRebind).toHaveBeenCalledTimes(1));
            queue.push('next', { permissionMode: 'default', model: 'claude-sonnet-5' });
            await vi.waitFor(() => expect(generations[1]?.prompts.join('\n')).toContain('next'));
            expect(generations[1].prompts[0]).toContain('next');
            expect(generations.flatMap(generation => generation.prompts).join('\n')).not.toContain(CONTINUE_PROMPT);
            // The answered turn is not followed by a launch failure or an empty failed turn.
            expect(client.failClaudeLaunchTurn).not.toHaveBeenCalled();
            expect(client.sendSessionEvent).not.toHaveBeenCalledWith({ type: 'message',
                message: describeClaudeLaunchFailure(new Error('Claude Code process exited with code 1')) });
        } finally { await handlers.get('switch')?.(); await launched; }
    });

    it('still continues a refused turn whose provider exits mid-turn after an earlier turn was answered', async () => {
        const queue = new MessageQueue2<EnhancedMode>(hashObject);
        const handlers = new Map<string, () => Promise<unknown>>();
        const client = {
            sessionId: 'happy-session-1',
            rpcHandlerManager: { registerHandler: (name: string, handler: () => Promise<unknown>) => handlers.set(name, handler) },
            updateAgentState: vi.fn(), updateMetadata: vi.fn(), getMetadata: () => ({}),
            setClaudeRuntimeAccount: vi.fn(), sendClaudeSessionMessage: vi.fn(), sendStreamDelta: vi.fn(),
            setPendingTurnRequestId: vi.fn(), sendFinalAnswerForChannelTurn: vi.fn(),
            applyClaudeTurnResult: vi.fn(), noteContextUsageSignal: vi.fn(), closeClaudeSessionTurn: vi.fn(), sendSessionEvent: vi.fn(),
            failClaudeLaunchTurn: vi.fn(),
        };
        const generations: Array<{ prompts: string[] }> = [];
        vi.mocked(query).mockImplementation(({ prompt }) => {
            const generation = { prompts: [] as string[] };
            generations.push(generation);
            const first = generations.length === 1;
            return Object.assign((async function* () {
                yield { type: 'system', subtype: 'init', session_id: '', tools: [], mcp_servers: [], apiKeySource: 'none' };
                for await (const message of prompt as AsyncIterable<SDKUserMessage>) {
                    generation.prompts.push(JSON.stringify(message.message.content));
                    if (first && generation.prompts.length === 2) {
                        yield refused;
                        throw new Error('Claude Code process exited with code 1');
                    }
                    yield assistant(`msg-${generations.length}-${generation.prompts.length}`);
                    yield { type: 'result', subtype: 'success', result: 'done', is_error: false, uuid: `result-${generations.length}-${generation.prompts.length}` };
                    if (!first) return;
                }
            })(), { mcpServerStatus: async () => [], setPermissionMode: async () => {} }) as unknown as ReturnType<typeof query>;
        });
        queue.push('hello', { permissionMode: 'default', model: 'claude-sonnet-5' });
        const session = {
            lessonReviewLifecycle: { controller: new AbortController(), completedAssistantTurns: 0 }, cancelLessonReview: vi.fn(),
            sessionId: 'claude-1', path: process.cwd(), queue, client, mcpServers: {},
            api: { push: () => ({ sendSessionNotification: vi.fn() }) },
            consumeOneTimeFlags: vi.fn(), onThinkingChange: vi.fn(), onAbort: vi.fn(),
        };
        const launched = claudeRemoteLauncher(session as unknown as Session);
        try {
            await vi.waitFor(() => expect(generations[0]?.prompts).toHaveLength(1));
            queue.push('again', { permissionMode: 'default', model: 'claude-sonnet-5' });
            await vi.waitFor(() => expect(generations[1]?.prompts[0]).toContain(CONTINUE_PROMPT));
        } finally { await handlers.get('switch')?.(); await launched; }
    });

    it('hands a message that arrives after a switch to a provider restarted on the new account', async () => {
        const queue = new MessageQueue2<EnhancedMode>(hashObject);
        const handlers = new Map<string, () => Promise<unknown>>();
        const client = {
            sessionId: 'happy-session-1',
            rpcHandlerManager: { registerHandler: (name: string, handler: () => Promise<unknown>) => handlers.set(name, handler) },
            updateAgentState: vi.fn(), updateMetadata: vi.fn(), getMetadata: () => ({}),
            setClaudeRuntimeAccount: vi.fn(), sendClaudeSessionMessage: vi.fn(), sendStreamDelta: vi.fn(),
            setPendingTurnRequestId: vi.fn(), sendFinalAnswerForChannelTurn: vi.fn(),
            applyClaudeTurnResult: vi.fn(), noteContextUsageSignal: vi.fn(), closeClaudeSessionTurn: vi.fn(), sendSessionEvent: vi.fn(),
        };
        const generations: Array<{ token?: string; prompts: string[] }> = [];
        vi.mocked(query).mockImplementation(({ prompt, options }) => {
            const generation = { token: options?.env?.CLAUDE_CODE_OAUTH_TOKEN, prompts: [] as string[] };
            generations.push(generation);
            const first = generations.length === 1;
            const response = (async function* () {
                yield { type: 'system', subtype: 'init', session_id: '', tools: [], mcp_servers: [], apiKeySource: 'none' };
                for await (const message of prompt as AsyncIterable<SDKUserMessage>) {
                    generation.prompts.push(JSON.stringify(message.message.content));
                    yield assistant(`msg-${generations.length}`);
                    yield { type: 'result', subtype: 'success', result: 'done', is_error: false, uuid: `result-${generations.length}` };
                    if (first) {
                        // Another turn boundary switched the account while this provider waits for its next message.
                        setTimeout(() => {
                            process.env.CLAUDE_CODE_OAUTH_TOKEN = 'sk-ant-oat01-second';
                            process.env.HAPPY_AI_AUTH_SETUP_TOKEN_BINDING = '{"account":"second"}';
                            queue.push('after the switch', { permissionMode: 'default', model: 'claude-sonnet-5' });
                        }, 10);
                        continue;
                    }
                    void handlers.get('switch')!();
                    return;
                }
            })();
            return Object.assign(response, { mcpServerStatus: async () => [], setPermissionMode: async () => {} }) as unknown as ReturnType<typeof query>;
        });
        queue.push('hello', { permissionMode: 'default', model: 'claude-sonnet-5' });
        const session: Record<string, unknown> = {
            lessonReviewLifecycle: { controller: new AbortController(), completedAssistantTurns: 0 },
            cancelLessonReview: vi.fn(),
            sessionId: 'claude-1', path: process.cwd(), queue, client, mcpServers: {},
            api: { push: () => ({ sendSessionNotification: vi.fn() }) },
            consumeOneTimeFlags: vi.fn(), onThinkingChange: vi.fn(), onAbort: vi.fn(),
        };

        await claudeRemoteLauncher(session as unknown as Session);

        expect(generations.map(generation => generation.token)).toEqual(['sk-ant-oat01-first', 'sk-ant-oat01-second']);
        const activeBindings = vi.mocked(reportSetupTokenActivity).mock.calls.filter(c => c[2].state === 'active').map(c => c[1]);
        expect(activeBindings).toContain('{"account":"first"}');
        expect(activeBindings.at(-1)).toBe('{"account":"second"}');
        expect(vi.mocked(reportSetupTokenActivity).mock.calls.at(-1)?.[2].state).toBe('finished');
        expect(generations[0].prompts.join()).not.toContain('after the switch');
        expect(generations[1].prompts[0]).toContain('after the switch');
        expect(requestSetupTokenRebind).not.toHaveBeenCalled();
    });
    it.each([
        ['stops when asked', true],
        // An ambient watcher or a CLI that does not answer the stop: only closing the process ends it.
        ['outlives the stop', false],
    ] as const)('hands a message after a switch to the new account even when the old provider\'s background work %s', async (_work, honoursStop) => {
        const queue = new MessageQueue2<EnhancedMode>(hashObject);
        const handlers = new Map<string, () => Promise<unknown>>();
        const client = {
            sessionId: 'happy-session-1',
            rpcHandlerManager: { registerHandler: (name: string, handler: () => Promise<unknown>) => handlers.set(name, handler) },
            updateAgentState: vi.fn(), updateMetadata: vi.fn((update: (current: object) => object) => update({})), getMetadata: () => ({}),
            setClaudeRuntimeAccount: vi.fn(), sendClaudeSessionMessage: vi.fn(), sendStreamDelta: vi.fn(),
            setPendingTurnRequestId: vi.fn(), sendFinalAnswerForChannelTurn: vi.fn(),
            applyClaudeTurnResult: vi.fn(), noteContextUsageSignal: vi.fn(), closeClaudeSessionTurn: vi.fn(), sendSessionEvent: vi.fn(),
        };
        const server = { task_id: 'server-1', task_type: 'local_bash', description: 'dev server' };
        const generations: Array<{ token?: string; prompts: string[] }> = [];
        let inputEnded = false;
        const stopsBeforeInputEnded: boolean[] = [];
        let workStopped!: () => void;
        const stopped = new Promise<void>(resolve => { workStopped = resolve; });
        vi.mocked(query).mockImplementation(({ prompt, options }) => {
            const generation = { token: options?.env?.CLAUDE_CODE_OAUTH_TOKEN, prompts: [] as string[] };
            generations.push(generation);
            const first = generations.length === 1;
            const response = (async function* () {
                yield { type: 'system', subtype: 'init', session_id: '', tools: [], mcp_servers: [], apiKeySource: 'none' };
                for await (const message of prompt as AsyncIterable<SDKUserMessage>) {
                    generation.prompts.push(JSON.stringify(message.message.content));
                    yield assistant(`msg-${generations.length}`);
                    if (first) yield { type: 'system', subtype: 'background_tasks_changed', tasks: [server] };
                    yield { type: 'result', subtype: 'success', result: 'done', is_error: false, uuid: `result-${generations.length}` };
                    if (first) {
                        setTimeout(() => {
                            process.env.CLAUDE_CODE_OAUTH_TOKEN = 'sk-ant-oat01-second';
                            process.env.HAPPY_AI_AUTH_SETUP_TOKEN_BINDING = '{"account":"second"}';
                            queue.push('after the switch', { permissionMode: 'default', model: 'claude-sonnet-5' });
                        }, 10);
                        continue;
                    }
                    void handlers.get('switch')!();
                    return;
                }
                if (!first) return;
                inputEnded = true;
                // Like Claude Code: an ended input does not end a process whose background work runs.
                const signal = options!.abortController!.signal;
                await Promise.race([stopped, new Promise(resolve => signal.addEventListener('abort', resolve, { once: true }))]);
                yield { type: 'system', subtype: 'background_tasks_changed', tasks: [] };
            })();
            return Object.assign(response, {
                mcpServerStatus: async () => [], setPermissionMode: async () => {},
                // Control requests travel on the provider's input: a stop after its end never arrives.
                stopTask: async (_taskId: string) => { stopsBeforeInputEnded.push(!inputEnded); if (honoursStop && !inputEnded) workStopped(); },
            }) as unknown as ReturnType<typeof query>;
        });
        queue.push('hello', { permissionMode: 'default', model: 'claude-sonnet-5' });
        const session: Record<string, unknown> = {
            lessonReviewLifecycle: { controller: new AbortController(), completedAssistantTurns: 0 },
            cancelLessonReview: vi.fn(),
            sessionId: 'claude-1', path: process.cwd(), queue, client, mcpServers: {},
            api: { push: () => ({ sendSessionNotification: vi.fn() }) },
            consumeOneTimeFlags: vi.fn(), onThinkingChange: vi.fn(), onAbort: vi.fn(),
        };

        vi.useFakeTimers({ shouldAdvanceTime: true, toFake: ['setTimeout', 'clearTimeout'] });
        try {
            const launcher = claudeRemoteLauncher(session as unknown as Session);
            await vi.waitFor(() => expect(inputEnded).toBe(true));
            if (!honoursStop) await vi.advanceTimersByTimeAsync(CREDENTIAL_RESTART_EXIT_BUDGET_MS);
            await launcher;
        } finally {
            vi.useRealTimers();
        }

        expect(stopsBeforeInputEnded).toEqual([true]);
        expect(generations.map(generation => generation.token)).toEqual(['sk-ant-oat01-first', 'sk-ant-oat01-second']);
        expect(generations[1].prompts[0]).toContain('after the switch');
        expect(client.sendSessionEvent).toHaveBeenCalledWith({ type: 'message', message: BACKGROUND_WORK_STOPPED_FOR_RESTART_NOTICE });
        // Closing the provider for the new account is not the member's stop.
        expect(client.sendSessionEvent).not.toHaveBeenCalledWith({ type: 'message', message: 'Aborted by user' });
        // A turn the closed provider may still have had open does not stay open.
        if (!honoursStop) expect(client.closeClaudeSessionTurn).toHaveBeenCalledWith('cancelled');
    }, 15_000);
    it('lets a turn the old provider opened itself outlive the exit budget when it had no background work to stop', async () => {
        const queue = new MessageQueue2<EnhancedMode>(hashObject);
        const handlers = new Map<string, () => Promise<unknown>>();
        const client = {
            sessionId: 'happy-session-1',
            rpcHandlerManager: { registerHandler: (name: string, handler: () => Promise<unknown>) => handlers.set(name, handler) },
            updateAgentState: vi.fn(), updateMetadata: vi.fn(), getMetadata: () => ({}),
            setClaudeRuntimeAccount: vi.fn(), sendClaudeSessionMessage: vi.fn(), sendStreamDelta: vi.fn(),
            setPendingTurnRequestId: vi.fn(), sendFinalAnswerForChannelTurn: vi.fn(),
            applyClaudeTurnResult: vi.fn(), noteContextUsageSignal: vi.fn(), closeClaudeSessionTurn: vi.fn(), sendSessionEvent: vi.fn(),
        };
        const generations: Array<{ token?: string; prompts: string[] }> = [];
        let ownTurnStarted = false, ownTurnFinished = false, firstAborted = false;
        let finishOwnTurn!: () => void;
        const ownTurn = new Promise<void>(resolve => { finishOwnTurn = resolve; });
        vi.mocked(query).mockImplementation(({ prompt, options }) => {
            const generation = { token: options?.env?.CLAUDE_CODE_OAUTH_TOKEN, prompts: [] as string[] };
            generations.push(generation);
            const first = generations.length === 1;
            if (first) options!.abortController!.signal.addEventListener('abort', () => { firstAborted = true; }, { once: true });
            const response = (async function* () {
                yield { type: 'system', subtype: 'init', session_id: '', tools: [], mcp_servers: [], apiKeySource: 'none' };
                for await (const message of prompt as AsyncIterable<SDKUserMessage>) {
                    generation.prompts.push(JSON.stringify(message.message.content));
                    yield assistant(`msg-${generations.length}`);
                    yield { type: 'result', subtype: 'success', result: 'done', is_error: false, uuid: `result-${generations.length}` };
                    if (first) {
                        setTimeout(() => {
                            process.env.CLAUDE_CODE_OAUTH_TOKEN = 'sk-ant-oat01-second';
                            process.env.HAPPY_AI_AUTH_SETUP_TOKEN_BINDING = '{"account":"second"}';
                            queue.push('after the switch', { permissionMode: 'default', model: 'claude-sonnet-5' });
                        }, 10);
                        continue;
                    }
                    void handlers.get('switch')!();
                    return;
                }
                if (!first) return;
                // A turn of its own (an earlier wait reporting back) still runs when the input ends, longer than the budget.
                yield { type: 'system', subtype: 'init', session_id: '', tools: [], mcp_servers: [], apiKeySource: 'none' };
                ownTurnStarted = true;
                await ownTurn;
                yield assistant('msg-own');
                yield { type: 'result', subtype: 'success', result: 'reported', is_error: false, uuid: 'result-own' };
                ownTurnFinished = true;
            })();
            return Object.assign(response, { mcpServerStatus: async () => [], setPermissionMode: async () => {}, stopTask: async () => {} }) as unknown as ReturnType<typeof query>;
        });
        queue.push('hello', { permissionMode: 'default', model: 'claude-sonnet-5' });
        const session: Record<string, unknown> = {
            lessonReviewLifecycle: { controller: new AbortController(), completedAssistantTurns: 0 },
            cancelLessonReview: vi.fn(),
            sessionId: 'claude-1', path: process.cwd(), queue, client, mcpServers: {},
            api: { push: () => ({ sendSessionNotification: vi.fn() }) },
            consumeOneTimeFlags: vi.fn(), onThinkingChange: vi.fn(), onAbort: vi.fn(),
        };

        vi.useFakeTimers({ shouldAdvanceTime: true, toFake: ['setTimeout', 'clearTimeout'] });
        try {
            const launcher = claudeRemoteLauncher(session as unknown as Session);
            await vi.waitFor(() => expect(ownTurnStarted).toBe(true));
            await vi.advanceTimersByTimeAsync(CREDENTIAL_RESTART_EXIT_BUDGET_MS * 2);
            expect(firstAborted).toBe(false);
            finishOwnTurn();
            await launcher;
        } finally {
            vi.useRealTimers();
        }

        expect(ownTurnFinished).toBe(true);
        expect(generations[1].prompts[0]).toContain('after the switch');
        expect(client.sendSessionEvent).not.toHaveBeenCalledWith({ type: 'message', message: BACKGROUND_WORK_STOPPED_FOR_RESTART_NOTICE });
    }, 15_000);
    it('retries a switch that failed at the turn boundary before the next message reaches the used-up account', async () => {
        vi.mocked(requestSetupTokenRebind).mockResolvedValueOnce({ ok: false, reason: 'REQUEST_FAILED' });
        const queue = new MessageQueue2<EnhancedMode>(hashObject);
        const handlers = new Map<string, () => Promise<unknown>>();
        const client = {
            sessionId: 'happy-session-1',
            rpcHandlerManager: { registerHandler: (name: string, handler: () => Promise<unknown>) => handlers.set(name, handler) },
            updateAgentState: vi.fn(), updateMetadata: vi.fn(), getMetadata: () => ({}),
            setClaudeRuntimeAccount: vi.fn(), sendClaudeSessionMessage: vi.fn(), sendStreamDelta: vi.fn(),
            setPendingTurnRequestId: vi.fn(), sendFinalAnswerForChannelTurn: vi.fn(),
            applyClaudeTurnResult: vi.fn(), noteContextUsageSignal: vi.fn(), closeClaudeSessionTurn: vi.fn(), sendSessionEvent: vi.fn(),
        };
        const generations: Array<{ token?: string; prompts: string[] }> = [];
        vi.mocked(query).mockImplementation(({ prompt, options }) => {
            const generation = { token: options?.env?.CLAUDE_CODE_OAUTH_TOKEN, prompts: [] as string[] };
            generations.push(generation);
            const first = generations.length === 1;
            const response = (async function* () {
                yield { type: 'system', subtype: 'init', session_id: '', tools: [], mcp_servers: [], apiKeySource: 'none' };
                for await (const message of prompt as AsyncIterable<SDKUserMessage>) {
                    generation.prompts.push(JSON.stringify(message.message.content));
                    if (first) {
                        yield refused;
                        yield { type: 'result', subtype: 'success', result: 'Claude AI usage limit reached', is_error: true, uuid: 'result-1' };
                        // The boundary's switch fails for now; the user writes again a little later.
                        setTimeout(() => queue.push('try again', { permissionMode: 'default', model: 'claude-sonnet-5' }), 10);
                        continue;
                    }
                    yield assistant('msg-2');
                    yield { type: 'result', subtype: 'success', result: 'done', is_error: false, uuid: 'result-2' };
                    void handlers.get('switch')!();
                    return;
                }
            })();
            return Object.assign(response, { mcpServerStatus: async () => [], setPermissionMode: async () => {} }) as unknown as ReturnType<typeof query>;
        });
        queue.push('hello', { permissionMode: 'default', model: 'claude-sonnet-5' });
        const session: Record<string, unknown> = {
            lessonReviewLifecycle: { controller: new AbortController(), completedAssistantTurns: 0 },
            cancelLessonReview: vi.fn(),
            sessionId: 'claude-1', path: process.cwd(), queue, client, mcpServers: {},
            api: { push: () => ({ sendSessionNotification: vi.fn() }) },
            consumeOneTimeFlags: vi.fn(), onThinkingChange: vi.fn(), onAbort: vi.fn(),
        };

        await claudeRemoteLauncher(session as unknown as Session);

        expect(requestSetupTokenRebind).toHaveBeenCalledTimes(2);
        expect(generations.map(generation => generation.token)).toEqual(['sk-ant-oat01-first', 'sk-ant-oat01-second']);
        const activeBindings = vi.mocked(reportSetupTokenActivity).mock.calls.filter(c => c[2].state === 'active').map(c => c[1]);
        expect(activeBindings).toContain('{"account":"first"}');
        expect(activeBindings.at(-1)).toBe('{"account":"second"}');
        expect(vi.mocked(reportSetupTokenActivity).mock.calls.at(-1)?.[2].state).toBe('finished');
        expect(generations[0].prompts.join()).not.toContain('try again');
        expect(generations[1].prompts.join()).toContain('try again');
    });
    // Saycode specs/claude-setup-token-managed-sync R7: the newly assigned account is applied to this PC after the refusal.
    it.each(['continue', 'stop'])('handles background rotation after account application: %s', async action => {
        vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'], shouldAdvanceTime: true });
        try {
            vi.mocked(requestSetupTokenRebind).mockResolvedValueOnce({ ok: false, reason: 'APPLY_REQUIRED' });
            const queue = new MessageQueue2<EnhancedMode>(hashObject);
            const handlers = new Map<string, () => Promise<unknown>>();
            const client = {
                sessionId: 'happy-session-1',
                rpcHandlerManager: { registerHandler: (name: string, handler: () => Promise<unknown>) => handlers.set(name, handler) },
                updateAgentState: vi.fn(), updateMetadata: vi.fn(), getMetadata: () => ({}),
                setClaudeRuntimeAccount: vi.fn(), sendClaudeSessionMessage: vi.fn(), sendStreamDelta: vi.fn(),
                setPendingTurnRequestId: vi.fn(), sendFinalAnswerForChannelTurn: vi.fn(),
                applyClaudeTurnResult: vi.fn(), noteContextUsageSignal: vi.fn(), closeClaudeSessionTurn: vi.fn(), sendSessionEvent: vi.fn(),
            };
            const witness = attachInputEvidence(client);
            const generations: Array<{ token?: string; prompts: string[] }> = [];
            vi.mocked(query).mockImplementation(({ prompt, options }) => {
                const generation = { token: options?.env?.CLAUDE_CODE_OAUTH_TOKEN, prompts: [] as string[] };
                generations.push(generation);
                const first = generations.length === 1;
                const response = (async function* () {
                    yield { type: 'system', subtype: 'init', session_id: '', tools: [], mcp_servers: [], apiKeySource: 'none' };
                    for await (const message of prompt as AsyncIterable<SDKUserMessage>) {
                        generation.prompts.push(JSON.stringify(message.message.content));
                        if (first) {
                            yield refused;
                            yield { type: 'result', subtype: 'success', result: 'Claude AI usage limit reached', is_error: true, uuid: 'result-1' };
                            continue;
                        }
                        yield assistant('msg-2');
                        yield { type: 'result', subtype: 'success', result: 'done', is_error: false, uuid: 'result-2' };
                        void handlers.get('switch')!();
                        return;
                    }
                })();
                return Object.assign(response, { mcpServerStatus: async () => [], setPermissionMode: async () => {} }) as unknown as ReturnType<typeof query>;
            });
            queue.push('hello', { permissionMode: 'default', model: 'claude-sonnet-5' }, undefined, undefined, undefined, undefined,
                { ref: { kind: 'rest', serverMessageId: 'original-input', serverSeq: 1 } });
            const session: Record<string, unknown> = {
                lessonReviewLifecycle: { controller: new AbortController(), completedAssistantTurns: 0 },
                cancelLessonReview: vi.fn(),
                sessionId: 'claude-1', path: process.cwd(), queue, client, mcpServers: {},
                api: { push: () => ({ sendSessionNotification: vi.fn() }) },
                consumeOneTimeFlags: vi.fn(), onThinkingChange: vi.fn(), onAbort: vi.fn(),
            };

            const launched = claudeRemoteLauncher(session as unknown as Session);
            await vi.waitFor(() => expect(client.sendSessionEvent).toHaveBeenCalledWith({ type: 'message', message: APPLY_REQUIRED_NOTICE, setupTokenRotation: { version: 1, state: 'apply-required' } }));
            expect(generations).toHaveLength(1);
            if (action === 'stop') {
                await handlers.get('abort')!();
                expect(witness.tracker.snapshot()).toBeNull();
                expect(witness.tracker.takeContinuation()).toBeUndefined();
                const notices = client.sendSessionEvent.mock.calls.filter(([event]) => 'setupTokenRotation' in event).length;
                await vi.advanceTimersByTimeAsync(5 * 60000);
                expect(requestSetupTokenRebind).toHaveBeenCalledTimes(1);
                expect(generations).toHaveLength(1);
                expect(client.sendSessionEvent.mock.calls.filter(([event]) => 'setupTokenRotation' in event).length).toBe(notices);
                await handlers.get('switch')!(); await launched;
                return;
            }
            // Nobody writes; a minute later the retry finds the account applied.
            await vi.advanceTimersByTimeAsync(60_000);
            await launched;

            expect(requestSetupTokenRebind).toHaveBeenCalledTimes(2);
            expect(generations.map(generation => generation.token)).toEqual(['sk-ant-oat01-first', 'sk-ant-oat01-second']);
        const activeBindings = vi.mocked(reportSetupTokenActivity).mock.calls.filter(c => c[2].state === 'active').map(c => c[1]);
        expect(activeBindings).toContain('{"account":"first"}');
        expect(activeBindings.at(-1)).toBe('{"account":"second"}');
        expect(vi.mocked(reportSetupTokenActivity).mock.calls.at(-1)?.[2].state).toBe('finished');
            expect(generations[1].prompts[0]).toContain(CONTINUE_PROMPT);
            const ends = witness.events.filter(event => event.ev.t === 'turn-end');
            expect(ends[0].ev).toMatchObject({ inputEvidence: { terminal: true,
                continuation: { kind: 'none', state: 'none' } } });
            expect(ends.at(-1)?.ev).toMatchObject({ inputEvidence: { inputCount: 1,
                inputs: [{ kind: 'unidentified' }],
                terminal: true, continuation: { kind: 'none', state: 'none' } } });
            expect(client.sendSessionEvent).toHaveBeenCalledWith({ type: 'message', message: SWITCHED_NOTICE, setupTokenRotation: { version: 1, state: 'switched' } });
        } finally {
            vi.useRealTimers();
        }
    });
    it('continues the refused turn in the live provider when the refused provider exited while the background wait was pending', async () => {
        vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'], shouldAdvanceTime: true });
        try {
            // Refused at the turn boundary and again when the next provider starts; the background retry then succeeds.
            vi.mocked(requestSetupTokenRebind).mockResolvedValueOnce({ ok: false, reason: 'APPLY_REQUIRED' }).mockResolvedValueOnce({ ok: false, reason: 'APPLY_REQUIRED' });
            const queue = new MessageQueue2<EnhancedMode>(hashObject);
            const handlers = new Map<string, () => Promise<unknown>>();
            const client = {
                sessionId: 'happy-session-1',
                rpcHandlerManager: { registerHandler: (name: string, handler: () => Promise<unknown>) => handlers.set(name, handler) },
                updateAgentState: vi.fn(), updateMetadata: vi.fn(), getMetadata: () => ({}),
                setClaudeRuntimeAccount: vi.fn(), sendClaudeSessionMessage: vi.fn(), sendStreamDelta: vi.fn(),
                setPendingTurnRequestId: vi.fn(), sendFinalAnswerForChannelTurn: vi.fn(),
                applyClaudeTurnResult: vi.fn(), noteContextUsageSignal: vi.fn(), closeClaudeSessionTurn: vi.fn(), sendSessionEvent: vi.fn(),
            };
            const generations: Array<{ token?: string; prompts: string[] }> = [];
            vi.mocked(query).mockImplementation(({ prompt, options }) => {
                const generation = { token: options?.env?.CLAUDE_CODE_OAUTH_TOKEN, prompts: [] as string[] };
                generations.push(generation);
                const index = generations.length;
                const response = (async function* () {
                    // Like the real CLI, a provider reports `init` only once its first message arrived.
                    const init = { type: 'system', subtype: 'init', session_id: '', tools: [], mcp_servers: [], apiKeySource: 'none' };
                    for await (const message of prompt as AsyncIterable<SDKUserMessage>) {
                        if (generation.prompts.length === 0) yield init;
                        generation.prompts.push(JSON.stringify(message.message.content));
                        if (index === 1) {
                            yield refused;
                            yield { type: 'result', subtype: 'success', result: 'Claude AI usage limit reached', is_error: true, uuid: 'result-1' };
                            // The refused provider process ends on its own while the background wait is pending.
                            return;
                        }
                        yield assistant(`msg-${index}`);
                        yield { type: 'result', subtype: 'success', result: 'done', is_error: false, uuid: `result-${index}` };
                        void handlers.get('switch')!();
                        return;
                    }
                })();
                return Object.assign(response, { mcpServerStatus: async () => [], setPermissionMode: async () => {} }) as unknown as ReturnType<typeof query>;
            });
            queue.push('hello', { permissionMode: 'default', model: 'claude-sonnet-5' });
            const session: Record<string, unknown> = {
                lessonReviewLifecycle: { controller: new AbortController(), completedAssistantTurns: 0 },
                cancelLessonReview: vi.fn(),
                sessionId: 'claude-1', path: process.cwd(), queue, client, mcpServers: {},
                api: { push: () => ({ sendSessionNotification: vi.fn() }) },
                consumeOneTimeFlags: vi.fn(), onThinkingChange: vi.fn(), onAbort: vi.fn(),
            };

            const launched = claudeRemoteLauncher(session as unknown as Session);
            await vi.waitFor(() => expect(client.sendSessionEvent).toHaveBeenCalledWith({ type: 'message', message: APPLY_REQUIRED_NOTICE, setupTokenRotation: { version: 1, state: 'apply-required' } }));
            // The loop has started the next provider, which waits for its first input next to the wait the exited one left behind.
            for (let tick = 0; tick < 50; tick++) await new Promise(resolve => setImmediate(resolve));
            expect(generations).toHaveLength(1);
            await vi.advanceTimersByTimeAsync(60_000);
            // Lost to the exited provider's wait, the continuation never starts a provider on the new account.
            await vi.waitFor(() => expect(generations).toHaveLength(2), { timeout: 3_000 });
            await launched;

            expect(requestSetupTokenRebind).toHaveBeenCalledTimes(3);
            const continued = generations.find(generation => generation.prompts.some(prompt => prompt.includes(CONTINUE_PROMPT)));
            expect(continued?.token).toBe('sk-ant-oat01-second');
            expect(continued?.prompts[0]).toContain(CONTINUE_PROMPT);
        } finally {
            vi.useRealTimers();
        }
    });

    it('answers the next user message in the live provider when the refused provider exited while no account was left', async () => {
        // The rebind is still in flight when the refused provider exits, so both generations wait for it.
        let finishRebind!: () => void;
        vi.mocked(requestSetupTokenRebind).mockImplementation(() => new Promise(resolve => {
            finishRebind = () => resolve({ ok: false, reason: 'NO_ACCOUNT' });
        }));
        const queue = new MessageQueue2<EnhancedMode>(hashObject);
        const handlers = new Map<string, () => Promise<unknown>>();
        const client = {
            sessionId: 'happy-session-1',
            rpcHandlerManager: { registerHandler: (name: string, handler: () => Promise<unknown>) => handlers.set(name, handler) },
            updateAgentState: vi.fn(), updateMetadata: vi.fn(), getMetadata: () => ({}),
            setClaudeRuntimeAccount: vi.fn(), sendClaudeSessionMessage: vi.fn(), sendStreamDelta: vi.fn(),
            setPendingTurnRequestId: vi.fn(), sendFinalAnswerForChannelTurn: vi.fn(),
            applyClaudeTurnResult: vi.fn(), noteContextUsageSignal: vi.fn(), closeClaudeSessionTurn: vi.fn(), sendSessionEvent: vi.fn(),
        };
        const generations: Array<{ prompts: string[] }> = [];
        vi.mocked(query).mockImplementation(({ prompt }) => {
            const generation = { prompts: [] as string[] };
            generations.push(generation);
            const index = generations.length;
            const response = (async function* () {
                const init = { type: 'system', subtype: 'init', session_id: '', tools: [], mcp_servers: [], apiKeySource: 'none' };
                for await (const message of prompt as AsyncIterable<SDKUserMessage>) {
                    if (generation.prompts.length === 0) yield init;
                    generation.prompts.push(JSON.stringify(message.message.content));
                    if (index === 1) {
                        yield refused;
                        yield { type: 'result', subtype: 'success', result: 'Claude AI usage limit reached', is_error: true, uuid: 'result-1' };
                        // The refused provider process ends on its own while the rebind is pending.
                        return;
                    }
                    yield assistant(`msg-${index}`);
                    yield { type: 'result', subtype: 'success', result: 'done', is_error: false, uuid: `result-${index}` };
                    void handlers.get('switch')!();
                    return;
                }
            })();
            return Object.assign(response, { mcpServerStatus: async () => [], setPermissionMode: async () => {} }) as unknown as ReturnType<typeof query>;
        });
        queue.push('hello', { permissionMode: 'default', model: 'claude-sonnet-5' });
        const session: Record<string, unknown> = {
            lessonReviewLifecycle: { controller: new AbortController(), completedAssistantTurns: 0 },
            cancelLessonReview: vi.fn(),
            sessionId: 'claude-1', path: process.cwd(), queue, client, mcpServers: {},
            api: { push: () => ({ sendSessionNotification: vi.fn() }) },
            consumeOneTimeFlags: vi.fn(), onThinkingChange: vi.fn(), onAbort: vi.fn(),
        };

        const launched = claudeRemoteLauncher(session as unknown as Session);
        await vi.waitFor(() => expect(requestSetupTokenRebind).toHaveBeenCalledTimes(1));
        // Let the refused provider end and the next generation start waiting for its first input.
        for (let tick = 0; tick < 50; tick++) await new Promise(resolve => setImmediate(resolve));
        finishRebind();
        for (let tick = 0; tick < 50; tick++) await new Promise(resolve => setImmediate(resolve));
        queue.push('continue please', { permissionMode: 'default', model: 'claude-sonnet-5' });
        // Taken by the ended generation's wait, the message was dropped and the live one waited forever.
        await vi.waitFor(() => expect(generations).toHaveLength(2), { timeout: 3_000 });
        await launched;

        expect(generations[1].prompts[0]).toContain('continue please');
    });

    // The ended generation was already waiting for input when its provider exited on its own.
    it.each([
        ['after the ended generation returned', 'consumeOneTimeFlags'],
        ['while the next generation starts', 'claudeCheckSession'],
    ] as const)('answers a message that arrives %s in the live provider', async (_when, hook) => {
        const queue = new MessageQueue2<EnhancedMode>(hashObject);
        const handlers = new Map<string, () => Promise<unknown>>();
        const client = {
            sessionId: 'happy-session-1',
            rpcHandlerManager: { registerHandler: (name: string, handler: () => Promise<unknown>) => handlers.set(name, handler) },
            updateAgentState: vi.fn(), updateMetadata: vi.fn(), getMetadata: () => ({}),
            setClaudeRuntimeAccount: vi.fn(), sendClaudeSessionMessage: vi.fn(), sendStreamDelta: vi.fn(),
            setPendingTurnRequestId: vi.fn(), sendFinalAnswerForChannelTurn: vi.fn(),
            applyClaudeTurnResult: vi.fn(), noteContextUsageSignal: vi.fn(), closeClaudeSessionTurn: vi.fn(), sendSessionEvent: vi.fn(),
        };
        const generations: Array<{ prompts: string[] }> = [];
        vi.mocked(query).mockImplementation(({ prompt }) => {
            const generation = { prompts: [] as string[] };
            generations.push(generation);
            const index = generations.length;
            const response = (async function* () {
                const init = { type: 'system', subtype: 'init', session_id: '', tools: [], mcp_servers: [], apiKeySource: 'none' };
                for await (const message of prompt as AsyncIterable<SDKUserMessage>) {
                    if (generation.prompts.length === 0) yield init;
                    generation.prompts.push(JSON.stringify(message.message.content));
                    yield assistant(`msg-${index}`);
                    yield { type: 'result', subtype: 'success', result: 'done', is_error: false, uuid: `result-${index}` };
                    if (index === 1) {
                        // The provider exits on its own once its next-input wait is registered.
                        await vi.waitFor(() => expect(Reflect.get(queue, 'waiter')).not.toBeNull());
                        return;
                    }
                    void handlers.get('switch')!();
                    return;
                }
            })();
            return Object.assign(response, { mcpServerStatus: async () => [], setPermissionMode: async () => {} }) as unknown as ReturnType<typeof query>;
        });
        let arrived = false;
        const arrive = () => {
            if (arrived) return;
            arrived = true;
            queue.push('after exit', { permissionMode: 'default', model: 'claude-sonnet-5' });
        };
        let checks = 0;
        vi.mocked(claudeCheckSession).mockImplementation(() => {
            if (hook === 'claudeCheckSession' && ++checks === 2) arrive();
            return true;
        });
        queue.push('hello', { permissionMode: 'default', model: 'claude-sonnet-5' });
        const session: Record<string, unknown> = {
            lessonReviewLifecycle: { controller: new AbortController(), completedAssistantTurns: 0 },
            cancelLessonReview: vi.fn(),
            sessionId: 'claude-1', path: process.cwd(), queue, client, mcpServers: {},
            api: { push: () => ({ sendSessionNotification: vi.fn() }) },
            consumeOneTimeFlags: vi.fn(() => { if (hook === 'consumeOneTimeFlags') arrive(); }),
            onThinkingChange: vi.fn(), onAbort: vi.fn(),
        };

        try {
            const launched = claudeRemoteLauncher(session as unknown as Session);
            // Taken by the ended generation's wait, the message was dropped and the live one waited forever.
            await vi.waitFor(() => expect(generations).toHaveLength(2), { timeout: 3_000 });
            await launched;
        } finally {
            vi.mocked(claudeCheckSession).mockImplementation(() => true);
        }

        expect(generations[1].prompts[0]).toContain('after exit');
    });
});

function pinnedSdkControls() {
    let effective: Record<string, unknown> = {};
    return {
        initializationResult: async () => ({ claude_code_version: '2.1.308', hooks_applied: true }),
        applyFlagSettings: async (settings: Record<string, unknown>) => { effective = settings; },
        getSettings: async () => ({ effective, sources: [] }),
        reinitialize: async () => ({ account: { apiProvider: 'firstParty', tokenSource: 'CLAUDE_CODE_OAUTH_TOKEN' } }),
        close: () => {},
    };
}

it.each(['automatic', 'organization-only', 'authentication', 'consent-during-rebind'].flatMap(returnMode => [false, true].map(witnessed => ({ returnMode, witnessed }))))('keeps one conversation through organization, approved personal continuation and verified organization return ($returnMode, evidence=$witnessed)', async ({ returnMode, witnessed }) => {
    const original = formatSetupTokenBinding({ companyId:'org',groupScope:'org',userId:'owner',machineId:'pc',managedAccountId:'11111111-1111-4111-8111-111111111111',credentialGeneration:1,keyId:'f'.repeat(64),nonce:'22222222-2222-4222-8222-222222222222',issuedAt:1 })
    process.env.HAPPY_AI_AUTH_SETUP_TOKEN_BINDING = original;
    let available = false;
    let finishRebind: (() => void) | undefined;
    vi.mocked(requestSetupTokenRebind).mockImplementation(async () => {
        if (returnMode !== 'consent-during-rebind') return { ok: false, reason: 'NO_ACCOUNT' };
        return new Promise(resolve => { finishRebind = () => resolve({ ok: false, reason: 'NO_ACCOUNT' }); });
    });
    vi.mocked(requestSetupTokenAvailability).mockImplementation(async (_id,_binding,consent) => ({allLimited:!available && returnMode!=='authentication',availableAccountIds:available?['org-account']:[],consentApproved:!!consent,...(!available && returnMode==='authentication'?{fallbackReason:'organization-authentication' as const}:{})}));
    vi.mocked(returnFromPersonalClaude).mockResolvedValue({ok:true,environment:{CLAUDE_CODE_OAUTH_TOKEN:'fixture-org-return',HAPPY_AI_AUTH_SETUP_TOKEN_BINDING:original,HAPPY_AI_AUTH_SOURCE:'org-bundle'}});
    vi.mocked(readPersonalClaudeCredential).mockResolvedValue({accountRef:'a'.repeat(64),label:'pe…@example.test',accessToken:'fixture-personal',expiresAt:Date.now()+600000});
    const queue = new MessageQueue2<EnhancedMode>(hashObject), handlers = new Map<string, (params?: any) => Promise<any>>();
    const client = { sessionId:'happy-session-1',rpcHandlerManager:{registerHandler:(name:string,handler:any)=>handlers.set(name,handler)},
        updateAgentState:vi.fn(),updateMetadata:vi.fn(),getMetadata:()=>({}),setPersonalClaudeFallback:vi.fn(),setClaudeRuntimeAccount:vi.fn(),
        sendClaudeSessionMessage:vi.fn(),sendStreamDelta:vi.fn(),setPendingTurnRequestId:vi.fn(),sendFinalAnswerForChannelTurn:vi.fn(),
        applyClaudeTurnResult:vi.fn(),noteContextUsageSignal:vi.fn(),closeClaudeSessionTurn:vi.fn(),sendSessionEvent:vi.fn() };
    const evidence = witnessed ? attachInputEvidence(client) : null;
    const generations: Array<{token:string|undefined,resume:string|undefined,settingSources?:string[],prompts:string[]}> = [];
    vi.mocked(query).mockImplementation(({prompt,options}) => {
        const generation = {token:process.env.CLAUDE_CODE_OAUTH_TOKEN,resume:options?.resume,settingSources:options?.settingSources,prompts:[] as string[]};generations.push(generation);
        const nth=generations.length;
        return Object.assign((async function* () {
            yield {type:'system',subtype:'init',session_id:'',tools:[],mcp_servers:[],apiKeySource:'none'};
            for await(const message of prompt as AsyncIterable<SDKUserMessage>) {
                generation.prompts.push(JSON.stringify(message.message.content));
                if(nth===1) {
                    if(returnMode==='authentication') yield {...assistant('auth-refused'),error:'authentication_failed'}; else yield refused;
                    setTimeout(() => { void (async () => {
                        if (returnMode === 'consent-during-rebind') await vi.waitFor(() => expect(finishRebind).toBeTypeOf('function'));
                        // After an authentication failure the automatic organization switch answers first (specs/org-auth-failure-account-switch).
                        let offer: any;
                        await vi.waitFor(async () => { offer=(await handlers.get('personal-claude-fallback')!({action:'status'})).offer; expect(offer?.state).toBe('offer'); });
                        await handlers.get('personal-claude-fallback')!({action:'accept',accountRef:offer.accountRef,nonce:offer.nonce,consentProof:'fixture-proof'});
                        finishRebind?.();
                    })(); }, 0);
                    yield {type:'result',subtype:'error_during_execution',is_error:true,errors:[returnMode==='authentication'?'API Error: 401 token expired':'usage limit'],uuid:'refused-personal'};
                } else {
                    yield assistant(`personal-${nth}`);
                    if(nth===2) {
                        available=true;
                        if(returnMode!=='organization-only') queue.push('next request after recovery',{permissionMode:'default',model:'claude-sonnet-5'});
                        else setTimeout(()=>{void(async()=>{
                            const restored=await handlers.get('personal-claude-fallback')!({action:'restore-organization'});expect(restored.restored).toBe(true);
                            queue.push('next request after recovery',{permissionMode:'default',model:'claude-sonnet-5'});
                        })();},0);
                    }
                    else {void handlers.get('switch')!();}
                    yield {type:'result',subtype:'success',result:'done',is_error:false,uuid:`result-personal-${nth}`};
                    if(nth===3) return;
                }
            }
        })(),{...pinnedSdkControls(),mcpServerStatus:async()=>[],setPermissionMode:async()=>{}}) as unknown as ReturnType<typeof query>;
    });
    queue.push('continue this task',{permissionMode:'default',model:'claude-sonnet-5'}, undefined, undefined, undefined, undefined,
        { ref: { kind: 'rest', serverMessageId: 'refused-input', serverSeq: 1 } });
    const session={lessonReviewLifecycle:{controller:new AbortController(),completedAssistantTurns:0},cancelLessonReview:vi.fn(),sessionId:'claude-1',path:process.cwd(),queue,client,mcpServers:{},
        api:{push:()=>({sendSessionNotification:vi.fn()})},consumeOneTimeFlags:vi.fn(),onThinkingChange:vi.fn(),onAbort:vi.fn()};
    await claudeRemoteLauncher(session as unknown as Session);
    if (evidence) {
        const starts = evidence.events.filter(event => event.ev.t === 'turn-start');
        const original = (starts[0].ev as { inputEvidence: InputEvidenceV1 }).inputEvidence;
        if (returnMode === 'authentication') {
            // This refusal has actual mapped assistant activity, so its root is witnessed.
            expect(starts).toHaveLength(3);
            expect(starts[1].ev).toMatchObject({ inputEvidence: { rootBatchId: original.rootBatchId,
                inputs: [{ kind: 'rest', serverMessageId: 'refused-input', serverSeq: 1 }],
                continuation: { kind: 'claude-account-switch', state: 'running' } } });
            expect(starts[2].ev).not.toMatchObject({ inputEvidence: { rootBatchId: original.rootBatchId } });
        } else {
            // Textless refusal opens no turn. Neither subsequent real turn may borrow A.
            expect(starts).toHaveLength(2);
            for (const start of starts) expect((start.ev as { inputEvidence: InputEvidenceV1 }).inputEvidence.inputs)
                .not.toContainEqual({ kind: 'rest', serverMessageId: 'refused-input', serverSeq: 1 });
        }
    }
    expect(generations.map(g=>g.resume)).toEqual(['claude-1','claude-1','claude-1']);
    expect(generations.map(g=>g.token)).toEqual(['sk-ant-oat01-first','fixture-personal','fixture-org-return']);
    expect(generations.map(g=>g.prompts.length)).toEqual([1,1,1]);
    expect(client.setPersonalClaudeFallback).toHaveBeenLastCalledWith(undefined);
    expect(client.setClaudeRuntimeAccount).toHaveBeenLastCalledWith(undefined);
    expect(generations[1].settingSources).toEqual(generations[0].settingSources);
    expect(returnFromPersonalClaude).toHaveBeenCalledOnce();
    expect(client.setPersonalClaudeFallback.mock.calls.filter(([v])=>v!==undefined).map(([v])=>v.personal?.accountRef??null)).toEqual([null,'a'.repeat(64),null]);
});

it.each((['authority', 'channel', 'pending-authority', 'pending-recovery'] as const).flatMap(kind => [false, true].map(witnessed => ({ kind, witnessed }))))('reports refused personal input with its request identity ($kind, evidence=$witnessed)', async ({ kind, witnessed }) => {
    const original = formatSetupTokenBinding({ companyId:'org',groupScope:'org',userId:'owner',machineId:'pc',managedAccountId:'11111111-1111-4111-8111-111111111111',credentialGeneration:1,keyId:'f'.repeat(64),nonce:'22222222-2222-4222-8222-222222222222',issuedAt:1 })
    process.env.HAPPY_AI_AUTH_SETUP_TOKEN_BINDING = original;
    let recheckFails = false, recovered = false;
    vi.mocked(requestSetupTokenRebind).mockResolvedValue({ok:false,reason:'NO_ACCOUNT'});
    vi.mocked(requestSetupTokenAvailability).mockImplementation(async (_id,_binding,consent) => {
        if (recheckFails) throw new Error('daemon unreachable');
        return recovered ? {allLimited:false,availableAccountIds:['org-return'],consentApproved:false} : {allLimited:true,availableAccountIds:[],consentApproved:!!consent};
    });
    vi.mocked(returnFromPersonalClaude).mockResolvedValue({ok:true,environment:{CLAUDE_CODE_OAUTH_TOKEN:'fixture-org-return',HAPPY_AI_AUTH_SETUP_TOKEN_BINDING:original}});
    vi.mocked(readPersonalClaudeCredential).mockResolvedValue({accountRef:'a'.repeat(64),label:'pe…@example.test',accessToken:'fixture-personal',expiresAt:Date.now()+600000});
    const queue = new MessageQueue2<EnhancedMode>(hashObject), handlers = new Map<string, (params?: any) => Promise<any>>();
    const client = { sessionId:'happy-session-1',rpcHandlerManager:{registerHandler:(name:string,handler:any)=>handlers.set(name,handler)},
        updateAgentState:vi.fn(),updateMetadata:vi.fn(),getMetadata:()=>({}),setPersonalClaudeFallback:vi.fn(),setClaudeRuntimeAccount:vi.fn(),
        sendClaudeSessionMessage:vi.fn(),sendStreamDelta:vi.fn(),setPendingTurnRequestId:vi.fn(),sendFinalAnswerForChannelTurn:vi.fn(),
        applyClaudeTurnResult:vi.fn(),noteContextUsageSignal:vi.fn(),closeClaudeSessionTurn:vi.fn(),sendSessionEvent:vi.fn(),failClaudeLaunchTurn:vi.fn() };
    const evidence = witnessed ? attachInputEvidence(client) : null;
    const generations: Array<{token:string|undefined,prompts:string[];sources:unknown}> = [];
    vi.mocked(query).mockImplementation(({prompt,options}) => {
        const generation = {token:process.env.CLAUDE_CODE_OAUTH_TOKEN,prompts:[] as string[],sources:options?.settingSources};generations.push(generation);
        const nth=generations.length;
        return Object.assign((async function* () {
            yield {type:'system',subtype:'init',session_id:'',tools:[],mcp_servers:[],apiKeySource:'none'};
            for await(const message of prompt as AsyncIterable<SDKUserMessage>) {
                generation.prompts.push(JSON.stringify(message.message.content));
                if(nth===1) {
                    yield refused;
                    setTimeout(() => { void (async () => {
                        const offer=(await handlers.get('personal-claude-fallback')!({action:'status'})).offer;
                        await handlers.get('personal-claude-fallback')!({action:'accept',accountRef:offer.accountRef,nonce:offer.nonce,consentProof:'fixture-proof'});
                    })(); }, 0);
                    yield {type:'result',subtype:'error_during_execution',is_error:true,errors:['usage limit'],uuid:'refused-personal'};
                } else {
                    yield assistant(`personal-${nth}`);
                    // The second request of this personal generation meets a failing authority recheck.
                    if(nth===2 && generation.prompts.length===1) setTimeout(()=>{
                        recheckFails=kind==='authority';
                        const mode:EnhancedMode={permissionMode:'default',model:kind.startsWith('pending-')?'claude-opus-5':'claude-sonnet-5'};
                        if(kind==='channel') queue.pushIsolated('blocked channel request',mode,undefined,undefined,'channel-1');
                        else queue.push('second request while personal',mode);
                    },0);
                    yield {type:'result',subtype:'success',result:'done',is_error:false,uuid:`result-personal-${nth}-${generation.prompts.length}`};
                    if(kind==='pending-recovery' && nth===3) setTimeout(()=>{void handlers.get('switch')!();},20);
                }
            }
            if(nth===2 && kind==='pending-authority') recheckFails=true;
            if(nth===2 && kind==='pending-recovery') recovered=true;
            if(nth>1 && kind!=='pending-recovery') setTimeout(()=>{void handlers.get('switch')!();},20);
        })(),{...pinnedSdkControls(),mcpServerStatus:async()=>[],setPermissionMode:async()=>{}}) as unknown as ReturnType<typeof query>;
    });
    queue.push('continue this task',{permissionMode:'default',model:'claude-sonnet-5'}, undefined, undefined, undefined, undefined,
        { ref: { kind: 'rest', serverMessageId: 'refused-input', serverSeq: 1 } });
    const session={lessonReviewLifecycle:{controller:new AbortController(),completedAssistantTurns:0},cancelLessonReview:vi.fn(),sessionId:'claude-1',path:process.cwd(),queue,client,mcpServers:{},
        api:{push:()=>({sendSessionNotification:vi.fn()})},consumeOneTimeFlags:vi.fn(),onThinkingChange:vi.fn(),onAbort:vi.fn()};
    await claudeRemoteLauncher(session as unknown as Session);
    expect(generations.map(g=>g.token)).toEqual(kind==='pending-recovery'?['sk-ant-oat01-first','fixture-personal','fixture-org-return']:['sk-ant-oat01-first','fixture-personal']);
    if (evidence) {
        const starts = evidence.events.filter(event => event.ev.t === 'turn-start');
        const original = (starts[0].ev as { inputEvidence: InputEvidenceV1 }).inputEvidence;
        expect(starts[1].ev).not.toMatchObject({ inputEvidence: { rootBatchId: original.rootBatchId } });
        expect((starts[1].ev as { inputEvidence: InputEvidenceV1 }).inputEvidence.inputs)
            .not.toContainEqual({ kind: 'rest', serverMessageId: 'refused-input', serverSeq: 1 });
    }
    if(kind==='pending-recovery') {expect(generations[2].prompts).toHaveLength(1);expect(generations[2].sources).not.toEqual([]);}
    expect(generations[1].prompts).toHaveLength(1);
    expect(queue.size()).toBe(0);
    const notices=client.sendSessionEvent.mock.calls.map(([event])=>event.message);
    if(kind==='pending-recovery') {expect(notices).not.toContain(PERSONAL_RECHECK_NOTICE);expect(client.failClaudeLaunchTurn).not.toHaveBeenCalled();}
    else {expect(notices).toContain(PERSONAL_RECHECK_NOTICE);expect(client.failClaudeLaunchTurn).toHaveBeenCalledOnce();}
    if(kind==='channel') {
        expect(client.setPendingTurnRequestId).toHaveBeenLastCalledWith('channel-1');
        expect(client.sendFinalAnswerForChannelTurn).toHaveBeenCalledWith(PERSONAL_RECHECK_NOTICE);
        const notice=client.sendFinalAnswerForChannelTurn.mock.calls.findIndex(([text])=>text===PERSONAL_RECHECK_NOTICE);
        expect(client.setPendingTurnRequestId.mock.invocationCallOrder.at(-1)).toBeLessThan(client.sendFinalAnswerForChannelTurn.mock.invocationCallOrder[notice]);
        expect(client.sendFinalAnswerForChannelTurn.mock.invocationCallOrder[notice]).toBeLessThan(client.failClaudeLaunchTurn.mock.invocationCallOrder[0]);
    }
});

// Saycode specs/org-auth-failure-account-switch — after an organization authentication failure the switch runs by
// itself (#990); the member can take another account now instead of waiting, or send the refused turn again.
describe('organization authentication failure recovery the member can take', () => {
    beforeEach(() => {
        vi.mocked(requestSetupTokenAvailability).mockReset();
        vi.mocked(readPersonalClaudeCredential).mockResolvedValue(null);
    });
    const dedicated = () => formatSetupTokenBinding({ companyId:'org',groupScope:'org',userId:'owner',machineId:'pc',managedAccountId:'11111111-1111-4111-8111-111111111111',credentialGeneration:1,keyId:'f'.repeat(64),nonce:'22222222-2222-4222-8222-222222222222',issuedAt:1 });
    function harness(afterRefusal: (rpc: (params: Record<string, unknown>) => Promise<any>, end: () => void) => Promise<void>) {
        process.env.HAPPY_AI_AUTH_SETUP_TOKEN_BINDING = dedicated();
        const queue = new MessageQueue2<EnhancedMode>(hashObject), handlers = new Map<string, (params?: any) => Promise<any>>();
        const client = { sessionId:'happy-session-1',rpcHandlerManager:{registerHandler:(name:string,handler:any)=>handlers.set(name,handler)},
            updateAgentState:vi.fn(),updateMetadata:vi.fn(),getMetadata:()=>({}),setPersonalClaudeFallback:vi.fn(),setClaudeRuntimeAccount:vi.fn(),
            sendClaudeSessionMessage:vi.fn(),sendStreamDelta:vi.fn(),setPendingTurnRequestId:vi.fn(),sendFinalAnswerForChannelTurn:vi.fn(),
            applyClaudeTurnResult:vi.fn(),noteContextUsageSignal:vi.fn(),closeClaudeSessionTurn:vi.fn(),sendSessionEvent:vi.fn() };
        const generations: Array<{ token: string | undefined; resume: string | undefined; prompts: string[] }> = [];
        const rpc = (params: Record<string, unknown>) => handlers.get('personal-claude-fallback')!(params);
        const end = () => { void handlers.get('switch')!(); };
        let refusedOnce = false;
        vi.mocked(query).mockImplementation(({ prompt, options }) => {
            const generation = { token: process.env.CLAUDE_CODE_OAUTH_TOKEN, resume: options?.resume, prompts: [] as string[] };
            generations.push(generation);
            return Object.assign((async function* () {
                yield { type:'system',subtype:'init',session_id:'',tools:[],mcp_servers:[],apiKeySource:'none' };
                for await (const message of prompt as AsyncIterable<SDKUserMessage>) {
                    generation.prompts.push(JSON.stringify(message.message.content));
                    if (!refusedOnce) {
                        refusedOnce = true;
                        yield { ...assistant('auth-refused'), error: 'authentication_failed', message: { ...assistant('auth-refused').message, content: [{ type: 'text', text: 'Failed to authenticate. API Error: 401 OAuth access token has been revoked.' }] } };
                        setTimeout(() => { void afterRefusal(rpc, end); }, 0);
                        yield { type:'result',subtype:'error_during_execution',is_error:true,errors:['Failed to authenticate. API Error: 401 OAuth access token has been revoked.'],uuid:'refused' };
                        continue;
                    }
                    yield assistant(`answered-${generations.length}-${generation.prompts.length}`);
                    yield { type:'result',subtype:'success',result:'done',is_error:false,uuid:`done-${generations.length}-${generation.prompts.length}` };
                    end();
                    return;
                }
            })(), { ...pinnedSdkControls(), mcpServerStatus: async () => [], setPermissionMode: async () => {} }) as unknown as ReturnType<typeof query>;
        });
        // An existing conversation: the refused turn continues by a note, not by replaying its input.
        queue.push('review and open a PR', { permissionMode: 'default', model: 'claude-sonnet-5' });
        const session = { lessonReviewLifecycle:{controller:new AbortController(),completedAssistantTurns:0},cancelLessonReview:vi.fn(),sessionId:'claude-1',path:process.cwd(),queue,client,mcpServers:{},
            api:{push:()=>({sendSessionNotification:vi.fn()})},consumeOneTimeFlags:vi.fn(),onThinkingChange:vi.fn(),onAbort:vi.fn() };
        return { generations, client, run: () => claudeRemoteLauncher(session as unknown as Session) };
    }
    const offerOf = async (rpc: (params: Record<string, unknown>) => Promise<any>, state: string) => {
        let offer: any;
        await vi.waitFor(async () => { offer = (await rpc({ action: 'status', personal: false })).offer; expect(offer?.state).toBe(state); });
        return offer;
    };

    it('offers another organization account while the automatic switch could not finish, and continues on it when taken', async () => {
        // The automatic attempt at the turn boundary meets a passing failure and waits in the background.
        vi.mocked(requestSetupTokenRebind).mockReset()
            .mockResolvedValueOnce({ ok: false, reason: 'REQUEST_FAILED' })
            .mockResolvedValue({ ok: true, environment: { CLAUDE_CODE_OAUTH_TOKEN: 'sk-ant-oat01-second', HAPPY_AI_AUTH_SETUP_TOKEN_BINDING: '{"account":"second"}' } });
        let switched: any;
        const h = harness(async rpc => { await offerOf(rpc, 'organization-offer'); switched = await rpc({ action: 'switch-organization' }); });
        await h.run();
        expect(switched).toMatchObject({ version: 1, supported: true, switched: true });
        expect(requestSetupTokenRebind).toHaveBeenCalledTimes(2);
        expect(h.generations.map(g => g.token)).toEqual(['sk-ant-oat01-first', 'sk-ant-oat01-second']);
        expect(h.generations.map(g => g.resume)).toEqual(['claude-1', 'claude-1']);
        expect(h.generations[1].prompts).toEqual([expect.stringContaining('another account')]);
    });

    it('says no other account is left once the automatic switch found none, and sends the refused turn again on request', async () => {
        vi.mocked(requestSetupTokenRebind).mockReset().mockResolvedValue({ ok: false, reason: 'NO_ACCOUNT' });
        let none: any, retried: any;
        const h = harness(async rpc => { none = await offerOf(rpc, 'none'); retried = await rpc({ action: 'retry' }); });
        await h.run();
        expect(none).toEqual({ state: 'none' });
        expect(retried).toMatchObject({ version: 1, supported: true, retried: true });
        expect(h.generations.every(g => g.token === 'sk-ant-oat01-first' && g.resume === 'claude-1')).toBe(true);
        expect(h.generations.flatMap(g => g.prompts)).toEqual([JSON.stringify('review and open a PR'), expect.stringContaining('Try the request again')]);
        // Personal availability is not asked where personal Claude is off.
        expect(requestSetupTokenAvailability).not.toHaveBeenCalled();
    });

    it.each(['STUDIO_UNAVAILABLE', 'UNSUPPORTED', 'ROTATION_LIMIT', 'NOT_BOUND', 'STALE'])('offers no organization switch that cannot pass after %s', async reason => {
        vi.mocked(requestSetupTokenRebind).mockReset().mockResolvedValue({ ok: false, reason });
        let none: any;
        const h = harness(async rpc => { none = await offerOf(rpc, 'none'); await rpc({ action: 'retry' }); });
        await h.run();
        expect(none).toEqual({ state: 'none' });
    });

    it('keeps the personal Claude offer when this binding cannot rotate', async () => {
        vi.mocked(requestSetupTokenRebind).mockReset().mockResolvedValue({ ok: false, reason: 'STUDIO_UNAVAILABLE' });
        vi.mocked(requestSetupTokenAvailability).mockImplementation(async (_id, _binding, consent) => ({ allLimited: false, availableAccountIds: [], consentApproved: !!consent, fallbackReason: 'organization-authentication' as const }));
        vi.mocked(readPersonalClaudeCredential).mockResolvedValue({ accountRef: 'a'.repeat(64), label: 'pe…@example.test', accessToken: 'fixture-personal', expiresAt: Date.now() + 600000 });
        let offer: any;
        const h = harness(async rpc => {
            await vi.waitFor(async () => { offer = (await rpc({ action: 'status' })).offer; expect(offer?.state).toBe('offer'); });
            await rpc({ action: 'retry' });
        });
        await h.run();
        expect(offer).toMatchObject({ state: 'offer' });
        expect(requestSetupTokenRebind).toHaveBeenCalledTimes(1);
    });
});

describe('moving the conversation to the organization account the member chose (Saycode specs/usage-org-account-current-chat)', () => {
    const CHOSEN = '33333333-3333-4333-8333-333333333333';
    const dedicated = () => formatSetupTokenBinding({ companyId:'org',groupScope:'org',userId:'owner',machineId:'pc',managedAccountId:'11111111-1111-4111-8111-111111111111',credentialGeneration:1,keyId:'f'.repeat(64),nonce:'22222222-2222-4222-8222-222222222222',issuedAt:1 });
    const mode = { permissionMode: 'default', model: 'claude-sonnet-5' } as EnhancedMode;
    beforeEach(() => {
        vi.mocked(requestSetupTokenRebind).mockReset().mockResolvedValue({ ok: true, environment: { CLAUDE_CODE_OAUTH_TOKEN: 'sk-ant-oat01-second', HAPPY_AI_AUTH_SETUP_TOKEN_BINDING: '{"account":"second"}' } });
        vi.mocked(readPersonalClaudeCredential).mockResolvedValue(null);
    });
    /**
     * `answering`: the member chooses while the first turn runs; `starting`: after its input was taken, before the
     * provider's per-turn `init`; `near-limit`: while it runs, after which the old account reports it is nearly used up;
     * `idle`: after it answered. Once the choice is answered the member sends another message; the provider answering it
     * ends the run.
     */
    const OTHER = '44444444-4444-4444-8444-444444444444';
    function harness(when: 'answering' | 'starting' | 'near-limit' | 'idle', params: Record<string, unknown> = { action: 'select-organization', managedAccountId: CHOSEN, excludeManagedAccountIds: [OTHER] }) {
        process.env.HAPPY_AI_AUTH_SETUP_TOKEN_BINDING = dedicated();
        const queue = new MessageQueue2<EnhancedMode>(hashObject), handlers = new Map<string, (params?: any) => Promise<any>>();
        const client = { sessionId:'happy-session-1',rpcHandlerManager:{registerHandler:(name:string,handler:any)=>handlers.set(name,handler)},
            updateAgentState:vi.fn(),updateMetadata:vi.fn(),getMetadata:()=>({}),setPersonalClaudeFallback:vi.fn(),setClaudeRuntimeAccount:vi.fn(),
            sendClaudeSessionMessage:vi.fn(),sendStreamDelta:vi.fn(),setPendingTurnRequestId:vi.fn(),sendFinalAnswerForChannelTurn:vi.fn(),
            applyClaudeTurnResult:vi.fn(),noteContextUsageSignal:vi.fn(),closeClaudeSessionTurn:vi.fn(),sendSessionEvent:vi.fn() };
        const generations: Array<{ token: string | undefined; resume: string | undefined; prompts: string[]; accountsAtStart: unknown[] }> = [];
        const outcome: { answer?: any; error?: unknown; accountsAtAnswer?: unknown[] } = {};
        const end = () => { void handlers.get('switch')!(); };
        const choose = () => handlers.get('personal-claude-fallback')!(params).then(answer => {
            outcome.answer = answer;
            outcome.accountsAtAnswer = client.setClaudeRuntimeAccount.mock.calls.map(call => call[0]);
        }, error => { outcome.error = error; });
        const next = () => setTimeout(() => { if (outcome.answer?.switched === true) queue.push('and the tests', mode); else end(); }, 0);
        vi.mocked(query).mockImplementation(({ prompt, options }) => {
            const generation = { token: process.env.CLAUDE_CODE_OAUTH_TOKEN, resume: options?.resume, prompts: [] as string[], accountsAtStart: client.setClaudeRuntimeAccount.mock.calls.map(call => call[0]) };
            generations.push(generation);
            return Object.assign((async function* () {
                yield { type:'system',subtype:'init',session_id:'',tools:[],mcp_servers:[],apiKeySource:'none' };
                for await (const message of prompt as AsyncIterable<SDKUserMessage>) {
                    generation.prompts.push(JSON.stringify(message.message.content));
                    const first = generations.length === 1 && generation.prompts.length === 1;
                    if (first && when === 'starting') {
                        await choose();
                        // Claude Code opens every turn with `init`; this process still holds the first token.
                        yield { type:'system',subtype:'init',session_id:'',tools:[],mcp_servers:[],apiKeySource:'none' };
                    }
                    if (first && when === 'answering') await choose();
                    if (first && when === 'near-limit') {
                        await choose();
                        yield { type:'rate_limit_event',uuid:'rl-old',session_id:'claude-1',rate_limit_info:{ status:'allowed',rateLimitType:'five_hour',utilization:0.97,resetsAt:Math.floor(Date.now() / 1000) + 3600 } };
                    }
                    yield assistant(`answered-${generations.length}-${generation.prompts.length}`);
                    yield { type:'result',subtype:'success',result:'done',is_error:false,uuid:`done-${generations.length}-${generation.prompts.length}` };
                    if (!first) { end(); return; }
                    if (when === 'idle') setTimeout(() => { void choose().then(next); }, 0);
                    else next();
                }
            })(), { ...pinnedSdkControls(), mcpServerStatus: async () => [], setPermissionMode: async () => {} }) as unknown as ReturnType<typeof query>;
        });
        queue.push('review and open a PR', mode);
        const session = { lessonReviewLifecycle:{controller:new AbortController(),completedAssistantTurns:0},cancelLessonReview:vi.fn(),sessionId:'claude-1',path:process.cwd(),queue,client,mcpServers:{},
            api:{push:()=>({sendSessionNotification:vi.fn()})},consumeOneTimeFlags:vi.fn(),thinking:false,onThinkingChange:(thinking: boolean) => { session.thinking = thinking; },onAbort:vi.fn() };
        return { generations, client, outcome, run: () => claudeRemoteLauncher(session as unknown as Session) };
    }

    it.each(['idle', 'starting', 'answering'] as const)('runs the next message of the same conversation on the chosen account when chosen %s', async when => {
        const h = harness(when);
        await h.run();
        expect(h.outcome.answer).toEqual({ version: 1, supported: true, switched: true });
        expect(requestSetupTokenRebind).toHaveBeenCalledWith('happy-session-1', dedicated(), undefined, undefined, { managedAccountId: CHOSEN, excludeManagedAccountIds: [OTHER] });
        expect(h.generations.map(g => g.token)).toEqual(['sk-ant-oat01-first', 'sk-ant-oat01-second']);
        expect(h.generations.map(g => g.resume)).toEqual(['claude-1', 'claude-1']);
        // Nothing is sent again: the chosen account answers only what the member sends next.
        expect(h.generations[1].prompts).toEqual([JSON.stringify('and the tests')]);
        expect(h.client.sendSessionEvent).toHaveBeenCalledWith(expect.objectContaining({ setupTokenRotation: { version: 1, state: 'switched' } }));
    });

    it.each(['idle', 'starting', 'answering'] as const)('names the chosen account once the old provider ends, not while it still answers (chosen %s)', async when => {
        const h = harness(when);
        await h.run();
        if (when !== 'idle') expect(h.outcome.accountsAtAnswer).not.toContain('{"account":"second"}');
        // Before the member's next message starts a provider, the conversation already names the chosen account.
        expect(h.generations[1].accountsAtStart.at(-1)).toBe('{"account":"second"}');
    });

    it('does not switch away on its own when the old account reports it is nearly used up after the choice', async () => {
        const h = harness('near-limit');
        await h.run();
        expect(requestSetupTokenRebind).toHaveBeenCalledTimes(1);
        expect(h.generations.map(g => g.token)).toEqual(['sk-ant-oat01-first', 'sk-ant-oat01-second']);
        expect(h.client.sendSessionEvent.mock.calls.map(call => call[0].message)).not.toContain(SWITCHED_NOTICE);
    });

    it('answers why the chosen account could not be bound and keeps the provider', async () => {
        vi.mocked(requestSetupTokenRebind).mockReset().mockResolvedValue({ ok: false, reason: 'NO_ACCOUNT' });
        const h = harness('idle');
        await h.run();
        expect(h.outcome.answer).toEqual({ version: 1, supported: true, switched: false, reason: 'NO_ACCOUNT' });
        expect(h.generations.map(g => g.token)).toEqual(['sk-ant-oat01-first']);
    });

    it.each([{ managedAccountId: 'second' }, { managedAccountId: CHOSEN, excludeManagedAccountIds: ['other'] }, { managedAccountId: CHOSEN, excludeManagedAccountIds: Array(51).fill(OTHER) }])('refuses a choice whose account ids are not ones: %j', async choice => {
        const h = harness('idle', { action: 'select-organization', ...choice });
        await h.run();
        expect(h.outcome.error).toEqual(new Error('CLAUDE_ORGANIZATION_SELECTION_INVALID'));
        expect(requestSetupTokenRebind).not.toHaveBeenCalled();
    });
});

// Saycode specs/org-revoked-personal-continuation — nothing of the organization is left for this PC: the same conversation goes
// on with the PC's own Claude login, as a new one here would.
describe('going on after the organization took the account of this conversation back', () => {
    const SHARED = '00000000-0000-4000-8000-00000000000a';
    /** As runClaude queues what the member did not send: a messenger request, or a run of its own such as an edited goal. */
    const UNASKED: EnhancedMode = { permissionMode: 'default', model: 'claude-sonnet-5' };
    /** The member's own message, and one from a computer that does not let this PC's own login run. */
    const MODE: EnhancedMode = { ...UNASKED, personalClaude: 'allowed' };
    const BLOCKED: EnhancedMode = { ...UNASKED, personalClaude: 'blocked' };
    const binding = formatSetupTokenBinding({ companyId: 'org', groupScope: 'org', userId: 'owner', machineId: 'pc', managedAccountId: '11111111-1111-4111-8111-111111111111',
        credentialGeneration: 1, keyId: 'f'.repeat(64), nonce: '22222222-2222-4222-8222-222222222222', issuedAt: 1 });
    const answered = (id: string) => [assistant(id), { type: 'result', subtype: 'success', result: 'done', is_error: false, uuid: `result-${id}` }];
    const REVOKED = 'Failed to authenticate. API Error: 401 OAuth access token has been revoked.';
    const unauthorized = [{ ...assistant('unauthorized'), error: 'authentication_failed', message: { ...assistant('unauthorized').message, content: [{ type: 'text', text: REVOKED }] } },
        { type: 'result', subtype: 'error_during_execution', is_error: true, errors: [REVOKED], uuid: 'result-unauthorized' }];
    // As Claude Code 2.1.337 reports a usage limit.
    const LIMIT = "You've hit your 5-hour limit · resets 4:20pm (Asia/Seoul)";
    const usedUp = [refused, { ...assistant('used-up'), error: 'rate_limit', message: { ...assistant('used-up').message, content: [{ type: 'text', text: LIMIT }] } },
        { type: 'result', subtype: 'success', is_error: true, result: LIMIT, api_error_status: 429, uuid: 'result-used-up' }];
    const actorOf = (text: string) => ({ companyId: 'org-a', machineId: 'pc-a', sessionId: 'happy-session-1',
        requestId: randomUUID(), contentHash: createHash('sha256').update(text).digest('hex'), proof: 'signed.proof' });
    /** The start checks of an account that is gone: a shared PC refuses, Studio lets a member's own binding wait. */
    const startRefused = () => vi.mocked(requestSetupTokenStart).mockRejectedValue(new Error('SETUP_TOKEN_START_ACCOUNT_EXHAUSTED'));

    type Options = {
        /** What the provider answers; an `Error` ends its process. `done` for everything otherwise. */
        reply?(input: string, generation: number): readonly unknown[];
        /** The provider leaves after its first refused input instead of waiting for the next one. */
        exits?: boolean;
        onFailure?(): void;
        stopTask?(taskId: string): Promise<void>;
        /** Keeps the first provider's process running after its input ended, as background work does; what it still reports then. */
        lingers?: Promise<readonly unknown[] | void>;
        /** What the first provider's background work reports while it waits for its next input. */
        reports?: Promise<unknown[]>;
        session?: Record<string, unknown>;
    };
    /** The real launcher over a scripted provider, ended once the providers received `inputs` inputs. */
    function conversation(account: 'shared' | 'bound', inputs: number, options: Options = {}) {
        const shared = account === 'shared';
        for (const [key, value] of Object.entries({
            HAPPY_AI_AUTH_SETUP_TOKEN_BINDING: shared ? undefined : binding,
            HAPPY_AI_AUTH_SETUP_TOKEN_LEGACY_SHARED: shared ? '1' : undefined,
            HAPPY_AI_AUTH_SETUP_TOKEN_SHARED_ACCOUNT: shared ? SHARED : undefined,
            HAPPY_AI_AUTH_SOURCE: 'org-bundle', CLAUDE_CODE_OAUTH_TOKEN: 'sk-ant-oat01-first', ANTHROPIC_API_KEY: '',
        })) vi.stubEnv(key, value);
        // As runClaude's hash: neither a capacity proof nor the refusal starts another provider.
        const queue = new MessageQueue2<EnhancedMode>(({ setupTokenCapacityActor: _actor, personalClaude: _personal, ...mode }) => hashObject(mode));
        const handlers = new Map<string, (params?: unknown) => Promise<any>>();
        const end = () => { void handlers.get('switch')!(); };
        let failed = 0;
        const client = {
            sessionId: 'happy-session-1', rpcHandlerManager: { registerHandler: (name: string, handler: (params?: unknown) => Promise<any>) => handlers.set(name, handler) },
            updateAgentState: vi.fn(), updateMetadata: vi.fn(), getMetadata: () => ({}), setPersonalClaudeFallback: vi.fn(),
            setClaudeRuntimeAccount: vi.fn(), sendClaudeSessionMessage: vi.fn(), sendStreamDelta: vi.fn(),
            setPendingTurnRequestId: vi.fn(), sendFinalAnswerForChannelTurn: vi.fn(),
            // A conversation that keeps failing ends instead of feeding itself forever.
            failClaudeLaunchTurn: vi.fn(() => { if (++failed > 2) end(); else options.onFailure?.(); }),
            applyClaudeTurnResult: vi.fn(), noteContextUsageSignal: vi.fn(), closeClaudeSessionTurn: vi.fn(), sendSessionEvent: vi.fn(),
            setTransientRetryPending: vi.fn(), noteTransientRetryDispatched: vi.fn(),
        };
        const generations: Array<{ token?: string; source?: string; resume?: string; inputs: string[] }> = [];
        let received = 0;
        vi.mocked(query).mockImplementation(({ prompt, options: launch }) => {
            const generation = { token: process.env.CLAUDE_CODE_OAUTH_TOKEN, source: process.env.HAPPY_AI_AUTH_SOURCE, resume: launch?.resume, inputs: [] as string[] };
            generations.push(generation);
            const nth = generations.length;
            let lastError: string | undefined;
            return Object.assign((async function* () {
                // Like the real SDK, a stop ends the provider at once instead of leaving it waiting for its next input.
                const inputsOf = (prompt as AsyncIterable<SDKUserMessage>)[Symbol.asyncIterator](), closed = launch!.abortController!.signal;
                const stopped = new Promise<{ done: true; value: undefined }>(resolve => closed.addEventListener('abort', () => resolve({ done: true, value: undefined }), { once: true }));
                let reports = nth === 1 ? options.reports : undefined;
                for (let input: ReturnType<typeof inputsOf.next> | undefined;;) {
                    const next = await Promise.race([input ??= inputsOf.next(), stopped, ...(reports ? [reports] : [])]);
                    if (Array.isArray(next)) { reports = undefined; yield* next; continue; }
                    if (next.done) break;
                    const message = next.value;
                    input = undefined;
                    // Like the real CLI, a provider reports `init` only once its first message arrived.
                    if (!generation.inputs.length) yield { type: 'system', subtype: 'init', session_id: '', tools: [], mcp_servers: [], apiKeySource: 'none' };
                    const text = String(message.message.content);
                    generation.inputs.push(text);
                    received++;
                    for (const event of options.reply?.(text, nth) ?? answered(`msg-${received}`)) {
                        if (event instanceof Error) throw event;
                        const { type, is_error, result, errors } = event as { type?: string; is_error?: boolean; result?: string; errors?: string[] };
                        if (type === 'result') lastError = is_error ? result ?? errors?.join('; ') : undefined;
                        yield event;
                    }
                    if (received === inputs) { end(); return; }
                    if (nth === 1 && options.exits) return;
                }
                if (nth === 1 && options.lingers) {
                    const rest = await Promise.race([options.lingers, stopped]);
                    for (const event of Array.isArray(rest) ? rest : []) { if (event instanceof Error) throw event; yield event; }
                }
                // Claude Code 2.1.337 leaves with an error once its input ends when its last answer was one, and SDK 0.3.346 throws it (not for a stop).
                if (lastError !== undefined && !launch?.abortController?.signal.aborted) throw new Error(`Claude Code returned an error result: ${lastError}`);
            })(), { ...pinnedSdkControls(), mcpServerStatus: async () => [], setPermissionMode: async () => {}, ...(options.stopTask ? { stopTask: options.stopTask } : {}) }) as unknown as ReturnType<typeof query>;
        });
        const session = { lessonReviewLifecycle: { controller: new AbortController(), completedAssistantTurns: 0 }, cancelLessonReview: vi.fn(),
            sessionId: 'claude-1', path: process.cwd(), queue, client, mcpServers: {}, api: { push: () => ({ sendSessionNotification: vi.fn() }) },
            consumeOneTimeFlags: vi.fn(), onThinkingChange: vi.fn(), onAbort: vi.fn(), ...options.session };
        const sent = () => client.sendSessionEvent.mock.calls.map(([event]) => event as { message: string; isError?: true; setupTokenRotation?: { state: string } });
        return {
            queue, client, generations, end,
            stop: () => { void handlers.get('abort')!(); },
            authority: shared ? `shared-machine:${SHARED}` : binding,
            rpc: (params: Record<string, unknown>) => handlers.get('personal-claude-fallback')!(params),
            run: () => claudeRemoteLauncher(session as unknown as Session),
            /** Account states the member sees; the switch itself says nothing on screen. */
            states: () => sent().flatMap(event => event.setupTokenRotation && event.setupTokenRotation.state !== 'switching' ? [event.setupTokenRotation.state] : []),
            failures: () => sent().filter(event => event.isError).map(event => event.message),
        };
    }

    beforeEach(() => {
        vi.mocked(requestSetupTokenRelease).mockReset().mockResolvedValue({ ok: true, environment: {} });
        vi.mocked(requestSetupTokenRebind).mockReset().mockResolvedValue({ ok: false, reason: 'NO_ACCOUNT' });
        vi.mocked(requestSetupTokenStart).mockReset().mockResolvedValue({ state: 'allowed', validForMs: 15_000 });
        vi.mocked(requestSetupTokenCapacity).mockReset();
        vi.mocked(requestSetupTokenAvailability).mockReset().mockRejectedValue(new Error('CLAUDE_ORGANIZATION_AVAILABILITY_UNCONFIRMED'));
        vi.mocked(readPersonalClaudeCredential).mockReset().mockResolvedValue(null);
    });
    afterEach(() => { vi.unstubAllEnvs(); });

    it.each([
        // Found on a real PC (2026-12-23): every message of the open conversation ended with "could not start on this machine".
        ['shared', 'a start refused for good', false, () => { startRefused(); }],
        ['bound', 'a wait no account can end', false, () => { vi.mocked(requestSetupTokenStart).mockResolvedValue({ state: 'wait', retryAfterMs: 30_000, preferredAccountIds: [] }); }],
        ['bound', 'a PC that is no longer the member\'s', false, () => { vi.mocked(requestSetupTokenStart).mockRejectedValue(new Error('SETUP_TOKEN_START_UNAVAILABLE')); }],
        ['shared', 'a refused capacity binding', true, () => { vi.mocked(requestSetupTokenCapacity).mockRejectedValue(new Error('CAPACITY_BINDING_FORBIDDEN')); }],
        ['bound', 'no account to reserve', true, () => {
            vi.mocked(requestSetupTokenCapacity).mockImplementation(async (_session, _binding, operation) => operation === 'turn' ? { state: 'required' }
                : operation === 'reserve' ? { state: 'unavailable', reason: 'no_account' } : { state: operation });
        }],
    ] as const)('runs the held message once on the PC\'s own login after %s conversation meets %s', async (account, _what, proved, refuse) => {
        refuse();
        const c = conversation(account, 1);
        c.queue.push('hello', proved ? { ...MODE, setupTokenCapacityActor: actorOf('hello') } : MODE);

        await expect(c.run()).resolves.toBe('switch');

        expect(c.generations).toEqual([{ token: undefined, source: undefined, resume: 'claude-1', inputs: ['hello'] }]);
        expect(c.states()).toEqual(['unassigned']);
        expect(c.failures()).toEqual([]);
        expect(c.client.sendSessionEvent).toHaveBeenCalledWith({ type: 'message', message: UNASSIGNED_NOTICE, setupTokenRotation: { version: 1, state: 'unassigned' } });
        expect(requestSetupTokenRelease).toHaveBeenCalledExactlyOnceWith('happy-session-1', c.authority, false);
        // Nothing of the organization stays behind, not even the blanks that hid the PC's own keys.
        for (const key of ['ANTHROPIC_API_KEY', 'HAPPY_AI_AUTH_SETUP_TOKEN_BINDING', 'HAPPY_AI_AUTH_SETUP_TOKEN_LEGACY_SHARED', 'HAPPY_AI_AUTH_SETUP_TOKEN_SHARED_ACCOUNT']) expect(process.env).not.toHaveProperty(key);
        expect(c.client.setClaudeRuntimeAccount).toHaveBeenLastCalledWith(undefined);
        const patched = c.client.updateMetadata.mock.calls.map(([update]) => update({ path: '/p', setupTokenRotation: { version: 1, principalType: 'machine', bindingVersion: 0 } }));
        expect(patched).toContainEqual({ path: '/p', setupTokenRotation: undefined });
    });

    it('uses the login the PC was given by its owner where a new conversation would', async () => {
        startRefused();
        vi.mocked(requestSetupTokenRelease).mockResolvedValue({ ok: true, environment: { CLAUDE_CODE_OAUTH_TOKEN: 'owner-bearer', HAPPY_AI_AUTH_SOURCE: 'org-bundle' } });
        const c = conversation('shared', 1);
        c.queue.push('hello', MODE);
        await c.run();
        expect(c.generations).toEqual([{ token: 'owner-bearer', source: 'org-bundle', resume: 'claude-1', inputs: ['hello'] }]);
    });

    it('still reports a provider that cannot run on the PC\'s own login', async () => {
        startRefused();
        const c = conversation('shared', 1, { reply: () => [new Error('spawn claude ENOENT')], onFailure: () => c.end() });
        c.queue.push('hello', MODE);
        await c.run();
        expect(c.generations.map(({ token, inputs }) => ({ token, inputs }))).toEqual([{ token: undefined, inputs: ['hello'] }]);
        expect(c.failures()).toEqual([describeClaudeLaunchFailure(new Error('spawn claude ENOENT'))]);
    });

    it.each(['ASSIGNED', 'REQUEST_FAILED'])('changes nothing while the daemon does not confirm that the account is gone (%s)', async reason => {
        startRefused();
        vi.mocked(requestSetupTokenRelease).mockResolvedValue({ ok: false, reason });
        const c = conversation('shared', 1, { onFailure: () => c.end() });
        c.queue.push('hello', MODE);
        await c.run();
        expect(c.generations).toEqual([]);
        expect(c.states()).toEqual(['exhausted']);
        expect(c.failures()).toEqual([describeClaudeLaunchFailure(new Error('SETUP_TOKEN_START_ACCOUNT_EXHAUSTED'))]);
        expect(process.env).toMatchObject({ CLAUDE_CODE_OAUTH_TOKEN: 'sk-ant-oat01-first', HAPPY_AI_AUTH_SETUP_TOKEN_SHARED_ACCOUNT: SHARED });
    });

    it('reports a daemon that does not answer at once instead of asking it about the account too', async () => {
        vi.mocked(requestSetupTokenStart).mockRejectedValue(new Error('SETUP_TOKEN_START_DAEMON_UNREACHABLE'));
        const c = conversation('bound', 1, { onFailure: () => c.end() });
        c.queue.push('hello', MODE);
        await c.run();
        expect(requestSetupTokenRelease).not.toHaveBeenCalled();
        expect(c.failures()).toEqual([describeClaudeLaunchFailure(new Error('SETUP_TOKEN_START_DAEMON_UNREACHABLE'))]);
    });

    it('never hands over an input that an earlier provider may already have run', async () => {
        const actor = actorOf('hello'), directory = join(configuration.happyHomeDir, 'setup-token-capacity', 'happy-session-1');
        await mkdir(directory, { recursive: true });
        await writeFile(join(directory, `${createHash('sha256').update(JSON.stringify([actor.companyId, actor.requestId])).digest('hex')}.json`),
            JSON.stringify({ actor, runtimeId: randomUUID(), seq: 2, started: true, phase: 'attempting' }));
        vi.mocked(requestSetupTokenCapacity).mockRejectedValue(new Error('CAPACITY_BINDING_FORBIDDEN'));
        const c = conversation('shared', 1, { onFailure: () => c.end() });
        c.queue.push('hello', { ...MODE, setupTokenCapacityActor: actor });
        await c.run();
        expect(c.generations).toEqual([]);
        expect(requestSetupTokenRelease).not.toHaveBeenCalled();
        expect(c.failures()).toHaveLength(1);
    });

    it.each([
        ['shared', 'answers with the refusal', unauthorized],
        ['bound', 'answers with the refusal', unauthorized],
        ['bound', 'ends on the refusal', [new Error(REVOKED)]],
        ['shared', 'answers with its usage limit', usedUp],
        ['bound', 'answers with its usage limit', usedUp],
    ] as const)('continues the turn a revoked account refused (%s, the provider %s)', async (account, _how, refusal) => {
        const c = conversation(account, 2, { reply: (_input, generation) => generation === 1 ? refusal : answered('continued') });
        c.queue.push('long work', MODE);
        await c.run();
        expect(c.generations.map(({ token, resume, inputs }) => ({ token, resume, inputs }))).toEqual([
            { token: 'sk-ant-oat01-first', resume: 'claude-1', inputs: ['long work'] },
            { token: undefined, resume: 'claude-1', inputs: [CONTINUE_PROMPT] },
        ]);
        expect(c.states()).toEqual(['unassigned']);
        expect(c.failures()).toEqual([]);
    });

    it('leaves a used-up account that is gone after an answered turn, and runs nothing again', async () => {
        const nearlyUsedUp = { ...refused, rate_limit_info: { ...refused.rate_limit_info, status: 'allowed', utilization: 0.97 } };
        const c = conversation('bound', 2, { reply: (input) => input === 'first' ? [nearlyUsedUp, ...answered(input)] : answered(input) });
        c.queue.push('first', MODE);
        const running = c.run();
        await vi.waitFor(() => expect(c.states()).toEqual(['unassigned']));
        // The conversation names its account right away, not only once the next message starts a provider.
        expect(c.client.setClaudeRuntimeAccount).toHaveBeenLastCalledWith(undefined);
        c.queue.push('second', MODE);
        await running;
        expect(c.generations.map(({ token, inputs }) => ({ token, inputs }))).toEqual([{ token: 'sk-ant-oat01-first', inputs: ['first'] }, { token: undefined, inputs: ['second'] }]);
    });

    /** The session admits messenger requests, as runClaude does. */
    const MESSENGER = { prepareChannelExecution: async () => true, beginChannelExecution: () => true };
    const fromMessenger = (c: ReturnType<typeof conversation>, text: string) => c.queue.pushIsolated(text, UNASKED, undefined, undefined, `request-${text}`);

    it('stays on the organization for a messenger request the revoked account refused, and never repeats it', async () => {
        const c = conversation('bound', 2, { session: MESSENGER, reply: (input) => input === 'from a messenger' ? unauthorized : answered(input) });
        fromMessenger(c, 'from a messenger');
        const running = c.run();
        await vi.waitFor(() => expect(c.states()).toEqual(['exhausted']));
        expect(requestSetupTokenRelease).not.toHaveBeenCalled();
        // The member's own next message is what moves it.
        startRefused();
        c.queue.push('next', MODE);
        await running;
        expect(c.generations.map(({ token, inputs }) => ({ token, inputs }))).toEqual([{ token: 'sk-ant-oat01-first', inputs: ['from a messenger'] }, { token: undefined, inputs: ['next'] }]);
        expect(c.states().at(-1)).toBe('unassigned');
    });

    // Only the member's message says whether this PC's own login may run: a request someone else sent, or a run of its own, cannot.
    it.each(['a messenger request', 'a run of its own'] as const)('refuses %s the revoked account cannot start as before, and leaves with the member\'s next message', async what => {
        startRefused();
        const c = conversation('bound', 1, { session: MESSENGER, onFailure: () => c.queue.push('second', MODE) });
        if (what === 'a messenger request') fromMessenger(c, 'first');
        else c.queue.pushIsolated('/goal ship it', UNASKED);
        await c.run();
        expect(c.failures()).toEqual([describeClaudeLaunchFailure(new Error('SETUP_TOKEN_START_ACCOUNT_EXHAUSTED'))]);
        expect(c.generations.map(({ token, inputs }) => ({ token, inputs }))).toEqual([{ token: undefined, inputs: ['second'] }]);
        expect(requestSetupTokenRelease).toHaveBeenCalledExactlyOnceWith('happy-session-1', c.authority, false);
    });

    it('answers messenger requests after it left as any conversation on this PC\'s own login, while the member lets that login run', async () => {
        startRefused();
        const c = conversation('shared', 3, { session: MESSENGER, reply: (input) => {
            if (input === 'first') fromMessenger(c, 'second');
            if (input === 'second') c.queue.push('third', BLOCKED);
            return answered(input);
        }, onFailure: () => { if (c.failures().length === 1) fromMessenger(c, 'fourth'); else c.queue.push('fifth', MODE); } });
        c.queue.push('first', MODE);
        await c.run();
        expect(c.generations.flatMap(generation => generation.inputs)).toEqual(['first', 'second', 'fifth']);
        expect(c.failures()).toEqual([PERSONAL_CLAUDE_BLOCKED_NOTICE, PERSONAL_CLAUDE_BLOCKED_NOTICE]);
        expect(c.states()).toEqual(['unassigned']);
    });

    it('says nothing an old account still answers after the conversation left it', async () => {
        let answerReport!: (outcome: { ok: false; reason: string }) => void;
        vi.mocked(reportSetupTokenUsage).mockImplementationOnce(() => new Promise(resolve => { answerReport = resolve; }));
        const c = conversation('bound', 2, { reply: (_input, generation) => generation === 1
            ? [refused, { type: 'result', subtype: 'success', result: 'Claude AI usage limit reached', is_error: true, uuid: 'result-refused' }] : answered('continued') });
        c.client.sendSessionEvent.mockImplementation((event: { message?: string }) => { if (event.message === UNASSIGNED_NOTICE) answerReport({ ok: false, reason: 'FORBIDDEN' }); });
        c.queue.push('long work', MODE);
        await c.run();
        expect(c.generations.map(generation => generation.inputs)).toEqual([['long work'], [CONTINUE_PROMPT]]);
        expect(c.states()).toEqual(['unassigned']);
    });

    it('lets the member\'s own message replace the refused turn', async () => {
        const c = conversation('bound', 2, { reply: (_input, generation) => { if (generation === 1) c.queue.push('something else', MODE); return generation === 1 ? unauthorized : answered('else'); } });
        c.queue.push('long work', MODE);
        await c.run();
        expect(c.generations.map(generation => generation.inputs)).toEqual([['long work'], ['something else']]);
        expect(c.generations[1].token).toBeUndefined();
        expect(c.failures()).toEqual([]);
    });

    it.each([['bound', 'waits', false], ['shared', 'waits', false], ['bound', 'has left', true]] as const)('continues a refused turn once the account proves to be gone in the background (%s, its provider %s)', async (account, _provider, exits) => {
        vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'], shouldAdvanceTime: true });
        try {
            const passing = { ok: false as const, reason: 'REQUEST_FAILED' };
            vi.mocked(requestSetupTokenRebind).mockResolvedValueOnce(passing);
            if (exits) vi.mocked(requestSetupTokenRebind).mockResolvedValueOnce(passing);
            const c = conversation(account, 2, { exits, reply: (_input, generation) => generation === 1 ? unauthorized : answered('continued') });
            c.queue.push('long work', MODE);
            const running = c.run();
            await vi.waitFor(() => expect(c.states()).toEqual(['retrying']));
            for (let tick = 0; tick < 50; tick++) await new Promise(resolve => setImmediate(resolve));
            await vi.advanceTimersByTimeAsync(60_000);
            await running;
            expect(c.generations.map(({ token, inputs }) => ({ token, inputs }))).toEqual([
                { token: 'sk-ant-oat01-first', inputs: ['long work'] }, { token: undefined, inputs: [CONTINUE_PROMPT] }]);
            expect(c.states()).toEqual(['retrying', 'unassigned']);
            expect(c.failures()).toEqual([]);
        } finally { vi.useRealTimers(); }
    });

    it('gives the member\'s next message to a new provider when the account proves to be gone only then', async () => {
        const passing = { ok: false as const, reason: 'REQUEST_FAILED' };
        // At the turn's end, as the next provider waits, and then for the message itself.
        vi.mocked(requestSetupTokenRebind).mockResolvedValueOnce(passing).mockResolvedValueOnce(passing);
        const c = conversation('bound', 2, { exits: true, reply: (_input, generation) => generation === 1 ? unauthorized : answered('else') });
        c.queue.push('long work', MODE);
        const running = c.run();
        await vi.waitFor(() => expect(requestSetupTokenRebind).toHaveBeenCalledTimes(2));
        c.queue.push('something else', MODE);
        await running;
        expect(c.generations.map(({ token, inputs }) => ({ token, inputs }))).toEqual([{ token: 'sk-ant-oat01-first', inputs: ['long work'] }, { token: undefined, inputs: ['something else'] }]);
        // The account that is gone is not asked to start it.
        expect(requestSetupTokenStart).toHaveBeenCalledOnce();
        expect(c.states()).toEqual(['retrying', 'unassigned']);
    });

    it('answers the member\'s own request for another account by going on without one', async () => {
        vi.mocked(requestSetupTokenRebind).mockResolvedValueOnce({ ok: false, reason: 'REQUEST_FAILED' });
        let answer: any;
        const c = conversation('bound', 2, { reply: (_input, generation) => {
            if (generation === 1) setTimeout(() => { void (async () => {
                await vi.waitFor(async () => expect((await c.rpc({ action: 'status', personal: false })).offer?.state).toBe('organization-offer'));
                answer = await c.rpc({ action: 'switch-organization' });
            })(); }, 0);
            return generation === 1 ? unauthorized : answered('continued');
        } });
        c.queue.push('long work', MODE);
        await c.run();
        expect(answer).toEqual({ version: 1, supported: true, switched: true });
        expect(c.generations.map(generation => generation.inputs)).toEqual([['long work'], [CONTINUE_PROMPT]]);
        expect(c.failures()).toEqual([]);
    });

    // The member agreed to personal Claude for this conversation, so a computer that never connected one does not take that back.
    it.each([['connected', MODE], ['not connected', BLOCKED]] as const)('goes on from personal use the member approved while the organization still had accounts (personal Claude %s on that computer)', async (_record, own) => {
        vi.stubEnv('HAPPY_AI_AUTH_MANUAL_PERSONAL', 'a'.repeat(64));
        vi.mocked(readPersonalClaudeCredential).mockResolvedValue({ accountRef: 'a'.repeat(64), label: 'pe…@example.test', accessToken: 'fixture-personal', expiresAt: Date.now() + 600_000 });
        const available = { allLimited: false, availableAccountIds: [], consentApproved: false };
        // Asked at the start and before the first turn; the assignment is gone before the second.
        vi.mocked(requestSetupTokenAvailability).mockResolvedValueOnce(available).mockResolvedValueOnce(available);
        const next: Record<string, string> = { first: 'second', second: 'third' };
        const c = conversation('bound', 3, { reply: (input) => { if (next[input]) c.queue.push(next[input], own); return answered(input); } });
        c.queue.push('first', own);
        await c.run();
        expect(c.generations.map(({ token, source, inputs }) => ({ token, source, inputs }))).toEqual([
            { token: 'fixture-personal', source: 'personal-subscription', inputs: ['first'] },
            { token: undefined, source: undefined, inputs: ['second', 'third'] },
        ]);
        expect(requestSetupTokenRelease).toHaveBeenCalledExactlyOnceWith('happy-session-1', binding, false);
        expect(c.failures()).toEqual([]);
        expect(c.client.setPersonalClaudeFallback).toHaveBeenLastCalledWith(undefined);
    });

    it('keeps refusing messenger requests where only that approval lets this PC\'s own login run', async () => {
        vi.stubEnv('HAPPY_AI_AUTH_MANUAL_PERSONAL', 'a'.repeat(64));
        vi.mocked(readPersonalClaudeCredential).mockResolvedValue({ accountRef: 'a'.repeat(64), label: 'pe…@example.test', accessToken: 'fixture-personal', expiresAt: Date.now() + 600_000 });
        const available = { allLimited: false, availableAccountIds: [], consentApproved: false };
        // Asked at the start and before the messenger request; the assignment is gone after it.
        vi.mocked(requestSetupTokenAvailability).mockResolvedValueOnce(available).mockResolvedValueOnce(available);
        const c = conversation('bound', 2, { session: MESSENGER, reply: (input) => { if (input === 'second') fromMessenger(c, 'third'); return answered(input); },
            onFailure: () => c.queue.push(c.failures().length === 1 ? 'second' : 'fourth', BLOCKED) });
        fromMessenger(c, 'first');
        await c.run();
        expect(c.failures()).toEqual([PERSONAL_RECHECK_NOTICE, PERSONAL_CLAUDE_BLOCKED_NOTICE]);
        expect(c.generations.flatMap(generation => generation.inputs)).toEqual(['second', 'fourth']);
    });

    it('drops another choice of personal use that is still being checked when the conversation leaves', async () => {
        const accountRef = 'a'.repeat(64), available = { allLimited: false, availableAccountIds: [], consentApproved: false };
        vi.stubEnv('HAPPY_AI_AUTH_MANUAL_PERSONAL', accountRef);
        vi.mocked(readPersonalClaudeCredential).mockResolvedValue({ accountRef, label: 'pe…@example.test', accessToken: 'fixture-personal', expiresAt: Date.now() + 600_000 });
        let approve!: () => void;
        // Asked at the start, before the first turn and for the offer; the answer to the choice comes only once the conversation left.
        vi.mocked(requestSetupTokenAvailability).mockResolvedValueOnce(available).mockResolvedValueOnce(available).mockResolvedValueOnce(available)
            .mockImplementationOnce(() => new Promise(resolve => { approve = () => resolve({ ...available, consentApproved: true }); }))
            .mockResolvedValue({ ...available, consentApproved: true });
        const c = conversation('bound', 2);
        c.client.sendSessionEvent.mockImplementation((event: { message?: string }) => { if (event.message === UNASSIGNED_NOTICE) approve(); });
        c.queue.push('first', MODE);
        const running = c.run();
        await vi.waitFor(() => expect(c.client.applyClaudeTurnResult).toHaveBeenCalledOnce());
        const { offer } = await c.rpc({ action: 'prepare-manual', accountRef });
        const choice = c.rpc({ action: 'accept', accountRef, nonce: offer.nonce, consentProof: 'fixture-proof' }).then(() => 'taken', () => 'dropped');
        c.queue.push('second', MODE);
        await running;
        expect(await choice).toBe('dropped');
        expect(c.generations.map(({ token, inputs }) => ({ token, inputs }))).toEqual([{ token: 'fixture-personal', inputs: ['first'] }, { token: undefined, inputs: ['second'] }]);
        expect(process.env).not.toHaveProperty('CLAUDE_CODE_OAUTH_TOKEN');
    });

    it('reports no failure for a message stopped while the daemon was asked', async () => {
        vi.mocked(requestSetupTokenStart).mockRejectedValue(new Error('SETUP_TOKEN_START_UNAVAILABLE'));
        const c = conversation('bound', 1);
        vi.mocked(requestSetupTokenRelease).mockImplementation(async () => { c.stop(); return { ok: false, reason: 'ASSIGNED' }; });
        c.queue.push('hello', MODE);
        const running = c.run();
        await vi.waitFor(() => expect(c.client.sendSessionEvent).toHaveBeenCalledWith({ type: 'message', message: 'Aborted by user' }));
        c.end();
        await running;
        expect(c.failures()).toEqual([]);
        expect(c.generations).toEqual([]);
    });

    it.each(['shared', 'bound'] as const)('does not run a message the PC\'s own login may not take, and runs the next one once it may (%s)', async account => {
        if (account === 'shared') startRefused();
        else vi.mocked(requestSetupTokenStart).mockResolvedValue({ state: 'wait', retryAfterMs: 30_000, preferredAccountIds: [] });
        vi.mocked(requestSetupTokenRelease).mockImplementation(async (_session, _authority, blocked) => blocked ? { ok: false, reason: 'PERSONAL_BLOCKED' } : { ok: true, environment: {} });
        const c = conversation(account, 1, { onFailure: () => c.queue.push('second', MODE) });
        c.queue.push('first', BLOCKED);
        await expect(c.run()).resolves.toBe('switch');
        expect(c.failures()).toEqual([PERSONAL_CLAUDE_BLOCKED_NOTICE]);
        expect(c.generations).toEqual([{ token: undefined, source: undefined, resume: 'claude-1', inputs: ['second'] }]);
        expect(c.states()).toEqual(['unassigned']);
    });

    it('tells why a refused turn does not go on where the PC\'s own login may not run', async () => {
        vi.mocked(requestSetupTokenRelease).mockImplementation(async (_session, _authority, blocked) => blocked ? { ok: false, reason: 'PERSONAL_BLOCKED' } : { ok: true, environment: {} });
        const c = conversation('bound', 2, { reply: (input) => input === 'long work' ? unauthorized : answered('second') });
        c.client.sendSessionEvent.mockImplementation((event: { message?: string }) => {
            if (event.message !== PERSONAL_CLAUDE_BLOCKED_NOTICE) return;
            vi.mocked(requestSetupTokenStart).mockResolvedValue({ state: 'wait', retryAfterMs: 30_000, preferredAccountIds: [] });
            c.queue.push('second', MODE);
        });
        c.queue.push('long work', BLOCKED);
        await c.run();
        expect(c.failures()).toEqual([PERSONAL_CLAUDE_BLOCKED_NOTICE]);
        // The refused turn is not taken up again by itself: only what the member sent next runs.
        expect(c.generations.map(({ token, inputs }) => ({ token, inputs }))).toEqual([
            { token: 'sk-ant-oat01-first', inputs: ['long work'] }, { token: undefined, inputs: ['second'] }]);
        expect(c.states()).toEqual(['unassigned']);
    });

    it('keeps refusing such a message after the conversation already went on without the organization', async () => {
        startRefused();
        const c = conversation('shared', 2, { reply: (input) => { if (input === 'first') c.queue.push('second', BLOCKED); return answered(input); }, onFailure: () => c.queue.push('third', MODE) });
        c.queue.push('first', MODE);
        await c.run();
        expect(c.generations.flatMap(generation => generation.inputs)).toEqual(['first', 'third']);
        expect(c.failures()).toEqual([PERSONAL_CLAUDE_BLOCKED_NOTICE]);
    });

    it('leaves such a message to the app in a conversation that never ran on the organization', async () => {
        const c = conversation('shared', 1);
        for (const key of ['HAPPY_AI_AUTH_SETUP_TOKEN_LEGACY_SHARED', 'HAPPY_AI_AUTH_SETUP_TOKEN_SHARED_ACCOUNT', 'HAPPY_AI_AUTH_SOURCE', 'CLAUDE_CODE_OAUTH_TOKEN']) vi.stubEnv(key, undefined);
        c.queue.push('hello', BLOCKED);
        await c.run();
        expect(c.generations.map(generation => generation.inputs)).toEqual([['hello']]);
        expect(requestSetupTokenRelease).not.toHaveBeenCalled();
    });

    it('stops background work that would keep the held message from the next provider', async () => {
        let workStopped!: () => void;
        const lingers = new Promise<void>(resolve => { workStopped = resolve; });
        const stopTask = vi.fn(async () => { workStopped(); });
        const c = conversation('shared', 2, { stopTask, lingers, reply: (input) => {
            if (input !== 'first') return answered(input);
            setTimeout(() => { startRefused(); c.queue.push('second', MODE); }, 10);
            return [{ type: 'system', subtype: 'background_tasks_changed', tasks: [{ task_id: 'server-1', task_type: 'local_bash', description: 'dev server' }] }, ...answered(input)];
        } });
        c.client.updateMetadata.mockImplementation((update: (current: object) => object) => update({}));
        c.queue.push('first', MODE);
        await c.run();
        expect(stopTask).toHaveBeenCalledExactlyOnceWith('server-1');
        expect(c.generations.map(({ token, inputs }) => ({ token, inputs }))).toEqual([{ token: 'sk-ant-oat01-first', inputs: ['first'] }, { token: undefined, inputs: ['second'] }]);
    });

    // Studio frees a seat only on this report, never by itself: a seat kept would count against the organization's other members.
    it.each(['bound', 'shared'] as const)('gives back the seat background work still held when the conversation left (%s)', async account => {
        let workStopped!: (reports: readonly unknown[]) => void;
        const lingers = new Promise<readonly unknown[]>(resolve => { workStopped = resolve; });
        const tasks = (running: readonly unknown[]) => ({ type: 'system', subtype: 'background_tasks_changed', tasks: running });
        const first = actorOf('first'), second = actorOf('second');
        vi.mocked(requestSetupTokenCapacity).mockImplementation(async (_session, _binding, operation, actor, _runtime, extra) => {
            if (operation === 'turn' && actor.requestId === second.requestId) throw new Error('CAPACITY_BINDING_FORBIDDEN');
            return operation === 'turn' ? { state: 'attempting', validForMs: 15_000, seq: extra?.seq as number } : { state: operation === 'finish' ? 'finished' : 'result' };
        });
        const c = conversation(account, 2, { lingers, stopTask: async () => { workStopped([tasks([])]); }, reply: (input) => {
            if (input !== 'first') return answered(input);
            setTimeout(() => { c.queue.push('second', { ...MODE, setupTokenCapacityActor: second }); }, 10);
            return [tasks([{ task_id: 'server-1', task_type: 'local_bash', description: 'dev server' }]), ...answered(input)];
        } });
        c.client.updateMetadata.mockImplementation((update: (current: object) => object) => update({}));
        c.queue.push('first', { ...MODE, setupTokenCapacityActor: first });
        await c.run();
        expect(c.generations.map(({ token, inputs }) => ({ token, inputs }))).toEqual([{ token: 'sk-ant-oat01-first', inputs: ['first'] }, { token: undefined, inputs: ['second'] }]);
        const finished = vi.mocked(requestSetupTokenCapacity).mock.calls.filter(([, , operation]) => operation === 'finish');
        expect(finished.map(([session, authority, , actor]) => [session, authority, actor.requestId])).toEqual([['happy-session-1', c.authority, first.requestId]]);
    });

    it.each([['takes up', false], ['does not take up', true]] as const)('%s a turn a temporary failure ended when the account is gone before its retry (stopped meanwhile: %s)', async (_what, stopped) => {
        vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'], shouldAdvanceTime: true });
        try {
            const overloaded = [{ ...assistant('overloaded'), error: 'server_error', is_api_error_message: true },
                { type: 'result', subtype: 'success', is_error: true, api_error_status: 503, api_error: null, terminal_reason: 'api_error', result: 'API Error: 503 boom', uuid: 'result-overloaded' }];
            const c = conversation('shared', 2, { reply: (_input, generation) => { if (generation === 1) startRefused(); return generation === 1 ? overloaded : answered('continued'); } });
            if (stopped) vi.mocked(requestSetupTokenRelease).mockImplementation(async () => { c.stop(); return { ok: true, environment: {} }; });
            c.queue.push('long work', MODE);
            const running = c.run();
            await vi.waitFor(() => expect(c.client.sendSessionEvent).toHaveBeenCalledWith({ type: 'message', message: expect.stringContaining('retrying automatically') }));
            // The first wait of 15 s and its random share.
            await vi.advanceTimersByTimeAsync(30_000);
            if (stopped) {
                await vi.waitFor(() => expect(c.client.sendSessionEvent).toHaveBeenCalledWith({ type: 'message', message: 'Aborted by user' }));
                for (let tick = 0; tick < 50; tick++) await new Promise(resolve => setImmediate(resolve));
                c.end();
            }
            await running;
            expect(c.generations.map(({ token, inputs }) => ({ token, inputs }))).toEqual([{ token: 'sk-ant-oat01-first', inputs: ['long work'] },
                ...(stopped ? [] : [{ token: undefined, inputs: [CONTINUE_PROMPT] }])]);
        } finally { vi.useRealTimers(); }
    });

    it('records once that a resumed conversation goes on without the organization, and keeps the PC\'s own login to messages that may use it', async () => {
        vi.stubEnv('HAPPY_SETUP_TOKEN_RESUME_REBOUND', 'unassigned');
        const c = conversation('shared', 1, { onFailure: () => c.queue.push('second', MODE) });
        for (const key of ['HAPPY_AI_AUTH_SETUP_TOKEN_LEGACY_SHARED', 'HAPPY_AI_AUTH_SETUP_TOKEN_SHARED_ACCOUNT', 'HAPPY_AI_AUTH_SOURCE', 'CLAUDE_CODE_OAUTH_TOKEN']) vi.stubEnv(key, undefined);
        const running = c.run();
        // Typing alone reopens a resting conversation (specs/saycode-end-to-end-speed-architecture R8-1): that says nothing yet.
        for (let tick = 0; tick < 50; tick++) await new Promise(resolve => setImmediate(resolve));
        expect(process.env).not.toHaveProperty('HAPPY_SETUP_TOKEN_RESUME_REBOUND');
        expect(c.client.sendSessionEvent).not.toHaveBeenCalled();
        c.queue.push('first', BLOCKED);
        await running;
        expect(c.client.sendSessionEvent.mock.calls.map(([event]) => event.message)).toEqual([PERSONAL_CLAUDE_BLOCKED_NOTICE, UNASSIGNED_NOTICE]);
        expect(c.generations.flatMap(generation => generation.inputs)).toEqual(['second']);
    });

    it('still says it after a detour through the terminal, once', async () => {
        vi.stubEnv('HAPPY_SETUP_TOKEN_RESUME_REBOUND', 'unassigned');
        const c = conversation('shared', 2, { reply: (input) => { if (input === 'first') c.queue.push('second', MODE); return answered(input); } });
        for (const key of ['HAPPY_AI_AUTH_SETUP_TOKEN_LEGACY_SHARED', 'HAPPY_AI_AUTH_SETUP_TOKEN_SHARED_ACCOUNT', 'HAPPY_AI_AUTH_SOURCE', 'CLAUDE_CODE_OAUTH_TOKEN']) vi.stubEnv(key, undefined);
        const opened = c.run();
        for (let tick = 0; tick < 50; tick++) await new Promise(resolve => setImmediate(resolve));
        c.end();
        await opened;
        expect(c.states()).toEqual([]);
        c.queue.push('first', MODE);
        await c.run();
        expect(c.generations.flatMap(generation => generation.inputs)).toEqual(['first', 'second']);
        expect(c.states()).toEqual(['unassigned']);
    });

    it('never moves a managed run, whose account its plan binds', async () => {
        startRefused();
        const c = conversation('shared', 1, { session: { managedRun: { } }, onFailure: () => c.end() });
        c.queue.push('hello', MODE);
        await c.run();
        expect(requestSetupTokenRelease).not.toHaveBeenCalled();
        expect(c.generations).toEqual([]);
    });

    // The provider holds a copy of the PC's personal login. A login renewed elsewhere revokes that copy, and a question answered
    // the next day, or long work, reaches Claude without passing the check a new message gets.
    describe('when the personal login it runs on was renewed meanwhile', () => {
        const accountRef = 'a'.repeat(64);
        const login = (accessToken: string) => vi.mocked(readPersonalClaudeCredential).mockResolvedValue({ accountRef, label: 'pe…@example.test', accessToken, expiresAt: Date.now() + 600_000 });
        const runs = (c: ReturnType<typeof conversation>) => c.generations.map(({ token, inputs }) => ({ token, inputs }));
        /** Long enough for an automatic continuation that must not come. */
        const settled = async () => { for (let tick = 0; tick < 50; tick++) await new Promise(resolve => setImmediate(resolve)); };
        beforeEach(() => {
            vi.stubEnv('HAPPY_AI_AUTH_MANUAL_PERSONAL', accountRef);
            vi.mocked(requestSetupTokenAvailability).mockResolvedValue({ allLimited: false, availableAccountIds: [], consentApproved: false });
            login('old-login');
        });

        it.each([
            ['answers with the refusal', unauthorized],
            ['ends on the refusal', [new Error(REVOKED)]],
        ] as const)('continues the refused turn once on the renewed login when the provider %s', async (_how, reply) => {
            const c = conversation('bound', 2, { reply: (input, nth) => { if (nth > 1) return answered(input); login('new-login'); return reply; } });
            const { events } = attachInputEvidence(c.client);
            c.queue.push('first', MODE, undefined, undefined, undefined, undefined, { ref: { kind: 'rest', serverMessageId: 'refused-input', serverSeq: 1 } });
            await c.run();
            expect(runs(c)).toEqual([{ token: 'old-login', inputs: ['first'] }, { token: 'new-login', inputs: [PERSONAL_RENEWED_CONTINUE_PROMPT] }]);
            expect(c.generations[1]).toMatchObject({ source: 'personal-subscription', resume: 'claude-1' });
            expect(c.failures()).toEqual([]);
            if (reply === unauthorized) expect(events.filter(event => event.ev.t === 'turn-start').at(-1)!.ev).toMatchObject({ inputEvidence: {
                inputs: [{ kind: 'rest', serverMessageId: 'refused-input', serverSeq: 1 }], continuation: { kind: 'claude-account-switch', state: 'running' } } });
        });

        it('leaves the turn refused while the login is still the same, and runs the next message on the renewed one', async () => {
            const c = conversation('bound', 2, { reply: (input, nth) => nth > 1 ? answered(input) : unauthorized });
            const { tracker } = attachInputEvidence(c.client);
            c.queue.push('first', MODE);
            const running = c.run();
            await vi.waitFor(() => expect(c.client.closeClaudeSessionTurn).toHaveBeenCalled());
            await settled();
            expect(runs(c)).toEqual([{ token: 'old-login', inputs: ['first'] }]);
            expect(tracker.snapshot()?.continuation.state).toBe('cancelled');
            login('new-login');
            c.queue.push('second', MODE);
            await running;
            expect(runs(c)).toEqual([{ token: 'old-login', inputs: ['first'] }, { token: 'new-login', inputs: ['second'] }]);
            // The refused provider only had to leave: its exit is not a conversation that could not start.
            expect(c.failures()).toEqual([]);
        });

        it('does not continue a second time when the renewed login is refused too, until an answer came through', async () => {
            const c = conversation('bound', 5, { reply: (input, nth) => {
                if (input === 'second') { c.queue.push('third', MODE); return answered(input); }
                if (nth === 4 || input === PERSONAL_RENEWED_CONTINUE_PROMPT && nth > 2) return answered(input);
                login(`login-${nth + 1}`);
                return unauthorized;
            } });
            c.queue.push('first', MODE);
            const running = c.run();
            await vi.waitFor(() => expect(c.client.closeClaudeSessionTurn).toHaveBeenCalledTimes(2));
            await settled();
            expect(runs(c)).toEqual([{ token: 'old-login', inputs: ['first'] }, { token: 'login-2', inputs: [PERSONAL_RENEWED_CONTINUE_PROMPT] }]);
            c.queue.push('second', MODE);
            await running;
            expect(runs(c).slice(2)).toEqual([{ token: 'login-3', inputs: ['second', 'third'] }, { token: 'login-4', inputs: [PERSONAL_RENEWED_CONTINUE_PROMPT] }]);
        });

        it('lets a message sent meanwhile replace the refused turn', async () => {
            const c = conversation('bound', 2, { reply: (input, nth) => { if (nth > 1) return answered(input); login('new-login'); c.queue.push('second', MODE); return unauthorized; } });
            c.queue.push('first', MODE);
            await c.run();
            expect(runs(c)).toEqual([{ token: 'old-login', inputs: ['first'] }, { token: 'new-login', inputs: ['second'] }]);
        });

        /** Holds the next read of the login until it is released. */
        const holdLogin = () => {
            let release: (() => void) | undefined;
            vi.mocked(readPersonalClaudeCredential).mockImplementationOnce(() => new Promise(resolve => {
                release = () => { login('new-login'); resolve({ accountRef, label: 'pe…@example.test', accessToken: 'new-login', expiresAt: Date.now() + 600_000 }); };
            }));
            return { held: () => vi.waitFor(() => expect(release).toBeTypeOf('function')), release: () => release!() };
        };
        const init = { type: 'system', subtype: 'init', session_id: '', tools: [], mcp_servers: [], apiKeySource: 'none' };

        it('does not continue a turn stopped while the login was read, and runs a message sent right after the stop', async () => {
            let read!: ReturnType<typeof holdLogin>;
            const c = conversation('bound', 2, { reply: (input, nth) => { if (nth > 1) return answered(input); read = holdLogin(); return unauthorized; } });
            c.queue.push('first', MODE);
            const running = c.run();
            await vi.waitFor(() => expect(read).toBeDefined());
            await read.held();
            c.stop();
            c.queue.push('second', MODE);
            await settled();
            read.release();
            await running;
            expect(runs(c)).toEqual([{ token: 'old-login', inputs: ['first'] }, { token: 'new-login', inputs: ['second'] }]);
            expect(c.failures()).toEqual([]);
        });

        it('does not continue a turn stopped while the refused provider was still leaving', async () => {
            const c = conversation('bound', 2, { lingers: new Promise(() => {}), reply: (input, nth) => { if (nth > 1) return answered(input); login('new-login'); return unauthorized; } });
            c.queue.push('first', MODE);
            const running = c.run();
            await vi.waitFor(() => expect(process.env.CLAUDE_CODE_OAUTH_TOKEN).toBe('new-login'));
            await settled();
            const waits = vi.spyOn(c.queue, 'waitForMessagesAndGetAsString');
            c.stop();
            // The next provider waits for input, or was already given the stopped turn to go on with.
            await vi.waitFor(() => expect(waits).toHaveBeenCalled());
            await settled();
            expect(runs(c).flatMap(({ inputs }) => inputs)).toEqual(['first']);
            c.queue.push('second', MODE);
            await running;
            expect(runs(c)).toEqual([{ token: 'old-login', inputs: ['first'] }, { token: 'new-login', inputs: ['second'] }]);
        });

        it('runs a message that arrives while the login is read after a turn the provider opened itself', async () => {
            let read!: ReturnType<typeof holdLogin>;
            let report!: (events: unknown[]) => void;
            const c = conversation('bound', 2, { reports: new Promise(resolve => { report = resolve; }), reply: input => answered(input) });
            c.queue.push('first', MODE);
            const running = c.run();
            // The answered provider already waits for the next message when its background work reports.
            await vi.waitFor(() => expect(c.generations).toHaveLength(1));
            await settled();
            read = holdLogin();
            report([init, ...unauthorized]);
            await read.held();
            c.queue.push('second', MODE);
            await settled();
            read.release();
            await running;
            expect(runs(c)).toEqual([{ token: 'old-login', inputs: ['first'] }, { token: 'new-login', inputs: ['second'] }]);
            expect(c.failures()).toEqual([]);
        });

        it('still reports a provider that dies in a turn of its own after it was asked to leave', async () => {
            const c = conversation('bound', 2, { lingers: Promise.resolve([init, assistant('own-turn'), new Error('provider killed')]),
                reply: (input, nth) => { if (nth === 1) { login('new-login'); c.queue.push('second', MODE); } return answered(input); } });
            c.queue.push('first', MODE);
            await c.run();
            expect(runs(c)).toEqual([{ token: 'old-login', inputs: ['first'] }, { token: 'new-login', inputs: ['second'] }]);
            expect(c.failures()).toEqual([describeClaudeLaunchFailure(new Error('provider killed'))]);
            expect(c.client.failClaudeLaunchTurn).toHaveBeenCalledOnce();
        });

        it('does not continue an answered turn when only its background agent was refused', async () => {
            const c = conversation('bound', 2, { onFailure: () => c.queue.push('second', MODE), reply: (input, nth) => {
                if (nth > 1) return answered(input);
                login('new-login');
                return [...answered(input), { ...unauthorized[0], parent_tool_use_id: 'toolu_background' }, new Error('provider killed')];
            } });
            c.queue.push('first', MODE);
            await c.run();
            expect(runs(c)).toEqual([{ token: 'old-login', inputs: ['first'] }, { token: 'new-login', inputs: ['second'] }]);
            expect(c.failures()).toHaveLength(1);
        });
    });
});
