/**
 * The approval boundary driven the way the provider drives it: a real app-server request line into
 * a real `CodexAppServerClient`, through the boundary the real run installs, into a real
 * `CodexPermissionHandler` (specs/desktop-messenger-channels — R8/R9).
 *
 * Nothing here calls the channel publisher, resolves a turn, or reproduces the run's callback. The
 * defect this file exists for was invisible to every test that did: guidance published from the
 * call site *before* the pending request existed was dropped in production, while handler-level
 * tests that published after it passed.
 */

import { describe, expect, it, vi } from 'vitest';

import { CodexAppServerClient } from '../codexAppServerClient';
import { CodexPermissionHandler } from '../utils/permissionHandler';
import { installCodexApprovalBoundary } from '../utils/codexApprovalBoundary';

vi.mock('@/ui/logger', () => ({
    logger: { debug: vi.fn(), info: vi.fn(), warn: vi.fn(), error: vi.fn(), debugLargeJson: vi.fn() },
}));

const RUN_THREAD = 'thread-run';
const PROVIDER_TURN = 'prov-turn-1';
const PROTOCOL_TURN = 'turn-a';
const REQUEST_ID = 'req-1';

function createBoundary(options: {
    threadId?: string | null;
    /** The mapper state as of the request — open protocol turn and native→protocol map. */
    currentTurnId?: string | null;
    providerTurnToProtocol?: Map<string, string>;
    throwOnSend?: boolean;
    autoApprove?: boolean;
    declinesForCeiling?: (tool: { edit: boolean; toolName: string }) => boolean;
} = {}) {
    const published: any[] = [];
    const written: string[] = [];
    let state: Record<string, any> = {};
    let answer: ((response: unknown) => Promise<unknown>) | null = null;
    let answerChannel: ((response: unknown) => Promise<unknown>) | null = null;

    const session = {
        runtimeId: 'runtime-1',
        rpcHandlerManager: {
            registerHandler: vi.fn((name: string, fn: (response: unknown) => Promise<unknown>) => {
                if (name === 'permission') answer = fn;
                if (name === 'channel-permission') answerChannel = fn;
            }),
        },
        updateAgentState: vi.fn((updater: (s: Record<string, any>) => Record<string, any>) => {
            state = updater(state);
            return state;
        }),
        sendSessionProtocolMessage: vi.fn((envelope: any) => {
            if (options.throwOnSend) throw new Error('transport exploded: raw provider detail');
            published.push(envelope);
        }),
    };

    const client = new CodexAppServerClient();
    // The thread this run adopted, and a stdin to answer on: the only two things a live process
    // would have supplied. `respond` itself stays real, so the decision is observed as the
    // provider observes it.
    (client as any)._threadId = options.threadId === undefined ? RUN_THREAD : options.threadId;
    (client as any).process = {
        stdin: { writable: true, write: (chunk: string) => { written.push(chunk); return true; } },
    };

    const permissionHandler = new CodexPermissionHandler(session as any);
    installCodexApprovalBoundary({
        client: client as any,
        permissionHandler,
        runtimeId: session.runtimeId,
        turnState: () => ({
            currentTurnId: options.currentTurnId === undefined ? PROTOCOL_TURN : options.currentTurnId,
            currentRequestId: REQUEST_ID,
            providerTurnToProtocol: options.providerTurnToProtocol
                ?? new Map([[PROVIDER_TURN, PROTOCOL_TURN]]),
        }),
        isAutoApproved: () => options.autoApprove === true,
        ...(options.declinesForCeiling ? { declinesForCeiling: options.declinesForCeiling } : {}),
    });

    /**
     * Exactly what the app server writes on its stdout for an exec approval. Decisions are read
     * back in the v2 wire spelling the provider actually receives (`accept`/`decline`).
     */
    const requestApproval = async (params: Record<string, unknown>, method = 'item/commandExecution/requestApproval') => {
        (client as any).handleLine(JSON.stringify({
            jsonrpc: '2.0',
            id: 7,
            method,
            params: { itemId: 'call_exec_1', command: 'ls', ...params },
        }));
        // handleLine dispatches the request without awaiting it, as the readline callback does.
        await Promise.resolve();
        await Promise.resolve();
    };

    return {
        requestApproval,
        events: () => published.map((envelope) => envelope.ev),
        decisions: () => written.map((line) => JSON.parse(line).result?.decision),
        pending: () => state.requests ?? {},
        completed: () => state.completedRequests ?? {},
        answerFromMessenger: async (approved: boolean, id = 'call_exec_1') => {
            const ack = await answerChannel!({ id, approved,
                channelClaim: { turnId: PROTOCOL_TURN, channelRequestId: REQUEST_ID, runtimeId: 'runtime-1' } });
            for (let hop = 0; hop < 4; hop += 1) await Promise.resolve();
            return ack;
        },
        answer: async (approved: boolean) => {
            if (!answer) throw new Error('permission RPC handler was never registered');
            await answer({ id: 'call_exec_1', approved });
            // The boundary resumes and responds on later microtasks, as it does in the real run.
            for (let hop = 0; hop < 4; hop += 1) await Promise.resolve();
        },
    };
}

/** A request that names its own turn and this run's thread — the supported case. */
const OWNED = { turn: { id: PROVIDER_TURN }, thread: { id: RUN_THREAD } };

describe('Codex approval boundary', () => {
    it('publishes the wait for a real approval request, before it is answered', async () => {
        const boundary = createBoundary();
        await boundary.requestApproval(OWNED);
        // Published from the request itself, with the prompt already pending.
        expect(boundary.events()).toEqual([{
            t: 'channel-permission',
            permissionId: 'call_exec_1',
            turnId: PROTOCOL_TURN,
            channelRequestId: REQUEST_ID,
            runtimeId: 'runtime-1',
            kind: 'desktop-only',
            createdAt: expect.any(Number),
        }]);
        expect(boundary.pending().call_exec_1).toMatchObject({ tool: 'CodexBash', messengerAnswer: 'approval' });
        await boundary.answer(true);
        expect(boundary.decisions()).toEqual(['accept']);
        expect(boundary.events().map((event: any) => event.t))
            .toEqual(['channel-permission', 'channel-permission-withdrawn']);
    });

    it.each([[true, 'accept'], [false, 'decline']])('sends a messenger answer to the provider as the app would (approved=%s)', async (approved, wire) => {
        const boundary = createBoundary();
        await boundary.requestApproval(OWNED);
        expect(await boundary.answerFromMessenger(approved)).toEqual({ applied: true });
        // `decline`, never `cancel`: the turn goes on without this one command.
        expect(boundary.decisions()).toEqual([wire]);
    });

    // A messenger shows the command and nothing else, so consent there covers a command and nothing else.
    const MCP = { serverName: 'files', mode: 'form', message: 'Allow the files MCP server to run tool "delete"?',
        _meta: { codex_approval_kind: 'mcp_tool_call', tool_params: { path: 'a' } }, requestedSchema: { type: 'object', properties: {} } };
    it.each<[string, string, Record<string, unknown>, boolean]>([
        ['a command', 'item/commandExecution/requestApproval', { kind: 'command' }, true],
        ['text for a running program', 'item/commandExecution/requestApproval', { kind: 'writeStdin' }, false],
        ['network access', 'item/commandExecution/requestApproval', { networkApprovalContext: { host: 'example.com', protocol: 'https' } }, false],
        ['more permissions', 'item/commandExecution/requestApproval', { additionalPermissions: { fileSystem: { write: ['/'] } } }, false],
        ['a command it does not name', 'item/commandExecution/requestApproval', { command: null }, false],
        ['a file change', 'item/fileChange/requestApproval', { fileChanges: { 'a.ts': {} } }, true],
        ['a file change it does not name', 'item/fileChange/requestApproval', {}, false],
        ['writes under a folder from now on', 'item/fileChange/requestApproval', { fileChanges: { 'a.ts': {} }, grantRoot: '/' }, false],
        ['one MCP tool call', 'mcpServer/elicitation/request', MCP, true],
        ['an MCP form to fill in', 'mcpServer/elicitation/request', { ...MCP, requestedSchema: { type: 'object', properties: { token: { type: 'string' } } } }, false],
        ['an MCP page to open', 'mcpServer/elicitation/request', { ...MCP, mode: 'url' }, false],
        ['another MCP approval', 'mcpServer/elicitation/request', { ...MCP, _meta: { codex_approval_kind: 'codex_sensitive_action' } }, false],
        ['an MCP tool it does not name', 'mcpServer/elicitation/request', { ...MCP, message: 'Continue?' }, false],
    ])('%s: a messenger may answer it only when it can be shown whole', async (_name, method, params, answerable) => {
        const boundary = createBoundary();
        await boundary.requestApproval({ ...OWNED, ...params }, method);
        const [event] = boundary.events();
        // Never `generic`: an app that knows only that would offer the button in a channel too.
        expect(event).toMatchObject({ t: 'channel-permission', kind: 'desktop-only' });
        expect(boundary.pending()[event.permissionId].messengerAnswer).toBe(answerable ? 'approval' : undefined);
        expect(await boundary.answerFromMessenger(true, event.permissionId)).toMatchObject({ applied: answerable });
        expect(Object.keys(boundary.pending())).toHaveLength(answerable ? 0 : 1);
    });

    it('keeps two approvals of one command apart', async () => {
        const boundary = createBoundary();
        await boundary.requestApproval({ ...OWNED, approvalId: 'callback-1', command: 'git fetch' });
        await boundary.requestApproval({ ...OWNED, approvalId: 'callback-2', command: 'rm -rf build' });
        expect(Object.values(boundary.pending()).map((request: any) => request.arguments.command)).toEqual([['git fetch'], ['rm -rf build']]);
        expect(boundary.events().map((event) => event.permissionId)).toEqual(['callback-1', 'callback-2']);
    });

    it('publishes nothing for another thread carrying the same turn id', async () => {
        // Provider turn ids are unique within a thread, not across them. Attributing this would
        // announce another conversation's wait on this session's messenger thread.
        const boundary = createBoundary();
        await boundary.requestApproval({ turn: { id: PROVIDER_TURN }, thread: { id: 'thread-other' } });
        expect(boundary.events()).toEqual([]);
        await boundary.answer(true);
        expect(boundary.decisions()).toEqual(['accept']);
        expect(boundary.events()).toEqual([]);
    });

    it('publishes nothing when the request names no thread', async () => {
        const boundary = createBoundary();
        await boundary.requestApproval({ turn: { id: PROVIDER_TURN } });
        expect(boundary.events()).toEqual([]);
        await boundary.answer(true);
        expect(boundary.decisions()).toEqual(['accept']);
    });

    it('publishes nothing when the request names no turn', async () => {
        const boundary = createBoundary();
        await boundary.requestApproval({ thread: { id: RUN_THREAD } });
        expect(boundary.events()).toEqual([]);
        await boundary.answer(true);
        expect(boundary.decisions()).toEqual(['accept']);
    });

    it('publishes nothing when this run has adopted no thread of its own', async () => {
        const boundary = createBoundary({ threadId: null });
        await boundary.requestApproval(OWNED);
        expect(boundary.events()).toEqual([]);
    });

    it('does not fall back to the open turn for an unknown provider turn', async () => {
        // A turn is open, and it is not this request's. Silence, not the open one.
        const boundary = createBoundary({ providerTurnToProtocol: new Map() });
        await boundary.requestApproval({ turn: { id: 'prov-turn-unknown' }, thread: { id: RUN_THREAD } });
        expect(boundary.events()).toEqual([]);
    });

    it('publishes nothing once the protocol turn has closed', async () => {
        const boundary = createBoundary({ currentTurnId: 'turn-b' });
        await boundary.requestApproval(OWNED);
        expect(boundary.events()).toEqual([]);
    });

    it('asks and answers normally when the first publish throws', async () => {
        const boundary = createBoundary({ throwOnSend: true });
        await boundary.requestApproval(OWNED);
        expect(boundary.pending().call_exec_1).toMatchObject({ tool: 'CodexBash' });
        await boundary.answer(true);
        expect(boundary.decisions()).toEqual(['accept']);
        expect(boundary.completed().call_exec_1).toMatchObject({ status: 'approved' });
    });

    it('carries a denial through unchanged', async () => {
        // `cancel` is what this handler has always returned for a denied Codex approval
        // (`abort` on the wire v2 spelling). Recorded here so a change to the decision path shows
        // up as a change to the provider's answer, not only to guidance.
        const boundary = createBoundary();
        await boundary.requestApproval(OWNED);
        await boundary.answer(false);
        expect(boundary.decisions()).toEqual(['cancel']);
    });

    // codexcli-org-requirements R10.12: unattended, and only the organization ceiling made Codex ask.
    it('declines at once, without a card or a wait, a request only the ceiling raised in an unattended turn', async () => {
        const seen: Array<{ edit: boolean; toolName: string }> = [];
        const boundary = createBoundary({ declinesForCeiling: (tool) => { seen.push(tool); return true; } });
        await boundary.requestApproval(OWNED);
        expect(boundary.decisions()).toEqual(['decline']);
        expect(boundary.pending()).toEqual({});
        expect(boundary.events()).toEqual([]);
        expect(boundary.completed().call_exec_1).toMatchObject({ tool: 'CodexBash', status: 'denied', reason: 'requirement_ceiling' });
        expect(boundary.completed().call_exec_1).not.toHaveProperty('resolution');
        expect(seen).toEqual([{ edit: false, toolName: 'CodexBash' }]);
    });

    it('asks as before when the ceiling did not cause the request', async () => {
        const boundary = createBoundary({ declinesForCeiling: () => false });
        await boundary.requestApproval(OWNED);
        expect(boundary.pending().call_exec_1).toMatchObject({ tool: 'CodexBash' });
    });

    it('asks nobody, and says nothing, for a call this run auto-approves', async () => {
        const boundary = createBoundary({ autoApprove: true });
        await boundary.requestApproval(OWNED);
        expect(boundary.decisions()).toEqual(['accept']);
        expect(boundary.events()).toEqual([]);
        expect(boundary.pending()).toEqual({});
    });
});
