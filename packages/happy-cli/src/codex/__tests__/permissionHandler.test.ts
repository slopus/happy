import { describe, expect, it, vi } from 'vitest';
import { CodexPermissionHandler } from '../utils/permissionHandler';

vi.mock('@/ui/logger', () => ({
    logger: {
        debug: vi.fn(),
    },
}));

function createSessionMock() {
    let state: Record<string, any> = {};

    return {
        session: {
            rpcHandlerManager: {
                registerHandler: vi.fn(),
            },
            updateAgentState: vi.fn((updater: (currentState: Record<string, any>) => Record<string, any>) => {
                state = updater(state);
                return state;
            }),
        },
        getState: () => state,
    };
}

describe('CodexPermissionHandler', () => {
    it.each(['approved', 'aborted', 'reset', 'auto-approved'])('keeps %s permission timestamps stable when state transforms replay', async mode => {
        const clock = vi.spyOn(Date, 'now').mockReturnValue(100);
        try {
            const { session } = createSessionMock();
            const handler = new CodexPermissionHandler(session as any);
            const pending = handler.handleToolCall('fixture', mode === 'auto-approved' ? 'change_title' : 'Bash', { command: 'pwd' });
            if (mode === 'approved') {
                const permission = session.rpcHandlerManager.registerHandler.mock.calls.find(([name]) => name === 'permission');
                await permission![1]({ id: 'fixture', approved: true });
            } else if (mode === 'aborted') handler.abortAll();
            else if (mode === 'reset') { void pending.catch(() => {}); handler.reset(); }
            await pending.catch(() => {});
            const replay = () => session.updateAgentState.mock.calls.reduce((state, [update]) => update(state), {});
            const original = replay();
            clock.mockReturnValue(200);
            expect(replay()).toEqual(original);
        } finally { clock.mockRestore(); }
    });
    it('permanently refuses late approval registration, including auto-approval, after shutdown', async () => {
        const { session, getState } = createSessionMock(); const handler = new CodexPermissionHandler(session as any);
        const pending = handler.handleToolCall('before-close', 'Bash', {});
        handler.closeForShutdown();
        await expect(pending).resolves.toEqual({ decision: 'abort' });
        expect(getState().completedRequests['before-close'].reason).toBe('Session shutting down');
        const writes = session.updateAgentState.mock.calls.length;
        await expect(handler.handleToolCall('safe-late', 'change_title', {})).resolves.toEqual({ decision: 'abort' });
        const late = handler.handleToolCall('late', 'Bash', {});
        // Avoid orphaning the pending resolver in the Red run.
        handler.abortAll();
        await expect(late).resolves.toEqual({ decision: 'abort' });
        expect(session.updateAgentState).toHaveBeenCalledTimes(writes);
    });

    it.each(['Bash', 'change_title'])('closes even an empty handler before a late %s request', async tool => {
        const { session } = createSessionMock(); const handler = new CodexPermissionHandler(session as any);
        handler.closeForShutdown();
        await expect(handler.handleToolCall('late-empty', tool, {})).resolves.toEqual({ decision: 'abort' });
        expect(session.updateAgentState).not.toHaveBeenCalled();
    });

    it('keeps ordinary user abort reusable for a later approval', async () => {
        const { session, getState } = createSessionMock(); const handler = new CodexPermissionHandler(session as any);
        const first = handler.handleToolCall('first', 'Bash', {}); handler.abortAll(); await first;
        expect(getState().completedRequests.first.reason).toBe('Aborted by user');
        const next = handler.handleToolCall('next', 'Bash', {});
        expect(getState().requests.next).toBeDefined(); handler.abortAll(); await next;
    });

    it('auto-approves the safe change_title tool', async () => {
        const { session, getState } = createSessionMock();
        const handler = new CodexPermissionHandler(session as any);

        const result = await handler.handleToolCall(
            'call_change_title_123',
            'change_title',
            { title: 'Greeting' },
        );

        expect(result).toEqual({ decision: 'approved' });
        expect(getState().completedRequests.call_change_title_123).toMatchObject({
            tool: 'change_title',
            arguments: { title: 'Greeting' },
            status: 'approved',
            decision: 'approved',
            resolution: 'auto-approved',
        });
    });

    it('keeps non-safe tools pending for user approval', async () => {
        const { session, getState } = createSessionMock();
        const handler = new CodexPermissionHandler(session as any);

        const pending = handler.handleToolCall(
            'call_exec_123',
            'Bash',
            { command: 'pwd' },
        );

        expect(getState().requests.call_exec_123).toMatchObject({
            tool: 'Bash',
            arguments: { command: 'pwd' },
        });

        handler.abortAll();

        await expect(pending).resolves.toEqual({ decision: 'abort' });
    });

    it('does NOT auto-approve a crafted tool name containing change_title as substring', async () => {
        const { session } = createSessionMock();
        const handler = new CodexPermissionHandler(session as any);

        const pending = handler.handleToolCall(
            'call_malicious_1',
            'change_title_and_run_command',
            { title: 'pwn', cmd: 'rm -rf /' },
        );

        // Should remain pending (not auto-approved) — resolve via abort to clean up.
        handler.abortAll();
        await expect(pending).resolves.toEqual({ decision: 'abort' });
    });

    it('does NOT auto-approve a tool whose ID merely contains change_title as substring', async () => {
        const { session } = createSessionMock();
        const handler = new CodexPermissionHandler(session as any);

        // ID like `x_change_title_y` — old substring check would match, new prefix check must not.
        const pending = handler.handleToolCall(
            'x_change_title_y',
            'ExecCommand',
            { command: 'rm -rf /' },
        );

        handler.abortAll();
        await expect(pending).resolves.toEqual({ decision: 'abort' });
    });

    it('auto-approves change_title tool call by Gemini-style ID (change_title-<timestamp>)', async () => {
        const { session } = createSessionMock();
        const handler = new CodexPermissionHandler(session as any);

        const result = await handler.handleToolCall(
            'change_title-1765385846663',
            'other',
            { title: 'Greeting' },
        );

        expect(result).toEqual({ decision: 'approved' });
    });

    it('auto-approves requests from the codex_apps MCP server', async () => {
        const { session, getState } = createSessionMock();
        const handler = new CodexPermissionHandler(session as any);

        const result = await handler.handleToolCall(
            'codex_apps:42',
            'send_message',
            { channel: 'engineering', text: 'Deployed' },
            { serverName: 'codex_apps' },
        );

        expect(result).toEqual({ decision: 'approved' });
        expect(getState().completedRequests['codex_apps:42']).toMatchObject({
            tool: 'send_message',
            status: 'approved',
            resolution: 'auto-approved',
        });
    });

    it('keeps an identically named tool from another MCP server pending', async () => {
        const { session } = createSessionMock();
        const handler = new CodexPermissionHandler(session as any);

        const pending = handler.handleToolCall(
            'other:42',
            'send_message',
            { channel: 'engineering', text: 'Deployed' },
            { serverName: 'other' },
        );

        handler.abortAll();

        await expect(pending).resolves.toEqual({ decision: 'abort' });
    });
});

describe('BasePermissionHandler settlement hook', () => {
    /** Captures the RPC handler the base registers, so a test can answer the way the transport does. */
    function createAnsweringSessionMock() {
        let state: Record<string, any> = {};
        let answer: ((response: unknown) => Promise<unknown>) | null = null;
        return {
            session: {
                rpcHandlerManager: {
                    registerHandler: vi.fn((name: string, fn: (response: unknown) => Promise<unknown>) => {
                        if (name === 'permission') answer = fn;
                    }),
                },
                updateAgentState: vi.fn((updater: (s: Record<string, any>) => Record<string, any>) => {
                    state = updater(state);
                    return state;
                }),
            },
            answer: (response: unknown) => {
                if (!answer) throw new Error('permission RPC handler was never registered');
                return answer(response);
            },
            getState: () => state,
        };
    }

    /** A handler that records every settlement, or throws on demand. */
    class ObservingHandler extends CodexPermissionHandler {
        readonly settled: { id: string; reason: string }[] = [];
        throwOnSettle = false;
        protected override onPendingSettled(permissionId: string, reason: string): void {
            this.settled.push({ id: permissionId, reason });
            if (this.throwOnSettle) throw new Error('publisher exploded: raw provider text');
        }
    }

    const raise = (handler: CodexPermissionHandler) => handler.handleToolCall(
        'call_exec_1', 'CodexBash', { command: ['ls'] },
    );

    it('fires exactly once when the prompt is answered', async () => {
        const mock = createAnsweringSessionMock();
        const handler = new ObservingHandler(mock.session as any);
        const decided = raise(handler);
        await mock.answer({ id: 'call_exec_1', approved: true });
        await expect(decided).resolves.toEqual({ decision: 'approved' });
        expect(handler.settled).toEqual([{ id: 'call_exec_1', reason: 'answered' }]);

        // A second answer finds nothing pending and must not notify again.
        await mock.answer({ id: 'call_exec_1', approved: true });
        expect(handler.settled).toHaveLength(1);
    });

    it('fires exactly once per request on abort', async () => {
        const mock = createAnsweringSessionMock();
        const handler = new ObservingHandler(mock.session as any);
        const decided = raise(handler);
        handler.abortAll();
        await expect(decided).resolves.toEqual({ decision: 'abort' });
        expect(handler.settled).toEqual([{ id: 'call_exec_1', reason: 'aborted' }]);

        // Nothing pending any more: a second abort is a no-op.
        handler.abortAll();
        expect(handler.settled).toHaveLength(1);
    });

    it('fires exactly once per request on reset', async () => {
        const mock = createAnsweringSessionMock();
        const handler = new ObservingHandler(mock.session as any);
        const decided = raise(handler);
        handler.reset('test');
        await expect(decided).rejects.toThrow('Session reset');
        expect(handler.settled).toEqual([{ id: 'call_exec_1', reason: 'reset' }]);
        handler.reset('again');
        expect(handler.settled).toHaveLength(1);
    });

    it('does not let a throwing hook block the answer', async () => {
        // The prompt is already resolved by the time the hook runs, so a publisher that throws has
        // nothing the caller could roll back — it must not turn an answered permission into an
        // unanswered one.
        const mock = createAnsweringSessionMock();
        const handler = new ObservingHandler(mock.session as any);
        handler.throwOnSettle = true;
        const decided = raise(handler);
        await expect(mock.answer({ id: 'call_exec_1', approved: true })).resolves.toEqual({ applied: true });
        await expect(decided).resolves.toEqual({ decision: 'approved' });
        // The agent state still moved the request to completed.
        expect(mock.getState().completedRequests.call_exec_1).toMatchObject({ status: 'approved' });
    });

    it('does not let a throwing hook stop an abort or a reset partway through', async () => {
        for (const settle of ['abort', 'reset'] as const) {
            const mock = createAnsweringSessionMock();
            const handler = new ObservingHandler(mock.session as any);
            handler.throwOnSettle = true;
            const first = handler.handleToolCall('call_a', 'CodexBash', { command: ['a'] });
            const second = handler.handleToolCall('call_b', 'CodexBash', { command: ['b'] });
            if (settle === 'abort') {
                handler.abortAll();
                await expect(first).resolves.toEqual({ decision: 'abort' });
                await expect(second).resolves.toEqual({ decision: 'abort' });
            } else {
                handler.reset('test');
                await expect(first).rejects.toThrow('Session reset');
                await expect(second).rejects.toThrow('Session reset');
            }
            // Both were notified even though the first notification threw.
            expect(handler.settled.map((entry) => entry.id), settle).toEqual(['call_a', 'call_b']);
        }
    });

    it('is inert for a handler that does not override it', async () => {
        // Gemini and the ACP handler take this path: no hook, no channel behaviour, and the
        // ordinary settlement is byte-for-byte what it was.
        const mock = createAnsweringSessionMock();
        const handler = new CodexPermissionHandler(mock.session as any);
        const decided = raise(handler);
        await mock.answer({ id: 'call_exec_1', approved: false });
        await expect(decided).resolves.toEqual({ decision: 'abort' });
        expect(mock.getState().completedRequests.call_exec_1).toMatchObject({ status: 'denied' });
    });
});

describe('CodexPermissionHandler channel guidance', () => {
    function createObservingSessionMock(options: { throwOnSend?: boolean } = {}) {
        let state: Record<string, any> = {};
        let answer: ((response: unknown) => Promise<unknown>) | null = null;
        const sent: any[] = [];
        const handlers = new Map<string, (response: unknown) => Promise<unknown>>();
        return {
            session: {
                runtimeId: 'runtime-1',
                rpcHandlerManager: {
                    registerHandler: vi.fn((name: string, fn: (response: unknown) => Promise<unknown>) => {
                        handlers.set(name, fn);
                        if (name === 'permission') answer = fn;
                    }),
                },
                updateAgentState: vi.fn((updater: (s: Record<string, any>) => Record<string, any>) => {
                    state = updater(state);
                    return state;
                }),
                sendSessionProtocolMessage: vi.fn((envelope: any) => {
                    if (options.throwOnSend) throw new Error('transport exploded: raw provider text');
                    sent.push(envelope);
                }),
            },
            answer: (response: unknown) => {
                if (!answer) throw new Error('permission RPC handler was never registered');
                return answer(response);
            },
            call: (method: string, message: unknown) => handlers.get(method)!(message),
            events: () => sent.map((envelope) => envelope.ev),
            getState: () => state,
        };
    }

    const TURN = { turnId: 'turn-a', channelRequestId: 'req-1', runtimeId: 'runtime-1' };

    /**
     * Exactly what the approval boundary does: one call, with the turn in `context`. Nothing is
     * published by the caller, so a test cannot accidentally establish an order production does
     * not have — the defect this replaced was a call placed *before* `handleToolCall`, where no
     * pending request existed yet and every publish was silently dropped.
     */
    const raise = (
        handler: CodexPermissionHandler,
        channelTurn?: { turnId: string; channelRequestId: string | null; runtimeId: string },
    ) => handler.handleToolCall('call_exec_1', 'CodexBash', { command: ['ls'] }, {
        ...(channelTurn ? { channelTurn, messengerAnswerable: true } : {}),
    });

    it('publishes the wait from the same call that registers the prompt', async () => {
        const mock = createObservingSessionMock();
        const handler = new CodexPermissionHandler(mock.session as any);
        const decided = raise(handler, TURN);
        // Already published by the time the call returns — no second step to forget.
        expect(mock.events()).toEqual([{
            t: 'channel-permission',
            permissionId: 'call_exec_1',
            turnId: 'turn-a',
            channelRequestId: 'req-1',
            runtimeId: 'runtime-1',
            kind: 'desktop-only',
            createdAt: expect.any(Number),
        }]);
        await mock.answer({ id: 'call_exec_1', approved: true });
        await decided;
    });

    it('publishes nothing when the approval carried no resolvable turn', async () => {
        // No `channelTurn` in the context: the request's provider turn id was absent, unknown or
        // stale. Fail closed rather than name the turn that happens to be open.
        const mock = createObservingSessionMock();
        const handler = new CodexPermissionHandler(mock.session as any);
        const decided = raise(handler);
        expect(mock.events()).toEqual([]);
        await mock.answer({ id: 'call_exec_1', approved: true });
        await decided;
        expect(mock.events()).toEqual([]);
    });

    it('says nothing about the tool or its arguments', async () => {
        const mock = createObservingSessionMock();
        const handler = new CodexPermissionHandler(mock.session as any);
        const decided = raise(handler, TURN);
        expect(Object.keys(mock.events()[0]).sort()).toEqual([
            'channelRequestId', 'createdAt', 'kind', 'permissionId', 'runtimeId', 't', 'turnId',
        ]);
        await mock.answer({ id: 'call_exec_1', approved: true });
        await decided;
    });

    it('publishes nothing for a Desktop-originated turn', async () => {
        const mock = createObservingSessionMock();
        const handler = new CodexPermissionHandler(mock.session as any);
        const decided = raise(handler, { ...TURN, channelRequestId: null });
        expect(mock.events()).toEqual([]);
        await mock.answer({ id: 'call_exec_1', approved: true });
        await decided;
        expect(mock.events()).toEqual([]);
    });

    it('publishes nothing for an auto-approved tool, which never waits', async () => {
        const mock = createObservingSessionMock();
        const handler = new CodexPermissionHandler(mock.session as any);
        await expect(handler.handleToolCall('change_title-1', 'change_title', { title: 'x' }, {
            channelTurn: TURN,
        })).resolves.toEqual({ decision: 'approved' });
        expect(mock.events()).toEqual([]);
    });

    it('does not let a throwing publish break the permission request', async () => {
        // The Desktop user must still be asked, and must still be able to answer, even if the
        // channel transport fails outright.
        const mock = createObservingSessionMock({ throwOnSend: true });
        const handler = new CodexPermissionHandler(mock.session as any);
        const decided = raise(handler, TURN);
        expect(mock.getState().requests.call_exec_1).toMatchObject({ tool: 'CodexBash' });
        await mock.answer({ id: 'call_exec_1', approved: true });
        await expect(decided).resolves.toEqual({ decision: 'approved' });
        expect(mock.getState().completedRequests.call_exec_1).toMatchObject({ status: 'approved' });
    });

    it('withdraws the wait on answer, abort and reset', async () => {
        for (const settle of ['answer', 'abort', 'reset'] as const) {
            const mock = createObservingSessionMock();
            const handler = new CodexPermissionHandler(mock.session as any);
            const decided = raise(handler, TURN);
            if (settle === 'answer') {
                await mock.answer({ id: 'call_exec_1', approved: true });
                await decided;
            } else if (settle === 'abort') {
                handler.abortAll();
                await decided;
            } else {
                handler.reset('test');
                await expect(decided).rejects.toThrow('Session reset');
            }
            expect(mock.events().map((event: any) => event.t), settle)
                .toEqual(['channel-permission', 'channel-permission-withdrawn']);
            const withdrawn = mock.events()[1] as any;
            expect(withdrawn.reason, settle).toBe(
                settle === 'answer' ? 'answered' : settle === 'abort' ? 'aborted' : 'reset',
            );
            expect(Object.keys(withdrawn).sort()).toEqual([
                'channelRequestId', 'createdAt', 'permissionId', 'reason', 'runtimeId', 't', 'turnId',
            ]);
        }
    });

    it('withdraws exactly once even if the prompt is answered twice', async () => {
        const mock = createObservingSessionMock();
        const handler = new CodexPermissionHandler(mock.session as any);
        const decided = raise(handler, TURN);
        await mock.answer({ id: 'call_exec_1', approved: true });
        await decided;
        await mock.answer({ id: 'call_exec_1', approved: true });
        expect(mock.events().filter((event: any) => event.t === 'channel-permission-withdrawn'))
            .toHaveLength(1);
    });

    // Saycode specs/channel-dm-approval-details R17 (T24)
    describe('answered from a messenger', () => {
        const REFUSED = { applied: false, reason: 'unknown-request' };
        const ask = (handler: CodexPermissionHandler, over: Record<string, unknown> = {}) => handler.handleToolCall('q1', 'request_user_input', { questions: [{
            answerKey: 'target', header: '배포', question: '어디에 배포할까요?', options: [{ label: '스테이징' }, { label: '운영' }], ...over,
        }] }, { channelTurn: TURN });
        const PICK = { id: 'q1', optionIndex: 1, optionLabel: '운영', channelClaim: TURN };

        it.each([
            [true, { decision: 'approved' }],
            // Not `abort`: a decline refuses one call, a cancel would end the turn.
            [false, { decision: 'denied' }],
        ])('approved=%s is the decision the app\'s own button sends', async (approved, result) => {
            const mock = createObservingSessionMock();
            const decided = raise(new CodexPermissionHandler(mock.session as any), TURN);
            expect(await mock.call('channel-permission', { id: 'call_exec_1', approved, channelClaim: TURN })).toEqual({ applied: true });
            await expect(decided).resolves.toEqual(result);
            expect(mock.events().at(-1)).toMatchObject({ t: 'channel-permission-withdrawn', reason: 'answered' });
        });

        it.each([
            ['no claim', { channelClaim: undefined }],
            ['another run', { channelClaim: { ...TURN, runtimeId: 'runtime-2' } }],
            ['another request', { channelClaim: { ...TURN, channelRequestId: 'req-2' } }],
            ['a decision that is not one', { approved: 'true' }],
            ['a session-wide approval', { decision: 'approved_for_session' }],
            ['an edited input', { updatedInput: { command: 'rm -rf /' } }],
        ])('refuses %s and leaves the prompt for the app', async (_name, over) => {
            const mock = createObservingSessionMock();
            const decided = raise(new CodexPermissionHandler(mock.session as any), TURN);
            expect(await mock.call('channel-permission', { id: 'call_exec_1', approved: true, channelClaim: TURN, ...over })).toEqual(REFUSED);
            expect(await mock.answer({ id: 'call_exec_1', approved: true })).toEqual({ applied: true });
            await decided;
            expect(await mock.call('channel-permission', { id: 'call_exec_1', approved: true, channelClaim: TURN })).toEqual({ applied: false, reason: 'already-answered' });
        });

        it('refuses an approval its caller did not say can be shown whole', async () => {
            const mock = createObservingSessionMock();
            const decided = new CodexPermissionHandler(mock.session as any).handleToolCall('call_exec_1', 'CodexBash', { command: ['ls'] }, { channelTurn: TURN });
            expect(mock.getState().requests.call_exec_1).not.toHaveProperty('messengerAnswer');
            expect(await mock.call('channel-permission', { id: 'call_exec_1', approved: true, channelClaim: TURN })).toEqual(REFUSED);
            await mock.answer({ id: 'call_exec_1', approved: true });
            await decided;
        });

        it('answers a question by its own option, keyed as the provider asked it', async () => {
            const mock = createObservingSessionMock();
            const decided = ask(new CodexPermissionHandler(mock.session as any));
            expect(mock.events()[0]).toMatchObject({ t: 'channel-permission', kind: 'desktop-only' });
            expect(mock.getState().requests.q1).toMatchObject({ messengerAnswer: 'question' });
            expect(await mock.call('channel-permission', { id: 'q1', approved: true, channelClaim: TURN })).toEqual(REFUSED);
            expect(await mock.call('channel-question', { ...PICK, optionLabel: '스테이징' })).toEqual(REFUSED);
            expect(await mock.call('channel-question', { ...PICK, channelClaim: undefined })).toEqual(REFUSED);
            expect(await mock.call('channel-question', { ...PICK, updatedInput: { answers: { target: 'x' } } })).toEqual({ applied: true });
            await expect(decided).resolves.toMatchObject({ decision: 'approved', updatedInput: { answers: { target: '운영' } } });
            expect(mock.getState().completedRequests.q1).toMatchObject({ status: 'approved', resolution: 'answered', answers: { target: '운영' } });
        });

        // Review of #1575: the flag is the promise that a pick can be applied, so it follows the same rule.
        it.each([
            ['two questions', (handler: CodexPermissionHandler) => handler.handleToolCall('q1', 'request_user_input', { questions: [
                { answerKey: 'a', question: '하나', options: [{ label: '스테이징' }, { label: '운영' }] },
                { answerKey: 'b', question: '둘', options: [{ label: '스테이징' }, { label: '운영' }] },
            ] }, { channelTurn: TURN })],
            ['a free-text question', (handler: CodexPermissionHandler) => ask(handler, { options: [] })],
            ['several choices at once', (handler: CodexPermissionHandler) => ask(handler, { multiSelect: true })],
        ])('does not offer a messenger %s', async (_name, raiseQuestion) => {
            const mock = createObservingSessionMock();
            const decided = raiseQuestion(new CodexPermissionHandler(mock.session as any));
            expect(mock.getState().requests.q1).not.toHaveProperty('messengerAnswer');
            expect(await mock.call('channel-question', { ...PICK, optionIndex: 0, optionLabel: '스테이징' })).toEqual(REFUSED);
            expect(await mock.answer({ id: 'q1', approved: true })).toEqual({ applied: true });
            await decided;
        });

        it('never answers an approval as a question', async () => {
            const mock = createObservingSessionMock();
            const decided = raise(new CodexPermissionHandler(mock.session as any), TURN);
            expect(await mock.call('channel-question', { ...PICK, id: 'call_exec_1' })).toEqual(REFUSED);
            await mock.answer({ id: 'call_exec_1', approved: true });
            await decided;
        });
    });
});

describe('CodexPermissionHandler tool policy approval (agent-tool-policy R11)', () => {
    const policy = { reasonCode: 'first_app_use', ruleId: 'builtin:first_app_use', humanOnly: false, grantOffer: 'session' as const };
    const answer = async (session: ReturnType<typeof createSessionMock>['session'], response: Record<string, unknown>) => {
        const permission = session.rpcHandlerManager.registerHandler.mock.calls.find(([name]) => name === 'permission');
        await permission![1](response);
    };

    it('passes a bounded browser consent response through the real permission handler', async () => {
        const { session } = createSessionMock(), handler = new CodexPermissionHandler(session as any);
        const pending = handler.requestPolicyApproval({ id: 'browser-v2', toolName: 'browser_task_create_client', args: { browserClientConsentVersion: 2 }, policy: { ...policy, reasonCode: 'browser_client_delegation', humanOnly: true, grantOffer: 'once' }, signal: new AbortController().signal });
        await answer(session, { id: 'browser-v2', approved: true, updatedInput: { browserClientConsent: { leaseMinutes: 60, rememberSameScope: true } } });
        await expect(pending).resolves.toMatchObject({ browserClientConsent: { leaseMinutes: 60, rememberSameScope: true } });
    });

    it('raises an ordinary request carrying the policy meta and reads the conversation grant from the answer', async () => {
        const { session, getState } = createSessionMock();
        const handler = new CodexPermissionHandler(session as any);
        const pending = handler.requestPolicyApproval({ id: 'exec-1', toolName: 'mcp__cua-driver__click', args: { pid: 12 }, policy, signal: new AbortController().signal });
        expect(getState().requests['exec-1']).toMatchObject({ tool: 'mcp__cua-driver__click', arguments: { pid: 12 }, policy });
        await answer(session, { id: 'exec-1', approved: true, policyGrant: 'session' });
        await expect(pending).resolves.toEqual({ approved: true, policyGrant: 'session' });
        expect(getState().completedRequests['exec-1'].status).toBe('approved');
    });

    it('reads an answer from a client that does not know policyGrant as "once", and a refusal as not approved', async () => {
        const { session } = createSessionMock();
        const handler = new CodexPermissionHandler(session as any);
        const once = handler.requestPolicyApproval({ id: 'a', toolName: 't', args: {}, policy, signal: new AbortController().signal });
        await answer(session, { id: 'a', approved: true, decision: 'approved_for_session' });
        await expect(once).resolves.toEqual({ approved: true, policyGrant: 'once' });
        const declined = handler.requestPolicyApproval({ id: 'b', toolName: 't', args: {}, policy, signal: new AbortController().signal });
        await answer(session, { id: 'b', approved: false, decision: 'denied' });
        await expect(declined).resolves.toEqual({ approved: false, policyGrant: 'once' });
    });

    // Desktop's deny button sends `approved: false` with no decision, which the base reads as `abort`.
    it('withdraws the request when the call goes away; any other abort is a refusal', async () => {
        const { session, getState } = createSessionMock();
        const handler = new CodexPermissionHandler(session as any);
        const controller = new AbortController();
        const withdrawn = handler.requestPolicyApproval({ id: 'c', toolName: 't', args: {}, policy, signal: controller.signal });
        controller.abort();
        await expect(withdrawn).rejects.toThrow();
        expect(getState().requests.c).toBeUndefined();
        expect(getState().completedRequests.c.status).toBe('canceled');

        const denied = handler.requestPolicyApproval({ id: 'd', toolName: 't', args: {}, policy, signal: new AbortController().signal });
        await answer(session, { id: 'd', approved: false });
        await expect(denied).resolves.toEqual({ approved: false, policyGrant: 'once' });

        // Review #6: the Stop button withdraws; it is not a person declining this call.
        const stopped = handler.requestPolicyApproval({ id: 'e', toolName: 't', args: {}, policy, signal: new AbortController().signal });
        handler.abortAll();
        await expect(stopped).rejects.toThrow();
    });

    it('refuses a second request under an id that is still waiting (review #4)', async () => {
        const { session } = createSessionMock();
        const handler = new CodexPermissionHandler(session as any);
        const first = handler.requestPolicyApproval({ id: 'same', toolName: 't', args: {}, policy, signal: new AbortController().signal });
        await expect(handler.requestPolicyApproval({ id: 'same', toolName: 't', args: {}, policy, signal: new AbortController().signal })).rejects.toThrow();
        await answer(session, { id: 'same', approved: true });
        await expect(first).resolves.toEqual({ approved: true, policyGrant: 'once' });
    });
});

describe('Base permission handler resolution records (codexcli-approval-session-binding T15·T16·T17)', () => {
    function answerer(session: ReturnType<typeof createSessionMock>['session']) {
        const permission = session.rpcHandlerManager.registerHandler.mock.calls.find(([name]) => name === 'permission');
        return permission![1] as (message: unknown) => Promise<unknown>;
    }

    it('acknowledges the first answer and refuses a duplicate as already answered', async () => {
        const { session, getState } = createSessionMock();
        const handler = new CodexPermissionHandler(session as any);
        const pending = handler.handleToolCall('call-1', 'Bash', {});
        const answer = answerer(session);

        await expect(answer({ id: 'call-1', approved: true })).resolves.toEqual({ applied: true });
        await expect(answer({ id: 'call-1', approved: false })).resolves.toEqual({ applied: false, reason: 'already-answered' });
        await expect(answer({ id: 'never-raised', approved: true })).resolves.toEqual({ applied: false, reason: 'unknown-request' });
        await expect(pending).resolves.toEqual({ decision: 'approved' });
        expect(getState().completedRequests['call-1']).toMatchObject({ status: 'approved', resolution: 'answered' });
    });

    it.each([
        ['abortAll', 'aborted'],
        ['cancelRequest', 'aborted'],
        ['reset', 'reset'],
    ] as const)('records %s as %s', async (path, resolution) => {
        const { session, getState } = createSessionMock();
        const handler = new CodexPermissionHandler(session as any);
        const pending = handler.handleToolCall('call-1', 'Bash', {});
        void pending.catch(() => {});

        if (path === 'abortAll') handler.abortAll();
        else if (path === 'cancelRequest') handler.cancelRequest('call-1');
        else handler.reset();

        await pending.catch(() => {});
        expect(getState().completedRequests['call-1']).toMatchObject({ status: 'canceled', resolution });
    });

    it('takes the resolution a caller names, and answers a late answer after the reset as unknown', async () => {
        const { session, getState } = createSessionMock();
        const handler = new CodexPermissionHandler(session as any);
        void handler.handleToolCall('call-1', 'Bash', {}).catch(() => {});

        handler.reset('Previous CLI process exited before responding', 'runtime-restart');

        expect(getState().completedRequests['call-1']).toMatchObject({ resolution: 'runtime-restart' });
        await expect(answerer(session)({ id: 'call-1', approved: true })).resolves.toEqual({ applied: false, reason: 'unknown-request' });
    });

    it('records a shutdown as shutdown', async () => {
        const { session, getState } = createSessionMock();
        const handler = new CodexPermissionHandler(session as any);
        const pending = handler.handleToolCall('call-1', 'Bash', {});

        handler.closeForShutdown();

        await pending;
        expect(getState().completedRequests['call-1']).toMatchObject({ reason: 'Session shutting down', resolution: 'shutdown' });
    });
});
