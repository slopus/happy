import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { mkdtemp, mkdir, writeFile, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { configuration } from '@/configuration';
import { retainCodexAccountHistory, rememberCodexAccountSession } from '@/codex/codexAccountHistory';

const { codexClientMethods } = vi.hoisted(() => ({
    codexClientMethods: {
        connect: vi.fn(),
        disconnect: vi.fn(),
        deleteThread: vi.fn(),
        forkThread: vi.fn(),
        readThread: vi.fn(),
        rollbackThread: vi.fn(),
        injectItems: vi.fn(),
    },
}));

vi.mock('@/codex/codexAppServerClient', () => ({
    CodexAppServerClient: vi.fn().mockImplementation(() => codexClientMethods),
}));

import { ApiMachineClient } from './apiMachine';

function machineClient() {
    return {
        id: 'machine-1',
        encryptionKey: new Uint8Array(32),
        encryptionVariant: 'legacy',
    } as any;
}

function handlersFrom(client: any): Map<string, (params: any) => Promise<any>> {
    return client.rpcHandlerManager.handlers;
}

describe('conversation-only machine RPC boundaries', () => {
    it('forwards only validated Codex startup settings including Ultra before the first native thread', async () => {
        const client = new ApiMachineClient('token', machineClient());
        const spawnConversationSession = vi.fn(async () => ({ type: 'success' as const, sessionId: 'new-segment' }));
        client.setRPCHandlers({ spawnSession: vi.fn(), spawnConversationSession, stopSession: vi.fn(), requestShutdown: vi.fn() });
        const request = { rootSessionId: 'root', sourceSessionId: 'source', requestId: '00000000-0000-4000-8000-000000000001', targetAgent: 'codex',
            codexModel: 'target-model', codexEffort: 'ultra', codexPermissionMode: 'read-only' };
        const handler = handlersFrom(client).get('machine-1:spawn-conversation-session')!;
        await expect(handler(request)).resolves.toMatchObject({ type: 'success' });
        expect(spawnConversationSession).toHaveBeenCalledExactlyOnceWith({ ...request, expectedCodexAccountProfileId: null });
        await expect(handler({ ...request, codexPermissionMode: 'untrusted-mode' })).rejects.toThrow('Invalid Codex conversation startup configuration');
        await expect(handler({ ...request, targetAgent: 'antigravity' })).rejects.toThrow('Invalid Codex conversation startup configuration');
        expect(spawnConversationSession).toHaveBeenCalledOnce();
    });
    it('does not accept client-selected native identities, cwd, fork flags, or launch environment', async () => {
        const client = new ApiMachineClient('token', machineClient());
        const spawnConversationSession = vi.fn(async () => ({ type: 'success' as const, sessionId: 'new-segment' }));
        client.setRPCHandlers({ spawnSession: vi.fn(), spawnConversationSession, stopSession: vi.fn(), requestShutdown: vi.fn() });
        const request = { rootSessionId: 'root', sourceSessionId: 'source', requestId: '00000000-0000-4000-8000-000000000001', targetAgent: 'claude' };
        expect(await handlersFrom(client).get('machine-1:spawn-conversation-session')?.({ ...request,
            directory: '/untrusted', nativeId: 'untrusted', resumeClaudeSessionId: 'untrusted', environmentVariables: { CLAUDE_CONFIG_DIR: '/untrusted' } })).toMatchObject({ type: 'success' });
        expect(spawnConversationSession).toHaveBeenCalledWith({ ...request, expectedCodexAccountProfileId: null });
    });
    it('rejects an unsupported provider before dispatching a worker', async () => {
        const client = new ApiMachineClient('token', machineClient()); const spawnConversationSession = vi.fn();
        client.setRPCHandlers({ spawnSession: vi.fn(), spawnConversationSession, stopSession: vi.fn(), requestShutdown: vi.fn() });
        expect(await handlersFrom(client).get('machine-1:spawn-conversation-session')?.({ rootSessionId: 'root', sourceSessionId: 'source',
            requestId: '00000000-0000-4000-8000-000000000001', targetAgent: 'openclaw' })).toMatchObject({ type: 'error', notDispatched: true });
        expect(spawnConversationSession).not.toHaveBeenCalled();
    });
    it('passes only a source Happy identity and a bounded tool-result cursor', async () => {
        const client = new ApiMachineClient('token', machineClient());
        const readConversationToolResult = vi.fn(async () => ({ success: true as const, outputText: 'retained body', isError: false, nextTextOffset: null }));
        client.setRPCHandlers({ spawnSession: vi.fn(), readConversationToolResult, stopSession: vi.fn(), requestShutdown: vi.fn() });
        const handler = handlersFrom(client).get('machine-1:read-conversation-tool-result')!;
        expect(await handler({ sourceSessionId: 'source', toolCallId: 'call', textOffset: 12, nativeId: 'untrusted', directory: '/untrusted' })).toMatchObject({ success: true });
        expect(readConversationToolResult).toHaveBeenCalledWith({ sourceSessionId: 'source', toolCallId: 'call', textOffset: 12 });
        expect(await handler({ sourceSessionId: 'source', toolCallId: 'call', textOffset: -1 })).toMatchObject({ success: false });
        expect(readConversationToolResult).toHaveBeenCalledOnce();
    });
    it('cancels by the exact reservation without accepting a client-selected target or native ID', async () => {
        const client = new ApiMachineClient('token', machineClient());
        const cancelConversationLaunch = vi.fn(async () => ({ success: true as const, cancelled: true as const, targetSessionId: 'verified-target' }));
        client.setRPCHandlers({ spawnSession: vi.fn(), cancelConversationLaunch, stopSession: vi.fn(), requestShutdown: vi.fn() });
        const request = { rootSessionId: 'root', sourceSessionId: 'source', requestId: '00000000-0000-4000-8000-000000000001' };
        expect(await handlersFrom(client).get('machine-1:cancel-conversation-launch')?.({ ...request, targetSessionId: 'untrusted', nativeId: 'untrusted' })).toMatchObject({ success: true });
        expect(cancelConversationLaunch).toHaveBeenCalledWith(request);
    });
    it('reads frozen context only by the retained Happy source identity', async () => {
        const client = new ApiMachineClient('token', machineClient()); const readConversationContext = vi.fn(async () => ({ success: false as const, error: 'unavailable' }));
        client.setRPCHandlers({ spawnSession: vi.fn(), readConversationContext, stopSession: vi.fn(), requestShutdown: vi.fn() });
        const handler = handlersFrom(client).get('machine-1:read-conversation-context')!;
        await handler({ sourceSessionId: 'source', textOffset: 48000, directory: '/untrusted', snapshotId: 'untrusted' });
        expect(readConversationContext).toHaveBeenCalledWith({ sourceSessionId: 'source', textOffset: 48000 });
        await handler({ sourceSessionId: 'source', textOffset: 0, acceptEncoding: 'gzip-base64' });
        expect(readConversationContext).toHaveBeenCalledWith({ sourceSessionId: 'source', textOffset: 0, acceptEncoding: 'gzip-base64' });
        expect(await handler({ sourceSessionId: 'source', textOffset: -1 })).toMatchObject({ success: false });
        expect(await handler({ sourceSessionId: 'source', acceptEncoding: 'br' })).toMatchObject({ success: false });
        const archiveRead = { storageKey: Buffer.alloc(32).toString('base64'), metadataVersion: 3,
            snapshotId: '00000000-0000-4000-8000-000000000001', sha256: 'a'.repeat(64) };
        await handler({ sourceSessionId: 'source', archiveRead, directory: '/untrusted' });
        expect(readConversationContext).toHaveBeenLastCalledWith({ sourceSessionId: 'source', archiveRead });
        for (const invalid of [null, {}, { ...archiveRead, directory: '/untrusted' }, { ...archiveRead, storageKey: 'short' }]) {
            expect(await handler({ sourceSessionId: 'source', archiveRead: invalid })).toMatchObject({ success: false });
        }
        expect(readConversationContext).toHaveBeenCalledTimes(3);
    });
});

describe('ApiMachineClient Codex fork RPCs', () => {
    let root: string;
    const savedHappyHome = configuration.happyHomeDir;
    beforeEach(async () => {
        root = await mkdtemp(join(tmpdir(), 'codex-fork-rpc-test-'));
        (configuration as { happyHomeDir: string }).happyHomeDir = root;
        const source = join(root, 'native'); await mkdir(join(source, 'sessions'), { recursive: true });
        for (const id of ['thread-source', 'thread-desktop', 'thread-takeover-fork']) await writeFile(join(source, 'sessions', `rollout-${id}.jsonl`), 'native-thread');
        await retainCodexAccountHistory(join(root, 'codex-session-cache'), 'profile-a', source);
        await rememberCodexAccountSession(join(root, 'codex-session-cache'), 'source-session', 'profile-a');
        for (const method of Object.values(codexClientMethods)) {
            method.mockReset();
        }
        codexClientMethods.connect.mockResolvedValue(undefined);
        codexClientMethods.disconnect.mockResolvedValue(undefined);
    });
    afterEach(async () => { (configuration as { happyHomeDir: string }).happyHomeDir = savedHappyHome; await rm(root, { recursive: true, force: true }); });

    it('registers a full Codex thread fork RPC', async () => {
        codexClientMethods.forkThread.mockResolvedValue({
            threadId: 'thread-forked',
            thread: { id: 'thread-forked', turns: [] },
        });

        const client = new ApiMachineClient('token', machineClient());
        client.setRPCHandlers({
            spawnSession: vi.fn(),
            stopSession: vi.fn(),
            requestShutdown: vi.fn(),
        });

        const result = await handlersFrom(client).get('machine-1:codex-fork-thread')?.({
            directory: '/tmp/project',
            codexThreadId: 'thread-source',
            sourceSessionId: 'source-session',
        });

        expect(result).toEqual({ type: 'success', newCodexThreadId: 'thread-forked' });
        expect(codexClientMethods.connect).toHaveBeenCalledOnce();
        expect(codexClientMethods.forkThread).toHaveBeenCalledWith({
            threadId: 'thread-source',
            cwd: '/tmp/project',
            deferGoalContinuation: true,
        });
        expect(codexClientMethods.disconnect).toHaveBeenCalledOnce();
    });

    it('forwards resumeCodexThreadId through the spawn RPC', async () => {
        const spawnSession = vi.fn().mockResolvedValue({ type: 'success', sessionId: 'happy-forked' });

        const client = new ApiMachineClient('token', machineClient());
        client.setRPCHandlers({
            spawnSession,
            stopSession: vi.fn(),
            requestShutdown: vi.fn(),
        });

        const result = await handlersFrom(client).get('machine-1:spawn-happy-session')?.({
            directory: '/tmp/project',
            agent: 'codex',
            resumeCodexThreadId: 'thread-forked',
            parentSessionId: 'happy-source',
            codexSessionGrant: 'grant-for-fork',
        });

        expect(result).toEqual({ type: 'success', sessionId: 'happy-forked' });
        expect(spawnSession).toHaveBeenCalledWith(expect.objectContaining({
            directory: '/tmp/project',
            agent: 'codex',
            resumeCodexThreadId: 'thread-forked',
            parentSessionId: 'happy-source',
            codexSessionGrant: 'grant-for-fork',
        }));
    });

    it('returns spawn failures as a typed RPC result', async () => {
        const spawnSession = vi.fn().mockResolvedValue({
            type: 'error',
            errorMessage: 'Entrypoint does not exist',
        });

        const client = new ApiMachineClient('token', machineClient());
        client.setRPCHandlers({
            spawnSession,
            stopSession: vi.fn(),
            requestShutdown: vi.fn(),
        });

        const result = await handlersFrom(client).get('machine-1:spawn-happy-session')?.({
            directory: '/tmp/project',
            agent: 'codex',
        });

        expect(result).toEqual({
            type: 'error',
            errorMessage: 'Entrypoint does not exist',
        });
    });

    it('forwards effort through the resume RPC', async () => {
        const resumeSession = vi.fn().mockResolvedValue({ type: 'success', sessionId: 'happy-resumed' });

        const client = new ApiMachineClient('token', machineClient());
        client.setRPCHandlers({
            spawnSession: vi.fn(),
            resumeSession,
            stopSession: vi.fn(),
            requestShutdown: vi.fn(),
        });

        const result = await handlersFrom(client).get('machine-1:resume-happy-session')?.({
            sessionId: 'happy-source',
            model: 'gpt-5.5',
            permissionMode: 'yolo',
            effort: 'xhigh',
            codexSessionGrant: 'grant-for-resume',
        });

        expect(result).toEqual({ type: 'success', sessionId: 'happy-resumed' });
        expect(resumeSession).toHaveBeenCalledWith('happy-source', {
            model: 'gpt-5.5',
            permissionMode: 'yolo',
            effort: 'xhigh',
            codexSessionGrant: 'grant-for-resume',
        });
    });

    it('lists Codex rewind points from thread/read', async () => {
        codexClientMethods.readThread.mockResolvedValue({
            thread: {
                id: 'thread-source',
                turns: [{
                    id: 'turn-1',
                    startedAt: 10,
                    items: [
                        { id: 'user-1', type: 'userMessage', content: [{ type: 'text', text: 'hello' }] },
                    ],
                }],
            },
        });

        const client = new ApiMachineClient('token', machineClient());
        client.setRPCHandlers({
            spawnSession: vi.fn(),
            stopSession: vi.fn(),
            requestShutdown: vi.fn(),
        });

        const result = await handlersFrom(client).get('machine-1:codex-list-rewind-points')?.({
            directory: '/tmp/project',
            codexThreadId: 'thread-source',
            sourceSessionId: 'source-session',
        });

        expect(result).toEqual({
            type: 'success',
            points: [{ itemId: 'user-1', text: 'hello', timestamp: 10_000 }],
        });
        expect(codexClientMethods.readThread).toHaveBeenCalledWith({
            threadId: 'thread-source',
            includeTurns: true,
        });
    });

    it.each([
        { boundary: { cutAfterItemId: 'user-1', retainSelectedTurn: true }, native: { lastTurnId: 'turn-1' } },
        { boundary: { cutBeforeItemId: 'user-2' }, native: { beforeTurnId: 'turn-2' } },
    ])('preserves the agent response with boundary $boundary', async ({ boundary, native }) => {
        codexClientMethods.forkThread.mockResolvedValue({
            threadId: 'thread-forked',
            thread: {
                id: 'thread-forked',
                turns: [
                    { id: 'turn-1', items: [{ id: 'user-1', type: 'userMessage', content: [{ type: 'text', text: 'one' }] }] },
                    { id: 'turn-2', items: [{ id: 'user-2', type: 'userMessage', content: [{ type: 'text', text: 'two' }] }] },
                ],
            },
        });
        codexClientMethods.rollbackThread.mockResolvedValue({ thread: { id: 'thread-forked', turns: [] } });
        codexClientMethods.readThread.mockResolvedValueOnce({
            thread: { id: 'thread-source', turns: [
                { id: 'turn-1', items: [{ id: 'user-1', type: 'userMessage', content: [{ type: 'text', text: 'one' }] }] },
                { id: 'turn-2', items: [{ id: 'user-2', type: 'userMessage', content: [{ type: 'text', text: 'two' }] }] },
            ] },
        }).mockResolvedValueOnce({ thread: { id: 'thread-forked', turns: [{ id: 'turn-1', items: [] }] } });
        codexClientMethods.injectItems.mockResolvedValue({});

        const client = new ApiMachineClient('token', machineClient());
        client.setRPCHandlers({
            spawnSession: vi.fn(),
            stopSession: vi.fn(),
            requestShutdown: vi.fn(),
        });

        const result = await handlersFrom(client).get('machine-1:codex-duplicate-thread')?.({
            directory: '/tmp/project',
            codexThreadId: 'thread-source',
            sourceSessionId: 'source-session',
            ...boundary,
        });

        expect(result).toEqual({ type: 'success', newCodexThreadId: 'thread-forked' });
        expect(codexClientMethods.forkThread).toHaveBeenCalledWith({ threadId: 'thread-source', cwd: '/tmp/project', ...native, deferGoalContinuation: true });
        expect(codexClientMethods.rollbackThread).not.toHaveBeenCalled();
        expect(codexClientMethods.injectItems).not.toHaveBeenCalled();
    });
    it.each(['codex-fork-thread', 'codex-duplicate-thread', 'codex-list-rewind-points'])('rejects unmapped native history before opening app-server (%s)', async method => {
        const client = new ApiMachineClient('token', machineClient());
        client.setRPCHandlers({ spawnSession: vi.fn(), stopSession: vi.fn(), requestShutdown: vi.fn() });
        await expect(handlersFrom(client).get(`machine-1:${method}`)?.({ directory: '/tmp/project', codexThreadId: 'thread-source', cutAfterItemId: 'user-1', sourceSessionId: 'legacy-unmapped' })).rejects.toThrow('unavailable');
        expect(codexClientMethods.connect).not.toHaveBeenCalled();
    });
});

it('does not register the retired legacy continue-with-agent RPC handler', () => {
 const client = new ApiMachineClient('token', machineClient());
 client.setRPCHandlers({ spawnSession: vi.fn(), stopSession: vi.fn(), requestShutdown: vi.fn() });
 expect(handlersFrom(client).has('machine-1:continue-with-agent')).toBe(false);
});
