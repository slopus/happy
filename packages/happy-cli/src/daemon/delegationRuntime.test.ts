import { afterEach, describe, expect, it, vi } from 'vitest';
import axios from 'axios';
import { mkdtempSync, readFileSync, renameSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { ApiMachineClient } from '@/api/apiMachine';
import type { Metadata } from '@/api/types';
import { decodeBase64, decrypt } from '@/api/encryption';
import type { SpawnSessionOptions, SpawnSessionResult } from '@/modules/common/registerCommonHandlers';
import { createEnvelope, type DelegationRole } from '@slopus/happy-wire';
import { createDaemonDelegationRuntime } from './delegationRuntime';
import { createDelegationService, DelegationDeliveryError, type DelegationSendOptions } from './delegation/service';
import { createDelegationReporter, DELEGATION_REPORTER_ENV, delegationLocalId, parseDelegationReporterDescriptor } from './delegation/journal';
import type { TrackedSession } from './types';
import { createDelegationStore } from './delegation/store';

const mocks = vi.hoisted(() => ({ createService: vi.fn(), waitForReady: vi.fn() }));
vi.mock('./delegation/service', async importOriginal => ({
    ...await importOriginal<typeof import('./delegation/service')>(),
    createDelegationService: mocks.createService,
}));
vi.mock('./delegation/journal', async importOriginal => ({
    ...await importOriginal<typeof import('./delegation/journal')>(),
    waitForDelegationReady: mocks.waitForReady,
}));
vi.mock('axios', () => ({ default: { post: vi.fn() } }));
vi.mock('node:fs', async importOriginal => {
    const actual = await importOriginal<typeof import('node:fs')>();
    return { ...actual, renameSync: vi.fn(actual.renameSync) };
});
const directories: string[] = [];
const disposers: Array<() => void> = [];
afterEach(() => { for (const dispose of disposers.splice(0)) dispose(); for (const directory of directories.splice(0)) rmSync(directory, { recursive: true, force: true }); vi.restoreAllMocks(); vi.mocked(renameSync).mockReset(); mocks.createService.mockReset(); });

const binding = { taskId: 'task-one', parentSessionId: 'parent', version: 1, requestId: 'request-one', nonce: 'a'.repeat(64) };
const localId = delegationLocalId(binding);
const role: DelegationRole = { id: 'writer', name: 'Writer', description: 'Write documentation', agent: 'antigravity', model: 'Neon', autoDelegate: true, createdAt: 1, updatedAt: 1 };

async function fixture() {
    vi.spyOn(process, 'kill').mockReturnValue(true);
    vi.mocked(axios.post).mockReset().mockResolvedValue({ status: 200, data: {} });
    mocks.waitForReady.mockReset().mockResolvedValue(undefined);
    const tracked = (id: string, pid: number, byte: number): TrackedSession => ({ happySessionId: id, pid, startedBy: 'daemon',
        encryption: { encryptionKey: new Uint8Array(32).fill(byte), encryptionVariant: 'legacy', seq: 0, metadataVersion: 1, agentStateVersion: 1 } });
    const parent = tracked('parent', 111, 1); const child = tracked('child', 222, 2);
    const sessions = new Map([['parent', parent], ['child', child]]);
    const parentMetadata = { path: '/project', flavor: 'codex', machineId: 'machine', hostPid: 111, currentOperatingModeCode: 'read-only' } as Metadata;
    const childMetadata = { path: '/project', flavor: 'antigravity', machineId: 'machine', hostPid: 222,
        parentSessionId: 'parent', delegatedTask: { taskId: 'task-one', parentSessionId: 'parent' } } as Metadata;
    const snapshots = new Map([['parent', { metadata: parentMetadata, agentState: null }], ['child', { metadata: childMetadata, agentState: null }]]);
    const context = { agent: 'codex', permissionMode: 'yolo', appendSystemPrompt: 'Preserve source attribution.', hostPid: 111, lifecycleState: undefined as string | undefined };
    const prepare = { model: 'native-neon', effort: 'high' };
    const rpc = vi.fn(async (_id: string, _encryption: unknown, method: string, _body: unknown, _timeout?: number) => {
        if (method === 'delegation-context') return _id === 'child' ? { ...context, agent: childMetadata.flavor, hostPid: childMetadata.hostPid } : { ...context };
        if (method === 'delegation-prepare') return { ...prepare };
        if (method === 'delegation-abort') return { queuedCancelled: true };
        return { success: true };
    });
    const grant = vi.fn(async () => ({ grant: 'opaque-grant' }));
    const spawn = vi.fn(async (_options: SpawnSessionOptions): Promise<SpawnSessionResult> => ({ type: 'success', sessionId: 'child' }));
    const findSession = vi.fn((id: string) => sessions.get(id));
    const fetchSnapshot = vi.fn(async (id: string): ReturnType<Parameters<typeof createDaemonDelegationRuntime>[0]['fetchSnapshot']> => snapshots.get(id) ?? null);
    const compareAndSet = vi.fn(async () => {});
    const isConnected = vi.fn(() => true);
    const retainRecoveredSession = vi.fn((tracked: TrackedSession) => { sessions.set(tracked.happySessionId!, tracked); });
    const coordinator = {} as Awaited<ReturnType<typeof createDelegationService>>;
    mocks.createService.mockResolvedValue(coordinator);
    const runtime = await createDaemonDelegationRuntime({ directory: '/private-test/delegation', machineId: 'machine', serverUrl: 'https://relay.test', token: 'relay-test-token',
        api: { createCodexSessionGrant: grant }, machineClient: { callSessionRpc: rpc as ApiMachineClient['callSessionRpc'], isConnected, compareAndSetSessionMetadata: compareAndSet }, findSession, fetchSnapshot, spawn, retainRecoveredSession });
    expect(runtime).toBe(coordinator);
    const deps = (mocks.createService.mock.calls.at(-1)![0] as Parameters<typeof createDelegationService>[0]).deps;
    const options: DelegationSendOptions = { agent: 'antigravity', permissionMode: 'yolo', model: 'Neon', effort: 'high',
        appendSystemPrompt: context.appendSystemPrompt, delegation: binding,
        persistPrepared: vi.fn(async () => {}), assertCurrent: vi.fn(async () => {}) };
    return { deps, sessions, parent, child, parentMetadata, childMetadata, context, prepare, rpc, grant, spawn, findSession, fetchSnapshot, options, isConnected, retainRecoveredSession, compareAndSet,
        persist(id: 'parent' | 'child') {
            const value = sessions.get(id)!;
            value.happySessionMetadataFromLocalWebhook = JSON.parse(JSON.stringify(snapshots.get(id)!.metadata)) as Metadata;
            value.startedBy = 'persisted'; value.pid = 0;
        },
    };
}

describe('daemon delegation runtime authorization and delivery', () => {
    it('uses the live worker permission context after checking fresh server ownership', async () => {
        const f = await fixture(); f.parentMetadata.codexAccountProfileId = 'account-one';
        expect(await f.deps.resolveParent('parent')).toMatchObject({ id: 'parent', agent: 'codex', directory: '/project', permissionMode: 'yolo',
            appendSystemPrompt: 'Preserve source attribution.', accountProfileId: 'account-one' });
        expect(f.fetchSnapshot).toHaveBeenCalledWith('parent', expect.objectContaining(f.parent));
        expect(f.rpc).toHaveBeenCalledWith('parent', f.parent.encryption, 'delegation-context', {});
    });

    it.each(['machine', 'pid', 'archived', 'runtime-pid', 'runtime-agent', 'runtime-archived'])('rejects a parent whose %s identity changed', async condition => {
        const f = await fixture();
        if (condition === 'machine') f.parentMetadata.machineId = 'another-machine';
        if (condition === 'pid') f.parentMetadata.hostPid = 333;
        if (condition === 'archived') f.parentMetadata.lifecycleState = 'archived';
        if (condition === 'runtime-pid') f.context.hostPid = 333;
        if (condition === 'runtime-agent') f.context.agent = 'antigravity';
        if (condition === 'runtime-archived') f.context.lifecycleState = 'archiveRequested';
        await expect(f.deps.resolveParent('parent')).rejects.toThrow();
        expect(f.spawn).not.toHaveBeenCalled();
    });

    it('starts AGY without borrowing Codex authorization or relaxing the working directory gate', async () => {
        const f = await fixture(); const parent = await f.deps.resolveParent('parent');
        expect(await f.deps.spawn(parent, role, { HAPPY_DELEGATION_REPORTER: 'private-binding' })).toBe('child');
        expect(f.spawn).toHaveBeenCalledWith({ agent: 'antigravity', directory: '/project', parentSessionId: 'parent', approvedNewDirectoryCreation: false,
            environmentVariables: { HAPPY_DELEGATION_REPORTER: 'private-binding' } });
        expect(f.grant).not.toHaveBeenCalled();
    });

    it('requires a fresh Codex grant and pins a bound same-executor parent account', async () => {
        const f = await fixture(); f.parentMetadata.codexAccountProfileId = 'account-one';
        await f.deps.spawn(await f.deps.resolveParent('parent'), { ...role, agent: 'codex', model: 'gpt-code' }, {});
        expect(f.grant).toHaveBeenCalledWith({ machineId: 'machine' });
        expect(f.spawn).toHaveBeenCalledWith(expect.objectContaining({ agent: 'codex', codexSessionGrant: 'opaque-grant', expectedCodexAccountProfileId: 'account-one' }));
    });

    it('permits local Codex login only for an explicit unbound account response with an unbound parent', async () => {
        const f = await fixture(); f.grant.mockRejectedValueOnce(Object.assign(new Error('unbound'), { code: 'codex-account-unbound' }));
        await f.deps.spawn(await f.deps.resolveParent('parent'), { ...role, agent: 'codex' }, {});
        expect(f.spawn).toHaveBeenCalledWith(expect.not.objectContaining({ codexSessionGrant: expect.anything() }));
    });

    it.each(['bound-unbound', 'unstructured-unbound', 'network', 'unauthorized'])('refuses local account fallback for %s', async condition => {
        const f = await fixture();
        if (condition === 'bound-unbound') f.parentMetadata.codexAccountProfileId = 'account-one';
        const error = condition === 'bound-unbound' ? Object.assign(new Error('unbound'), { code: 'codex-account-unbound' })
            : condition === 'unstructured-unbound' ? new Error('codex-account-unbound')
                : Object.assign(new Error(condition), { code: condition === 'network' ? 'ECONNRESET' : 'unauthorized' });
        f.grant.mockRejectedValueOnce(error);
        await expect(f.deps.spawn(await f.deps.resolveParent('parent'), { ...role, agent: 'codex' }, {})).rejects.toMatchObject({ notDispatched: true });
        expect(f.spawn).not.toHaveBeenCalled();
    });

    it('does not treat a malformed grant as permission to use a local account', async () => {
        const f = await fixture(); f.grant.mockResolvedValueOnce({ grant: '' });
        await expect(f.deps.spawn(await f.deps.resolveParent('parent'), { ...role, agent: 'codex' }, {})).rejects.toMatchObject({ notDispatched: true });
        expect(f.spawn).not.toHaveBeenCalled();
    });

    it('rejects an inequivalent permission transfer before grant creation or spawning', async () => {
        const f = await fixture(); f.context.permissionMode = 'read-only';
        await expect(f.deps.spawn(await f.deps.resolveParent('parent'), role, {})).rejects.toMatchObject({ notDispatched: true });
        expect(f.spawn).not.toHaveBeenCalled(); expect(f.grant).not.toHaveBeenCalled();
    });

    it('retains an unknown spawn outcome instead of misclassifying it as safe to repeat', async () => {
        const f = await fixture(); f.spawn.mockResolvedValueOnce({ type: 'error', errorMessage: 'Launch acknowledgement was lost' });
        await expect(f.deps.spawn(await f.deps.resolveParent('parent'), role, {})).rejects.toMatchObject({ notDispatched: false });
        const timeout = new Error('Spawn acknowledgement timeout'); f.spawn.mockRejectedValueOnce(timeout);
        await expect(f.deps.spawn(await f.deps.resolveParent('parent'), role, {})).rejects.toBe(timeout);
    });

    it('prepares AGY, revalidates the task, then delivers one child-encrypted message with the exact relay identity', async () => {
        const f = await fixture();
        expect(await f.deps.send('child', 'Verified draft request', localId, f.options)).toEqual(f.prepare);
        expect(mocks.waitForReady).toHaveBeenCalledWith({ descriptor: { directory: '/private-test/delegation/journal', taskId: binding.taskId,
            parentSessionId: binding.parentSessionId, nonce: binding.nonce }, sessionId: 'child', hostPid: 222 });
        expect(mocks.waitForReady.mock.invocationCallOrder[0]).toBeLessThan(f.rpc.mock.invocationCallOrder[0]);
        expect(f.rpc).toHaveBeenCalledWith('child', f.child.encryption, 'delegation-prepare', { model: 'Neon', effort: 'high', permissionMode: 'bypassPermissions' }, 30_000);
        expect(f.options.assertCurrent).toHaveBeenCalledTimes(1);
        expect(vi.mocked(axios.post)).toHaveBeenCalledTimes(1);
        const [url, body, config] = vi.mocked(axios.post).mock.calls[0];
        expect(url).toBe('https://relay.test/v3/sessions/child/messages');
        expect(config).toMatchObject({ timeout: 15_000, maxRedirects: 0, headers: { Authorization: 'Bearer relay-test-token' } });
        const message = (body as { messages: Array<{ localId: string; content: string }> }).messages[0];
        expect(message.localId).toBe(localId); expect(message.content).not.toContain('Verified draft request');
        expect(decrypt(f.child.encryption!.encryptionKey, 'legacy', decodeBase64(message.content))).toEqual({ role: 'user', content: { type: 'text', text: 'Verified draft request' },
            meta: { sentFrom: 'paws-delegation', permissionMode: 'bypassPermissions', permissionModeExplicit: true, model: 'native-neon', effort: 'high',
                appendSystemPrompt: 'Preserve source attribution.', delegation: binding } });
        expect(decrypt(f.parent.encryption!.encryptionKey, 'legacy', decodeBase64(message.content))).toBeNull();
    });

    it('prevents replay on a stale provider or a worker that silently selects a different effort', async () => {
        const f = await fixture();
        f.options.stewardBinding = { connection: 'codex', profileId: null };
        f.options.agent = 'codex';
        f.childMetadata.flavor = 'codex';
        f.childMetadata.codexMagpieConnection = true;
        await expect(f.deps.send('child', 'Review', localId, f.options)).rejects.toThrow(/connection changed/);
        delete f.childMetadata.codexMagpieConnection;
        f.prepare.model = f.options.model!;
        f.prepare.effort = 'low';
        await expect(f.deps.send('child', 'Review', localId, f.options)).rejects.toThrow(/model and effort/);
        expect(axios.post).not.toHaveBeenCalled();
    });

    it('launches an explicitly confirmed Magpie route without reusing a native account grant', async () => {
        const f = await fixture();
        await f.deps.spawn(await f.deps.resolveParent('parent'), { ...role, agent: 'codex', model: 'provider/model' }, {}, {
            stewardBinding: { connection: 'magpie', profileId: null },
        });
        expect(f.spawn).toHaveBeenCalledWith(expect.objectContaining({ magpieModel: 'provider/model' }));
        expect(f.grant).not.toHaveBeenCalled();
    });

    it('also requires a native preparation ACK for Codex targets', async () => {
        const f = await fixture(); f.childMetadata.flavor = 'codex'; f.options.agent = 'codex'; f.options.model = 'gpt-code';
        f.prepare.model = 'gpt-code';
        expect(await f.deps.send('child', 'Review', localId, f.options)).toMatchObject({ model: 'gpt-code' });
        expect(f.rpc).toHaveBeenCalledWith('child', f.child.encryption, 'delegation-prepare', { model: 'gpt-code', effort: 'high', permissionMode: 'yolo' }, 30_000);
    });

    it.each(['machine', 'pid', 'agent', 'directory', 'task', 'parent', 'archived', 'application', 'sandbox', 'codex-account'])('does not deliver to a child with mismatched %s ownership', async condition => {
        const f = await fixture();
        if (condition === 'machine') f.childMetadata.machineId = 'another-machine';
        if (condition === 'pid') f.childMetadata.hostPid = 333;
        if (condition === 'agent') f.childMetadata.flavor = 'codex';
        if (condition === 'directory') f.childMetadata.path = '/another-project';
        if (condition === 'task') f.childMetadata.delegatedTask!.taskId = 'other-task';
        if (condition === 'parent') f.childMetadata.delegatedTask!.parentSessionId = 'other-parent';
        if (condition === 'archived') f.childMetadata.lifecycleState = 'archived';
        if (condition === 'application') f.childMetadata.application = { appId: 'app', bindingId: 'binding' };
        if (condition === 'sandbox') f.childMetadata.sandbox = { enabled: true } as Metadata['sandbox'];
        if (condition === 'codex-account') {
            f.options.agent = 'codex'; f.childMetadata.flavor = 'codex';
            f.parentMetadata.codexAccountProfileId = 'account-one'; f.childMetadata.codexAccountProfileId = 'another-account';
        }
        await expect(f.deps.send('child', 'Review', localId, f.options)).rejects.toMatchObject({ notDispatched: true });
        expect(f.rpc.mock.calls.filter(call => call[2] === 'delegation-prepare')).toHaveLength(0);
        expect(axios.post).not.toHaveBeenCalled();
    });

    it('treats a preflight snapshot failure as definitely undelivered', async () => {
        const f = await fixture(); f.fetchSnapshot.mockRejectedValueOnce(new Error('snapshot unavailable'));
        await expect(f.deps.send('child', 'Review', localId, f.options)).rejects.toMatchObject({ notDispatched: true });
        expect(axios.post).not.toHaveBeenCalled();
    });

    it('waits for native readiness locally before spending the relay RPC deadline', async () => {
        const f = await fixture(); let release!: () => void;
        mocks.waitForReady.mockImplementationOnce(() => new Promise<void>(resolve => { release = resolve; }));
        const sending = f.deps.send('child', 'Review', localId, f.options);
        await new Promise<void>(resolve => setImmediate(resolve));
        expect(f.rpc).not.toHaveBeenCalled(); expect(axios.post).not.toHaveBeenCalled();
        release(); await sending;
        expect(f.rpc).toHaveBeenCalledTimes(1); expect(axios.post).toHaveBeenCalledTimes(1);
    });

    it('does not send an RPC or task when the native readiness deadline expires', async () => {
        const f = await fixture(); mocks.waitForReady.mockRejectedValueOnce(new Error('Native readiness timed out'));
        await expect(f.deps.send('child', 'Review', localId, f.options)).rejects.toMatchObject({ notDispatched: true });
        expect(f.rpc).not.toHaveBeenCalled(); expect(axios.post).not.toHaveBeenCalled();
    });

    it('rejects a child that changed while waiting for its native readiness receipt', async () => {
        const f = await fixture();
        mocks.waitForReady.mockImplementationOnce(async () => { f.sessions.set('child', { ...f.child, pid: 333 }); });
        await expect(f.deps.send('child', 'Review', localId, f.options)).rejects.toMatchObject({ notDispatched: true });
        expect(f.rpc).not.toHaveBeenCalled(); expect(axios.post).not.toHaveBeenCalled();
    });

    it('never posts task input when native preparation fails', async () => {
        const f = await fixture(); f.rpc.mockRejectedValueOnce(new Error('Neon is unavailable'));
        await expect(f.deps.send('child', 'Review', localId, f.options)).rejects.toMatchObject({ notDispatched: true, message: 'Neon is unavailable' });
        expect(axios.post).not.toHaveBeenCalled();
    });

    it('preserves the coordinator cancellation error instead of wrapping its classification', async () => {
        const f = await fixture(); const cancelled = new DelegationDeliveryError('cancelled-before-dispatch');
        vi.mocked(f.options.assertCurrent).mockRejectedValueOnce(cancelled);
        await expect(f.deps.send('child', 'Review', localId, f.options)).rejects.toBe(cancelled);
        expect(axios.post).not.toHaveBeenCalled();
    });

    it('checks the tracked child again after the asynchronous parent revalidation', async () => {
        const f = await fixture();
        vi.mocked(f.options.assertCurrent).mockImplementationOnce(async () => { f.sessions.set('child', { ...f.child, pid: 333 }); });
        await expect(f.deps.send('child', 'Review', localId, f.options)).rejects.toMatchObject({ notDispatched: true });
        expect(axios.post).not.toHaveBeenCalled();
    });

    it('detects in-place child encryption identity changes during preparation', async () => {
        const f = await fixture();
        vi.mocked(f.options.assertCurrent).mockImplementationOnce(async () => { f.child.encryption!.encryptionKey.fill(3); });
        await expect(f.deps.send('child', 'Review', localId, f.options)).rejects.toMatchObject({ notDispatched: true });
        expect(axios.post).not.toHaveBeenCalled();
    });

    it('leaves actual delivery timeouts uncertain and never retries or sends another local ID', async () => {
        const f = await fixture(); const timeout = new Error('Message ACK timeout'); vi.mocked(axios.post).mockRejectedValueOnce(timeout);
        await expect(f.deps.send('child', 'Review', localId, f.options)).rejects.toBe(timeout);
        expect(axios.post).toHaveBeenCalledTimes(1); expect(timeout).not.toHaveProperty('notDispatched');
    });

    it('cancels by the exact bound input and turn, and publishes through the encrypted parent RPC', async () => {
        const f = await fixture();
        expect(await f.deps.cancel('child', 'root-one', binding)).toEqual({ queuedCancelled: true });
        expect(f.rpc).toHaveBeenCalledWith('child', f.child.encryption, 'delegation-abort', { localId, expectedTurnId: 'root-one' });
        await f.deps.publish('parent', [], [role]);
        expect(f.rpc).toHaveBeenCalledWith('parent', f.parent.encryption, 'delegation-publish', { tasks: [], roles: [role] });
        f.sessions.delete('child'); expect(await f.deps.isChildAlive('child')).toBeNull();
    });
});

describe('bound delegated worker retirement', () => {
    async function retireFixture() {
        const f = await fixture();
        f.child.happySessionMetadataFromLocalWebhook = structuredClone(f.childMetadata);
        f.rpc.mockResolvedValue({ retiring: true } as never);
        return f;
    }

    it('uses only the exact bound native retirement RPC and retained worker PID', async () => {
        const f = await retireFixture();
        await f.deps.retire('child', binding, 'root-one');
        expect(f.fetchSnapshot).toHaveBeenCalledTimes(1);
        expect(f.rpc.mock.calls.map(call => [call[0], call[2], call[3]])).toEqual([
            ['child', 'delegation-retire', { hostPid: 222, localId, expectedTurnId: 'root-one' }],
        ]);
        expect(process.kill).toHaveBeenCalledWith(222, 0);
        expect(vi.mocked(process.kill).mock.calls.every(call => call[1] === 0)).toBe(true);
        expect(axios.post).not.toHaveBeenCalled(); expect(f.spawn).not.toHaveBeenCalled(); expect(f.grant).not.toHaveBeenCalled();
    });

    it('passes no root-turn field for a queued input cancelled before it ran', async () => {
        const f = await retireFixture();
        await f.deps.retire('child', binding);
        expect(f.rpc).toHaveBeenCalledWith('child', f.child.encryption, 'delegation-retire', { hostPid: 222, localId });
    });

    it('uses a persisted child retained positive PID without requiring an active lifecycle context', async () => {
        const f = await retireFixture(); f.persist('child');
        await f.deps.retire('child', binding, 'root-one');
        expect(process.kill).toHaveBeenCalledWith(222, 0);
        expect(process.kill).not.toHaveBeenCalledWith(0, 0);
        expect(f.rpc).toHaveBeenCalledTimes(1);
        expect(f.rpc).toHaveBeenCalledWith('child', f.child.encryption, 'delegation-retire', { hostPid: 222, localId, expectedTurnId: 'root-one' });
        expect(f.retainRecoveredSession).not.toHaveBeenCalled();
    });

    it.each(['archived', 'archiveRequested'] as const)('still retires a live worker whose metadata is %s', async lifecycleState => {
        const f = await retireFixture(); f.childMetadata.lifecycleState = lifecycleState;
        await f.deps.retire('child', binding, 'root-one');
        expect(f.rpc).toHaveBeenCalledTimes(1);
        expect(f.rpc.mock.calls[0][2]).toBe('delegation-retire');
    });

    it('accepts an OS-confirmed disappearance only after fresh archived metadata confirms the retained ownership', async () => {
        const f = await retireFixture(); f.childMetadata.lifecycleState = 'archived';
        vi.mocked(process.kill).mockImplementation(() => { throw Object.assign(new Error('gone'), { code: 'ESRCH' }); });
        await f.deps.retire('child', binding, 'root-one');
        expect(f.fetchSnapshot).toHaveBeenCalledTimes(1);
        expect(f.fetchSnapshot.mock.invocationCallOrder[0]).toBeLessThan(vi.mocked(process.kill).mock.invocationCallOrder[0]);
        expect(f.rpc).not.toHaveBeenCalled(); expect(axios.post).not.toHaveBeenCalled();
    });

    it.each([undefined, 'running', 'archiveRequested'] as const)('does not equate ESRCH with archived when lifecycle is %s', async lifecycleState => {
        const f = await retireFixture(); f.childMetadata.lifecycleState = lifecycleState;
        vi.mocked(process.kill).mockImplementation(() => { throw Object.assign(new Error('gone'), { code: 'ESRCH' }); });
        await expect(f.deps.retire('child', binding, 'root-one')).rejects.toThrow();
        expect(f.rpc).not.toHaveBeenCalled();
    });

    it('keeps a denied OS probe unknown even when metadata says archived', async () => {
        const f = await retireFixture(); f.childMetadata.lifecycleState = 'archived';
        vi.mocked(process.kill).mockImplementation(() => { throw Object.assign(new Error('denied'), { code: 'EPERM' }); });
        await expect(f.deps.retire('child', binding, 'root-one')).rejects.toThrow();
        expect(f.rpc).not.toHaveBeenCalled();
        expect(f.compareAndSet).not.toHaveBeenCalled();
    });

    it('repairs a failed archive after the exact owned worker is confirmed dead with a fresh metadata version', async () => {
        const f = await retireFixture();
        f.fetchSnapshot.mockResolvedValueOnce({ metadata: f.childMetadata, agentState: null, metadataVersion: 7 });
        vi.mocked(process.kill).mockImplementation(() => { throw Object.assign(new Error('gone'), { code: 'ESRCH' }); });
        await f.deps.retire('child', binding, 'root-one');
        expect(f.compareAndSet).toHaveBeenCalledWith('child', f.child.encryption, 7,
            expect.objectContaining({ ...f.childMetadata, lifecycleState: 'archived', archiveReason: 'Delegated task finished' }));
        expect(f.rpc).not.toHaveBeenCalled();
        expect(vi.mocked(process.kill).mock.calls.every(call => call[1] === 0)).toBe(true);
    });

    it('preserves an unconfirmed archive when its stopped-worker metadata CAS loses a race', async () => {
        const f = await retireFixture();
        f.fetchSnapshot.mockResolvedValueOnce({ metadata: f.childMetadata, agentState: null, metadataVersion: 7 });
        vi.mocked(process.kill).mockImplementation(() => { throw Object.assign(new Error('gone'), { code: 'ESRCH' }); });
        f.compareAndSet.mockRejectedValueOnce(new Error('Metadata version mismatch'));
        await expect(f.deps.retire('child', binding, 'root-one')).rejects.toThrow('version mismatch');
        expect(f.compareAndSet).toHaveBeenCalledTimes(1); expect(f.rpc).not.toHaveBeenCalled();
    });

    it.each([undefined, { success: true }, { retiring: false }, { retiring: true, extra: true }, 'retiring'])('does not acknowledge an invalid native retirement reply %j', async reply => {
        const f = await retireFixture(); f.rpc.mockResolvedValue(reply as never);
        await expect(f.deps.retire('child', binding, 'root-one')).rejects.toThrow();
        expect(f.rpc.mock.calls.map(call => call[2])).toEqual(['delegation-retire']);
        expect(vi.mocked(process.kill).mock.calls.every(call => call[1] === 0)).toBe(true);
    });

    it('leaves an old worker without the bound handler unconfirmed without a generic kill fallback', async () => {
        const f = await retireFixture(); f.rpc.mockRejectedValue(new Error('Unknown RPC method delegation-retire'));
        await expect(f.deps.retire('child', binding, 'root-one')).rejects.toThrow('Unknown RPC method');
        expect(f.rpc.mock.calls.map(call => call[2])).toEqual(['delegation-retire']);
        expect(vi.mocked(process.kill).mock.calls.every(call => call[1] === 0)).toBe(true);
        expect(axios.post).not.toHaveBeenCalled();
    });

    it.each(['root-session', 'self-parent', 'daemon-pid', 'parent-pid'])('refuses to retire a %s target', async condition => {
        const f = await retireFixture(); let id = 'child'; let target = binding;
        if (condition === 'root-session') id = 'parent';
        if (condition === 'self-parent') target = { ...binding, parentSessionId: 'child' };
        if (condition === 'daemon-pid' || condition === 'parent-pid') {
            const pid = condition === 'daemon-pid' ? process.pid : 111;
            f.child.pid = pid; f.childMetadata.hostPid = pid; f.child.happySessionMetadataFromLocalWebhook!.hostPid = pid;
        }
        await expect(f.deps.retire(id, target, 'root-one')).rejects.toThrow();
        expect(f.rpc).not.toHaveBeenCalled(); expect(process.kill).not.toHaveBeenCalled();
    });

    it.each(['missing-retained', 'machine', 'pid', 'path', 'flavor', 'account', 'parent', 'task', 'task-parent', 'application', 'sandbox', 'retained-application', 'retained-sandbox'])('rejects changed or foreign %s ownership before probing or retiring', async condition => {
        const f = await retireFixture();
        if (condition === 'missing-retained') delete f.child.happySessionMetadataFromLocalWebhook;
        if (condition === 'machine') f.childMetadata.machineId = 'foreign-machine';
        if (condition === 'pid') f.childMetadata.hostPid = 333;
        if (condition === 'path') f.childMetadata.path = '/different-project';
        if (condition === 'flavor') f.childMetadata.flavor = 'codex';
        if (condition === 'account') f.childMetadata.codexAccountProfileId = 'different-account';
        if (condition === 'parent') f.childMetadata.parentSessionId = 'foreign-parent';
        if (condition === 'task') f.childMetadata.delegatedTask!.taskId = 'foreign-task';
        if (condition === 'task-parent') f.childMetadata.delegatedTask!.parentSessionId = 'foreign-parent';
        if (condition === 'application') f.childMetadata.application = {} as Metadata['application'];
        if (condition === 'sandbox') f.childMetadata.sandbox = { enabled: true } as Metadata['sandbox'];
        if (condition === 'retained-application') f.child.happySessionMetadataFromLocalWebhook!.application = {} as Metadata['application'];
        if (condition === 'retained-sandbox') f.child.happySessionMetadataFromLocalWebhook!.sandbox = { enabled: true } as Metadata['sandbox'];
        await expect(f.deps.retire('child', binding, 'root-one')).rejects.toThrow();
        expect(f.rpc).not.toHaveBeenCalled(); expect(process.kill).not.toHaveBeenCalled();
    });

    it.each([0, -1, 1.5, undefined, Number.NaN])('rejects retained PID %s without any process-group probe', async pid => {
        const f = await retireFixture(); f.persist('child'); f.child.happySessionMetadataFromLocalWebhook!.hostPid = pid;
        await expect(f.deps.retire('child', binding, 'root-one')).rejects.toThrow();
        expect(process.kill).not.toHaveBeenCalled(); expect(f.rpc).not.toHaveBeenCalled();
    });

    it.each(['pid', 'encryption', 'task-binding'])('rejects a local %s replacement while the fresh snapshot is pending', async condition => {
        const f = await retireFixture();
        f.fetchSnapshot.mockImplementationOnce(async () => {
            if (condition === 'pid') f.child.pid = 333;
            if (condition === 'encryption') f.child.encryption!.encryptionKey.fill(9);
            if (condition === 'task-binding') f.child.happySessionMetadataFromLocalWebhook!.delegatedTask!.taskId = 'replacement-task';
            return { metadata: f.childMetadata, agentState: null };
        });
        await expect(f.deps.retire('child', binding, 'root-one')).rejects.toThrow();
        expect(f.rpc).not.toHaveBeenCalled(); expect(process.kill).not.toHaveBeenCalled();
    });

    it('requires a connected relay for a live worker even after it was marked archived', async () => {
        const f = await retireFixture(); f.childMetadata.lifecycleState = 'archived'; f.isConnected.mockReturnValue(false);
        await expect(f.deps.retire('child', binding, 'root-one')).rejects.toThrow();
        expect(f.rpc).not.toHaveBeenCalled();
    });
});

describe('native preparation durability before relay delivery', () => {
    async function preparedRuntime() {
        vi.spyOn(process, 'kill').mockReturnValue(true);
        vi.mocked(axios.post).mockReset();
        const actualService = await vi.importActual<typeof import('./delegation/service')>('./delegation/service');
        const actualJournal = await vi.importActual<typeof import('./delegation/journal')>('./delegation/journal');
        mocks.createService.mockImplementation(actualService.createDelegationService);
        mocks.waitForReady.mockReset().mockImplementation(actualJournal.waitForDelegationReady);
        const directory = mkdtempSync(join(tmpdir(), 'paws-delegation-ack-')); directories.push(directory);
        const encryption = { encryptionKey: new Uint8Array(32).fill(7), encryptionVariant: 'legacy' as const,
            seq: 0, metadataVersion: 1, agentStateVersion: 1 };
        const metadata = { path: '/project', flavor: 'antigravity', machineId: 'machine', hostPid: process.pid,
            capabilities: { delegationRoutes: 1 } } as Metadata;
        const sessions = new Map<string, TrackedSession>([['parent', { happySessionId: 'parent', pid: process.pid,
            startedBy: 'daemon', encryption, happySessionMetadataFromLocalWebhook: metadata }]]);
        const snapshots = new Map([['parent', { metadata, agentState: null }]]);
        let reporter!: ReturnType<typeof createDelegationReporter>;
        let beforePrepare: (() => void) | undefined;
        const nativeDefault = { model: 'native-first', effort: 'high' };
        const rpc = vi.fn(async (_id: string, _encryption: unknown, method: string, body: unknown) => {
            if (method === 'delegation-context') return { agent: 'antigravity', permissionMode: 'default', hostPid: process.pid };
            if (method === 'delegation-prepare') {
                beforePrepare?.();
                const request = body as { model?: string; effort?: string };
                return { model: request.model ?? nativeDefault.model, effort: request.effort ?? nativeDefault.effort };
            }
            if (method === 'delegation-retire') return { retiring: true };
            return { success: true };
        });
        const spawn = vi.fn(async (options: SpawnSessionOptions): Promise<SpawnSessionResult> => {
            const descriptor = parseDelegationReporterDescriptor(options.environmentVariables![DELEGATION_REPORTER_ENV])!;
            const id = `child-${sessions.size}`;
            const pid = process.pid + sessions.size + 100;
            const childMetadata = { ...metadata, hostPid: pid, parentSessionId: 'parent', delegatedTask: { taskId: descriptor.taskId, parentSessionId: 'parent' } };
            sessions.set(id, { happySessionId: id, pid, startedBy: 'daemon', encryption, happySessionMetadataFromLocalWebhook: childMetadata });
            snapshots.set(id, { metadata: childMetadata, agentState: null });
            reporter = createDelegationReporter({ descriptor, sessionId: id });
            actualJournal.writeDelegationReady(descriptor.directory, { taskId: descriptor.taskId, parentSessionId: descriptor.parentSessionId,
                nonce: descriptor.nonce, childSessionId: id, hostPid: pid, readyAt: Date.now() });
            return { type: 'success', sessionId: id };
        });
        const input: Parameters<typeof createDaemonDelegationRuntime>[0] = { directory, machineId: 'machine',
            serverUrl: 'https://relay.test', token: 'test-token', api: { createCodexSessionGrant: vi.fn() },
            machineClient: { isConnected: () => true, callSessionRpc: rpc as ApiMachineClient['callSessionRpc'] },
            findSession: id => sessions.get(id), fetchSnapshot: async id => snapshots.get(id) ?? null, spawn, retainRecoveredSession: () => {} };
        const taskFile = (id: string) => join(directory, 'tasks', `task-${id}.json`);
        const saved = (id: string) => JSON.parse(readFileSync(taskFile(id), 'utf8'));
        const delivered: Array<{ child: string; model: string; effort?: string; version: number }> = [];
        vi.mocked(axios.post).mockImplementation(async (url, body) => {
            const incoming = (body as { messages: Array<{ localId: string; content: string }> }).messages[0];
            const message = decrypt(encryption.encryptionKey, 'legacy', decodeBase64(incoming.content)) as {
                meta: { model: string; effort?: string; delegation: DelegationSendOptions['delegation'] } };
            delivered.push({ child: String(url), model: message.meta.model, effort: message.meta.effort, version: message.meta.delegation.version });
            expect(reporter.acceptMessage({ ...message, localId: incoming.localId })).toBe(true);
            const turn = `turn-${message.meta.delegation.version}`;
            reporter.observe(createEnvelope('agent', { t: 'turn-start', localIds: [incoming.localId] }, { turn }));
            reporter.observe(createEnvelope('agent', { t: 'text', text: `Used ${message.meta.model}` }, { turn }));
            reporter.observe(createEnvelope('agent', { t: 'turn-end', status: 'completed' }, { turn }));
            throw new Error('HTTP ACK was lost after accepted input');
        });
        const create = async () => { const service = await createDaemonDelegationRuntime(input); disposers.push(service.dispose); return service; };
        return { directory, create, saved, taskFile, nativeDefault, delivered, rpc, spawn,
            beforePrepare(value: () => void) { beforePrepare = value; } };
    }

    it('saves the native ACK before HTTP and retains it after completion, restart and a fresh-child revision', async () => {
        const f = await preparedRuntime(); let service = await f.create();
        const input = { protocolVersion: 2 as const, action: 'start' as const, parentSessionId: 'parent', requestId: 'native-first',
            intent: 'explicit' as const, route: { agent: 'antigravity' as const }, prompt: 'Draft once' };
        const post = vi.mocked(axios.post).getMockImplementation()!;
        const savedAtDelivery: unknown[] = [];
        vi.mocked(axios.post).mockImplementation(async (...args) => {
            const message = (args[1] as { messages: Array<{ content: string }> }).messages[0];
            const decrypted = decrypt(new Uint8Array(32).fill(7), 'legacy', decodeBase64(message.content)) as { meta: { delegation: { taskId: string } } };
            savedAtDelivery.push(f.saved(decrypted.meta.delegation.taskId).role);
            return post(...args);
        });
        const first = await service.handle(input);
        await new Promise<void>(resolve => setImmediate(resolve));
        const completed = await service.handle({ protocolVersion: 2, action: 'read', parentSessionId: 'parent', taskId: first.taskId! });
        expect(completed.task).toMatchObject({ status: 'completed', model: 'native-first', effort: 'high', result: { text: 'Used native-first' } });
        expect(savedAtDelivery[0]).toMatchObject({ model: 'native-first', effort: 'high' });
        service.dispose(); service = await f.create();
        expect((await service.handle(input)).task).toMatchObject({ status: 'completed', model: 'native-first', effort: 'high' });
        expect(f.delivered).toHaveLength(1);
        f.nativeDefault.model = 'native-later'; f.nativeDefault.effort = 'low';
        // Revision while child-1 is still online reuses the live child with the retained native ACK.
        await service.handle({ protocolVersion: 3, action: 'start', parentSessionId: 'parent', requestId: 'revision',
            intent: 'explicit', taskId: first.taskId!, prompt: 'Shorten the draft' });
        await new Promise<void>(resolve => setImmediate(resolve));
        expect(f.delivered.map(({ model, effort, version }) => ({ model, effort, version }))).toEqual([
            { model: 'native-first', effort: 'high', version: 1 }, { model: 'native-first', effort: 'high', version: 2 },
        ]);
        expect(f.spawn).toHaveBeenCalledTimes(1);
        // Once child-1 exits, a subsequent revision spawns a fresh child still keeping the saved native ACK.
        await service.workerExited('child-1');
        await service.handle({ protocolVersion: 3, action: 'start', parentSessionId: 'parent', requestId: 'revision-fresh',
            intent: 'explicit', taskId: first.taskId!, prompt: 'Expand conclusions' });
        await new Promise<void>(resolve => setImmediate(resolve));
        expect(f.spawn).toHaveBeenCalledTimes(2);
        expect(new Set(f.delivered.map(value => value.child)).size).toBe(2);
        expect(f.delivered[2]).toMatchObject({ model: 'native-first', effort: 'high', version: 3 });
    });

    it('does not dispatch or expose an unpersisted native ACK when its task snapshot save fails', async () => {
        const f = await preparedRuntime(); const service = await f.create();
        const { renameSync: rename } = await vi.importActual<typeof import('node:fs')>('node:fs');
        f.beforePrepare(() => {
            let failed = false;
            vi.mocked(renameSync).mockImplementation((source, target) => {
                if (!failed && JSON.parse(readFileSync(source, 'utf8')).role?.model === 'native-first') {
                    failed = true;
                    throw Object.assign(new Error('Task snapshot disk write failed'), { code: 'EIO' });
                }
                return rename(source, target);
            });
        });
        const response = await service.handle({ protocolVersion: 2, action: 'start', parentSessionId: 'parent', requestId: 'persist-failure',
            route: { agent: 'antigravity' }, intent: 'explicit', prompt: 'Must remain unsent', wait: true });
        expect(response.task).toMatchObject({ status: 'failed', error: expect.stringContaining('Task snapshot disk write failed') });
        expect(response.task?.model).toBeUndefined(); expect(response.task?.effort).toBeUndefined();
        expect(f.saved(response.taskId!).role.model).toBeUndefined();
        expect(axios.post).not.toHaveBeenCalled();
    });
});

describe('persisted delegation session recovery', () => {
    async function retainedRunningTask() {
        const f = await fixture(); f.persist('child'); f.isConnected.mockReturnValue(false);
        const directory = mkdtempSync(join(tmpdir(), 'paws-delegation-retain-')); directories.push(directory);
        const store = createDelegationStore(directory);
        const taskId = '00000000-0000-4000-8000-000000000002';
        store.saveTask({ id: taskId, parentSessionId: 'parent', childSessionId: 'child', title: 'Retained running draft', role, nonce: 'a'.repeat(64), createdAt: 1,
            versions: [{ version: 1, requestId: 'request-one', inputHash: 'b'.repeat(64), prompt: 'Write the draft', status: 'running',
                startedAt: 1, updatedAt: 2, turnId: 'root-one', phase: 'sent', reportSequence: 1 }] });
        const actual = await vi.importActual<typeof import('./delegation/service')>('./delegation/service');
        const service = await actual.createDelegationService({ directory, deps: f.deps }); disposers.push(service.dispose);
        return { ...f, store, service, taskId };
    }

    it('recovers only the retained positive parent PID and still checks fresh native identity', async () => {
        const f = await fixture(); f.persist('parent');
        expect(await f.deps.resolveParent('parent')).toMatchObject({ permissionMode: 'yolo', directory: '/project' });
        expect(process.kill).toHaveBeenCalledWith(111, 0); expect(process.kill).not.toHaveBeenCalledWith(0, 0);
        expect(f.rpc).toHaveBeenCalledWith('parent', f.parent.encryption, 'delegation-context', {});
        expect(f.parent.pid).toBe(0);
        expect(f.retainRecoveredSession).toHaveBeenCalledWith(expect.objectContaining({ happySessionId: 'parent', pid: 111, encryption: f.parent.encryption }));
    });

    it('reuses a persisted live child only after fresh child/parent contexts, readiness and model ACK', async () => {
        const f = await fixture(); f.persist('parent'); f.persist('child');
        expect(await f.deps.isChildAlive('child')).toBe(true);
        expect(await f.deps.send('child', 'Revise the existing draft', localId, f.options)).toEqual(f.prepare);
        expect(f.rpc.mock.calls.filter(call => call[2] === 'delegation-context').map(call => call[0])).toEqual(['child', 'parent']);
        expect(f.rpc).toHaveBeenCalledWith('child', f.child.encryption, 'delegation-prepare', expect.anything(), 30_000);
        expect(process.kill).not.toHaveBeenCalledWith(0, 0);
        expect(axios.post).toHaveBeenCalledTimes(1); expect(f.spawn).not.toHaveBeenCalled(); expect(f.grant).not.toHaveBeenCalled();
    });

    it.each([0, -1, 1.5, undefined, Number.NaN])('rejects an invalid retained PID (%s) without a process-group probe', async invalidPid => {
        const f = await fixture(); f.persist('parent'); f.parent.happySessionMetadataFromLocalWebhook!.hostPid = invalidPid;
        await expect(f.deps.resolveParent('parent')).rejects.toThrow('retained live worker identity');
        expect(process.kill).not.toHaveBeenCalled(); expect(f.rpc).not.toHaveBeenCalled();
    });

    it.each(['machine', 'directory', 'account', 'parent-lineage', 'task-binding'])('rejects a persisted record whose fresh %s identity changed', async condition => {
        const f = await fixture(); f.persist('parent');
        if (condition === 'machine') f.parentMetadata.machineId = 'another-machine';
        if (condition === 'directory') f.parentMetadata.path = '/another-project';
        if (condition === 'account') f.parentMetadata.codexAccountProfileId = 'another-account';
        if (condition === 'parent-lineage') f.parentMetadata.parentSessionId = 'foreign-lineage';
        if (condition === 'task-binding') f.parentMetadata.delegatedTask = { taskId: 'another-task', parentSessionId: 'other-parent' };
        await expect(f.deps.resolveParent('parent')).rejects.toThrow();
        expect(f.rpc).not.toHaveBeenCalled(); expect(f.grant).not.toHaveBeenCalled(); expect(axios.post).not.toHaveBeenCalled();
    });

    it.each(['no-owner-rpc', 'different-native-pid'])('does not authorize delivery just because a reused PID exists (%s)', async condition => {
        const f = await fixture(); f.persist('child');
        if (condition === 'no-owner-rpc') f.rpc.mockRejectedValueOnce(new Error('Original session worker is unavailable'));
        else f.rpc.mockResolvedValueOnce({ ...f.context, agent: 'antigravity', hostPid: 333 });
        await expect(f.deps.send('child', 'Review', localId, f.options)).rejects.toMatchObject({ notDispatched: true });
        expect(f.rpc.mock.calls.filter(call => call[2] === 'delegation-prepare')).toHaveLength(0);
        expect(axios.post).not.toHaveBeenCalled(); expect(f.grant).not.toHaveBeenCalled(); expect(f.spawn).not.toHaveBeenCalled();
    });

    it('validates retained ownership before cancellation and metadata publication', async () => {
        const f = await fixture(); f.persist('child'); f.persist('parent');
        await f.deps.cancel('child', 'root-one', binding); await f.deps.publish('parent', [], [role]);
        expect(f.rpc.mock.calls.map(call => [call[0], call[2]])).toEqual([
            ['child', 'delegation-context'], ['child', 'delegation-abort'], ['parent', 'delegation-context'], ['parent', 'delegation-publish'],
        ]);
        expect(process.kill).not.toHaveBeenCalledWith(0, 0);
    });

    it.each(['saved', 'temporary'] as const)('reads an archived %s parent task without worker capabilities, but refuses start or mutation', async kind => {
        const f = await fixture(); f.persist('parent'); f.parentMetadata.lifecycleState = 'archived';
        vi.mocked(process.kill).mockImplementation(() => { throw Object.assign(new Error('not running'), { code: 'ESRCH' }); });
        f.rpc.mockRejectedValue(new Error('Worker is offline'));
        const directory = mkdtempSync(join(tmpdir(), 'paws-delegation-inspection-')); directories.push(directory);
        const taskId = '00000000-0000-4000-8000-000000000001';
        createDelegationStore(directory).saveTask({ id: taskId, parentSessionId: 'parent', childSessionId: 'child', title: 'Completed draft', role,
            ...(kind === 'temporary' ? { temporaryRoute: true } : {}),
            nonce: 'a'.repeat(64), createdAt: 1, versions: [{ version: 1, requestId: 'request-one', inputHash: 'b'.repeat(64), prompt: 'Write the draft',
                status: 'completed', startedAt: 1, updatedAt: 2, finishedAt: 2, result: { text: 'Retained final result' }, phase: 'sent', reportSequence: 1 }] });
        const actual = await vi.importActual<typeof import('./delegation/service')>('./delegation/service');
        const service = await actual.createDelegationService({ directory, deps: f.deps }); disposers.push(service.dispose);
        if (kind === 'temporary') {
            const legacy = await service.handle({ action: 'read', parentSessionId: 'parent', taskId });
            expect(legacy).toMatchObject({ success: false, error: expect.stringContaining('protocolVersion 2') });
            expect(legacy.task).toBeUndefined();
        }
        const result = await service.handle({ action: 'read', parentSessionId: 'parent', protocolVersion: 2, taskId });
        expect(result).toMatchObject({ success: true, task: { status: 'completed', result: { text: 'Retained final result' } } });
        expect(result.task?.roleId).toBe(kind === 'temporary' ? undefined : role.id);
        await new Promise<void>(resolve => setImmediate(resolve));
        expect(process.kill).not.toHaveBeenCalled(); expect(f.rpc).not.toHaveBeenCalled();
        const forgedInspection = { action: 'start' as const, parentSessionId: 'parent', taskId, requestId: 'request-two', prompt: 'Revise this draft', inspection: true };
        expect((await service.handle(forgedInspection)).success).toBe(false);
        expect(process.kill).not.toHaveBeenCalled();
        expect((await service.handle({ action: 'start', parentSessionId: 'parent', taskId, requestId: 'request-two', prompt: 'Revise this draft' })).success).toBe(false);
        expect((await service.handle({ action: 'roles-save', parentSessionId: 'parent', role: { id: role.id, name: role.name, description: role.description,
            agent: role.agent, model: role.model, autoDelegate: role.autoDelegate } })).success).toBe(false);
        expect((await service.handle({ action: 'read', parentSessionId: 'unowned-parent', taskId })).success).toBe(false);
        expect(f.spawn).not.toHaveBeenCalled(); expect(axios.post).not.toHaveBeenCalled(); expect(f.rpc).not.toHaveBeenCalled();
    });

    it('refuses inspection with a changed retained account', async () => {
        const f = await fixture(); f.persist('parent'); f.parentMetadata.codexAccountProfileId = 'other-account';
        await expect(f.deps.resolveParent('parent', { inspection: true })).rejects.toThrow('retained session identity');
        expect(process.kill).not.toHaveBeenCalled(); expect(f.rpc).not.toHaveBeenCalled();
    });

    it('promotes an active persisted child once on reconnect without a user action or a new timer', async () => {
        const f = await retainedRunningTask();
        const intervals = vi.spyOn(globalThis, 'setInterval');
        expect(f.rpc).not.toHaveBeenCalled(); expect(f.retainRecoveredSession).not.toHaveBeenCalled();
        expect(f.store.loadTasks()[0].versions[0].status).toBe('running');
        f.isConnected.mockReturnValue(true); f.service.republish();
        await new Promise<void>(resolve => setImmediate(resolve));
        expect(f.retainRecoveredSession).toHaveBeenCalledTimes(1);
        expect(f.retainRecoveredSession).toHaveBeenCalledWith(expect.objectContaining({ happySessionId: 'child', pid: 222 }));
        expect(f.sessions.get('child')!.pid).toBe(222);
        expect(f.rpc.mock.calls.filter(call => call[0] === 'child' && call[2] === 'delegation-context')).toHaveLength(1);
        f.service.republish(); await new Promise<void>(resolve => setImmediate(resolve));
        expect(f.retainRecoveredSession).toHaveBeenCalledTimes(1);
        expect(f.rpc.mock.calls.filter(call => call[0] === 'child' && call[2] === 'delegation-context')).toHaveLength(1);
        expect(intervals).not.toHaveBeenCalled(); expect(axios.post).not.toHaveBeenCalled();
    });

    it('keeps a transient relay identity failure unknown and retries only on the next reconnect event', async () => {
        const f = await retainedRunningTask(); const original = f.rpc.getMockImplementation()!;
        f.rpc.mockImplementation(async (...args) => {
            if (args[0] === 'child' && args[2] === 'delegation-context') throw new Error('Relay response was lost');
            return original(...args);
        });
        f.isConnected.mockReturnValue(true); f.service.republish();
        await new Promise<void>(resolve => setImmediate(resolve));
        expect(f.retainRecoveredSession).not.toHaveBeenCalled(); expect(f.sessions.get('child')!.pid).toBe(0);
        expect(f.store.loadTasks()[0].versions[0].status).toBe('running');
        expect(f.rpc.mock.calls.filter(call => call[0] === 'child' && call[2] === 'delegation-context')).toHaveLength(1);
        f.rpc.mockImplementation(original); f.service.republish();
        await new Promise<void>(resolve => setImmediate(resolve));
        expect(f.retainRecoveredSession).toHaveBeenCalledTimes(1);
        expect(f.rpc.mock.calls.filter(call => call[0] === 'child' && call[2] === 'delegation-context')).toHaveLength(2);
        expect(axios.post).not.toHaveBeenCalled();
    });

    it('only confirms an exit on ESRCH and keeps permission/probe errors unknown', async () => {
        const f = await retainedRunningTask(); f.isConnected.mockReturnValue(true);
        vi.mocked(process.kill).mockImplementation(pid => {
            if (pid === 222) throw Object.assign(new Error('probe denied'), { code: 'EPERM' });
            return true;
        });
        expect(await f.deps.isChildAlive('child')).toBeNull(); f.service.republish();
        await new Promise<void>(resolve => setImmediate(resolve));
        expect(f.store.loadTasks()[0].versions[0].status).toBe('running');
        vi.mocked(process.kill).mockImplementation(pid => {
            if (pid === 222) throw Object.assign(new Error('gone'), { code: 'ESRCH' });
            return true;
        });
        f.service.republish(); await new Promise<void>(resolve => setImmediate(resolve));
        expect(f.store.loadTasks()[0].versions[0].status).toBe('interrupted');
        expect(f.retainRecoveredSession).not.toHaveBeenCalled(); expect(axios.post).not.toHaveBeenCalled();
    });

    it('refuses delivery if the daemon rejects recovery tracking because the PID/session slot changed', async () => {
        const f = await fixture(); f.persist('child');
        f.retainRecoveredSession.mockImplementationOnce(() => { throw new Error('PID is already owned by another tracked session'); });
        await expect(f.deps.send('child', 'Revise', localId, f.options)).rejects.toMatchObject({ notDispatched: true });
        expect(f.rpc.mock.calls.filter(call => call[2] === 'delegation-prepare')).toHaveLength(0);
        expect(axios.post).not.toHaveBeenCalled(); expect(f.sessions.get('child')!.pid).toBe(0);
    });

    it('marks mailbox-linked start_session children as delegated so recursive delegate_task and role mutations are blocked', async () => {
        vi.spyOn(process, 'kill').mockReturnValue(true);
        const actualService = await vi.importActual<typeof import('./delegation/service')>('./delegation/service');
        mocks.createService.mockImplementation(actualService.createDelegationService);
        const directory = mkdtempSync(join(tmpdir(), 'paws-delegation-depth1-')); directories.push(directory);
        const encryption = { encryptionKey: new Uint8Array(32).fill(5), encryptionVariant: 'legacy' as const,
            seq: 0, metadataVersion: 1, agentStateVersion: 1 };
        const childMeta = { path: '/project', flavor: 'antigravity', machineId: 'machine', hostPid: process.pid,
            parentSessionId: 'root-parent', capabilities: { delegationRoutes: 1 } } as Metadata;
        const tracked: TrackedSession = { happySessionId: 'indep-child', pid: process.pid, startedBy: 'daemon',
            encryption, happySessionMetadataFromLocalWebhook: childMeta };
        const runtime = await createDaemonDelegationRuntime({
            directory, machineId: 'machine', serverUrl: 'https://relay.test', token: 'token',
            api: { createCodexSessionGrant: vi.fn() },
            machineClient: {
                isConnected: () => true,
                callSessionRpc: vi.fn(async () => ({ agent: 'antigravity', permissionMode: 'default', hostPid: process.pid })) as any,
            },
            findSession: id => id === 'indep-child' ? tracked : undefined,
            fetchSnapshot: async () => ({ metadata: childMeta, agentState: null }),
            spawn: vi.fn(),
            retainRecoveredSession: vi.fn(),
            isLinkedChild: id => id === 'indep-child',
        });
        const response = await runtime.handle({
            action: 'start',
            parentSessionId: 'indep-child',
            protocolVersion: 3,
            requestId: 'depth-2-attempt',
            intent: 'explicit',
            route: { agent: 'codex' },
            prompt: 'Should be blocked at depth 1',
            wait: false,
        });
        expect(response).toMatchObject({ success: false, error: expect.stringContaining('Recursive delegation is disabled') });
        runtime.dispose();
    });

    it('binds machineClient receiver on callSessionRpc, verifies workspace binding, mounts+verifies frozen parent history, and persists attachedHistory only after ACK', async () => {
        vi.spyOn(process, 'kill').mockReturnValue(true);
        vi.mocked(axios.post).mockReset().mockResolvedValue({ status: 200, data: {} });
        mocks.waitForReady.mockReset().mockResolvedValue(undefined);
        const parentTracked: TrackedSession = { happySessionId: 'parent', pid: 111, startedBy: 'daemon',
            encryption: { encryptionKey: new Uint8Array(32).fill(1), encryptionVariant: 'legacy', seq: 0, metadataVersion: 1, agentStateVersion: 1 } };
        const childTracked: TrackedSession = { happySessionId: 'child', pid: 222, startedBy: 'daemon',
            encryption: { encryptionKey: new Uint8Array(32).fill(2), encryptionVariant: 'legacy', seq: 0, metadataVersion: 1, agentStateVersion: 1 } };
        const parentMetadata = { path: '/project', flavor: 'codex', machineId: 'machine', hostPid: 111 } as Metadata;
        const childMetadata = { path: '/project--paws-task1', flavor: 'antigravity', machineId: 'machine', hostPid: 222,
            parentSessionId: 'parent', delegatedTask: { taskId: 'task-one', parentSessionId: 'parent' }, portableContextProtocol: 1 } as Metadata;
        const archive = {
            snapshot: {
                version: 1 as const,
                id: '44444444-4444-4444-8444-444444444444',
                rootSessionId: 'parent',
                sourceSessionId: 'parent',
                heads: [{ sessionId: 'parent', afterSeq: 0, throughSeq: 2 }],
                items: [{ id: 'parent/1/0', sourceSessionId: 'parent', seq: 1, role: 'user' as const, text: 'hello' }],
            },
            blobKeys: {},
        };
        const { createHash } = await import('node:crypto');
        const sha = createHash('sha256').update(JSON.stringify(archive)).digest('hex');

        // Use a real class instance that inspects `this.socket` inside callSessionRpc —
        // passing callSessionRpc unbound would immediately throw TypeError!
        const rpcCalls: string[] = [];
        let failVerify = false;
        class StatefulMachineClient {
            private readonly socket = { connected: true };
            isConnected() { return this.socket.connected; }
            async callSessionRpc<T>(_id: string, _enc: unknown, method: string, body: unknown): Promise<T> {
                if (!this.socket?.connected) throw new Error('Unbound receiver lost socket');
                rpcCalls.push(method);
                if (method === 'delegation-prepare') return { model: 'native-neon', effort: 'high' } as T;
                if (method === 'portable-context-upload') {
                    const req = body as { action: string };
                    if (req.action === 'append') return { success: true } as T;
                    return {
                        success: true,
                        descriptor: {
                            version: 1, id: archive.snapshot.id, sha256: sha,
                            rootSessionId: 'parent', sourceSessionId: 'parent', heads: archive.snapshot.heads,
                        },
                    } as T;
                }
                if (method === 'portable-context-verify') {
                    if (failVerify) throw new Error('thread_read probe failed');
                    return { verified: true, snapshotId: archive.snapshot.id, sha256: sha, total: 1 } as T;
                }
                return { success: true } as T;
            }
        }

        const verifyWorkspace = vi.fn(async () => {});
        const coordinator = {} as Awaited<ReturnType<typeof createDelegationService>>;
        mocks.createService.mockResolvedValue(coordinator);
        await createDaemonDelegationRuntime({
            directory: '/private-test/delegation', machineId: 'machine', serverUrl: 'https://relay.test', token: 'relay-test-token',
            verifyWorkspace,
            api: { createCodexSessionGrant: vi.fn(async () => ({ grant: 'g' })) },
            machineClient: new StatefulMachineClient() as unknown as Pick<ApiMachineClient, 'callSessionRpc' | 'isConnected'>,
            findSession: id => id === 'parent' ? parentTracked : id === 'child' ? childTracked : undefined,
            fetchSnapshot: async id => id === 'parent' ? { metadata: parentMetadata, agentState: null } : { metadata: childMetadata, agentState: null },
            spawn: vi.fn(async () => ({ type: 'success' as const, sessionId: 'child' })),
            retainRecoveredSession: vi.fn(),
        });
        const deps = (mocks.createService.mock.calls.at(-1)![0] as Parameters<typeof createDelegationService>[0]).deps;
        const persistAttachedHistory = vi.fn(async () => {});
        const workspace = { mode: 'worktree' as const, directory: '/project--paws-task1', sourceDirectory: '/project', worktreeRoot: '/project--paws-task1', branch: 'paws/task-1', baseCommit: 'abcdef1' };
        const events: string[] = [];
        const assertCurrent = vi.fn(async () => { events.push('assertCurrent'); });
        const assertActive = vi.fn(() => { events.push('assertActive'); });
        verifyWorkspace.mockImplementation(async () => { events.push('verifyWorkspace'); });
        vi.mocked(axios.post).mockImplementation(async () => { events.push('axios.post'); return { status: 200, data: {} }; });
        const sendOptions: DelegationSendOptions = {
            agent: 'antigravity', permissionMode: 'yolo', model: 'Neon', effort: 'high',
            expectedDirectory: workspace.directory, workspace,
            attachedHistory: { archive, sha256: sha },
            delegation: binding,
            persistPrepared: vi.fn(async () => {}),
            persistAttachedHistory,
            assertCurrent,
            assertActive,
        };

        await deps.send('child', 'Run in worktree', localId, sendOptions);
        expect(verifyWorkspace).toHaveBeenCalledWith({ workspace, actualDirectory: workspace.directory, expectBranch: true });
        expect(rpcCalls).toEqual(['delegation-prepare', 'portable-context-upload', 'portable-context-upload', 'portable-context-verify']);
        expect(persistAttachedHistory).toHaveBeenCalledWith(expect.objectContaining({ snapshotId: archive.snapshot.id, sha256: sha, itemCount: 1 }));
        expect(axios.post).toHaveBeenCalledTimes(1);
        // Final pre-delivery order must have async assertCurrent BEFORE final verifyWorkspace, followed synchronously by assertActive -> axios.post!
        expect(events.slice(-4)).toEqual(['assertCurrent', 'verifyWorkspace', 'assertActive', 'axios.post']);
        // Encrypted delegated payload includes expectedPortableContext so the child enforces the mounted epoch on delivery.
        const { decodeBase64, decrypt } = await import('@/api/encryption');
        const postedBody = vi.mocked(axios.post).mock.calls[0][1] as { messages: Array<{ content: string }> };
        const decryptedPayload = decrypt(childTracked.encryption!.encryptionKey, childTracked.encryption!.encryptionVariant, decodeBase64(postedBody.messages[0].content)) as { meta?: { expectedPortableContext?: unknown } };
        expect(decryptedPayload.meta?.expectedPortableContext).toEqual({ snapshotId: archive.snapshot.id, sha256: sha });

        // Synchronous assertActive rejection right before POST aborts without posting.
        vi.mocked(axios.post).mockClear();
        assertActive.mockImplementationOnce(() => { throw new Error('Cancelled right before POST'); });
        await expect(deps.send('child', 'Run in worktree', localId, sendOptions)).rejects.toThrow('Cancelled right before POST');
        expect(axios.post).not.toHaveBeenCalled();

        // If verification fails, never persist attachedHistory and never post turn 1.
        vi.mocked(axios.post).mockClear();
        persistAttachedHistory.mockClear();
        failVerify = true;
        await expect(deps.send('child', 'Run in worktree', localId, sendOptions)).rejects.toMatchObject({ notDispatched: true });
        expect(persistAttachedHistory).not.toHaveBeenCalled();
        expect(axios.post).not.toHaveBeenCalled();

        // Revision (version 2) must STILL verify bound branch (expectBranch: true) both initially AND right before POST.
        failVerify = false;
        verifyWorkspace.mockClear();
        vi.mocked(axios.post).mockClear();
        const rev2Binding = { ...binding, version: 2, requestId: 'req-v2' };
        const { delegationLocalId } = await import('./delegation/journal');
        await deps.send('child', 'Revision 2 in worktree', delegationLocalId(rev2Binding), {
            ...sendOptions,
            attachedHistory: undefined,
            delegation: rev2Binding,
        });
        expect(verifyWorkspace).toHaveBeenCalledTimes(2);
        expect(verifyWorkspace).toHaveBeenLastCalledWith({ workspace, actualDirectory: workspace.directory, expectBranch: true });

        // Branch drift occurring AFTER delegation-prepare (right before HTTP POST) must abort before axios.post!
        vi.mocked(axios.post).mockClear();
        verifyWorkspace.mockResolvedValueOnce(undefined).mockRejectedValueOnce(new Error('Delegated worktree branch mismatch'));
        await expect(deps.send('child', 'Branch drifted mid-prepare', delegationLocalId(rev2Binding), {
            ...sendOptions,
            attachedHistory: undefined,
            delegation: rev2Binding,
        })).rejects.toMatchObject({ notDispatched: true });
        expect(axios.post).not.toHaveBeenCalled();
        verifyWorkspace.mockReset().mockResolvedValue(undefined);

        // If parent's portableContextBoundary changes mid-mount (e.g. /clear after freeze), abort before persistAttachedHistory and HTTP POST.
        vi.mocked(axios.post).mockClear();
        persistAttachedHistory.mockClear();
        const clearParentMeta = {
            ...parentMetadata,
            portableContextBoundary: { id: '88888888-8888-4888-8888-888888888888', afterSeq: 5 },
        } as Metadata;
        let cleared = false;
        await createDaemonDelegationRuntime({
            directory: '/private-test/delegation', machineId: 'machine', serverUrl: 'https://relay.test', token: 'relay-test-token',
            verifyWorkspace,
            api: { createCodexSessionGrant: vi.fn(async () => ({ grant: 'g' })) },
            machineClient: new StatefulMachineClient() as unknown as Pick<ApiMachineClient, 'callSessionRpc' | 'isConnected'>,
            findSession: id => id === 'parent' ? parentTracked : id === 'child' ? childTracked : undefined,
            fetchSnapshot: async id => {
                if (id === 'parent') {
                    return { metadata: cleared ? clearParentMeta : parentMetadata, agentState: null };
                }
                return { metadata: childMetadata, agentState: null };
            },
            spawn: vi.fn(async () => ({ type: 'success' as const, sessionId: 'child' })),
            retainRecoveredSession: vi.fn(),
        });
        const clearedDeps = (mocks.createService.mock.calls.at(-1)![0] as Parameters<typeof createDelegationService>[0]).deps;
        cleared = true;
        await expect(clearedDeps.send('child', 'Stale history must abort', localId, {
            ...sendOptions,
            attachedHistory: {
                archive,
                sha256: sha,
                parentAuthority: {
                    parentId: 'parent',
                    initialBoundaryJson: 'null',
                    initialDescriptorJson: 'null',
                    initialSavedBoundaryJson: 'null',
                    initialPublishedDescriptorJson: 'null',
                },
            },
        })).rejects.toMatchObject({ notDispatched: true });
        expect(persistAttachedHistory).not.toHaveBeenCalled();
        expect(axios.post).not.toHaveBeenCalled();
    });

    it('enforces blind read-only permissions (Codex read-only & AGY readOnly ACK), strips parent system prompt, and allows cross-agent read-only from default parent', async () => {
        const parentKey = new Uint8Array(32).fill(5);
        const childKey = new Uint8Array(32).fill(6);
        const parentMetadata = {
            machineId: 'machine', path: '/workspace', host: 'h', flavor: 'antigravity', hostPid: process.pid,
        } as Metadata;
        const codexChildMeta = {
            machineId: 'machine', path: '/workspace', host: 'h', flavor: 'codex', hostPid: process.pid,
            parentSessionId: 'parent', delegatedTask: { taskId: 'blind-t1', parentSessionId: 'parent' },
        } as Metadata;
        const agyChildMeta = {
            machineId: 'machine', path: '/workspace', host: 'h', flavor: 'antigravity', hostPid: process.pid,
            parentSessionId: 'parent', delegatedTask: { taskId: 'blind-t2', parentSessionId: 'parent' },
        } as Metadata;
        const parentTracked = {
            startedBy: 'daemon' as const, happySessionId: 'parent', pid: process.pid,
            happySessionMetadataFromLocalWebhook: parentMetadata,
            encryption: { encryptionKey: parentKey, encryptionVariant: 'dataKey' as const, seq: 1, metadataVersion: 1, agentStateVersion: 1 },
        };
        const codexChildTracked = {
            startedBy: 'daemon' as const, happySessionId: 'child-codex', pid: process.pid,
            happySessionMetadataFromLocalWebhook: codexChildMeta,
            encryption: { encryptionKey: childKey, encryptionVariant: 'dataKey' as const, seq: 1, metadataVersion: 1, agentStateVersion: 1 },
        };
        const agyChildTracked = {
            startedBy: 'daemon' as const, happySessionId: 'child-agy', pid: process.pid,
            happySessionMetadataFromLocalWebhook: agyChildMeta,
            encryption: { encryptionKey: childKey, encryptionVariant: 'dataKey' as const, seq: 1, metadataVersion: 1, agentStateVersion: 1 },
        };

        const preparePayloads: Array<{ sessionId: string; payload: unknown }> = [];
        let ackCodexReadOnly = false;
        let ackAgyReadOnly = false;
        const machineClient = {
            isConnected: () => true,
            callSessionRpc: vi.fn(async (sessionId: string, _enc: unknown, method: string, payload: unknown) => {
                if (method === 'delegation-context') {
                    return { agent: 'antigravity', permissionMode: 'default', appendSystemPrompt: 'PARENT SECRET BIAS', hostPid: process.pid };
                }
                if (method === 'delegation-prepare') {
                    preparePayloads.push({ sessionId, payload });
                    if (sessionId === 'child-agy') {
                        return { model: 'gemini-4-neon', ...(ackAgyReadOnly ? { readOnly: true } : {}) };
                    }
                    return { model: 'gpt-6.3', effort: 'high', ...(ackCodexReadOnly ? { readOnly: true } : {}) };
                }
                return { success: true };
            }),
        };

        vi.mocked(axios.post).mockReset().mockResolvedValue({ data: {} });
        await createDaemonDelegationRuntime({
            directory: '/private-test/delegation', machineId: 'machine', serverUrl: 'https://relay.test', token: 'relay-test-token',
            api: { createCodexSessionGrant: vi.fn(async () => ({ grant: 'g' })) },
            machineClient: machineClient as unknown as Pick<ApiMachineClient, 'callSessionRpc' | 'isConnected'>,
            findSession: id => id === 'parent' ? parentTracked : id === 'child-codex' ? codexChildTracked : id === 'child-agy' ? agyChildTracked : undefined,
            fetchSnapshot: async id => {
                if (id === 'parent') return { metadata: parentMetadata, agentState: null };
                if (id === 'child-codex') return { metadata: codexChildMeta, agentState: null };
                return { metadata: agyChildMeta, agentState: null };
            },
            spawn: vi.fn(async () => ({ type: 'success' as const, sessionId: 'child-codex' })),
            retainRecoveredSession: vi.fn(),
        });
        const deps = (mocks.createService.mock.calls.at(-1)![0] as Parameters<typeof createDelegationService>[0]).deps;
        const { delegationLocalId } = await import('./delegation/journal');
        const { decodeBase64, decrypt } = await import('@/api/encryption');

        // 1. Default Antigravity parent CAN spawn read-only Codex blind reviewer!
        const codexRole = { id: 'r1', name: 'R', description: 'D', agent: 'codex' as const, autoDelegate: false, createdAt: 1, updatedAt: 1 };
        await expect(deps.spawn({ id: 'parent', agent: 'antigravity', directory: '/workspace', permissionMode: 'default' }, codexRole, {}, { readOnly: true }))
            .resolves.toBe('child-codex');

        // 2a. Codex blind send FAILS LOUDLY if worker does not acknowledge readOnly: true!
        const codexBinding = { taskId: 'blind-t1', parentSessionId: 'parent', requestId: 'req-1', version: 1, nonce: 'a'.repeat(64) };
        await expect(deps.send('child-codex', 'Blind prompt', delegationLocalId(codexBinding), {
            agent: 'codex',
            permissionMode: 'yolo',
            readOnly: true,
            stripParentSystemPrompt: true,
            appendSystemPrompt: 'PARENT SECRET BIAS',
            delegation: codexBinding,
            persistPrepared: vi.fn(async () => {}),
            assertCurrent: vi.fn(async () => {}),
        })).rejects.toThrow(/read-only enforcement/i);
        expect(axios.post).not.toHaveBeenCalled();

        // 2b. Once Codex worker returns readOnly: true ACK, delivery succeeds with permissionMode='read-only' and stripped prompt!
        ackCodexReadOnly = true;
        await deps.send('child-codex', 'Blind prompt', delegationLocalId(codexBinding), {
            agent: 'codex',
            permissionMode: 'yolo',
            readOnly: true,
            stripParentSystemPrompt: true,
            appendSystemPrompt: 'PARENT SECRET BIAS',
            delegation: codexBinding,
            persistPrepared: vi.fn(async () => {}),
            assertCurrent: vi.fn(async () => {}),
        });
        expect(preparePayloads.at(-1)).toEqual({ sessionId: 'child-codex', payload: { model: undefined, permissionMode: 'read-only', readOnly: true } });
        const posted = vi.mocked(axios.post).mock.calls[0][1] as { messages: Array<{ content: string }> };
        const decrypted = decrypt(childKey, 'dataKey', decodeBase64(posted.messages[0].content)) as { meta?: Record<string, unknown> };
        expect(decrypted.meta?.permissionMode).toBe('read-only');
        expect(decrypted.meta?.appendSystemPrompt).toBeUndefined();

        // 3. Antigravity blind send FAILS LOUDLY if worker does not acknowledge readOnly: true!
        const agyBinding = { taskId: 'blind-t2', parentSessionId: 'parent', requestId: 'req-2', version: 1, nonce: 'b'.repeat(64) };
        vi.mocked(axios.post).mockClear();
        await expect(deps.send('child-agy', 'Blind prompt AGY', delegationLocalId(agyBinding), {
            agent: 'antigravity',
            permissionMode: 'bypassPermissions',
            readOnly: true,
            stripParentSystemPrompt: true,
            delegation: agyBinding,
            persistPrepared: vi.fn(async () => {}),
            assertCurrent: vi.fn(async () => {}),
        })).rejects.toThrow(/read-only enforcement/i);
        expect(axios.post).not.toHaveBeenCalled();

        // 4. Once Antigravity worker returns readOnly: true ACK, delivery succeeds with permissionMode='default'!
        ackAgyReadOnly = true;
        await deps.send('child-agy', 'Blind prompt AGY', delegationLocalId(agyBinding), {
            agent: 'antigravity',
            permissionMode: 'bypassPermissions',
            readOnly: true,
            stripParentSystemPrompt: true,
            delegation: agyBinding,
            persistPrepared: vi.fn(async () => {}),
            assertCurrent: vi.fn(async () => {}),
        });
        expect(preparePayloads.at(-1)).toEqual({
            sessionId: 'child-agy',
            payload: { model: undefined, permissionMode: 'default', readOnly: true },
        });
        expect(axios.post).toHaveBeenCalledTimes(1);
    });
});
