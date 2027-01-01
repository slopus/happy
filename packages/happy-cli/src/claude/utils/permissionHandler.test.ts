import { describe, it, expect } from 'vitest';
import type { SessionEvent } from '@slopus/happy-wire';
import { installChannelPermissionWiring } from '@/channel/channelPermissionWiring';
import { createOrderedTurnDispatcher } from '@/channel/channelTurnOrdering';
import { OutgoingMessageQueue } from './OutgoingMessageQueue';
import { PermissionHandler } from './permissionHandler';
import type { Session } from '../session';
import type { EnhancedMode } from '../loop';

function stubOptions() {
    return { signal: new AbortController().signal, toolUseID: 'tool-call-1' };
}

function stubMode(): EnhancedMode {
    return { permissionMode: 'yolo' };
}

/**
 * Minimal Session stand-in: reset() only touches the agent-state updater, and
 * the constructor only registers an RPC handler.
 */
function createSessionStub(): Session {
    return {
        client: {
            sessionId: 'session-under-test',
            rpcHandlerManager: { registerHandler: () => { } },
            updateAgentState: (updater: (state: any) => any) => { updater({}); },
            getMetadata: () => ({}),
        },
        api: { push: () => ({ sendSessionNotification: () => { } }) },
    } as unknown as Session;
}

describe('PermissionHandler.reset', () => {
    // The mode updater captures the Query object of the generation that set it,
    // and reset() runs when that generation is torn down.
    it('releases the mode updater captured from the finished query generation', () => {
        const handler = new PermissionHandler(createSessionStub());
        handler.setPermissionModeUpdater(async () => { });

        handler.reset();

        const internals = handler as unknown as { setPermissionModeCallback?: unknown };
        expect(internals.setPermissionModeCallback).toBeUndefined();
    });

    // Registered once outside the restart loop and bound to the launcher-scoped
    // message queue, so clearing it would silently stop releasing delayed
    // messages for every query after the first reset.
    it('keeps the permission-request callback that outlives query generations', () => {
        const handler = new PermissionHandler(createSessionStub());
        handler.setOnPermissionRequest(() => { });

        handler.reset();

        const internals = handler as unknown as { onPermissionRequestCallback?: unknown };
        expect(internals.onPermissionRequestCallback).toBeTypeOf('function');
    });
});

describe('PermissionHandler.handleToolCall with yolo mode', () => {
    // runClaude.ts defaults the initial permission mode to 'yolo' when no
    // --dangerously-skip-permissions flag or explicit mode is supplied, and
    // handleModeChange forwards that raw value untouched. 'yolo' is Claude's
    // bypass-equivalent (see mapToClaudeMode), so tool calls must be
    // auto-allowed instead of falling through to an approval request.
    it('auto-allows a dangerous tool call once the mode is set to yolo', async () => {
        const handler = new PermissionHandler(createSessionStub());
        handler.handleModeChange('yolo');

        // If yolo falls through to the approval flow, handleToolCall's promise
        // never resolves (nothing sends a permission response), so race it
        // against a timeout sentinel instead of awaiting it directly.
        const timeout = new Promise<'TIMED_OUT'>((resolve) => setTimeout(() => resolve('TIMED_OUT'), 200));
        const result = await Promise.race([
            handler.handleToolCall('Write', { file_path: 'a.txt' }, stubMode(), stubOptions()),
            timeout,
        ]);

        expect(result).not.toBe('TIMED_OUT');
        expect((result as { behavior: string }).behavior).toBe('allow');
    });
});

/**
 * Captures the RPC handler the constructor registers, so a test can deliver a permission answer
 * the way the real transport does (Saycode specs/desktop-messenger-channels — T21/R9).
 */
function createRecordingSessionStub(): {
    session: Session;
    answer: (message: unknown) => Promise<{ applied: boolean; reason?: string }>;
    answerChannel: (message: unknown) => Promise<{ applied: boolean; reason?: string }>;
    answerQuestion: (message: unknown) => Promise<{ applied: boolean; reason?: string }>;
    registeredMethods: () => string[];
    state: () => Record<string, unknown>;
} {
    // Keyed by method name, because the handler registers two and the difference between them is
    // the fail-closed boundary. A single captured handler would silently test whichever came last.
    const handlers = new Map<string, (message: any) => Promise<any>>();
    let agentState: Record<string, unknown> = {};
    const session = {
        client: {
            sessionId: 'session-under-test',
            rpcHandlerManager: {
                registerHandler: (name: string, fn: (message: any) => Promise<any>) => {
                    handlers.set(name, fn);
                },
            },
            updateAgentState: (updater: (state: any) => any) => { agentState = updater(agentState); },
            getMetadata: () => ({}),
        },
        api: { push: () => ({ sendSessionNotification: () => { } }) },
    } as unknown as Session;
    const call = async (method: string, message: unknown) => {
        const handler = handlers.get(method);
        if (!handler) throw new Error(`RPC method ${method} was never registered`);
        return handler(message);
    };
    return {
        session,
        answer: (message: unknown) => call('permission', message),
        answerChannel: (message: unknown) => call('channel-permission', message),
        answerQuestion: (message: unknown) => call('channel-question', message),
        registeredMethods: () => [...handlers.keys()].sort(),
        state: () => agentState,
    };
}

describe('permission text provider handoff', () => {
    it.each([
        { tool: 'AskUserQuestion', response: { approved: true, updatedInput: { answers: { q: 'answer' } } }, state: 'accepted' },
        { tool: 'Bash', response: { approved: false, reason: 'use another command' }, state: 'accepted' },
        { tool: 'Bash', response: { approved: false, updatedInput: { command: 'ignored' } }, state: 'rejected' },
        { tool: 'ExitPlanMode', response: { approved: true, updatedInput: { plan: 'ignored' } }, state: 'rejected' },
    ])('records before resolving $tool and settles $state', async ({ tool, response, state }) => {
        const stub = createRecordingSessionStub();
        const order: string[] = [];
        stub.session.client.recordPermissionInput = (id, toolName) => {
            expect(id).toBe('tool-call-1'); expect(toolName).toBe(tool); order.push('pending');
            return result => { order.push(result!); };
        };
        const handler = new PermissionHandler(stub.session);
        const result = handler.handleToolCall(tool, {}, { permissionMode: 'default' }, stubOptions());
        const observed = result.then(() => { order.push('provider'); });
        await stub.answer({ id: 'tool-call-1', ...response }); await observed;
        expect(order).toEqual(['pending', state, 'provider']);
    });
});

describe('PermissionHandler external channel answers', () => {
    const CLAIM = { turnId: 'turn-a', channelRequestId: 'req-1', runtimeId: 'runtime-1' };

    /**
     * Drives the **production** path: the real ordered dispatcher, the real outgoing queue, and
     * `installChannelPermissionWiring` — the same function the Claude launcher calls. Nothing
     * here sets a binding by hand, because a hand-set binding would not prove that the launcher
     * ever produces one.
     */
    function raise(
        stub: ReturnType<typeof createRecordingSessionStub>,
        toolName = 'Bash',
        turn: { turnId: string | null; channelRequestId: string | null } = {
            turnId: 'turn-a', channelRequestId: 'req-1',
        },
    ) {
        const handler = new PermissionHandler(stub.session);
        const published: SessionEvent[] = [];
        let bind: (permissionId: string, toolName: string, instanceSeq: number) => void = () => { };
        const queue = new OutgoingMessageQueue(createOrderedTurnDispatcher({
            setPendingTurnRequestId: () => { },
            sendFinalAnswerForChannelTurn: () => { },
            sendStructuredOutput: () => { },
            closeClaudeSessionTurn: () => { },
            sendClaudeSessionMessage: () => { },
            bindChannelPermission: (permissionId, tool, seq) => bind(permissionId, tool, seq),
        }));
        bind = installChannelPermissionWiring({
            queue,
            handler,
            turnContextFor: (_toolCallId, apply) => {
                if (turn.turnId === null) return;
                apply({ turnId: turn.turnId, channelRequestId: turn.channelRequestId, runtimeId: 'runtime-1' });
            },
            publish: (event) => { published.push(event); },
        });
        // Argument order is (toolName, input, mode, options) — see the yolo test above.
        const decided = handler.handleToolCall(
            toolName, { command: 'ls' }, { permissionMode: 'default' }, stubOptions(),
        );
        // The binding is applied from the queue, so the prompt is not bound until it drains.
        const bound = queue.flush();
        return { handler, decided, published, queue, bound };
    }

    it('applies an external answer that reproduces the whole binding', async () => {
        const stub = createRecordingSessionStub();
        const { decided, bound } = raise(stub);
        await bound;
        const ack = await stub.answer({ id: 'tool-call-1', approved: true, channelClaim: CLAIM });
        expect(ack).toEqual({ applied: true });
        await expect(decided).resolves.toMatchObject({ behavior: 'allow' });
    });

    it('leaves the prompt answerable in Desktop after refusing a forged external claim', async () => {
        // The race that matters: a refused external claim must not consume the pending request,
        // or the Desktop user is left looking at a prompt nothing can answer.
        const stub = createRecordingSessionStub();
        const { decided, bound } = raise(stub);
        await bound;

        const forged = await stub.answer({
            id: 'tool-call-1', approved: true, channelClaim: { ...CLAIM, turnId: 'turn-other' },
        });
        expect(forged.applied).toBe(false);

        // Still pending: an ordinary Desktop answer (no channelClaim) still lands.
        const desktop = await stub.answer({ id: 'tool-call-1', approved: false });
        expect(desktop).toEqual({ applied: true });
        await expect(decided).resolves.toMatchObject({ behavior: 'deny' });
    });

    it('refuses an external answer to a prompt no channel request opened', async () => {
        const stub = createRecordingSessionStub();
        const { decided, bound } = raise(stub, 'Bash', { turnId: 'turn-a', channelRequestId: null });
        await bound;
        const ack = await stub.answer({ id: 'tool-call-1', approved: true, channelClaim: CLAIM });
        expect(ack.applied).toBe(false);
        await stub.answer({ id: 'tool-call-1', approved: false });
        await expect(decided).resolves.toMatchObject({ behavior: 'deny' });
    });

    it('refuses an external answer carrying a persistent grant', async () => {
        const stub = createRecordingSessionStub();
        const { decided, bound } = raise(stub);
        await bound;
        for (const extra of [
            { allowTools: ['Bash'] },
            { mode: 'bypassPermissions' },
            { updatedInput: { command: 'rm -rf /' } },
            { decision: 'approved_for_session' },
            // A conversation-wide tool policy grant is scope-widening too (agent-tool-policy R11.4).
            { policyGrant: 'session' },
        ]) {
            const ack = await stub.answer({
                id: 'tool-call-1', approved: true, channelClaim: CLAIM, ...extra,
            });
            expect(ack.applied, JSON.stringify(extra)).toBe(false);
        }
        await stub.answer({ id: 'tool-call-1', approved: false });
        await expect(decided).resolves.toMatchObject({ behavior: 'deny' });
    });

    it('records no external binding for a prompt that is not a yes/no', async () => {
        const stub = createRecordingSessionStub();
        const { decided } = raise(stub, 'ExitPlanMode');
        const ack = await stub.answer({ id: 'tool-call-1', approved: true, channelClaim: CLAIM });
        expect(ack.applied).toBe(false);
        await stub.answer({ id: 'tool-call-1', approved: false });
        await expect(decided).resolves.toBeDefined();
    });

    it('does not let a second external answer re-consume an answered prompt', async () => {
        const stub = createRecordingSessionStub();
        const { bound } = raise(stub);
        await bound;
        expect(await stub.answer({ id: 'tool-call-1', approved: true, channelClaim: CLAIM }))
            .toEqual({ applied: true });
        const second = await stub.answer({ id: 'tool-call-1', approved: true, channelClaim: CLAIM });
        expect(second).toEqual({ applied: false, reason: 'already-answered' });
    });
});

describe('PermissionHandler channel binding lifecycle', () => {
    const CLAIM = { turnId: 'turn-a', channelRequestId: 'req-1', runtimeId: 'runtime-1' };

    function wire(stub: ReturnType<typeof createRecordingSessionStub>, signal: AbortSignal) {
        const handler = new PermissionHandler(stub.session);
        const published: SessionEvent[] = [];
        let bind: (permissionId: string, toolName: string, instanceSeq: number) => void = () => { };
        const queue = new OutgoingMessageQueue(createOrderedTurnDispatcher({
            setPendingTurnRequestId: () => { },
            sendFinalAnswerForChannelTurn: () => { },
            sendStructuredOutput: () => { },
            closeClaudeSessionTurn: () => { },
            sendClaudeSessionMessage: () => { },
            bindChannelPermission: (permissionId, tool, seq) => bind(permissionId, tool, seq),
        }));
        bind = installChannelPermissionWiring({
            queue,
            handler,
            turnContextFor: (_toolCallId, apply) =>
                apply({ turnId: 'turn-a', channelRequestId: 'req-1', runtimeId: 'runtime-1' }),
            publish: (event) => { published.push(event); },
        });
        const decided = handler.handleToolCall(
            'Bash', { command: 'ls' }, { permissionMode: 'default' }, { signal, toolUseID: 'tool-call-1' },
        );
        return { handler, decided, queue, published };
    }

    it('is not bound until the queue applies it, and an answer in that window is refused', async () => {
        // The window is real and deliberate: the prompt is published to clients synchronously
        // while the binding waits behind the tool-call message. Refused, never guessed.
        const stub = createRecordingSessionStub();
        const controller = new AbortController();
        const { handler, decided, queue } = wire(stub, controller.signal);

        expect(handler.channelBindingFor('tool-call-1')).toBeUndefined();
        const early = await stub.answer({ id: 'tool-call-1', approved: true, channelClaim: CLAIM });
        expect(early).toEqual({ applied: false, reason: 'unknown-request' });

        await queue.flush();
        expect(handler.channelBindingFor('tool-call-1')).toMatchObject({ turnId: 'turn-a' });
        expect(await stub.answer({ id: 'tool-call-1', approved: false, channelClaim: CLAIM }))
            .toEqual({ applied: true });
        await expect(decided).resolves.toMatchObject({ behavior: 'deny' });
    });

    it('drops the binding when the prompt is aborted', async () => {
        const stub = createRecordingSessionStub();
        const controller = new AbortController();
        const { handler, decided, queue } = wire(stub, controller.signal);
        await queue.flush();
        expect(handler.channelBindingFor('tool-call-1')).toBeDefined();

        controller.abort();
        await expect(decided).rejects.toThrow('Permission request aborted');
        expect(handler.channelBindingFor('tool-call-1')).toBeUndefined();
    });

    it('does not re-bind a prompt that was already aborted', async () => {
        // The queue item can arrive after the abort. Re-adding the binding then would leave an
        // entry with no pending request behind it.
        const stub = createRecordingSessionStub();
        const controller = new AbortController();
        const { handler, decided, queue } = wire(stub, controller.signal);
        controller.abort();
        await expect(decided).rejects.toThrow('Permission request aborted');
        await queue.flush();
        expect(handler.channelBindingFor('tool-call-1')).toBeUndefined();
    });

    it('drops the binding when the prompt is answered', async () => {
        const stub = createRecordingSessionStub();
        const { handler, decided, queue } = wire(stub, new AbortController().signal);
        await queue.flush();
        await stub.answer({ id: 'tool-call-1', approved: true, channelClaim: CLAIM });
        await decided;
        expect(handler.channelBindingFor('tool-call-1')).toBeUndefined();
    });

    it('clears bindings on reset', async () => {
        const stub = createRecordingSessionStub();
        const { handler, decided, queue } = wire(stub, new AbortController().signal);
        await queue.flush();
        expect(handler.channelBindingFor('tool-call-1')).toBeDefined();

        handler.reset('test');
        await expect(decided).rejects.toThrow('Session reset');
        expect(handler.channelBindingFor('tool-call-1')).toBeUndefined();
    });

    it('publishes a sanitized observation and nothing about the tool input', async () => {
        const stub = createRecordingSessionStub();
        const { published, queue } = wire(stub, new AbortController().signal);
        await queue.flush();

        expect(published).toHaveLength(1);
        const event = published[0] as Record<string, unknown>;
        // Exact, not `toMatchObject`: the input was `{ command: 'ls' }` and the tool was `Bash`.
        // A deep equality is what proves neither appears. A substring check on the JSON would be
        // weaker *and* wrong — `ls` occurs inside `false`.
        expect(event).toEqual({
            t: 'channel-permission',
            permissionId: 'tool-call-1',
            turnId: 'turn-a',
            channelRequestId: 'req-1',
            runtimeId: 'runtime-1',
            kind: 'generic',
            createdAt: expect.any(Number),
        });
    });
});

describe('PermissionHandler channel withdrawal and instance pinning', () => {
    const CLAIM = { turnId: 'turn-a', channelRequestId: 'req-1', runtimeId: 'runtime-1' };

    function wireWithSeq(stub: ReturnType<typeof createRecordingSessionStub>, signal: AbortSignal) {
        const handler = new PermissionHandler(stub.session);
        const published: SessionEvent[] = [];
        const seen: { permissionId: string; instanceSeq: number }[] = [];
        let bind: (permissionId: string, toolName: string, instanceSeq: number) => void = () => { };
        const queue = new OutgoingMessageQueue(createOrderedTurnDispatcher({
            setPendingTurnRequestId: () => { },
            sendFinalAnswerForChannelTurn: () => { },
            sendStructuredOutput: () => { },
            closeClaudeSessionTurn: () => { },
            sendClaudeSessionMessage: () => { },
            bindChannelPermission: (permissionId, tool, seq) => {
                seen.push({ permissionId, instanceSeq: seq });
                bind(permissionId, tool, seq);
            },
        }));
        bind = installChannelPermissionWiring({
            queue,
            handler,
            turnContextFor: (_toolCallId, apply) =>
                apply({ turnId: 'turn-a', channelRequestId: 'req-1', runtimeId: 'runtime-1' }),
            publish: (event) => { published.push(event); },
        });
        const raise = (sig: AbortSignal) => handler.handleToolCall(
            'Bash', { command: 'ls' }, { permissionMode: 'default' },
            { signal: sig, toolUseID: 'tool-call-1' },
        );
        return { handler, queue, published, seen, raise, decided: raise(signal) };
    }

    const kinds = (published: SessionEvent[]) => published.map((event) => (event as { t: string }).t);
    const reasons = (published: SessionEvent[]) => published
        .filter((event) => (event as { t: string }).t === 'channel-permission-withdrawn')
        .map((event) => (event as unknown as { reason: string }).reason);

    it('withdraws when the prompt is answered', async () => {
        const stub = createRecordingSessionStub();
        const { queue, published, decided } = wireWithSeq(stub, new AbortController().signal);
        await queue.flush();
        await stub.answer({ id: 'tool-call-1', approved: true, channelClaim: CLAIM });
        await decided;
        expect(kinds(published)).toEqual(['channel-permission', 'channel-permission-withdrawn']);
        expect(reasons(published)).toEqual(['answered']);
    });

    it('withdraws when a Desktop answer (no channelClaim) takes the prompt', async () => {
        // The messenger asked; the Desktop user answered. The external button must still die.
        const stub = createRecordingSessionStub();
        const { queue, published, decided } = wireWithSeq(stub, new AbortController().signal);
        await queue.flush();
        await stub.answer({ id: 'tool-call-1', approved: false });
        await decided;
        expect(reasons(published)).toEqual(['answered']);
    });

    it('withdraws when the prompt is aborted', async () => {
        const stub = createRecordingSessionStub();
        const controller = new AbortController();
        const { queue, published, decided } = wireWithSeq(stub, controller.signal);
        await queue.flush();
        controller.abort();
        await expect(decided).rejects.toThrow('Permission request aborted');
        expect(reasons(published)).toEqual(['aborted']);
    });

    it('withdraws when the session is reset', async () => {
        const stub = createRecordingSessionStub();
        const { handler, queue, published, decided } = wireWithSeq(stub, new AbortController().signal);
        await queue.flush();
        handler.reset('test');
        await expect(decided).rejects.toThrow('Session reset');
        expect(reasons(published)).toEqual(['reset']);
    });

    it('withdraws exactly once, even if the prompt is answered twice', async () => {
        const stub = createRecordingSessionStub();
        const { queue, published, decided } = wireWithSeq(stub, new AbortController().signal);
        await queue.flush();
        await stub.answer({ id: 'tool-call-1', approved: true, channelClaim: CLAIM });
        await decided;
        await stub.answer({ id: 'tool-call-1', approved: true, channelClaim: CLAIM });
        expect(reasons(published)).toEqual(['answered']);
    });

    it('does not withdraw for an in-app prompt, which was never published', async () => {
        const stub = createRecordingSessionStub();
        const handler = new PermissionHandler(stub.session);
        const published: SessionEvent[] = [];
        let bind: (permissionId: string, toolName: string, instanceSeq: number) => void = () => { };
        const queue = new OutgoingMessageQueue(createOrderedTurnDispatcher({
            setPendingTurnRequestId: () => { },
            sendFinalAnswerForChannelTurn: () => { },
            sendStructuredOutput: () => { },
            closeClaudeSessionTurn: () => { },
            sendClaudeSessionMessage: () => { },
            bindChannelPermission: (permissionId, tool, seq) => bind(permissionId, tool, seq),
        }));
        bind = installChannelPermissionWiring({
            queue,
            handler,
            // No external request: this prompt is the Desktop user's.
            turnContextFor: (_toolCallId, apply) =>
                apply({ turnId: 'turn-a', channelRequestId: null, runtimeId: 'runtime-1' }),
            publish: (event) => { published.push(event); },
        });
        const decided = handler.handleToolCall(
            'Bash', { command: 'ls' }, { permissionMode: 'default' },
            { signal: new AbortController().signal, toolUseID: 'tool-call-1' },
        );
        await queue.flush();
        await stub.answer({ id: 'tool-call-1', approved: false });
        await decided;
        expect(published).toEqual([]);
    });

    it('will not rebind a prompt whose id a later request reused', async () => {
        // The queue item for the first raising can arrive after that raising is gone. The second
        // request carries the same permission id, so only the instance seq tells them apart.
        const stub = createRecordingSessionStub();
        const first = new AbortController();
        const { handler, queue, seen, raise, decided } = wireWithSeq(stub, first.signal);

        first.abort();
        await expect(decided).rejects.toThrow('Permission request aborted');

        // Second raising, same id, new instance.
        const second = raise(new AbortController().signal);
        // Now the *first* raising's queue item lands.
        const staleSeq = seen[0]?.instanceSeq ?? 1;
        handler.bindChannelPermission({
            permissionId: 'tool-call-1',
            toolName: 'Bash',
            instanceSeq: staleSeq,
            turnId: 'turn-a',
            channelRequestId: 'req-1',
            runtimeId: 'runtime-1',
        });
        expect(handler.channelBindingFor('tool-call-1')).toBeUndefined();

        // The second raising's own item still binds it.
        await queue.flush();
        expect(handler.channelBindingFor('tool-call-1')).toMatchObject({ turnId: 'turn-a' });
        await stub.answer({ id: 'tool-call-1', approved: false });
        await expect(second).resolves.toMatchObject({ behavior: 'deny' });
    });
});

describe('the dedicated channel-permission RPC method', () => {
    const CLAIM = { turnId: 'turn-a', channelRequestId: 'req-1', runtimeId: 'runtime-1' };

    function wire(stub: ReturnType<typeof createRecordingSessionStub>) {
        const handler = new PermissionHandler(stub.session);
        let bind: (permissionId: string, toolName: string, instanceSeq: number) => void = () => { };
        const queue = new OutgoingMessageQueue(createOrderedTurnDispatcher({
            setPendingTurnRequestId: () => { },
            sendFinalAnswerForChannelTurn: () => { },
            sendStructuredOutput: () => { },
            closeClaudeSessionTurn: () => { },
            sendClaudeSessionMessage: () => { },
            bindChannelPermission: (permissionId, tool, seq) => bind(permissionId, tool, seq),
        }));
        bind = installChannelPermissionWiring({
            queue,
            handler,
            turnContextFor: (_toolCallId, apply) =>
                apply({ turnId: 'turn-a', channelRequestId: 'req-1', runtimeId: 'runtime-1' }),
            publish: () => { },
        });
        const decided = handler.handleToolCall(
            'Bash', { command: 'ls' }, { permissionMode: 'default' },
            { signal: new AbortController().signal, toolUseID: 'tool-call-1' },
        );
        return { handler, decided, queue };
    }

    it('is registered under its own name alongside the ordinary method', () => {
        // A runtime that predates this registers only `permission`, so the dedicated call fails
        // and the caller fails closed. That is the whole mechanism.
        const stub = createRecordingSessionStub();
        new PermissionHandler(stub.session);
        expect(stub.registeredMethods()).toEqual(['channel-permission', 'channel-question', 'permission']);
        expect(PermissionHandler.CHANNEL_PERMISSION_METHOD).toBe('channel-permission');
    });

    it('applies an answer that reproduces the whole claim', async () => {
        const stub = createRecordingSessionStub();
        const { decided, queue } = wire(stub);
        await queue.flush();
        expect(await stub.answerChannel({ id: 'tool-call-1', approved: true, channelClaim: CLAIM }))
            .toEqual({ applied: true });
        await expect(decided).resolves.toMatchObject({ behavior: 'allow' });
    });

    it('refuses an answer with no claim at all, instead of reading it as an ordinary one', async () => {
        // The old-runtime hole, closed: absence of a claim on *this* method is a refusal, where on
        // `permission` it means "an ordinary Desktop answer".
        const stub = createRecordingSessionStub();
        const { decided, queue } = wire(stub);
        await queue.flush();
        expect(await stub.answerChannel({ id: 'tool-call-1', approved: true }))
            .toEqual({ applied: false, reason: 'unknown-request' });
        // Untouched: the Desktop user can still answer it.
        expect(await stub.answer({ id: 'tool-call-1', approved: false })).toEqual({ applied: true });
        await expect(decided).resolves.toMatchObject({ behavior: 'deny' });
    });

    it('refuses a malformed or partial claim', async () => {
        for (const claim of [
            {},
            { turnId: 'turn-a' },
            { turnId: 'turn-a', channelRequestId: 'req-1' },
            { turnId: 'turn-a', channelRequestId: 'req-1', runtimeId: 42 },
            { ...CLAIM, turnId: 'turn-other' },
            { ...CLAIM, runtimeId: 'runtime-other' },
            { ...CLAIM, channelRequestId: 'req-other' },
        ]) {
            const stub = createRecordingSessionStub();
            const { decided, queue } = wire(stub);
            await queue.flush();
            expect(
                await stub.answerChannel({ id: 'tool-call-1', approved: true, channelClaim: claim }),
                JSON.stringify(claim),
            ).toEqual({ applied: false, reason: 'unknown-request' });
            await stub.answer({ id: 'tool-call-1', approved: false });
            await decided;
        }
    });

    it('refuses a malformed decision without burning the pending request', async () => {
        // Coercing to `approved === true` would consume the prompt as a *denial* on a message
        // that was never a valid answer, deciding it for the Desktop user.
        for (const decision of [
            {},
            { approved: 'true' },
            { approved: 'false' },
            { approved: null },
            { approved: 1 },
            { approved: 0 },
        ]) {
            const stub = createRecordingSessionStub();
            const { decided, queue } = wire(stub);
            await queue.flush();
            expect(
                await stub.answerChannel({ id: 'tool-call-1', channelClaim: CLAIM, ...decision }),
                JSON.stringify(decision),
            ).toEqual({ applied: false, reason: 'unknown-request' });

            // Still pending, and a valid answer afterwards still lands on the same prompt.
            expect(
                await stub.answerChannel({ id: 'tool-call-1', approved: true, channelClaim: CLAIM }),
                JSON.stringify(decision),
            ).toEqual({ applied: true });
            await expect(decided).resolves.toMatchObject({ behavior: 'allow' });
        }
    });

    it('accepts an explicit false as a denial', async () => {
        const stub = createRecordingSessionStub();
        const { decided, queue } = wire(stub);
        await queue.flush();
        expect(await stub.answerChannel({ id: 'tool-call-1', approved: false, channelClaim: CLAIM }))
            .toEqual({ applied: true });
        await expect(decided).resolves.toMatchObject({ behavior: 'deny' });
    });

    it('refuses an answer carrying a persistent grant or a mode change', async () => {
        for (const extra of [
            { allowTools: ['Bash'] },
            { mode: 'bypassPermissions' },
            { updatedInput: { command: 'rm -rf /' } },
            { decision: 'approved_for_session' },
        ]) {
            const stub = createRecordingSessionStub();
            const { decided, queue } = wire(stub);
            await queue.flush();
            expect(
                await stub.answerChannel({
                    id: 'tool-call-1', approved: true, channelClaim: CLAIM, ...extra,
                }),
                JSON.stringify(extra),
            ).toEqual({ applied: false, reason: 'unknown-request' });
            await stub.answer({ id: 'tool-call-1', approved: false });
            await decided;
        }
    });

    it('applies a binary decision only, never a mode or an allowlist', async () => {
        const stub = createRecordingSessionStub();
        const { handler, decided, queue } = wire(stub);
        await queue.flush();
        await stub.answerChannel({ id: 'tool-call-1', approved: true, channelClaim: CLAIM });
        await decided;
        // Nothing persistent was recorded from the answer.
        const stored = handler.getResponses().get('tool-call-1');
        expect(stored?.mode).toBeUndefined();
        expect(stored?.allowTools).toBeUndefined();
        expect(stored?.updatedInput).toBeUndefined();
        expect(stored?.approved).toBe(true);
    });

    it('shares the pending consume, so only one of two racing answers wins', async () => {
        const stub = createRecordingSessionStub();
        const { decided, queue } = wire(stub);
        await queue.flush();
        const [channelAck, desktopAck] = await Promise.all([
            stub.answerChannel({ id: 'tool-call-1', approved: true, channelClaim: CLAIM }),
            stub.answer({ id: 'tool-call-1', approved: false }),
        ]);
        expect([channelAck.applied, desktopAck.applied].filter(Boolean)).toHaveLength(1);
        await decided;
    });

    it('reports an unknown or already-answered request the same way the ordinary method does', async () => {
        const stub = createRecordingSessionStub();
        const { decided, queue } = wire(stub);
        await queue.flush();
        expect(await stub.answerChannel({ id: 'other-id', approved: true, channelClaim: CLAIM }))
            .toEqual({ applied: false, reason: 'unknown-request' });
        await stub.answerChannel({ id: 'tool-call-1', approved: true, channelClaim: CLAIM });
        await decided;
        expect(await stub.answerChannel({ id: 'tool-call-1', approved: true, channelClaim: CLAIM }))
            .toEqual({ applied: false, reason: 'already-answered' });
    });
});

describe('the ordinary permission method stays compatible', () => {
    it('applies a plain Desktop answer with no claim', async () => {
        const stub = createRecordingSessionStub();
        const handler = new PermissionHandler(stub.session);
        const decided = handler.handleToolCall(
            'Bash', { command: 'ls' }, { permissionMode: 'default' },
            { signal: new AbortController().signal, toolUseID: 'tool-call-1' },
        );
        expect(await stub.answer({ id: 'tool-call-1', approved: true })).toEqual({ applied: true });
        await expect(decided).resolves.toMatchObject({ behavior: 'allow' });
    });

    it('still honours a persistent grant from Desktop, which the channel method refuses', async () => {
        // The asymmetry is deliberate: the Desktop user may widen their own session.
        const stub = createRecordingSessionStub();
        const handler = new PermissionHandler(stub.session);
        const decided = handler.handleToolCall(
            'Bash', { command: 'ls' }, { permissionMode: 'default' },
            { signal: new AbortController().signal, toolUseID: 'tool-call-1' },
        );
        expect(await stub.answer({ id: 'tool-call-1', approved: true, allowTools: ['Bash'] }))
            .toEqual({ applied: true });
        await decided;
        expect(handler.getResponses().get('tool-call-1')?.allowTools).toEqual(['Bash']);
    });
});

describe('a denied tool use tells the model the person\'s reason (aplus-dev-studio specs/permission-deny-reason)', () => {
    const TOOL_DENY = "The user doesn't want to proceed with this tool use. The tool use was rejected (eg. if it was a file edit, the new_string was NOT written to the file). STOP what you are doing and wait for the user to tell you how to proceed.";

    function deny(toolName: string, answer: Record<string, unknown>) {
        const stub = createRecordingSessionStub();
        const handler = new PermissionHandler(stub.session);
        const decided = handler.handleToolCall(toolName, { command: 'rm -rf build' }, { permissionMode: 'default' }, stubOptions());
        return stub.answer({ id: 'tool-call-1', approved: false, ...answer }).then(() => decided);
    }

    async function completedReason(answer: Record<string, unknown>) {
        const stub = createRecordingSessionStub();
        const handler = new PermissionHandler(stub.session);
        const decided = handler.handleToolCall('Bash', { command: 'rm -rf build' }, { permissionMode: 'default' }, stubOptions());
        await stub.answer({ id: 'tool-call-1', approved: false, ...answer });
        await decided;
        const completed = (stub.state() as { completedRequests: Record<string, Record<string, unknown>> }).completedRequests;
        return completed['tool-call-1'];
    }

    it('records the person\'s own reason on the completed request, so clients show what the model was told', async () => {
        await expect(completedReason({ userReason: ' use the staging build ', reason: 'something else' }))
            .resolves.toMatchObject({ status: 'denied', reason: 'use the staging build' });
    });

    it('records the legacy reason as it came when there is no reason of the person\'s own', async () => {
        await expect(completedReason({ userReason: '  ', reason: 'assembled by an older Desktop' }))
            .resolves.toMatchObject({ status: 'denied', reason: 'assembled by an older Desktop' });
        await expect(completedReason({})).resolves.toMatchObject({ status: 'denied', reason: undefined });
    });

    it('falls back to the legacy reason when the person\'s own one is blank', async () => {
        await expect(deny('Bash', { userReason: ' \u0000 ', reason: 'legacy text' })).resolves.toEqual({ behavior: 'deny', message: 'legacy text' });
    });

    it('keeps the default instruction in front of the person\'s own reason', async () => {
        await expect(deny('Bash', { userReason: 'use the staging build' }))
            .resolves.toEqual({ behavior: 'deny', message: `${TOOL_DENY}\n\nUser's reason: use the staging build` });
    });

    it('still sends a reason assembled by an older Desktop verbatim, without repeating the instruction', async () => {
        const assembled = `${TOOL_DENY}\n\nUser's reason: use the staging build`;
        await expect(deny('Bash', { reason: assembled })).resolves.toEqual({ behavior: 'deny', message: assembled });
    });

    it('denies with the default instruction when no reason is given', async () => {
        await expect(deny('Bash', {})).resolves.toEqual({ behavior: 'deny', message: TOOL_DENY });
    });

    it('keeps "Plan rejected" in front of the person\'s reason for a rejected plan', async () => {
        await expect(deny('ExitPlanMode', { userReason: 'split it into two PRs' }))
            .resolves.toEqual({ behavior: 'deny', message: "Plan rejected\n\nUser's reason: split it into two PRs" });
    });

    it('sends a legacy plan rejection reason verbatim', async () => {
        await expect(deny('ExitPlanMode', { reason: 'Not this plan' })).resolves.toEqual({ behavior: 'deny', message: 'Not this plan' });
        await expect(deny('ExitPlanMode', {})).resolves.toEqual({ behavior: 'deny', message: 'Plan rejected' });
    });
});

describe('a non-binary prompt is observed as guidance but never answerable', () => {
    const CLAIM = { turnId: 'turn-a', channelRequestId: 'req-1', runtimeId: 'runtime-1' };

    /**
     * The **production** path: the real ordered dispatcher, the real outgoing queue, and
     * `installChannelPermissionWiring` — the same function the Claude launcher calls. The binding
     * is applied from the queue, so the prompt is not bound until it drains.
     */
    function raise(
        stub: ReturnType<typeof createRecordingSessionStub>,
        toolName: string,
        turn: { turnId: string | null; channelRequestId: string | null } = {
            turnId: 'turn-a', channelRequestId: 'req-1',
        },
    ) {
        const handler = new PermissionHandler(stub.session);
        const published: SessionEvent[] = [];
        let bind: (permissionId: string, toolName: string, instanceSeq: number) => void = () => { };
        const queue = new OutgoingMessageQueue(createOrderedTurnDispatcher({
            setPendingTurnRequestId: () => { },
            sendFinalAnswerForChannelTurn: () => { },
            sendStructuredOutput: () => { },
            closeClaudeSessionTurn: () => { },
            sendClaudeSessionMessage: () => { },
            bindChannelPermission: (permissionId, tool, seq) => bind(permissionId, tool, seq),
        }));
        bind = installChannelPermissionWiring({
            queue,
            handler,
            turnContextFor: (_toolCallId, apply) => {
                if (turn.turnId === null) return;
                apply({ turnId: turn.turnId, channelRequestId: turn.channelRequestId, runtimeId: 'runtime-1' });
            },
            publish: (event) => { published.push(event); },
        });
        const decided = handler.handleToolCall(
            toolName, { question: 'which one?' }, { permissionMode: 'default' }, stubOptions(),
        );
        return { handler, decided, published, bound: queue.flush() };
    }

    const kinds = (published: SessionEvent[]) => published.map((event) => ({
        t: (event as { t: string }).t,
        kind: (event as unknown as { kind?: string }).kind,
    }));

    it('publishes AskUserQuestion as desktop-only guidance instead of nothing at all', async () => {
        // Before this, `buildChannelApprovalObservation` returned null for every non-binary tool,
        // so an externally-started turn that hit this prompt said nothing and appeared to stall.
        const stub = createRecordingSessionStub();
        const { published, bound } = raise(stub, 'AskUserQuestion');
        await bound;
        expect(kinds(published)).toEqual([{ t: 'channel-permission', kind: 'desktop-only' }]);
    });

    it('publishes ExitPlanMode and the other non-binary tools the same way', async () => {
        for (const tool of ['ExitPlanMode', 'RequestUserInput', 'ProjectFilesystemScope',
            'mcp__anything__AskUserQuestion', 'functions.ExitPlanMode', 'exit_plan_mode']) {
            const stub = createRecordingSessionStub();
            const { published, bound } = raise(stub, tool);
            await bound;
            expect(kinds(published), tool).toEqual([{ t: 'channel-permission', kind: 'desktop-only' }]);
        }
    });

    it('still publishes an ordinary tool as generic', async () => {
        const stub = createRecordingSessionStub();
        const { published, bound } = raise(stub, 'Bash');
        await bound;
        expect(kinds(published)).toEqual([{ t: 'channel-permission', kind: 'generic' }]);
    });

    it('refuses the dedicated RPC for a waiting non-binary prompt, and leaves it pending', async () => {
        const stub = createRecordingSessionStub();
        const { decided, bound } = raise(stub, 'AskUserQuestion');
        await bound;
        expect(await stub.answerChannel({ id: 'tool-call-1', approved: true, channelClaim: CLAIM }))
            .toEqual({ applied: false, reason: 'unknown-request' });
        // Untouched: the Desktop user can still answer the prompt they are looking at.
        expect(await stub.answer({ id: 'tool-call-1', approved: true })).toEqual({ applied: true });
        await expect(decided).resolves.toMatchObject({ behavior: 'allow' });
    });

    it('withdraws the guidance when the Desktop user answers it', async () => {
        // R8's terminal state for a wait that was published: the messenger must learn it is over.
        const stub = createRecordingSessionStub();
        const { decided, published, bound } = raise(stub, 'AskUserQuestion');
        await bound;
        await stub.answer({ id: 'tool-call-1', approved: true });
        await decided;
        expect(kinds(published)).toEqual([
            { t: 'channel-permission', kind: 'desktop-only' },
            { t: 'channel-permission-withdrawn', kind: undefined },
        ]);
    });

    it('publishes nothing for a Desktop-originated non-binary prompt', async () => {
        // No external request: this prompt is the Desktop user's, and pointing a messenger at it
        // would invite a hand-off instruction aimed at someone who is not looking at it.
        const stub = createRecordingSessionStub();
        const { decided, published, bound } = raise(
            stub, 'AskUserQuestion', { turnId: 'turn-a', channelRequestId: null },
        );
        await bound;
        expect(published).toEqual([]);
        await stub.answer({ id: 'tool-call-1', approved: true });
        await decided;
        expect(published).toEqual([]);
    });

    it('publishes nothing for a tool Core cannot name', async () => {
        const stub = createRecordingSessionStub();
        const handler = new PermissionHandler(stub.session);
        const published: SessionEvent[] = [];
        let bind: (permissionId: string, toolName: string, instanceSeq: number) => void = () => { };
        const queue = new OutgoingMessageQueue(createOrderedTurnDispatcher({
            setPendingTurnRequestId: () => { },
            sendFinalAnswerForChannelTurn: () => { },
            sendStructuredOutput: () => { },
            closeClaudeSessionTurn: () => { },
            sendClaudeSessionMessage: () => { },
            bindChannelPermission: (permissionId, tool, seq) => bind(permissionId, tool, seq),
        }));
        bind = installChannelPermissionWiring({
            queue,
            handler,
            turnContextFor: (_id, apply) =>
                apply({ turnId: 'turn-a', channelRequestId: 'req-1', runtimeId: 'runtime-1' }),
            publish: (event) => { published.push(event); },
        });
        // `handleToolCall` is typed for a string, so the unnameable case is forced through the
        // binding entry point the queue uses.
        handler.bindChannelPermission({
            permissionId: 'tool-call-1', toolName: '   ', instanceSeq: 1,
            turnId: 'turn-a', channelRequestId: 'req-1', runtimeId: 'runtime-1',
        });
        await queue.flush();
        expect(published).toEqual([]);
        expect(handler.channelBindingFor('tool-call-1')).toBeUndefined();
    });
});

describe('PermissionHandler tool policy approvals (aplus-dev-studio specs/agent-tool-policy R11)', () => {
    const POLICY = {
        reasonCode: 'first_app_use', ruleId: 'builtin:first_app_use', humanOnly: false, grantOffer: 'session' as const,
        target: { category: 'other' as const, appName: 'Notes', bundleIdOrExe: 'com.apple.Notes' }, action: 'pointer' as const,
    };

    function ask(stub: ReturnType<typeof createRecordingSessionStub>, signal = new AbortController().signal) {
        const handler = new PermissionHandler(stub.session);
        return handler.requestPolicyApproval({ id: 'toolu_policy', toolName: 'mcp__cua-driver__click', args: { pid: 13 }, policy: POLICY, signal });
    }

    it.each([false, true])('host consent is taken only from the human response (updated=%s)', async updated => {
        const stub = createRecordingSessionStub(), handler = new PermissionHandler(stub.session);
        const pending = handler.requestPolicyApproval({ id: 'host-v1', toolName: 'mcp__happy__host_command',
            args: { hostToolConsentVersion: 1 }, policy: { ...POLICY, reasonCode: 'protected_tool_access', humanOnly: true }, signal: new AbortController().signal });
        await stub.answer({ id: 'host-v1', approved: true, ...(updated ? { updatedInput: { hostToolConsentVersion: 1 } } : {}) });
        expect((await pending).hostToolConsentVersion).toBe(updated ? 1 : undefined);
    });

    it('passes browser consent only from the human reply, never the requested arguments', async () => {
        const stub = createRecordingSessionStub(), handler = new PermissionHandler(stub.session);
        const pending = handler.requestPolicyApproval({ id: 'browser-v2', toolName: 'browser_task_create_client', args: { browserClientConsentVersion: 2, browserClientConsent: { leaseMinutes: 1440, rememberSameScope: true } }, policy: { ...POLICY, reasonCode: 'browser_client_delegation', humanOnly: true, grantOffer: 'once' }, signal: new AbortController().signal });
        await stub.answer({ id: 'browser-v2', approved: true, updatedInput: { browserClientConsent: { leaseMinutes: 15, rememberSameScope: false } } });
        await expect(pending).resolves.toMatchObject({ browserClientConsent: { leaseMinutes: 15, rememberSameScope: false } });
    });

    it('raises an ordinary request that also carries the policy metadata', async () => {
        const stub = createRecordingSessionStub();
        const answered = ask(stub);
        const requests = stub.state().requests as Record<string, Record<string, unknown>>;
        expect(requests.toolu_policy).toMatchObject({ tool: 'mcp__cua-driver__click', arguments: { pid: 13 }, policy: POLICY });
        await stub.answer({ id: 'toolu_policy', approved: true, policyGrant: 'session' });
        await expect(answered).resolves.toEqual({ approved: true, policyGrant: 'session' });
    });

    it('reads an answer from a client that predates the policy as "once"', async () => {
        const stub = createRecordingSessionStub();
        const answered = ask(stub);
        await stub.answer({ id: 'toolu_policy', approved: true });
        await expect(answered).resolves.toEqual({ approved: true, policyGrant: 'once' });
    });

    it('reports a refusal with the person\'s reason', async () => {
        const stub = createRecordingSessionStub();
        const answered = ask(stub);
        await stub.answer({ id: 'toolu_policy', approved: false, reason: 'not now' });
        await expect(answered).resolves.toEqual({ approved: false, policyGrant: 'once', reason: 'not now' });
    });

    it('passes the person\'s own reason on to the gate beside the legacy one', async () => {
        const stub = createRecordingSessionStub();
        const answered = ask(stub);
        await stub.answer({ id: 'toolu_policy', approved: false, userReason: '비용이 커요' });
        await expect(answered).resolves.toEqual({ approved: false, policyGrant: 'once', userReason: '비용이 커요' });
    });

    it('raises nothing for a caller that has already given up', async () => {
        const stub = createRecordingSessionStub();
        const controller = new AbortController();
        controller.abort();
        await expect(ask(stub, controller.signal)).rejects.toThrow();
        expect(stub.state().requests).toBeUndefined();
    });

    it('withdraws the request from the agent state when the caller gives up', async () => {
        const stub = createRecordingSessionStub();
        const controller = new AbortController();
        const answered = ask(stub, controller.signal);
        controller.abort();
        await expect(answered).rejects.toThrow();
        const state = stub.state() as { requests: Record<string, unknown>; completedRequests: Record<string, Record<string, unknown>> };
        expect(state.requests).toEqual({});
        expect(state.completedRequests.toolu_policy).toMatchObject({ status: 'canceled', reason: 'Tool policy approval withdrawn', policy: POLICY });
        expect(await stub.answer({ id: 'toolu_policy', approved: true })).toMatchObject({ applied: false });
    });
});

describe('a Bash(<prefix>:*) grant (aplus-dev-studio specs/desktop-permission-prefix-grant R7)', () => {
    const ASKED = 'ASKED';

    async function grantPrefix(handler: PermissionHandler, stub: ReturnType<typeof createRecordingSessionStub>, grant: string) {
        const first = handler.handleToolCall(
            'Bash', { command: 'git add .' }, { permissionMode: 'default' },
            { signal: new AbortController().signal, toolUseID: 'grant-call' },
        );
        expect(await stub.answer({ id: 'grant-call', approved: true, decision: 'approved_for_session', allowTools: [grant] }))
            .toEqual({ applied: true });
        await first;
    }

    // A call nobody answers stays pending; reaching the timer means the matcher did not allow it.
    async function outcome(handler: PermissionHandler, command: string, id: string) {
        const timeout = new Promise<typeof ASKED>((resolve) => setTimeout(() => resolve(ASKED), 30));
        const result = await Promise.race([
            handler.handleToolCall(
                'Bash', { command }, { permissionMode: 'default' },
                { signal: new AbortController().signal, toolUseID: id },
            ),
            timeout,
        ]);
        return result === ASKED ? ASKED : (result as { behavior: string }).behavior;
    }

    it.each([
        ['the prefix itself', 'git add'],
        ['the prefix and an argument', 'git add .'],
        ['the prefix and options', 'git add -A src'],
        ['quoted operators stay one command', 'git add "a && b"'],
    ])('allows %s without asking', async (_name, command) => {
        const stub = createRecordingSessionStub();
        const handler = new PermissionHandler(stub.session);
        await grantPrefix(handler, stub, 'Bash(git add:*)');
        expect(await outcome(handler, command, 'next-call')).toBe('allow');
    });

    it.each([
        ['a longer program name', 'git addx'],
        ['a different spacing', 'git  add .'],
        ['a chained command', 'git add . && rm -rf /'],
        ['a command after a semicolon', 'git add .; rm -rf ~'],
        ['a pipe', 'git add . | sh'],
        ['a substitution', 'git add $(rm -rf ~)'],
        ['a backtick substitution', 'git add `rm -rf ~`'],
        ['an escaped quote hiding a separator', 'git add \\"; rm -rf ~; echo \\"'],
        ['a second line', 'git add .\nrm -rf ~'],
        ['a redirect', 'git add . > ~/.zshrc'],
        ['a command over 4000 characters', `git add ${'a'.repeat(4000)}`],
    ])('still asks for %s', async (_name, command) => {
        const stub = createRecordingSessionStub();
        const handler = new PermissionHandler(stub.session);
        await grantPrefix(handler, stub, 'Bash(git add:*)');
        expect(await outcome(handler, command, 'next-call')).toBe(ASKED);
    });

    it('keeps an exact-command grant exact (R7 iii)', async () => {
        const stub = createRecordingSessionStub();
        const handler = new PermissionHandler(stub.session);
        await grantPrefix(handler, stub, 'Bash(git add . && echo done)');
        // The literal is the one command the person saw, whatever its syntax.
        expect(await outcome(handler, 'git add . && echo done', 'next-call')).toBe('allow');
        expect(await outcome(handler, 'git add . && echo done && rm -rf ~', 'other-call')).toBe(ASKED);
    });

    it('never lets an empty prefix grant everything', async () => {
        const stub = createRecordingSessionStub();
        const handler = new PermissionHandler(stub.session);
        await grantPrefix(handler, stub, 'Bash(:*)');
        expect(await outcome(handler, ' rm -rf ~', 'next-call')).toBe(ASKED);
    });
});

// Saycode specs/channel-dm-approval-details R11·R13 (T12)
describe('the channel-question RPC method', () => {
    const CLAIM = { turnId: 'turn-a', channelRequestId: 'req-1', runtimeId: 'runtime-1' };
    const QUESTION = '배포 대상을 골라 주세요';
    const input = (question: Record<string, unknown> = {}) => ({ questions: [{
        question: QUESTION, header: '배포', multiSelect: false,
        options: [{ label: '스테이징', description: '내부 확인용' }, { label: '운영', description: '고객에게 바로 보임' }], ...question,
    }] });
    const PICK = { id: 'tool-call-1', optionIndex: 1, optionLabel: '운영', channelClaim: CLAIM };
    const REFUSED = { applied: false, reason: 'unknown-request' };

    async function wire(asked: Record<string, unknown> = input(), tool = 'AskUserQuestion') {
        const stub = createRecordingSessionStub();
        const handler = new PermissionHandler(stub.session);
        const published: SessionEvent[] = [];
        let bind: (permissionId: string, toolName: string, instanceSeq: number) => void = () => { };
        const queue = new OutgoingMessageQueue(createOrderedTurnDispatcher({
            setPendingTurnRequestId: () => { }, sendFinalAnswerForChannelTurn: () => { }, sendStructuredOutput: () => { },
            closeClaudeSessionTurn: () => { }, sendClaudeSessionMessage: () => { },
            bindChannelPermission: (permissionId, name, seq) => bind(permissionId, name, seq),
        }));
        bind = installChannelPermissionWiring({
            queue, handler, publish: (event) => { published.push(event); },
            turnContextFor: (_id, apply) => apply({ turnId: 'turn-a', channelRequestId: 'req-1', runtimeId: 'runtime-1' }),
        });
        const decided = handler.handleToolCall(tool, asked, { permissionMode: 'default' }, stubOptions());
        await queue.flush();
        return { stub, handler, decided, published };
    }

    it('builds the answer from the question it holds, exactly as the app would send it', async () => {
        const { stub, decided, published } = await wire();
        // Still published as guidance: the messenger learns nothing but that something waits.
        expect(published).toMatchObject([{ t: 'channel-permission', kind: 'desktop-only' }]);
        // Said on the request itself: a conversation started before the update has no such answer to give.
        expect(stub.state()).toMatchObject({ requests: { 'tool-call-1': { messengerAnswer: 'question' } } });
        expect(await stub.answerQuestion(PICK)).toEqual({ applied: true });
        await expect(decided).resolves.toEqual({ behavior: 'allow', updatedInput: { ...input(), answers: { [QUESTION]: '운영' } } });
        expect(published.at(-1)).toMatchObject({ t: 'channel-permission-withdrawn', reason: 'answered' });
        expect(stub.state()).toMatchObject({ completedRequests: { 'tool-call-1': { resolution: 'answered', answers: { [QUESTION]: '운영' } } } });
    });

    it('takes nothing else from the body', async () => {
        const { stub, handler, decided } = await wire();
        expect(await stub.answerQuestion({
            ...PICK, approved: false, mode: 'bypassPermissions', allowTools: ['Bash'], updatedInput: { answers: { [QUESTION]: 'rm -rf /' } },
        })).toEqual({ applied: true });
        await expect(decided).resolves.toMatchObject({ behavior: 'allow', updatedInput: { answers: { [QUESTION]: '운영' } } });
        expect(handler.getResponses().get('tool-call-1')).not.toHaveProperty('mode');
        expect(handler.getResponses().get('tool-call-1')).not.toHaveProperty('allowTools');
    });

    it.each([
        ['another option at that position', { optionLabel: '스테이징' }],
        ['a position outside the list', { optionIndex: 2 }],
        ['a negative position', { optionIndex: -1 }],
        ['a position that is not a number', { optionIndex: '1' }],
        ['no label', { optionLabel: undefined }],
        ['no claim', { channelClaim: undefined }],
        ['another run', { channelClaim: { ...CLAIM, runtimeId: 'runtime-2' } }],
        ['another turn', { channelClaim: { ...CLAIM, turnId: 'turn-b' } }],
        ['another request', { channelClaim: { ...CLAIM, channelRequestId: 'req-2' } }],
    ])('refuses %s and leaves the question for the app', async (_name, over) => {
        const { stub, decided } = await wire();
        expect(await stub.answerQuestion({ ...PICK, ...over })).toEqual(REFUSED);
        expect(await stub.answer({ id: 'tool-call-1', approved: true, updatedInput: { answers: { [QUESTION]: '스테이징' } } })).toEqual({ applied: true });
        await expect(decided).resolves.toMatchObject({ updatedInput: { answers: { [QUESTION]: '스테이징' } } });
        // The app's own answer stays where the app keeps it, as before.
        expect(JSON.stringify(stub.state())).not.toContain('"answers"');
    });

    it.each([
        ['two questions', { questions: [...input().questions, ...input().questions] }],
        ['several choices at once', input({ multiSelect: true })],
        ['an option without a label', input({ options: [{ label: '스테이징' }, { value: '운영' }] })],
        ['no questions', {}],
    ])('refuses %s', async (_name, asked) => {
        const { stub, handler, decided } = await wire(asked);
        expect(await stub.answerQuestion(PICK)).toEqual(REFUSED);
        handler.reset();
        await expect(decided).rejects.toThrow();
    });

    // Review of #1575: the flag is the promise that a pick can be applied, so it follows the same rule.
    it.each([
        ['two questions', { questions: [...input().questions, ...input().questions] }],
        ['several choices at once', input({ multiSelect: true })],
        ['a free-text question', input({ options: [] })],
        ['options without labels', input({ options: [{ value: '스테이징' }, { label: '  ' }] })],
        ['no questions', {}],
    ])('does not offer a messenger %s', async (_name, asked) => {
        const { stub, handler, decided } = await wire(asked);
        expect((stub.state().requests as Record<string, object>)['tool-call-1']).not.toHaveProperty('messengerAnswer');
        handler.reset();
        await expect(decided).rejects.toThrow();
    });

    it('never answers an approval, and an approval never answers a question', async () => {
        const approval = await wire({ command: 'ls', ...input() }, 'Bash');
        expect((approval.stub.state().requests as Record<string, object>)['tool-call-1']).not.toHaveProperty('messengerAnswer');
        expect(await approval.stub.answerQuestion(PICK)).toEqual(REFUSED);
        expect(await approval.stub.answerChannel({ id: 'tool-call-1', approved: true, channelClaim: CLAIM })).toEqual({ applied: true });
        await approval.decided;
        const question = await wire();
        expect(await question.stub.answerChannel({ id: 'tool-call-1', approved: true, channelClaim: CLAIM })).toEqual(REFUSED);
        expect(await question.stub.answerQuestion(PICK)).toEqual({ applied: true });
        await question.decided;
    });

    it('lets exactly one of the app and the messenger answer', async () => {
        const { stub, decided } = await wire();
        const [app, messenger] = await Promise.all([
            stub.answer({ id: 'tool-call-1', approved: true, updatedInput: { answers: { [QUESTION]: '스테이징' } } }),
            stub.answerQuestion(PICK),
        ]);
        expect(app).toEqual({ applied: true });
        expect(messenger).toMatchObject({ applied: false, reason: 'already-answered' });
        await expect(decided).resolves.toMatchObject({ updatedInput: { answers: { [QUESTION]: '스테이징' } } });
    });
});
