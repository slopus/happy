import { afterEach, describe, expect, it, vi } from 'vitest';
import { EventEmitter } from 'node:events';
import { mkdtempSync, readFileSync, readdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createEnvelope, DelegatedTaskSchema, DelegationRoleV1Schema, type DelegationRoleInput } from '@slopus/happy-wire';
import { createDelegationService, DelegationDeliveryError, type DelegationDependencies, type DelegationParent, type DelegationSendOptions } from './service';
import { createDelegationReporter, DELEGATION_REPORTER_ENV, parseDelegationReporterDescriptor, readDelegationReports } from './journal';
import { writeDelegationJson } from './store';

type Reporter = ReturnType<typeof createDelegationReporter>;
type Sent = { child: string; options: DelegationSendOptions; localId: string; prompt: string; reporter: Reporter };
const role: DelegationRoleInput = { id: 'writer', name: 'Writer', description: 'Write verified documentation.', agent: 'antigravity', model: 'Neon', autoDelegate: true };
const directories: string[] = [];
const disposers: Array<() => void> = [];
afterEach(() => { for (const dispose of disposers.splice(0)) dispose(); for (const directory of directories.splice(0)) rmSync(directory, { recursive: true, force: true }); });
function deferred<T>() { let resolve!: (value: T) => void; const promise = new Promise<T>(r => { resolve = r; }); return { promise, resolve }; }
async function fixture(waitTimeoutMs = 1000, idleSleepTimeoutMs?: number) {
    const directory = mkdtempSync(join(tmpdir(), 'paws-delegation-service-')); directories.push(directory);
    const parent: DelegationParent = { id: 'parent-one', agent: 'codex', directory: '/project', permissionMode: 'read-only', accountProfileId: 'private-account-reference', delegationRoutes: true };
    const alive = new Set<string>(); const reporters = new Map<string, Reporter>(); const sent: Sent[] = []; const events = new EventEmitter();
    let sendError: Error | undefined;
    let skipAttachedHistoryAck = false;
    let prepare: (() => Promise<void>) | undefined;
    let afterAssert: (() => Promise<void>) | undefined;
    const deps: DelegationDependencies = {
        resolveParent: vi.fn(async id => ({ ...parent, id })),
        spawn: vi.fn(async (_parent, _role, environment) => {
            const child = `child-${reporters.size + 1}`; alive.add(child);
            reporters.set(child, createDelegationReporter({ descriptor: parseDelegationReporterDescriptor(environment[DELEGATION_REPORTER_ENV])!, sessionId: child }));
            return child;
        }),
        send: vi.fn(async (child, prompt, localId, options: DelegationSendOptions) => {
            await prepare?.();
            if (options.attachedHistory && !skipAttachedHistoryAck) {
                await options.persistAttachedHistory?.({
                    snapshotId: options.attachedHistory.archive.snapshot.id,
                    sha256: options.attachedHistory.sha256,
                    sourceSessionId: options.delegation.parentSessionId,
                    itemCount: options.attachedHistory.archive.snapshot.items.length,
                    attachmentCount: options.attachedHistory.archive.snapshot.items.reduce((sum: number, item) => sum + (item.attachments?.length ?? 0), 0),
                });
            }
            await options.assertCurrent();
            await afterAssert?.();
            const reporter = reporters.get(child)!;
            if (sendError instanceof DelegationDeliveryError) throw sendError;
            expect(reporter.acceptMessage({ localId, meta: { delegation: options.delegation } })).toBe(true);
            const value = { child, options, localId, prompt, reporter }; sent.push(value); events.emit('sent', value);
            if (sendError) throw sendError;
            return { model: 'gemini-neon-actual', effort: 'high' };
        }),
        cancel: vi.fn(async () => {}), retire: vi.fn(async () => {}), isChildAlive: child => alive.has(child), publish: vi.fn(async () => {}),
    };
    const service = await createDelegationService({
        directory, deps, waitTimeoutMs,
        ...(idleSleepTimeoutMs !== undefined ? { idleSleepTimeoutMs } : {}),
    }); disposers.push(service.dispose);
    await service.handle({ action: 'roles-save', parentSessionId: parent.id, role });
    return { directory, parent, alive, deps, service, reporters, sent,
        setSendError(error: Error | undefined) { sendError = error; },
        setSkipAttachedHistoryAck(value: boolean) { skipAttachedHistoryAck = value; },
        setPrepare(value: () => Promise<void>) { prepare = value; },
        setAfterAssert(value: () => Promise<void>) { afterAssert = value; },
        async nextSent(index = 0): Promise<Sent> {
            if (sent[index]) return sent[index];
            return new Promise(resolve => {
                const listener = () => { if (sent[index]) { events.off('sent', listener); resolve(sent[index]); } };
                events.on('sent', listener);
            });
        },
    };
}
function startTurn(sent: Sent) {
    const turn = `turn-${sent.options.delegation.version}`;
    sent.reporter.observe(createEnvelope('agent', { t: 'turn-start', localIds: [sent.localId] }, { turn }));
    return turn;
}
function finish(sent: Sent, text = '# Result', status: 'completed' | 'failed' | 'cancelled' = 'completed') {
    const turn = startTurn(sent);
    if (text) sent.reporter.observe(createEnvelope('agent', { t: 'text', text }, { turn }));
    sent.reporter.observe(createEnvelope('agent', { t: 'turn-end', status }, { turn }));
}
describe('persistent delegation coordinator', () => {
    it('requires authenticated confirmation and dispatches one read-only review with the frozen parent', async () => {
        const f = await fixture();
        const archive = {
            snapshot: {
                version: 1 as const,
                id: '44444444-4444-4444-8444-444444444444',
                rootSessionId: f.parent.id,
                sourceSessionId: f.parent.id,
                heads: [{ sessionId: f.parent.id, afterSeq: 0, throughSeq: 1 }],
                items: [{ id: `${f.parent.id}/1/0`, sourceSessionId: f.parent.id, seq: 1, role: 'user' as const, text: 'hi' }],
            },
            blobKeys: {},
        };
        f.deps.prepareAttachedHistory = vi.fn(async () => ({
            archive: archive,
            sha256: 'd'.repeat(64),
            summary: { snapshotId: archive.snapshot.id, sha256: 'd'.repeat(64), sourceSessionId: f.parent.id, itemCount: 1, attachmentCount: 0 },
            previewText: 'map',
            parentId: f.parent.id,
            parentAuthority: {
                parentId: f.parent.id,
                initialBoundaryJson: 'null',
                initialDescriptorJson: 'null',
                initialSavedBoundaryJson: 'null',
                initialPublishedDescriptorJson: 'null',
            },
        }));
        const request = {
            action: 'start' as const, protocolVersion: 4 as const, requestId: 'proposal', parentSessionId: f.parent.id,
            intent: 'explicit' as const, title: 'Review', prompt: 'Inspect only', attachParentHistory: true,
            route: { agent: 'codex' as const, model: 'gpt-6.3-astra', effort: 'max' },
            steward: { work: 'review' as const, project: f.parent.directory, connection: 'codex' as const, profileId: f.parent.accountProfileId! },
        };
        const human = { authority: 'human-app' as const };
        expect((await f.service.handle(request, undefined, { authority: 'agent-mcp' })).success).toBe(false);
        expect((await f.service.handle({ ...request, steward: { ...request.steward, project: '/wrong' } }, undefined, human)).success).toBe(false);
        expect(f.deps.spawn).not.toHaveBeenCalled();
        expect(f.service.hasStewardAssignment(f.parent.id, request.requestId)).toBe(false);
        const result = await f.service.handle(request, undefined, human);
        expect(result.success).toBe(true);
        expect(f.service.hasStewardAssignment(f.parent.id, request.requestId)).toBe(true);
        expect(f.service.hasStewardAssignment('other', request.requestId)).toBe(false);
        expect(f.service.hasStewardAssignment(f.parent.id, 'wrong')).toBe(false);
        const sent = await f.nextSent();
        expect(sent.options).toMatchObject({ readOnly: true, permissionMode: 'read-only', model: 'gpt-6.3-astra',
            effort: 'max', stewardBinding: { connection: 'codex', profileId: f.parent.accountProfileId } });
        expect(sent.options.attachedHistory?.archive).toEqual(archive);
        expect((await f.service.handle(request, undefined, human)).taskId).toBe(result.taskId);
        const changed = await f.service.handle({ ...request, prompt: 'Different task' }, undefined, human);
        expect(changed.success).toBe(false);
        expect(f.deps.send).toHaveBeenCalledTimes(1);
    });

    it('shares machine and session CRUD with stable generated IDs and never executes a created role', async () => {
        const f = await fixture(); vi.mocked(f.deps.resolveParent).mockClear();
        const created = await f.service.handleRoles({ action: 'create', role: {
            name: role.name, description: 'A separate role with the same display name', agent: 'antigravity',
        } });
        expect(created.success).toBe(true);
        expect(created.role).toMatchObject({ name: role.name, autoDelegate: false });
        expect(created.role?.id).not.toBe(role.id);
        expect(created.role?.model).toBeUndefined();
        expect(f.deps.resolveParent).not.toHaveBeenCalled();
        expect(f.deps.spawn).not.toHaveBeenCalled(); expect(f.deps.send).not.toHaveBeenCalled();
        const id = created.role!.id;
        expect((await f.service.handleRoles({ action: 'create', role: { ...role, id } })).success).toBe(false);
        expect((await f.service.handleRoles({ action: 'update', roleId: 'missing', patch: { name: 'Do not upsert' } })).success).toBe(false);
        const updated = await f.service.handle({ action: 'roles-update', parentSessionId: f.parent.id, protocolVersion: 2, roleId: id, patch: { name: 'Updated by conversation' } });
        expect(updated.role).toMatchObject({ id, name: 'Updated by conversation', createdAt: created.role!.createdAt });
        expect((await f.service.handleRoles({ action: 'list' })).roles?.find(item => item.id === id)?.name).toBe('Updated by conversation');
        await f.service.handleRoles({ action: 'delete', roleId: id });
        expect((await f.service.handle({ action: 'roles-list', parentSessionId: f.parent.id })).roles?.map(item => item.id)).toEqual([role.id]);
        expect(JSON.parse(readFileSync(join(f.directory, 'roles.json'), 'utf8'))).toHaveLength(1);
    });

    it('clears native defaults with a patch without changing the stable role ID', async () => {
        const f = await fixture();
        await f.service.handleRoles({ action: 'update', roleId: role.id, patch: { effort: 'high' } });
        const cleared = await f.service.handleRoles({ action: 'update', roleId: role.id, patch: { model: null, effort: null } });
        expect(cleared.role?.id).toBe(role.id); expect(cleared.role?.model).toBeUndefined(); expect(cleared.role?.effort).toBeUndefined();
        expect((await f.service.handleRoles({ action: 'update', roleId: role.id, patch: { id: 'replacement' } } as any)).success).toBe(false);
    });

    it('selects the client response protocol independently from the worker execution capability', async () => {
        const f = await fixture();
        const defaults = await f.service.handleRoles({ action: 'create', role: { name: 'Native defaults', description: 'Use native defaults', agent: 'codex' } });
        // Even on a new worker, an old App must receive a fully parseable V1 list.
        const legacy = await f.service.handle({ action: 'roles-list', parentSessionId: f.parent.id });
        expect(DelegationRoleV1Schema.array().parse(legacy.roles).map(item => item.id)).toEqual([role.id]);
        f.parent.delegationRoutes = false;
        expect((await f.service.handle({ action: 'roles-list', parentSessionId: f.parent.id })).roles?.map(item => item.id)).toEqual([role.id]);
        expect((await f.service.handle({ action: 'start', parentSessionId: f.parent.id, protocolVersion: 2, requestId: 'old-default', roleId: defaults.role!.id, prompt: 'Draft' })).error).toContain('updated parent worker');
        expect((await f.service.handle({ action: 'start', parentSessionId: f.parent.id, protocolVersion: 2, requestId: 'old-route', route: { agent: 'codex' }, intent: 'explicit', prompt: 'Draft' })).success).toBe(false);
        expect(f.deps.spawn).not.toHaveBeenCalled();
        expect((await f.service.handleRoles({ action: 'list' })).roles).toHaveLength(2);
        // A new client can read/configure complete roles without native execution support.
        expect((await f.service.handle({ action: 'roles-list', parentSessionId: f.parent.id, protocolVersion: 2 })).roles).toHaveLength(2);
        expect((await f.service.handle({ action: 'roles-update', parentSessionId: f.parent.id, protocolVersion: 2,
            roleId: defaults.role!.id, patch: { name: 'Edited on old worker' } })).role?.name).toBe('Edited on old worker');
        f.parent.delegationRoutes = true;
        expect((await f.service.handle({ action: 'roles-list', parentSessionId: f.parent.id, protocolVersion: 2 })).roles).toHaveLength(2);
    });

    it('rejects V2-only execution before creating or dispatching an unrepresentable V1 task', async () => {
        const f = await fixture();
        const defaults = await f.service.handleRoles({ action: 'create', role: { name: 'Native defaults', description: 'Use native defaults', agent: 'codex' } });
        expect((await f.service.handle({ action: 'start', parentSessionId: f.parent.id, requestId: 'v1-route',
            route: { agent: 'antigravity', model: 'Neon' }, intent: 'explicit', prompt: 'Draft' })).error).toContain('protocolVersion 2');
        expect((await f.service.handle({ action: 'start', parentSessionId: f.parent.id, requestId: 'v1-default',
            roleId: defaults.role!.id, prompt: 'Draft' })).error).toContain('protocolVersion 2');
        expect(f.deps.spawn).not.toHaveBeenCalled(); expect(f.deps.send).not.toHaveBeenCalled();
        expect(readdirSync(join(f.directory, 'tasks'))).toEqual([]);
    });

    it('enforces automatic intent against the saved role policy before creating a child', async () => {
        const f = await fixture();
        await f.service.handleRoles({ action: 'update', roleId: role.id, patch: { autoDelegate: false } });
        const common = { action: 'start' as const, parentSessionId: f.parent.id, protocolVersion: 2 as const, prompt: 'Draft', intent: 'automatic' as const };
        expect((await f.service.handle({ ...common, requestId: 'auto-off', roleId: role.id })).error).toContain('Automatic delegation is disabled');
        expect((await f.service.handle({ ...common, requestId: 'auto-route', route: { agent: 'antigravity' } })).success).toBe(false);
        expect(f.deps.spawn).not.toHaveBeenCalled();
        await f.service.handleRoles({ action: 'update', roleId: role.id, patch: { autoDelegate: true } });
        const started = await f.service.handle({ ...common, requestId: 'auto-on', roleId: role.id });
        const sent = await f.nextSent(); finish(sent);
        const read = await f.service.handle({ action: 'read', parentSessionId: f.parent.id, protocolVersion: 2, taskId: started.taskId! });
        expect(read.task?.history[0].intent).toBe('automatic');
        expect((await f.service.handle({ ...common, requestId: 'auto-revise', taskId: started.taskId! })).success).toBe(false);
    });

    it('uses a temporary native-default route without saving a role and revises the same resolved worker', async () => {
        const f = await fixture();
        const started = await f.service.handle({ action: 'start', parentSessionId: f.parent.id, protocolVersion: 2, requestId: 'one-off',
            route: { agent: 'antigravity' }, intent: 'explicit', prompt: 'Draft once' });
        expect(f.service.hasStewardAssignment(f.parent.id, 'one-off')).toBe(false);
        const first = await f.nextSent();
        expect(first.options.model).toBeUndefined(); expect(first.options.effort).toBeUndefined();
        expect((await f.service.handle({ action: 'cancel', parentSessionId: f.parent.id, taskId: started.taskId! })).error).toContain('protocolVersion 2');
        expect(f.deps.cancel).not.toHaveBeenCalled();
        finish(first, 'One-off result');
        const read = await f.service.handle({ action: 'read', parentSessionId: f.parent.id, protocolVersion: 2, taskId: started.taskId! });
        expect(read.task).toMatchObject({ model: 'gemini-neon-actual', effort: 'high' });
        expect(read.task?.roleId).toBeUndefined();
        expect((await f.service.handleRoles({ action: 'list' })).roles?.map(item => item.id)).toEqual([role.id]);
        expect((await f.service.handle({ action: 'start', parentSessionId: f.parent.id, requestId: 'v1-revision', taskId: started.taskId!, prompt: 'Old client revision' })).error).toContain('protocolVersion 2');
        expect(f.deps.send).toHaveBeenCalledTimes(1);
        const revised = await f.service.handle({ action: 'start', parentSessionId: f.parent.id, protocolVersion: 3, requestId: 'one-off-v2',
            taskId: started.taskId!, intent: 'explicit', prompt: 'Make that shorter' });
        const second = await f.nextSent(1);
        expect(second.child).toBe(first.child); expect(second.options).toMatchObject({ model: 'gemini-neon-actual', effort: 'high' });
        expect(revised.taskId).toBe(started.taskId); finish(second);
    });

    it('keeps a 200-character temporary title readable and reloadable without dispatching a retried request twice', async () => {
        const f = await fixture();
        const title = '临时任务'.repeat(50);
        const input = { action: 'start' as const, parentSessionId: f.parent.id, protocolVersion: 2 as const, requestId: 'long-temporary-title',
            title, route: { agent: 'antigravity' as const }, intent: 'explicit' as const, prompt: 'Draft once' };
        const started = await f.service.handle(input);
        expect(started.success).toBe(true); expect(started.task?.title).toBe(title); expect(started.task?.roleName.length).toBe(100);
        const sent = await f.nextSent(); finish(sent, 'Long title result');
        const result = await f.service.handle({ action: 'read', parentSessionId: f.parent.id, protocolVersion: 2, taskId: started.taskId! });
        expect(result).toMatchObject({ success: true, task: { title, roleName: title.slice(0, 100), status: 'completed' } });
        f.service.dispose();
        const reloaded = await createDelegationService({ directory: f.directory, deps: f.deps }); disposers.push(reloaded.dispose);
        const retried = await reloaded.handle(input);
        expect(retried).toMatchObject({ success: true, taskId: started.taskId, task: { title, version: 1, status: 'completed' } });
        expect(f.deps.spawn).toHaveBeenCalledTimes(1); expect(f.deps.send).toHaveBeenCalledTimes(1);
        const reread = await reloaded.handle({ action: 'read', parentSessionId: f.parent.id, protocolVersion: 2, taskId: started.taskId! });
        expect(reread.task?.result?.text).toBe('Long title result');
    });
    it('waits on a real root result, preserves model ACK and exposes only task-scoped data', async () => {
        const f = await fixture();
        const response = f.service.handle({ action: 'start', parentSessionId: f.parent.id, roleId: role.id, requestId: 'request-one', prompt: 'Write README.', context: 'Verified facts', wait: true });
        const sent = await f.nextSent(); finish(sent, '# Verified README');
        const result = await response;
        expect(result.task).toMatchObject({ status: 'completed', childSessionId: sent.child, result: { text: '# Verified README' } });
        expect(sent.options.permissionMode).toBe('read-only'); expect(sent.prompt).toContain('Verified facts');
        const read = await f.service.handle({ action: 'read', parentSessionId: f.parent.id, taskId: result.taskId! });
        expect(read.task?.model).toBe('gemini-neon-actual');
        expect((await f.service.handle({ action: 'read', parentSessionId: 'other-parent', taskId: result.taskId! })).success).toBe(false);
        const saved = readdirSync(join(f.directory, 'tasks')).map(name => readFileSync(join(f.directory, 'tasks', name), 'utf8')).join('');
        expect(saved).not.toContain('private-account-reference');
    });

    it('deduplicates concurrent retries and persists the request identity across daemon restart', async () => {
        const f = await fixture(); const input = { action: 'start' as const, parentSessionId: f.parent.id, roleId: role.id, requestId: 'request-one', prompt: 'Write README.' };
        const [one, two] = await Promise.all([f.service.handle(input), f.service.handle(input)]);
        const sent = await f.nextSent(); expect(one.taskId).toBe(two.taskId); expect(f.deps.spawn).toHaveBeenCalledTimes(1); expect(f.deps.send).toHaveBeenCalledTimes(1);
        expect((await f.service.handle({ ...input, prompt: 'Different instruction' })).success).toBe(false);
        finish(sent); await f.service.handle({ action: 'read', parentSessionId: f.parent.id, taskId: one.taskId! }); f.service.dispose();
        const restarted = await createDelegationService({ directory: f.directory, deps: f.deps }); disposers.push(restarted.dispose);
        expect((await restarted.handle(input)).task).toMatchObject({ id: one.taskId, status: 'completed', version: 1 });
        expect(f.deps.spawn).toHaveBeenCalledTimes(1); expect(f.deps.send).toHaveBeenCalledTimes(1);
    });

    it('reuses a live child for revisions and falls back to a fresh child with saved context once exited', async () => {
        const f = await fixture();
        const first = await f.service.handle({ action: 'start', parentSessionId: f.parent.id, roleId: role.id, requestId: 'request-one', prompt: 'First draft' });
        finish(await f.nextSent(), 'Version one'); await f.service.handle({ action: 'read', parentSessionId: f.parent.id, taskId: first.taskId! });
        await f.service.handle({ action: 'roles-delete', parentSessionId: f.parent.id, roleId: role.id });
        // Live child is reused while still online.
        const second = await f.service.handle({ action: 'start', parentSessionId: f.parent.id, taskId: first.taskId!, requestId: 'request-two', prompt: 'Make it shorter' });
        const next = await f.nextSent(1); expect(next.child).toBe((await f.nextSent()).child);
        finish(next, 'Version two');
        const result = await f.service.handle({ action: 'read', parentSessionId: f.parent.id, taskId: second.taskId! });
        expect(result.task?.history.map(item => item.result?.text)).toEqual(['Version one', 'Version two']);
        expect(f.deps.spawn).toHaveBeenCalledTimes(1);
        // Once the child sleeps/exits, revisions fall back to a fresh worker with saved context & frozen role snapshot.
        f.alive.clear();
        expect((await f.service.handle({ action: 'start', parentSessionId: f.parent.id, taskId: first.taskId!, requestId: 'request-three', prompt: 'Another revision' })).success).toBe(true);
        const rebuilt = await f.nextSent(2);
        expect(rebuilt.child).not.toBe(next.child);
        expect(rebuilt.prompt).toContain('First draft'); expect(rebuilt.prompt).toContain('Version two');
        expect(f.deps.spawn).toHaveBeenCalledTimes(2);
    });

    it.each(['completed', 'failed', 'cancelled'] as const)('retires a %s child after idle expiry only after persisting its terminal result', async status => {
        const f = await fixture(1000, 0);
        vi.mocked(f.deps.retire).mockImplementation(async (child, binding, turnId) => {
            const stored = JSON.parse(readFileSync(join(f.directory, 'tasks', `task-${binding.taskId}.json`), 'utf8'));
            expect(stored.versions[0]).toMatchObject({ status, result: { text: 'Durable result' } });
            expect(child).toBe('child-1'); expect(turnId).toBe('turn-1');
        });
        const waiting = f.service.handle({ action: 'start', parentSessionId: f.parent.id, roleId: role.id, requestId: 'terminal', prompt: 'Do task', wait: true });
        finish(await f.nextSent(), 'Durable result', status); await waiting;
        await vi.waitFor(() => expect(f.deps.retire).toHaveBeenCalledTimes(1));
    });

    it('does not retire waiting or uncertain delivery, and ignores an old child exit after a fresh revision starts', async () => {
        const f = await fixture();
        const first = await f.service.handle({ action: 'start', parentSessionId: f.parent.id, roleId: role.id, requestId: 'original', prompt: 'Do task' });
        const sent = await f.nextSent(); const turn = startTurn(sent); sent.reporter.waitingForInput(true, turn);
        await f.service.handle({ action: 'read', parentSessionId: f.parent.id, taskId: first.taskId! });
        expect(f.deps.retire).not.toHaveBeenCalled();
        sent.reporter.waitingForInput(false, turn); finish(sent, 'Original');
        await f.service.handle({ action: 'read', parentSessionId: f.parent.id, taskId: first.taskId! });
        // Mark old child unavailable before starting revision so a fresh child is spawned.
        f.alive.delete(sent.child);
        const next = await f.service.handle({ action: 'start', parentSessionId: f.parent.id, taskId: first.taskId!, requestId: 'revision', prompt: 'Revise' });
        const revised = await f.nextSent(1);
        await f.service.workerExited(sent.child);
        expect((await f.service.handle({ action: 'read', parentSessionId: f.parent.id, taskId: next.taskId! })).task).toMatchObject({ childSessionId: revised.child, status: 'starting' });
        expect(f.deps.retire).not.toHaveBeenCalledWith(revised.child, expect.anything(), expect.anything());
        const repeated = await f.service.handle({ action: 'start', parentSessionId: f.parent.id, roleId: role.id, requestId: 'original', prompt: 'Do task' });
        expect(repeated.task).toMatchObject({ version: 1, childSessionId: sent.child });
    });

    it('preserves completed results when retirement fails and retries on restart without dispatching work', async () => {
        const f = await fixture(1000, 0); vi.mocked(f.deps.retire).mockRejectedValue(new Error('Relay offline'));
        const response = f.service.handle({ action: 'start', parentSessionId: f.parent.id, roleId: role.id, requestId: 'retirement-failure', prompt: 'Do task', wait: true });
        finish(await f.nextSent(), 'Saved'); const result = await response;
        expect(result.task).toMatchObject({ status: 'completed', result: { text: 'Saved' } });
        await vi.waitFor(() => expect(f.deps.retire).toHaveBeenCalledTimes(1));
        f.service.dispose(); vi.mocked(f.deps.retire).mockResolvedValue(undefined);
        const restarted = await createDelegationService({ directory: f.directory, deps: f.deps, idleSleepTimeoutMs: 0 }); disposers.push(restarted.dispose);
        await vi.waitFor(() => expect(f.deps.retire).toHaveBeenCalledTimes(2));
        expect(f.deps.spawn).toHaveBeenCalledTimes(1); expect(f.deps.send).toHaveBeenCalledTimes(1);
        expect((await restarted.handle({ action: 'read', parentSessionId: f.parent.id, taskId: result.taskId! })).task?.result?.text).toBe('Saved');
    });

    it('retains the child identity of legacy same-child history during migration', async () => {
        const f = await fixture();
        const input = { action: 'start' as const, parentSessionId: f.parent.id, roleId: role.id, requestId: 'legacy-original', prompt: 'Legacy instruction' };
        const first = await f.service.handle(input); finish(await f.nextSent(), 'Legacy result');
        await f.service.handle({ action: 'read', parentSessionId: f.parent.id, taskId: first.taskId! });
        f.service.dispose();
        const file = join(f.directory, 'tasks', `task-${first.taskId}.json`);
        const stored = JSON.parse(readFileSync(file, 'utf8'));
        delete stored.versions[0].childSessionId; delete stored.versions[0].retirementRequested;
        writeDelegationJson(join(f.directory, 'tasks'), `task-${first.taskId}.json`, stored);
        f.alive.delete('child-1');
        const reloaded = await createDelegationService({ directory: f.directory, deps: f.deps }); disposers.push(reloaded.dispose);
        expect((await reloaded.handle(input)).task).toMatchObject({ version: 1, childSessionId: 'child-1', result: { text: 'Legacy result' } });
        await reloaded.handle({ action: 'start', parentSessionId: f.parent.id, taskId: first.taskId!, requestId: 'after-migration', prompt: 'Revise' });
        const next = await f.nextSent(1); expect(next.child).toBe('child-2');
        expect((await reloaded.handle(input)).task?.childSessionId).toBe('child-1');
    });

    it('rechecks an accepted retirement after worker exit, reconnect and restart to recover an unpersisted archive', async () => {
        const f = await fixture(1000, 0);
        const waiting = f.service.handle({ action: 'start', parentSessionId: f.parent.id, roleId: role.id, requestId: 'archive-ack', prompt: 'Do task', wait: true });
        finish(await f.nextSent(), 'Saved result'); const first = await waiting;
        await vi.waitFor(() => {
            const record = JSON.parse(readFileSync(join(f.directory, 'tasks', `task-${first.taskId}.json`), 'utf8'));
            expect(record.versions[0].retirementRequested).toBe(true);
        });
        vi.mocked(f.deps.retire).mockClear();
        await f.service.workerExited('child-1');
        await vi.waitFor(() => expect(f.deps.retire).toHaveBeenCalledTimes(1));
        await new Promise<void>(resolve => setImmediate(resolve));
        f.service.republish();
        await vi.waitFor(() => expect(f.deps.retire).toHaveBeenCalledTimes(2));
        f.service.dispose();
        const restarted = await createDelegationService({ directory: f.directory, deps: f.deps, idleSleepTimeoutMs: 0 }); disposers.push(restarted.dispose);
        await vi.waitFor(() => expect(f.deps.retire).toHaveBeenCalledTimes(3));
        expect((await restarted.handle({ action: 'read', parentSessionId: f.parent.id, taskId: first.taskId! })).task?.result?.text).toBe('Saved result');
        expect(f.deps.send).toHaveBeenCalledTimes(1);
    });

    it('does not repeat a positively confirmed archive on every reconnect', async () => {
        const f = await fixture(1000, 0); vi.mocked(f.deps.retire).mockResolvedValue({ archived: true });
        const waiting = f.service.handle({ action: 'start', parentSessionId: f.parent.id, roleId: role.id, requestId: 'confirmed-archive', prompt: 'Do task', wait: true });
        finish(await f.nextSent(), 'Saved'); const result = await waiting;
        await vi.waitFor(() => {
            const stored = JSON.parse(readFileSync(join(f.directory, 'tasks', `task-${result.taskId}.json`), 'utf8'));
            expect(stored.versions[0].retirementComplete).toBe(true);
        });
        f.service.republish(); await f.service.workerExited('child-1');
        await f.service.handle({ action: 'read', parentSessionId: f.parent.id, taskId: result.taskId! });
        expect(f.deps.retire).toHaveBeenCalledTimes(1);
    });

    it('consumes one worker-exit event that raced an in-flight retirement acknowledgement', async () => {
        const f = await fixture(1000, 0); const ack = deferred<void>();
        vi.mocked(f.deps.retire).mockImplementationOnce(() => ack.promise).mockResolvedValue({ archived: true });
        const waiting = f.service.handle({ action: 'start', parentSessionId: f.parent.id, roleId: role.id, requestId: 'exit-before-ack', prompt: 'Do task', wait: true });
        finish(await f.nextSent(), 'Saved'); const result = await waiting;
        await vi.waitFor(() => expect(f.deps.retire).toHaveBeenCalledTimes(1));
        await f.service.workerExited('child-1');
        expect(f.deps.retire).toHaveBeenCalledTimes(1);
        ack.resolve();
        await vi.waitFor(() => expect(f.deps.retire).toHaveBeenCalledTimes(2));
        await new Promise<void>(resolve => setImmediate(resolve));
        expect(f.deps.retire).toHaveBeenCalledTimes(2);
        expect((await f.service.handle({ action: 'read', parentSessionId: f.parent.id, taskId: result.taskId! })).task?.result?.text).toBe('Saved');
    });

    it('keeps cancellation pending until the bound child confirms cancelled', async () => {
        const f = await fixture();
        const first = await f.service.handle({ action: 'start', parentSessionId: f.parent.id, roleId: role.id, requestId: 'request-one', prompt: 'Write README.' });
        const sent = await f.nextSent(); const turn = startTurn(sent);
        const requested = await f.service.handle({ action: 'cancel', parentSessionId: f.parent.id, taskId: first.taskId! });
        expect(requested.task).toMatchObject({ status: 'running', cancelRequested: true });
        expect(f.deps.cancel).toHaveBeenCalledWith(sent.child, turn, sent.options.delegation);
        sent.reporter.observe(createEnvelope('agent', { t: 'turn-end', status: 'cancelled' }, { turn }));
        expect((await f.service.handle({ action: 'read', parentSessionId: f.parent.id, taskId: first.taskId! })).task?.status).toBe('cancelled');
    });

    it('stops input that was cancelled while the worker model was being prepared', async () => {
        const f = await fixture(); const entered = deferred<void>(); const release = deferred<void>();
        f.setPrepare(async () => { entered.resolve(); await release.promise; });
        const input = { action: 'start' as const, parentSessionId: f.parent.id, roleId: role.id, requestId: 'request-one', prompt: 'Write README.' };
        const waiting = f.service.handle({ ...input, wait: true });
        await entered.promise;
        const duplicate = await f.service.handle(input);
        await f.service.handle({ action: 'cancel', parentSessionId: f.parent.id, taskId: duplicate.taskId! });
        release.resolve();
        const result = await waiting;
        expect(result.task).toMatchObject({ status: 'cancelled', cancelRequested: true, resultAvailable: false });
        expect(f.sent).toHaveLength(0);
        expect(f.deps.cancel).toHaveBeenCalledWith('child-1', undefined, expect.objectContaining({ taskId: result.taskId, version: 1, requestId: 'request-one' }));
    });

    it('revalidates parent permissions after model preparation before input is enqueued', async () => {
        const f = await fixture(); const entered = deferred<void>(); const release = deferred<void>();
        f.setPrepare(async () => { entered.resolve(); await release.promise; });
        const waiting = f.service.handle({ action: 'start', parentSessionId: f.parent.id, roleId: role.id, requestId: 'request-one', prompt: 'Write README.', wait: true });
        await entered.promise; f.parent.permissionMode = 'default'; release.resolve();
        expect((await waiting).task).toMatchObject({ status: 'failed', error: expect.stringContaining('permissions or ownership changed') });
        expect(f.sent).toHaveLength(0);
    });

    it('accepts a binding-specific queued cancellation without inventing a root turn', async () => {
        const f = await fixture();
        const response = await f.service.handle({ action: 'start', parentSessionId: f.parent.id, roleId: role.id, requestId: 'request-one', prompt: 'Write README.' });
        const sent = await f.nextSent(); vi.mocked(f.deps.cancel).mockResolvedValueOnce({ queuedCancelled: true });
        const cancelled = await f.service.handle({ action: 'cancel', parentSessionId: f.parent.id, taskId: response.taskId! });
        expect(cancelled.task).toMatchObject({ status: 'cancelled', resultAvailable: false, cancelRequested: true });
        expect(f.deps.cancel).toHaveBeenCalledWith(sent.child, undefined, sent.options.delegation);
        expect(cancelled.task?.result).toBeUndefined();
    });

    it('returns a real waiting-for-input state without mistaking it for completion', async () => {
        const f = await fixture();
        const waiting = f.service.handle({ action: 'start', parentSessionId: f.parent.id, roleId: role.id, requestId: 'request-one', prompt: 'Write README.', wait: true });
        const sent = await f.nextSent(); const turn = startTurn(sent); sent.reporter.waitingForInput(true, turn);
        expect((await waiting).task).toMatchObject({ status: 'waiting-for-input', resultAvailable: false });
        sent.reporter.waitingForInput(false, turn); finish(sent, 'Confirmed after input');
        const result = await f.service.handle({ action: 'read', parentSessionId: f.parent.id, taskId: sent.options.delegation.taskId });
        expect(result.task).toMatchObject({ status: 'completed', result: { text: 'Confirmed after input' } });
    });

    it('returns the same task on a single wait deadline and accepts its later result without relaunch', async () => {
        const f = await fixture(20);
        const response = await f.service.handle({ action: 'start', parentSessionId: f.parent.id, roleId: role.id, requestId: 'request-one', prompt: 'Write README.', wait: true });
        expect(response.waitTimedOut).toBe(true); expect(response.task?.status).toBe('starting');
        finish(await f.nextSent(), 'Late valid result');
        const read = await f.service.handle({ action: 'read', parentSessionId: f.parent.id, taskId: response.taskId! });
        expect(read.task?.result?.text).toBe('Late valid result'); expect(f.deps.send).toHaveBeenCalledTimes(1);
    });

    it('rejects forged journal reports and does not infer success from a child session existing', async () => {
        const f = await fixture();
        const response = await f.service.handle({ action: 'start', parentSessionId: f.parent.id, roleId: role.id, requestId: 'request-one', prompt: 'Write README.' });
        await f.nextSent(); const report = readDelegationReports(join(f.directory, 'journal'))[0];
        writeDelegationJson(join(f.directory, 'journal'), `report-${report.taskId}-${report.version}.json`, { ...report, nonce: 'f'.repeat(64), status: 'completed', turnId: 'forged-root', sequence: 99, text: 'forged result' });
        const read = await f.service.handle({ action: 'read', parentSessionId: f.parent.id, taskId: response.taskId! });
        expect(read.task?.result).toBeUndefined(); expect(read.task?.status).toBe('starting');
    });

    it('retires a model-preparation failure and rebuilds a revision without a silent model fallback', async () => {
        const f = await fixture(); f.setSendError(new DelegationDeliveryError('Neon is unavailable'));
        const response = await f.service.handle({ action: 'start', parentSessionId: f.parent.id, roleId: role.id, requestId: 'request-one', prompt: 'Write README.', wait: true });
        expect(response.task).toMatchObject({ status: 'failed', childSessionId: 'child-1', model: 'Neon', error: 'Neon is unavailable' });
        f.setSendError(undefined);
        const revised = await f.service.handle({ action: 'start', parentSessionId: f.parent.id, taskId: response.taskId!, requestId: 'request-two', prompt: 'Retry this task' });
        const sent = await f.nextSent(); finish(sent);
        expect(sent.child).toBe('child-2'); expect(f.deps.spawn).toHaveBeenCalledTimes(2);
    });

    it('preserves an unknown delivery outcome and reconciles a late real turn without resending', async () => {
        const f = await fixture(); f.setSendError(new Error('Task message acknowledgement was lost'));
        const response = await f.service.handle({ action: 'start', parentSessionId: f.parent.id, roleId: role.id, requestId: 'request-one', prompt: 'Write README.', wait: true });
        expect(response.task?.status).toBe('interrupted');
        expect((await f.service.handle({ action: 'start', parentSessionId: f.parent.id, taskId: response.taskId!, requestId: 'request-two', prompt: 'Try again' })).success).toBe(false);
        finish(await f.nextSent());
        expect((await f.service.handle({ action: 'read', parentSessionId: f.parent.id, taskId: response.taskId! })).task?.status).toBe('completed');
        expect(f.deps.send).toHaveBeenCalledTimes(1);
    });

    it('keeps the durable native configuration when a compatible sender returns a different late result', async () => {
        const f = await fixture(); const send = vi.mocked(f.deps.send).getMockImplementation()!;
        vi.mocked(f.deps.send).mockImplementationOnce(async (...args) => {
            await args[3].persistPrepared({ model: 'gemini-neon-actual', effort: 'high' });
            await send(...args); finish(f.sent[0]);
            return { model: 'incorrect-late-result', effort: 'low' };
        });
        const response = await f.service.handle({ action: 'start', parentSessionId: f.parent.id, protocolVersion: 2,
            requestId: 'persist-before-send', route: { agent: 'antigravity' }, intent: 'explicit', prompt: 'Write README.', wait: true });
        await new Promise<void>(resolve => setImmediate(resolve));
        const read = await f.service.handle({ action: 'read', parentSessionId: f.parent.id, protocolVersion: 2, taskId: response.taskId! });
        expect(read.task).toMatchObject({ status: 'completed', model: 'gemini-neon-actual', effort: 'high' });
        expect(JSON.parse(readFileSync(join(f.directory, 'tasks', `task-${response.taskId}.json`), 'utf8')).role)
            .toMatchObject({ model: 'gemini-neon-actual', effort: 'high' });
    });

    it('rejects a late native ACK after queued cancellation without writing its configuration', async () => {
        const f = await fixture(); const entered = deferred<void>(); const release = deferred<void>(); const completed = deferred<void>();
        let lateAckError: unknown;
        vi.mocked(f.deps.cancel).mockResolvedValue({ queuedCancelled: true });
        vi.mocked(f.deps.send).mockImplementationOnce(async (_child, _prompt, _localId, options) => {
            entered.resolve(); await release.promise;
            try { await options.persistPrepared({ model: 'late-native', effort: 'high' }); }
            catch (error) { lateAckError = error; throw error; }
            finally { completed.resolve(); }
        });
        const response = await f.service.handle({ action: 'start', parentSessionId: f.parent.id, protocolVersion: 2,
            requestId: 'late-native-ack', route: { agent: 'antigravity' }, intent: 'explicit', prompt: 'Do not dispatch' });
        await entered.promise;
        const cancelled = await f.service.handle({ action: 'cancel', parentSessionId: f.parent.id, protocolVersion: 2, taskId: response.taskId! });
        expect(cancelled.task?.status).toBe('cancelled');
        release.resolve(); await completed.promise;
        expect(lateAckError).toBeInstanceOf(DelegationDeliveryError);
        expect(lateAckError).toMatchObject({ notDispatched: true, message: expect.stringContaining('cancelled before') });
        const read = await f.service.handle({ action: 'read', parentSessionId: f.parent.id, protocolVersion: 2, taskId: response.taskId! });
        expect(read.task).toMatchObject({ status: 'cancelled' });
        expect(read.task?.model).toBeUndefined();
        expect(JSON.parse(readFileSync(join(f.directory, 'tasks', `task-${response.taskId}.json`), 'utf8')).role.model).toBeUndefined();
    });

    it('rejects an old revision native ACK after a new revision starts', async () => {
        const f = await fixture();
        const first = await f.service.handle({ action: 'start', parentSessionId: f.parent.id, protocolVersion: 2,
            requestId: 'first-revision', route: { agent: 'antigravity' }, intent: 'explicit', prompt: 'Write README.' });
        const sent = await f.nextSent(); finish(sent);
        await f.service.handle({ action: 'read', parentSessionId: f.parent.id, protocolVersion: 2, taskId: first.taskId! });
        await f.service.handle({ action: 'start', parentSessionId: f.parent.id, protocolVersion: 2, requestId: 'next-revision',
            taskId: first.taskId!, intent: 'explicit', prompt: 'Shorten README.' });
        const next = await f.nextSent(1);
        await expect(sent.options.persistPrepared({ model: 'stale-native', effort: 'low' })).rejects.toMatchObject({ notDispatched: true });
        const read = await f.service.handle({ action: 'read', parentSessionId: f.parent.id, protocolVersion: 2, taskId: first.taskId! });
        expect(read.task).toMatchObject({ version: 2, model: 'gemini-neon-actual', effort: 'high' });
        expect(JSON.parse(readFileSync(join(f.directory, 'tasks', `task-${first.taskId}.json`), 'utf8')).role)
            .toMatchObject({ model: 'gemini-neon-actual', effort: 'high' });
        finish(next);
    });

    it('does not persist a native ACK after the parent permissions change during preparation', async () => {
        const f = await fixture(); const entered = deferred<void>(); const release = deferred<void>();
        const send = vi.mocked(f.deps.send).getMockImplementation()!;
        vi.mocked(f.deps.send).mockImplementationOnce(async (...args) => {
            entered.resolve(); await release.promise;
            await args[3].persistPrepared({ model: 'unauthorized-native', effort: 'high' });
            return send(...args);
        });
        const response = f.service.handle({ action: 'start', parentSessionId: f.parent.id, protocolVersion: 2,
            requestId: 'changed-parent', route: { agent: 'antigravity' }, intent: 'explicit', prompt: 'Do not dispatch', wait: true });
        await entered.promise; f.parent.permissionMode = 'default'; release.resolve();
        const result = await response;
        expect(result.task).toMatchObject({ status: 'failed', error: expect.stringContaining('permissions or ownership changed') });
        expect(result.task?.model).toBeUndefined(); expect(f.sent).toHaveLength(0);
        expect(JSON.parse(readFileSync(join(f.directory, 'tasks', `task-${result.taskId}.json`), 'utf8')).role.model).toBeUndefined();
    });

    it('rejects unsupported owners and recursive delegation before spawning', async () => {
        const f = await fixture(); const input = { action: 'start' as const, parentSessionId: f.parent.id, roleId: role.id, requestId: 'request-one', prompt: 'Write README.' };
        f.parent.delegated = true; expect((await f.service.handle(input)).error).toContain('Recursive');
        f.parent.delegated = false; f.parent.sandbox = true; expect((await f.service.handle(input)).success).toBe(false);
        f.parent.sandbox = false; f.parent.application = { id: 'bound-app' }; expect((await f.service.handle(input)).success).toBe(false);
        expect(f.deps.spawn).not.toHaveBeenCalled();
    });

    it('never treats an inspection-only authorization as permission to start or mutate roles', async () => {
        const f = await fixture(); f.parent.inspectionOnly = true;
        expect((await f.service.handle({ action: 'start', parentSessionId: f.parent.id, roleId: role.id, requestId: 'request-one', prompt: 'Write README.' })).error).toContain('Inspection authorization');
        expect((await f.service.handle({ action: 'roles-delete', parentSessionId: f.parent.id, roleId: role.id })).success).toBe(false);
        expect(f.deps.spawn).not.toHaveBeenCalled();
    });

    it('does not blindly repeat a spawn whose outcome was unknown at daemon shutdown', async () => {
        const f = await fixture(); const gate = deferred<string>(); vi.mocked(f.deps.spawn).mockImplementationOnce(() => gate.promise);
        const input = { action: 'start' as const, parentSessionId: f.parent.id, roleId: role.id, requestId: 'request-one', prompt: 'Write README.' };
        const first = await f.service.handle(input); f.service.dispose();
        const recovered = await createDelegationService({ directory: f.directory, deps: f.deps }); disposers.push(recovered.dispose);
        const result = await recovered.handle(input);
        expect(result.task).toMatchObject({ id: first.taskId, status: 'interrupted' });
        expect(f.deps.spawn).toHaveBeenCalledTimes(1); expect(f.deps.send).not.toHaveBeenCalled();
        const before = readFileSync(join(f.directory, 'tasks', `task-${first.taskId}.json`), 'utf8');
        gate.resolve('late-orphan-worker');
        await new Promise<void>(resolve => setImmediate(resolve));
        expect(readFileSync(join(f.directory, 'tasks', `task-${first.taskId}.json`), 'utf8')).toBe(before);
        expect(f.deps.send).not.toHaveBeenCalled();
    });

    it('uses a real journal receipt to recover a running task after an unconfirmed network ACK', async () => {
        const f = await fixture(); const gate = deferred<void>();
        const send = vi.mocked(f.deps.send).getMockImplementation()!;
        vi.mocked(f.deps.send).mockImplementationOnce(async (...args) => { await send(...args); await gate.promise; });
        const response = await f.service.handle({ action: 'start', parentSessionId: f.parent.id, roleId: role.id, requestId: 'request-one', prompt: 'Write README.' });
        const sent = await f.nextSent(); startTurn(sent); f.service.dispose();
        const recovered = await createDelegationService({ directory: f.directory, deps: f.deps }); disposers.push(recovered.dispose);
        expect((await recovered.handle({ action: 'read', parentSessionId: f.parent.id, taskId: response.taskId! })).task?.status).toBe('running');
        finish(sent, 'Recovered result');
        expect((await recovered.handle({ action: 'read', parentSessionId: f.parent.id, taskId: response.taskId! })).task?.result?.text).toBe('Recovered result');
        gate.resolve();
        await new Promise<void>(resolve => setImmediate(resolve));
        expect(f.deps.send).toHaveBeenCalledTimes(1);
    });

    it('interrupts a running task on a worker exit event and preserves a final receipt written just before exit', async () => {
        const f = await fixture();
        const waiting = f.service.handle({ action: 'start', parentSessionId: f.parent.id, roleId: role.id, requestId: 'request-one', prompt: 'Write README.', wait: true });
        const sent = await f.nextSent(); startTurn(sent); f.alive.delete(sent.child);
        await f.service.workerExited(sent.child);
        expect((await waiting).task).toMatchObject({ status: 'interrupted', error: expect.stringContaining('worker exited') });
        expect(f.deps.send).toHaveBeenCalledTimes(1);

        const g = await fixture();
        const started = await g.service.handle({ action: 'start', parentSessionId: g.parent.id, roleId: role.id, requestId: 'request-one', prompt: 'Write README.' });
        const done = await g.nextSent(); finish(done, 'Saved before exit'); g.alive.delete(done.child);
        await g.service.workerExited(done.child);
        expect((await g.service.handle({ action: 'read', parentSessionId: g.parent.id, taskId: started.taskId! })).task).toMatchObject({ status: 'completed', result: { text: 'Saved before exit' } });
    });

    it('prevents late enqueue when a worker exits during model preparation', async () => {
        const f = await fixture(); const entered = deferred<void>(); const release = deferred<void>();
        f.setPrepare(async () => { entered.resolve(); await release.promise; });
        const waiting = f.service.handle({ action: 'start', parentSessionId: f.parent.id, roleId: role.id, requestId: 'request-one', prompt: 'Write README.', wait: true });
        await entered.promise; f.alive.delete('child-1'); await f.service.workerExited('child-1'); release.resolve();
        expect((await waiting).task?.status).toBe('interrupted');
        await new Promise<void>(resolve => setImmediate(resolve));
        expect(f.sent).toHaveLength(0);
    });

    it('republishes current persisted tasks on a reconnect after an earlier publish failed', async () => {
        const f = await fixture();
        const response = await f.service.handle({ action: 'start', parentSessionId: f.parent.id, roleId: role.id, requestId: 'request-one', prompt: 'Write README.' });
        finish(await f.nextSent(), 'Persisted result');
        await f.service.handle({ action: 'read', parentSessionId: f.parent.id, taskId: response.taskId! });
        f.service.dispose();
        vi.mocked(f.deps.publish).mockRejectedValue(new Error('Machine relay is disconnected'));
        const recovered = await createDelegationService({ directory: f.directory, deps: f.deps }); disposers.push(recovered.dispose);
        recovered.republish(); await new Promise<void>(resolve => setImmediate(resolve));
        vi.mocked(f.deps.publish).mockReset().mockResolvedValue(undefined);
        recovered.republish(); await new Promise<void>(resolve => setImmediate(resolve));
        expect(f.deps.publish).toHaveBeenCalledWith(f.parent.id, [expect.objectContaining({ id: response.taskId, status: 'completed', resultAvailable: true })], [expect.objectContaining({ id: role.id })]);
        expect(f.deps.spawn).toHaveBeenCalledTimes(1); expect(f.deps.send).toHaveBeenCalledTimes(1);
    });

    it('refreshes machine roles for known parent scopes including sessions without tasks', async () => {
        const f = await fixture();
        await f.service.handle({ action: 'roles-list', parentSessionId: 'other-parent' });
        await new Promise<void>(resolve => setImmediate(resolve));
        vi.mocked(f.deps.publish).mockClear();
        await f.service.handle({ action: 'roles-save', parentSessionId: f.parent.id, role: { ...role, name: 'Updated writer' } });
        await new Promise<void>(resolve => setImmediate(resolve));
        for (const parentId of [f.parent.id, 'other-parent']) {
            expect(f.deps.publish).toHaveBeenCalledWith(parentId, [], [expect.objectContaining({ name: 'Updated writer' })]);
        }
        vi.mocked(f.deps.publish).mockClear();
        await f.service.handle({ action: 'roles-delete', parentSessionId: f.parent.id, roleId: role.id });
        await new Promise<void>(resolve => setImmediate(resolve));
        expect(f.deps.publish).toHaveBeenCalledWith('other-parent', [], []);
        vi.mocked(f.deps.publish).mockClear();
        f.service.republish(); await new Promise<void>(resolve => setImmediate(resolve));
        expect(f.deps.publish).toHaveBeenCalledWith('other-parent', [], []);
    });

    it('fulfils cancellation that raced enqueue when the exact root appears, once per root', async () => {
        const f = await fixture(); const entered = deferred<void>(); const release = deferred<void>();
        f.setAfterAssert(async () => { entered.resolve(); await release.promise; });
        vi.mocked(f.deps.cancel).mockRejectedValueOnce(new Error('Input is not queued yet'));
        const response = await f.service.handle({ action: 'start', parentSessionId: f.parent.id, roleId: role.id, requestId: 'request-one', prompt: 'Write README.' });
        await entered.promise;
        await f.service.handle({ action: 'cancel', parentSessionId: f.parent.id, taskId: response.taskId! });
        expect(f.deps.cancel).toHaveBeenCalledTimes(1);
        release.resolve(); const sent = await f.nextSent(); const turn = startTurn(sent);
        await f.service.handle({ action: 'read', parentSessionId: f.parent.id, taskId: response.taskId! });
        await new Promise<void>(resolve => setImmediate(resolve));
        expect(f.deps.cancel).toHaveBeenCalledTimes(2);
        expect(f.deps.cancel).toHaveBeenLastCalledWith(sent.child, turn, sent.options.delegation);
        sent.reporter.observe(createEnvelope('agent', { t: 'text', text: 'Still settling cancellation' }, { turn }));
        await f.service.handle({ action: 'read', parentSessionId: f.parent.id, taskId: response.taskId! });
        expect(f.deps.cancel).toHaveBeenCalledTimes(2); expect(f.deps.send).toHaveBeenCalledTimes(1);
        sent.reporter.observe(createEnvelope('agent', { t: 'turn-end', status: 'cancelled' }, { turn }));
        expect((await f.service.handle({ action: 'read', parentSessionId: f.parent.id, taskId: response.taskId! })).task?.status).toBe('cancelled');
    });

    it('reconciles persistent cancel intent once on restart and once on an explicit reconnect event', async () => {
        const f = await fixture();
        const response = await f.service.handle({ action: 'start', parentSessionId: f.parent.id, roleId: role.id, requestId: 'request-one', prompt: 'Write README.' });
        const sent = await f.nextSent(); const turn = startTurn(sent);
        vi.mocked(f.deps.cancel).mockRejectedValue(new Error('Relay disconnected'));
        await f.service.handle({ action: 'cancel', parentSessionId: f.parent.id, taskId: response.taskId! }); f.service.dispose();
        vi.mocked(f.deps.cancel).mockClear();
        const recovered = await createDelegationService({ directory: f.directory, deps: f.deps }); disposers.push(recovered.dispose);
        await new Promise<void>(resolve => setImmediate(resolve));
        expect(f.deps.cancel).toHaveBeenCalledTimes(1);
        vi.mocked(f.deps.cancel).mockResolvedValue(undefined); recovered.republish();
        await new Promise<void>(resolve => setImmediate(resolve));
        expect(f.deps.cancel).toHaveBeenCalledTimes(2);
        expect(f.deps.cancel).toHaveBeenLastCalledWith(sent.child, turn, sent.options.delegation);
        await recovered.handle({ action: 'read', parentSessionId: f.parent.id, taskId: response.taskId! });
        expect(f.deps.cancel).toHaveBeenCalledTimes(2); expect(f.deps.send).toHaveBeenCalledTimes(1);
    });

    it.each([false, true])('inspection of a fresh root receipt only fulfils existing cancel intent (%s) without awaiting native work', async cancelRequested => {
        const f = await fixture();
        const response = await f.service.handle({ action: 'start', parentSessionId: f.parent.id, roleId: role.id, requestId: 'request-one', prompt: 'Write README.' });
        const sent = await f.nextSent();
        if (cancelRequested) await f.service.handle({ action: 'cancel', parentSessionId: f.parent.id, taskId: response.taskId! });
        const priorCalls = vi.mocked(f.deps.cancel).mock.calls.length;
        const native = deferred<void>(); vi.mocked(f.deps.cancel).mockImplementation(async () => { await native.promise; });
        f.parent.inspectionOnly = true;
        const turn = startTurn(sent);
        // The authorized read can return while a prior-intent cancellation is still pending.
        const read = await f.service.handle({ action: 'read', parentSessionId: f.parent.id, taskId: response.taskId! });
        expect(read.task).toMatchObject({ status: 'running', ...(cancelRequested ? { cancelRequested: true } : {}) });
        expect(f.deps.resolveParent).toHaveBeenLastCalledWith(f.parent.id, { inspection: true });
        expect(f.deps.cancel).toHaveBeenCalledTimes(priorCalls + (cancelRequested ? 1 : 0));
        if (cancelRequested) expect(f.deps.cancel).toHaveBeenLastCalledWith(sent.child, turn, sent.options.delegation);
        native.resolve();
        sent.reporter.observe(createEnvelope('agent', { t: 'turn-end', status: cancelRequested ? 'cancelled' : 'completed' }, { turn }));
        expect((await f.service.handle({ action: 'read', parentSessionId: f.parent.id, taskId: response.taskId! })).task?.status).toBe(cancelRequested ? 'cancelled' : 'completed');
    });

    it('provisions isolated worktree, mounts frozen parent history + deterministic map, preserves strict V2 response compatibility, and forces fresh worker when revision requests new snapshot', async () => {
        const f = await fixture();
        const cleanupWorkspace = vi.fn(async () => ({ removed: true as const }));
        const workspace = {
            mode: 'worktree' as const,
            directory: '/project--paws-wt/packages/app',
            sourceDirectory: '/project',
            worktreeRoot: '/project--paws-wt',
            gitCommonDir: '/project/.git',
            branch: 'paws/task-1234',
            baseCommit: 'abcdef1234567',
        };
        const makeAuthority = () => ({
            parentId: f.parent.id,
            initialBoundaryJson: 'null',
            initialDescriptorJson: 'null',
            initialSavedBoundaryJson: 'null',
            initialPublishedDescriptorJson: 'null',
        });
        const makeArchive = (id: string, seq: number, text: string) => ({
            snapshot: {
                version: 1 as const,
                id,
                rootSessionId: f.parent.id,
                sourceSessionId: f.parent.id,
                heads: [{ sessionId: f.parent.id, afterSeq: 0, throughSeq: seq }],
                items: [{ id: `${f.parent.id}/${seq}/0`, sourceSessionId: f.parent.id, seq, role: 'user' as const, text }],
            },
            blobKeys: {},
        });
        const archive1 = makeArchive('33333333-3333-4333-8333-333333333333', 2, 'Keep Tab untouched');
        const sha1 = 'b'.repeat(64);
        f.deps.prepareWorkspace = vi.fn(async () => ({ workspace, created: true }));
        f.deps.cleanupWorkspace = cleanupWorkspace;
        f.deps.prepareAttachedHistory = vi.fn(async () => ({
            archive: archive1,
            sha256: sha1,
            summary: { snapshotId: archive1.snapshot.id, sha256: sha1, sourceSessionId: f.parent.id, itemCount: 1, attachmentCount: 0 },
            previewText: '--- Deterministic Context Map ---\nPinned key references:\n- Keep Tab untouched',
            parentId: f.parent.id,
            parentAuthority: makeAuthority(),
        }));

        // Phase 1 capabilities require protocolVersion 3 so older strict V2 callers never start tasks whose detail fields they cannot parse.
        const rejectedV2 = await f.service.handle({
            action: 'start',
            parentSessionId: f.parent.id,
            protocolVersion: 2,
            requestId: 'phase1-v2-rejected',
            intent: 'explicit',
            route: { agent: 'codex' },
            prompt: 'Should require v3',
            attachParentHistory: true,
            wait: false,
        });
        expect(rejectedV2).toMatchObject({ success: false, error: expect.stringContaining('protocolVersion 3') });

        const started = await f.service.handle({
            action: 'start',
            parentSessionId: f.parent.id,
            protocolVersion: 3,
            requestId: 'phase1-start',
            intent: 'explicit',
            route: { agent: 'codex' },
            prompt: 'Implement Phase 1 in isolated worktree',
            attachParentHistory: true,
            pinnedItemIds: [`${f.parent.id}/2/0`],
            workspaceIsolation: 'auto',
            wait: false,
        });
        expect(started.success).toBe(true);
        const sent = await f.nextSent(0);
        expect(f.deps.prepareWorkspace).toHaveBeenCalledTimes(1);
        expect(f.deps.spawn).toHaveBeenCalledWith(expect.anything(), expect.anything(), expect.anything(), {
            directory: workspace.directory,
            workspace,
            expectBranch: true,
        });
        expect(f.deps.prepareAttachedHistory).toHaveBeenCalledWith(
            expect.objectContaining({ id: f.parent.id }),
            expect.objectContaining({ pinnedItemIds: [`${f.parent.id}/2/0`], assertCurrent: expect.any(Function) }),
        );
        expect(sent.options.expectedDirectory).toBe(workspace.directory);
        expect(sent.options.workspace).toEqual(workspace);
        expect(sent.options.attachedHistory).toEqual({ archive: archive1, sha256: sha1, parentAuthority: makeAuthority() });
        expect(sent.prompt).toContain('Workspace isolation: You are running in a dedicated Git worktree');
        expect(sent.prompt).toContain('Deterministic Context Map');

        finish(sent, 'Done in worktree');
        const completed = await f.service.handle({ action: 'read', parentSessionId: f.parent.id, protocolVersion: 3, taskId: started.taskId! });
        expect(completed.task?.workspace).toEqual(workspace);
        expect(completed.task?.attachedHistory).toMatchObject({ snapshotId: archive1.snapshot.id, sha256: sha1 });
        expect(completed.task?.history[0].attachedHistory).toMatchObject({ snapshotId: archive1.snapshot.id, sha256: sha1 });

        // Deployed V2 Apps (protocolVersion: 2) must receive strict V2 task detail WITHOUT workspace or attachedHistory!
        const completedV2 = await f.service.handle({ action: 'read', parentSessionId: f.parent.id, protocolVersion: 2, taskId: started.taskId! });
        expect(completedV2.success).toBe(true);
        expect(completedV2.task).toBeDefined();
        expect('workspace' in (completedV2.task as Record<string, unknown>)).toBe(false);
        expect('attachedHistory' in (completedV2.task as Record<string, unknown>)).toBe(false);
        expect('attachedHistory' in (completedV2.task!.history[0] as Record<string, unknown>)).toBe(false);

        // Revision 2 WITHOUT attachParentHistory reuses live child-1 and does NOT leak v1's attachedHistory onto v2.
        const rev2 = await f.service.handle({
            action: 'start',
            parentSessionId: f.parent.id,
            protocolVersion: 3,
            requestId: 'phase1-rev2-reuse',
            intent: 'explicit',
            taskId: started.taskId!,
            prompt: 'Quick follow-up on live child',
            wait: false,
        });
        expect(rev2.success).toBe(true);
        const sent2 = await f.nextSent(1);
        expect(sent2.child).toBe(sent.child);
        finish(sent2, 'Follow-up done');
        const completed2 = await f.service.handle({ action: 'read', parentSessionId: f.parent.id, protocolVersion: 3, taskId: started.taskId! });
        expect(completed2.task?.attachedHistory).toBeUndefined();
        expect(completed2.task?.history[0].attachedHistory).toBeDefined();
        expect(completed2.task?.history[1].attachedHistory).toBeUndefined();

        // Revision 3 WITH attachParentHistory=true on a STILL-ALIVE child must NOT silently ignore attachParentHistory:
        // it spawns a fresh child in the same bound worktree (enforcing expectBranch: true!) and mounts the new frozen snapshot!
        const archive3 = makeArchive('55555555-5555-4555-8555-555555555555', 8, 'New decision');
        const sha3 = 'c'.repeat(64);
        f.deps.prepareAttachedHistory = vi.fn(async () => ({
            archive: archive3,
            sha256: sha3,
            summary: { snapshotId: archive3.snapshot.id, sha256: sha3, sourceSessionId: f.parent.id, itemCount: 1, attachmentCount: 0 },
            previewText: '--- Deterministic Context Map ---\nNew decision',
            parentId: f.parent.id,
            parentAuthority: makeAuthority(),
        }));
        const rev3 = await f.service.handle({
            action: 'start',
            parentSessionId: f.parent.id,
            protocolVersion: 3,
            requestId: 'phase1-rev3-fresh-history',
            intent: 'explicit',
            taskId: started.taskId!,
            prompt: 'Re-run with newly frozen parent context',
            attachParentHistory: true,
            wait: false,
        });
        expect(rev3.success).toBe(true);
        const sent3 = await f.nextSent(2);
        expect(sent3.child).not.toBe(sent.child);
        expect(f.deps.prepareWorkspace).toHaveBeenCalledTimes(1);
        expect(f.deps.spawn).toHaveBeenLastCalledWith(expect.anything(), expect.anything(), expect.anything(), {
            directory: workspace.directory,
            workspace,
            expectBranch: true,
        });
        expect(sent3.options.attachedHistory).toEqual({ archive: archive3, sha256: sha3, parentAuthority: makeAuthority() });
        expect(cleanupWorkspace).not.toHaveBeenCalled();

        // Explicit failure when freezing parent history fails: never silently sends turn 1, never persists fake attachedHistory,
        // and MUST NOT delete the worktree until the spawned child actually exits (retirement ACK !== process exit!).
        f.deps.prepareWorkspace = vi.fn(async () => ({ workspace, created: true }));
        f.deps.prepareAttachedHistory = vi.fn(async () => { throw new Error('Parent archive corrupted'); });
        const failed = await f.service.handle({
            action: 'start',
            parentSessionId: f.parent.id,
            protocolVersion: 3,
            requestId: 'phase1-fail-history',
            intent: 'explicit',
            route: { agent: 'codex' },
            prompt: 'Should fail loudly without sending',
            attachParentHistory: true,
            workspaceIsolation: 'worktree',
            wait: true,
        });
        expect(failed.task?.status).toBe('failed');
        expect(failed.task?.error).toContain('Parent archive corrupted');
        expect(failed.task?.attachedHistory).toBeUndefined();
        await new Promise<void>(resolve => setImmediate(resolve));
        // Spawned child is still alive after retirement ACK (handleKillSession is async), so cleanup must wait for actual exit!
        expect(cleanupWorkspace).not.toHaveBeenCalled();
        const failedChildId = failed.task!.childSessionId!;
        expect(failedChildId).toBeTruthy();
        f.alive.delete(failedChildId);
        await f.service.workerExited(failedChildId);
        await new Promise<void>(resolve => setTimeout(resolve, 20));
        expect(cleanupWorkspace).toHaveBeenCalledWith(workspace);
        expect(f.sent).toHaveLength(3);
    });

    it('never backfills attachedHistory without runtime ACK, preserves dirty worktrees on cleanup refusal, handles cancel-during-prepare, and protects uncertain worktrees on restart', async () => {
        const f = await fixture();
        const workspace = {
            mode: 'worktree' as const,
            directory: '/project--paws-fail',
            sourceDirectory: '/project',
            worktreeRoot: '/project--paws-fail',
            gitCommonDir: '/project/.git',
            branch: 'paws/task-fail',
            baseCommit: '1234567',
        };
        const cleanupWorkspace = vi.fn(async () => ({ removed: false as const, reason: 'dirty' as const }));
        f.deps.prepareWorkspace = vi.fn(async () => ({ workspace, created: true }));
        f.deps.cleanupWorkspace = cleanupWorkspace;
        vi.mocked(f.deps.spawn).mockRejectedValueOnce(new DelegationDeliveryError('Spawn preflight rejected', true));

        // 1. If cleanupWorkspace refuses (dirty), task.workspace MUST remain tracked (not deleted!).
        const dirtyFail = await f.service.handle({
            action: 'start',
            parentSessionId: f.parent.id,
            protocolVersion: 3,
            requestId: 'phase1-dirty-keep',
            intent: 'explicit',
            route: { agent: 'codex' },
            prompt: 'Will fail before spawn with dirty worktree',
            workspaceIsolation: 'worktree',
            wait: true,
        });
        expect(dirtyFail.task?.status).toBe('failed');
        await new Promise<void>(resolve => setImmediate(resolve));
        expect(cleanupWorkspace).toHaveBeenCalledTimes(1);
        const afterDirty = await f.service.handle({ action: 'read', parentSessionId: f.parent.id, protocolVersion: 3, taskId: dirtyFail.taskId! });
        expect(afterDirty.task?.workspace).toEqual(workspace);

        // 2. If deps.send resolves WITHOUT calling persistAttachedHistory, never backfill fake attachedHistory!
        const unackedArchive = {
            snapshot: {
                version: 1 as const,
                id: '44444444-4444-4444-8444-444444444444',
                rootSessionId: f.parent.id,
                sourceSessionId: f.parent.id,
                heads: [{ sessionId: f.parent.id, afterSeq: 0, throughSeq: 1 }],
                items: [{ id: `${f.parent.id}/1/0`, sourceSessionId: f.parent.id, seq: 1, role: 'user' as const, text: 'hi' }],
            },
            blobKeys: {},
        };
        f.deps.prepareAttachedHistory = vi.fn(async () => ({
            archive: unackedArchive,
            sha256: 'd'.repeat(64),
            summary: { snapshotId: unackedArchive.snapshot.id, sha256: 'd'.repeat(64), sourceSessionId: f.parent.id, itemCount: 1, attachmentCount: 0 },
            previewText: 'map',
            parentId: f.parent.id,
            parentAuthority: {
                parentId: f.parent.id,
                initialBoundaryJson: 'null',
                initialDescriptorJson: 'null',
                initialSavedBoundaryJson: 'null',
                initialPublishedDescriptorJson: 'null',
            },
        }));
        f.setSkipAttachedHistoryAck(true);
        const unacked = await f.service.handle({
            action: 'start',
            parentSessionId: f.parent.id,
            protocolVersion: 3,
            requestId: 'phase1-unacked-history',
            intent: 'explicit',
            route: { agent: 'codex' },
            prompt: 'Must fail without ACK',
            attachParentHistory: true,
            wait: true,
        });
        expect(unacked.task?.status).toBe('interrupted');
        expect(unacked.task?.error).toContain('not acknowledged');
        expect(unacked.task?.attachedHistory).toBeUndefined();
        f.setSkipAttachedHistoryAck(false);

        // 3. Cancellation racing prepareWorkspace stops before spawn and reclaims clean worktree.
        const gate = deferred<{ workspace: typeof workspace; created: true }>();
        const cancelCleanup = vi.fn(async () => ({ removed: true as const }));
        f.deps.prepareWorkspace = vi.fn(() => gate.promise);
        f.deps.cleanupWorkspace = cancelCleanup;
        const spawnsBeforeCancel = vi.mocked(f.deps.spawn).mock.calls.length;
        const cancelling = await f.service.handle({
            action: 'start',
            parentSessionId: f.parent.id,
            protocolVersion: 3,
            requestId: 'phase1-cancel-during-prepare',
            intent: 'explicit',
            route: { agent: 'codex' },
            prompt: 'Cancelled during prepareWorkspace',
            workspaceIsolation: 'worktree',
            wait: false,
        });
        await f.service.handle({ action: 'cancel', parentSessionId: f.parent.id, protocolVersion: 3, taskId: cancelling.taskId! });
        gate.resolve({ workspace: { ...workspace, directory: '/project--paws-cancel', worktreeRoot: '/project--paws-cancel' }, created: true });
        await new Promise<void>(resolve => setTimeout(resolve, 20));
        expect(vi.mocked(f.deps.spawn).mock.calls.length).toBe(spawnsBeforeCancel);
        expect(cancelCleanup).toHaveBeenCalledTimes(1);
        const cancelledView = await f.service.handle({ action: 'read', parentSessionId: f.parent.id, protocolVersion: 3, taskId: cancelling.taskId! });
        expect(cancelledView.task?.status).toBe('cancelled');
        expect(cancelledView.task?.workspace).toBeUndefined();

        // 4. Restart recovery MUST NOT reclaim a worktree whose delivery outcome is uncertain ('sending' + live/unknown child),
        //    but MAY reclaim a 'prepared' never-spawned worktree.
        const restartDir = mkdtempSync(join(tmpdir(), 'paws-delegation-restart-wt-'));
        directories.push(restartDir);
        const liveWorkspace = { ...workspace, directory: '/project--paws-live', worktreeRoot: '/project--paws-live' };
        const orphanWorkspace = { ...workspace, directory: '/project--paws-orphan', worktreeRoot: '/project--paws-orphan' };
        const liveTaskId = '11111111-1111-4111-8111-111111111111';
        const orphanTaskId = '22222222-2222-4222-8222-222222222222';
        const baseRole = { ...role, createdAt: 1, updatedAt: 1 };
        writeDelegationJson(join(restartDir, 'tasks'), `task-${liveTaskId}.json`, {
            id: liveTaskId,
            parentSessionId: f.parent.id,
            title: 'Uncertain sending task',
            role: baseRole,
            childSessionId: 'child-still-running',
            workspaceIsolation: 'worktree',
            workspace: liveWorkspace,
            workspaceCreatedByTask: true,
            nonce: 'a'.repeat(64),
            createdAt: 1,
            versions: [{
                version: 1,
                requestId: 'req-live',
                inputHash: 'b'.repeat(64),
                intent: 'explicit',
                prompt: 'In flight when daemon crashed',
                childSessionId: 'child-still-running',
                status: 'starting',
                startedAt: 1,
                updatedAt: 1,
                phase: 'sending',
                reportSequence: 0,
            }],
        });
        writeDelegationJson(join(restartDir, 'tasks'), `task-${orphanTaskId}.json`, {
            id: orphanTaskId,
            parentSessionId: f.parent.id,
            title: 'Never-spawned prepared task',
            role: baseRole,
            workspaceIsolation: 'worktree',
            workspace: orphanWorkspace,
            workspaceCreatedByTask: true,
            nonce: 'c'.repeat(64),
            createdAt: 1,
            versions: [{
                version: 1,
                requestId: 'req-orphan',
                inputHash: 'd'.repeat(64),
                intent: 'explicit',
                prompt: 'Crashed before spawn',
                status: 'starting',
                startedAt: 1,
                updatedAt: 1,
                phase: 'prepared',
                reportSequence: 0,
            }],
        });
        const restartCleanup = vi.fn(async () => ({ removed: true as const }));
        const restarted = await createDelegationService({
            directory: restartDir,
            deps: {
                resolveParent: vi.fn(async id => ({ ...f.parent, id })),
                cleanupWorkspace: restartCleanup,
                spawn: vi.fn(),
                send: vi.fn(),
                cancel: vi.fn(async () => {}),
                retire: vi.fn(async () => {}),
                isChildAlive: child => child === 'child-still-running' ? true : false,
                publish: vi.fn(async () => {}),
            },
        });
        disposers.push(restarted.dispose);
        await new Promise<void>(resolve => setTimeout(resolve, 20));
        // Only the never-spawned worktree was reclaimed; the uncertain 'sending' live worker's worktree was left untouched!
        expect(restartCleanup).toHaveBeenCalledTimes(1);
        expect(restartCleanup).toHaveBeenCalledWith(orphanWorkspace);
        const liveAfterRestart = await restarted.handle({ action: 'read', parentSessionId: f.parent.id, protocolVersion: 3, taskId: liveTaskId });
        expect(liveAfterRestart.task?.workspace).toEqual(liveWorkspace);
        const orphanAfterRestart = await restarted.handle({ action: 'read', parentSessionId: f.parent.id, protocolVersion: 3, taskId: orphanTaskId });
        expect(orphanAfterRestart.task?.workspace).toBeUndefined();

        // 5. Mutual exclusion between in-flight workspace reclamation and a concurrent new revision,
        //    AND checking older versions' child liveness before reclaiming.
        const mutexFixture = await fixture();
        const cleanupGate = deferred<{ removed: true }>();
        const ws1 = { ...workspace, directory: '/project--paws-m1', worktreeRoot: '/project--paws-m1' };
        const ws2 = { ...workspace, directory: '/project--paws-m2', worktreeRoot: '/project--paws-m2' };
        let prepareCalls = 0;
        mutexFixture.deps.prepareWorkspace = vi.fn(async () => ({
            workspace: ++prepareCalls === 1 ? ws1 : ws2,
            created: true,
        }));
        mutexFixture.deps.cleanupWorkspace = vi.fn(() => cleanupGate.promise);
        // v1 fails during spawn (no child), starting async cleanupGate on ws1.
        vi.mocked(mutexFixture.deps.spawn).mockRejectedValueOnce(new DelegationDeliveryError('v1 spawn failed', true));
        const v1Fail = await mutexFixture.service.handle({
            action: 'start',
            parentSessionId: mutexFixture.parent.id,
            protocolVersion: 3,
            requestId: 'mutex-v1',
            intent: 'explicit',
            route: { agent: 'codex' },
            prompt: 'v1 fails before spawn',
            workspaceIsolation: 'worktree',
            wait: true,
        });
        expect(v1Fail.task?.status).toBe('failed');
        await new Promise<void>(resolve => setTimeout(resolve, 10));
        expect(mutexFixture.deps.cleanupWorkspace).toHaveBeenCalledTimes(1);
        // Start revision v2 WHILE ws1 cleanup is still in flight — v2 MUST wait until cleanup finishes!
        let rev2Resolved = false;
        const rev2Promise = mutexFixture.service.handle({
            action: 'start',
            parentSessionId: mutexFixture.parent.id,
            protocolVersion: 3,
            requestId: 'mutex-v2',
            intent: 'explicit',
            taskId: v1Fail.taskId!,
            prompt: 'v2 waits for reclaim then provisions fresh worktree',
            wait: false,
        }).then(res => { rev2Resolved = true; return res; });
        await new Promise<void>(resolve => setTimeout(resolve, 20));
        expect(rev2Resolved).toBe(false);
        expect(prepareCalls).toBe(1);
        cleanupGate.resolve({ removed: true });
        const rev2Started = await rev2Promise;
        expect(rev2Started.success).toBe(true);
        const rev2Sent = await mutexFixture.nextSent(0);
        expect(prepareCalls).toBe(2);
        expect(rev2Sent.options.workspace).toEqual(ws2);
    });

    it('enforces default maxRevisions=2 circuit breaker, requires human-app authority to grant +1, and respects absolute ceiling 8', async () => {
        const f = await fixture();
        const governanceSnapshots: unknown[] = [];
        f.deps.publishGovernance = vi.fn(async (_parentId, _tasks, _roles, governance) => {
            governanceSnapshots.push(governance);
        });
        await f.service.handle({ action: 'roles-save', parentSessionId: f.parent.id, role });

        const completeVersion = async (taskId: string, versionNumber: number, text: string) => {
            const sent = await f.nextSent(versionNumber - 1);
            finish(sent, text);
            const read = await f.service.handle({ action: 'read', parentSessionId: f.parent.id, protocolVersion: 4, taskId });
            expect(read.task?.status).toBe('completed');
            return read.task!;
        };

        // v1 (initial) + v2 (rev 1) + v3 (rev 2) succeed under default maxRevisions=2
        const v1 = await f.service.handle({
            action: 'start', parentSessionId: f.parent.id, protocolVersion: 4, requestId: 'cb-1',
            intent: 'explicit', roleId: role.id, prompt: 'Implement feature',
        });
        expect(v1.success).toBe(true);
        expect(v1.task?.effectiveMaxVersions).toBe(3);
        const taskId = v1.taskId!;
        await completeVersion(taskId, 1, 'v1 done');

        const v2 = await f.service.handle({
            action: 'start', parentSessionId: f.parent.id, protocolVersion: 4, requestId: 'cb-2',
            intent: 'explicit', taskId, prompt: 'Revise once',
        });
        expect(v2.success).toBe(true);
        await completeVersion(taskId, 2, 'v2 done');

        const v3 = await f.service.handle({
            action: 'start', parentSessionId: f.parent.id, protocolVersion: 4, requestId: 'cb-3',
            intent: 'explicit', taskId, prompt: 'Revise twice',
        });
        expect(v3.success).toBe(true);
        await completeVersion(taskId, 3, 'v3 done');

        // v4 must be rejected by backend circuit breaker and open a Decision Gate
        const blocked = await f.service.handle({
            action: 'start', parentSessionId: f.parent.id, protocolVersion: 4, requestId: 'cb-4',
            intent: 'explicit', taskId, prompt: 'Unapproved 4th round',
        });
        expect(blocked.success).toBe(false);
        expect(blocked.errorCode).toBe('REVISION_LIMIT_REACHED');
        expect(blocked.nextAction).toBe('yield_to_user');
        expect(blocked.decisionGateId).toBeTruthy();

        // Older protocolVersion 3 strips V4 fields while still rejecting the revision
        const blockedV3 = await f.service.handle({
            action: 'start', parentSessionId: f.parent.id, protocolVersion: 3, requestId: 'cb-4-v3',
            intent: 'explicit', taskId, prompt: 'Retry on V3',
        });
        expect(blockedV3.success).toBe(false);
        expect(blockedV3.errorCode).toBeUndefined();

        // Agent MCP cannot self-approve resolve-gate
        const agentResolve = await f.service.handle({
            action: 'resolve-gate', parentSessionId: f.parent.id, protocolVersion: 4,
            taskId, gateId: blocked.decisionGateId!, decision: 'grant-revision',
        }, undefined, { authority: 'agent-mcp' });
        expect(agentResolve.success).toBe(false);
        expect(agentResolve.errorCode).toBe('HUMAN_AUTHORITY_REQUIRED');

        // Human App grants +1 revision -> v4 now succeeds
        const granted = await f.service.handle({
            action: 'resolve-gate', parentSessionId: f.parent.id, protocolVersion: 4,
            taskId, gateId: blocked.decisionGateId!, decision: 'grant-revision', note: 'Fix only P1-1',
        }, undefined, { authority: 'human-app' });
        expect(granted.success).toBe(true);
        expect(granted.task?.effectiveMaxVersions).toBe(4);
        expect(granted.task?.decisionGate?.resolution).toEqual({ action: 'grant-revision', note: 'Fix only P1-1', resolvedBy: 'human-app' });

        const v4 = await f.service.handle({
            action: 'start', parentSessionId: f.parent.id, protocolVersion: 4, requestId: 'cb-4-granted',
            intent: 'explicit', taskId, prompt: 'Targeted fix for P1-1',
        });
        expect(v4.success).toBe(true);
        expect(v4.task?.version).toBe(4);
        await completeVersion(taskId, 4, 'v4 done');

        // Reaching absolute ceiling 8 prevents even human grants
        for (let nextVer = 5; nextVer <= 8; nextVer += 1) {
            const hit = await f.service.handle({
                action: 'start', parentSessionId: f.parent.id, protocolVersion: 4, requestId: `cb-hit-${nextVer}`,
                intent: 'explicit', taskId, prompt: `Trigger gate before v${nextVer}`,
            });
            expect(hit.errorCode).toBe('REVISION_LIMIT_REACHED');
            const grantNext = await f.service.handle({
                action: 'resolve-gate', parentSessionId: f.parent.id, protocolVersion: 4,
                taskId, gateId: hit.decisionGateId!, decision: 'grant-revision',
            }, undefined, { authority: 'human-app' });
            expect(grantNext.success).toBe(true);
            const runNext = await f.service.handle({
                action: 'start', parentSessionId: f.parent.id, protocolVersion: 4, requestId: `cb-run-${nextVer}`,
                intent: 'explicit', taskId, prompt: `Run v${nextVer}`,
            });
            expect(runNext.success).toBe(true);
            await completeVersion(taskId, nextVer, `v${nextVer} done`);
        }

        const hitCeiling = await f.service.handle({
            action: 'start', parentSessionId: f.parent.id, protocolVersion: 4, requestId: 'cb-9',
            intent: 'explicit', taskId, prompt: 'Try v9',
        });
        expect(hitCeiling.success).toBe(false);
        expect(hitCeiling.errorCode).toBe('ABSOLUTE_REVISION_CEILING');
        const grantOverCeiling = await f.service.handle({
            action: 'resolve-gate', parentSessionId: f.parent.id, protocolVersion: 4,
            taskId, gateId: hitCeiling.decisionGateId!, decision: 'grant-revision',
        }, undefined, { authority: 'human-app' });
        expect(grantOverCeiling.success).toBe(false);
        expect(grantOverCeiling.errorCode).toBe('ABSOLUTE_REVISION_CEILING');
        expect(governanceSnapshots.length).toBeGreaterThan(0);
    });

    it('auto-approves P2-only reviewer findings and triggers Decision Gate on bloat warning until human accepts', async () => {
        const f = await fixture();
        f.deps.collectDiffStats = vi.fn(async () => ({
            filesChanged: 2,
            insertions: 620,
            deletions: 10,
            maxSingleFileNetGrowth: 610,
            testInsertions: 0,
            nonTestInsertions: 620,
            bloatWarning: 'single file src/core.ts grew by +610 net lines (>500)',
        }));
        await f.service.handle({ action: 'roles-save', parentSessionId: f.parent.id, role });

        const started = await f.service.handle({
            action: 'start', parentSessionId: f.parent.id, protocolVersion: 4, requestId: 'p2-bloat-1',
            intent: 'explicit', roleId: role.id, prompt: 'Review implementation',
        });
        const taskId = started.taskId!;
        const sent = await f.nextSent(0);
        finish(sent, [
            'Reviewed.',
            '```paws-verdict',
            JSON.stringify({
                decision: 'request-changes',
                summary: 'Only minor P2 style nits',
                checks: { build: 'pass', typecheck: 'pass', tests: 'pass', testSummary: '18/18 passed' },
                findings: [{ id: 'P2-1', severity: 'P2', title: 'Naming nit', impact: 'Minor style preference' }],
            }),
            '```',
        ].join('\n'));

        // Completion and diff governance are published separately. Wait for the second event.
        const inspected = await vi.waitFor(async () => {
            const response = await f.service.handle({ action: 'read', parentSessionId: f.parent.id, protocolVersion: 4, taskId });
            expect(response.task?.diffStats).toBeDefined();
            return response;
        });
        expect(inspected.task?.verdict?.p2OnlyAutoApproved).toBe(true);
        expect(inspected.task?.verdict?.effectiveDecision).toBe('approve-with-notes');
        expect(inspected.task?.diffStats?.bloatWarning).toMatch(/single file src\/core\.ts/);
        expect(inspected.task?.decisionGate?.reason).toBe('bloat-warning');

        // Active gate blocks further agent revisions until resolved by human
        const blocked = await f.service.handle({
            action: 'start', parentSessionId: f.parent.id, protocolVersion: 4, requestId: 'p2-bloat-2',
            intent: 'explicit', taskId, prompt: 'Ignore bloat and keep looping',
        });
        expect(blocked.success).toBe(false);
        expect(blocked.errorCode).toBe('AWAITING_DECISION');

        const accepted = await f.service.handle({
            action: 'resolve-gate', parentSessionId: f.parent.id, protocolVersion: 4,
            taskId, gateId: inspected.task!.decisionGate!.gateId, decision: 'accept', note: 'Growth is expected for new module',
        }, undefined, { authority: 'human-app' });
        expect(accepted.success).toBe(true);
        expect(accepted.task?.decisionGate?.resolution?.action).toBe('accept');

        // Protocol V2 strips governance fields cleanly
        const v2Read = await f.service.handle({ action: 'read', parentSessionId: f.parent.id, protocolVersion: 2, taskId });
        expect(v2Read.success).toBe(true);
        expect(v2Read.task?.decisionGate).toBeUndefined();
        expect(v2Read.task?.budget).toBeUndefined();
    });

    it('opens a worker-blocked decision gate instead of failing open when an explicit paws-verdict block fails validation', async () => {
        const f = await fixture();
        await f.service.handle({ action: 'roles-save', parentSessionId: f.parent.id, role });

        const started = await f.service.handle({
            action: 'start', parentSessionId: f.parent.id, protocolVersion: 4, requestId: 'malformed-verdict-1',
            intent: 'explicit', roleId: role.id, prompt: 'Review implementation',
        });
        const taskId = started.taskId!;
        const sent = await f.nextSent(0);
        finish(sent, [
            'Reviewed.',
            '```paws-verdict',
            JSON.stringify({
                decision: 'request-changes',
                summary: 'Lint failed and critical issue found',
                checks: { build: 'pass', tests: 'pass', lint: 'fail' },
                findings: [{ severity: 'P0', title: 'Broken auth', description: 'Missing check' }],
            }),
            '```',
        ].join('\n'));

        const inspected = await vi.waitFor(async () => {
            const response = await f.service.handle({ action: 'read', parentSessionId: f.parent.id, protocolVersion: 4, taskId });
            expect(response.task?.status).toBe('completed');
            return response;
        });
        expect(inspected.task?.verdict).toBeUndefined();
        expect(inspected.task?.decisionGate).toMatchObject({
            reason: 'worker-blocked',
            recommendedAction: 'grant-revision',
        });
        expect(inspected.task?.decisionGate?.headline).toContain('Malformed paws-verdict block');
    });

    it('P1-3, P1-6, P1-11: binds readOnly launch descriptor, pre-validates batch prompts before mutating state, redacts unsealed batch reads, and blocks direct batch cancel', async () => {
        const f = await fixture();
        const spawnedEnvs: Array<Record<string, string>> = [];
        const origSpawn = f.deps.spawn;
        f.deps.spawn = vi.fn(async (p, r, env, opts) => {
            spawnedEnvs.push(env);
            return origSpawn(p, r, env, opts);
        });

        // P1-6: Oversized prompt (> 100k wire max) fails BEFORE inserting into tasks, saving, publishing, or dispatching!
        await expect(f.service.startBatchTask({
            parent: f.parent,
            requestId: 'oversized-batch-task',
            title: 'Too huge',
            route: { agent: 'codex' },
            prompt: 'X'.repeat(100_005),
            batchId: '11111111-1111-1111-1111-111111111111',
            batchSlotId: 'reviewer-A',
            batchRole: 'reviewer',
        })).rejects.toThrow();
        expect(f.deps.spawn).not.toHaveBeenCalled();
        expect(f.service.findTaskByRequestId(f.parent.id, 'oversized-batch-task')).toBeUndefined();

        // P1-3 & P1-11: Normal batch task spawns with readOnly: true in DELEGATION_REPORTER_ENV, redacts result before seal, and blocks direct cancel.
        let batchSealed = false;
        f.service.setBatchReadGuard(() => batchSealed);
        const started = await f.service.startBatchTask({
            parent: f.parent,
            requestId: 'batch-member-req-1',
            title: 'Reviewer A',
            route: { agent: 'codex' },
            prompt: 'Inspect frozen snapshot',
            batchId: '11111111-1111-1111-1111-111111111111',
            batchSlotId: 'reviewer-A',
            batchRole: 'reviewer',
        });
        const sent = await f.nextSent(0);
        const parsedDescriptor = parseDelegationReporterDescriptor(spawnedEnvs[0][DELEGATION_REPORTER_ENV]);
        expect(parsedDescriptor?.readOnly).toBe(true);
        expect(f.service.findTaskByRequestId(f.parent.id, 'batch-member-req-1')?.task.id).toBe(started.task.id);

        // Direct cancel via cancel_delegated_task MUST be rejected!
        const directCancel = await f.service.handle({
            action: 'cancel',
            parentSessionId: f.parent.id,
            protocolVersion: 3,
            taskId: started.task.id,
        });
        expect(directCancel.success).toBe(false);
        expect(directCancel.error).toMatch(/delegation_batch/i);

        // Reviewer completes before batch seal -> public read_delegated_task MUST redact BOTH top-level and history[].result,
        // AND conform strictly to DelegatedTaskSchema (zero unknown fields like history[].resultAvailable)!
        finish(sent, 'Secret unsealed reviewer draft');
        const redactedRead = await f.service.handle({
            action: 'read',
            parentSessionId: f.parent.id,
            protocolVersion: 3,
            taskId: started.task.id,
        });
        expect(redactedRead.success).toBe(true);
        expect(redactedRead.task?.status).toBe('completed');
        expect(redactedRead.task?.result).toBeUndefined();
        expect(redactedRead.task?.resultAvailable).toBe(false);
        expect(redactedRead.task?.history[0].result).toBeUndefined();
        expect('resultAvailable' in redactedRead.task!.history[0]).toBe(false);
        expect(() => DelegatedTaskSchema.parse(redactedRead.task)).not.toThrow();

        // P1-B: findTaskByRequestId with expectedBatch MUST reject a normal (non-batch) task that shares the same requestId!
        const nonBatch = await f.service.handle({
            action: 'start',
            parentSessionId: f.parent.id,
            protocolVersion: 3,
            requestId: 'batch-judge.11111111-1111-1111-1111-111111111111.1',
            intent: 'explicit',
            route: { agent: 'codex' },
            prompt: 'Ordinary task with colliding requestId',
        });
        expect(nonBatch.success).toBe(true);
        expect(f.service.findTaskByRequestId(f.parent.id, 'batch-judge.11111111-1111-1111-1111-111111111111.1', {
            batchId: '11111111-1111-1111-1111-111111111111',
            batchSlotId: 'judge',
            batchRole: 'judge',
        })).toBeUndefined();
        // Also check isTaskWorkspaceSafeToReclaim fails closed while child is alive and succeeds once child exits!
        expect(await f.service.isTaskWorkspaceSafeToReclaim(f.parent.id, started.task.id)).toBe(false);
        f.alive.delete(sent.child);
        expect(await f.service.isTaskWorkspaceSafeToReclaim(f.parent.id, started.task.id)).toBe(true);

        // Once batch seals, result becomes readable!
        batchSealed = true;
        const sealedRead = await f.service.handle({
            action: 'read',
            parentSessionId: f.parent.id,
            protocolVersion: 3,
            taskId: started.task.id,
        });
        expect(sealedRead.task?.result?.text).toBe('Secret unsealed reviewer draft');
        expect(sealedRead.task?.history[0].result?.text).toBe('Secret unsealed reviewer draft');
        expect(sealedRead.task?.resultAvailable).toBe(true);
    });

    it('safely reuses a settled worktree via reuseWorkspaceFromTaskId and blocks concurrent reuse', async () => {
        const f = await fixture();
        const workspace = {
            mode: 'worktree' as const,
            directory: '/project--wt-shared',
            sourceDirectory: '/project',
            worktreeRoot: '/project--wt-shared',
            gitCommonDir: '/project/.git',
            branch: 'paws/task-shared-1',
            baseCommit: 'abcdef1234567',
        };
        const cleanupWorkspace = vi.fn(async () => ({ removed: true }));
        f.deps.prepareWorkspace = vi.fn(async () => ({ workspace, created: true }));
        f.deps.cleanupWorkspace = cleanupWorkspace;

        const first = await f.service.handle({
            action: 'start',
            parentSessionId: f.parent.id,
            protocolVersion: 3,
            requestId: 'req-wt-owner',
            intent: 'explicit',
            route: { agent: 'codex' },
            prompt: 'Write backend changes',
            workspaceIsolation: 'worktree',
            wait: false,
        });
        expect(first.success).toBe(true);
        const firstSent = await f.nextSent(0);

        // Concurrent reuse while first task is still running MUST be rejected.
        const blocked = await f.service.handle({
            action: 'start',
            parentSessionId: f.parent.id,
            protocolVersion: 3,
            requestId: 'req-wt-concurrent',
            intent: 'explicit',
            route: { agent: 'codex' },
            prompt: 'Review while still writing',
            reuseWorkspaceFromTaskId: first.task!.id,
            wait: false,
        });
        expect(blocked.success).toBe(false);
        expect(blocked.error).toContain('Wait for the active task');

        // Settle the first task, then reuse its worktree without calling prepareWorkspace again.
        finish(firstSent, 'Backend done');
        const reused = await f.service.handle({
            action: 'start',
            parentSessionId: f.parent.id,
            protocolVersion: 3,
            requestId: 'req-wt-followup',
            intent: 'explicit',
            route: { agent: 'codex' },
            prompt: 'Read-only review of backend changes',
            reuseWorkspaceFromTaskId: first.task!.id,
            wait: false,
        });
        expect(reused.success).toBe(true);
        expect(reused.task?.workspace).toMatchObject({
            ...workspace,
            reusedFromTaskId: first.task!.id,
        });
        const reusedSent = await f.nextSent(1);
        expect(f.deps.prepareWorkspace).toHaveBeenCalledTimes(1);
        expect(reusedSent.options.workspace).toMatchObject({
            directory: workspace.directory,
            reusedFromTaskId: first.task!.id,
        });
        expect(cleanupWorkspace).not.toHaveBeenCalled();
    });

    it('delegates directly to an allowDelegation=true Steward Bot via botId, strips parent prompt when isolated, lists bots on v2, and fails closed otherwise', async () => {
        const f = await fixture();
        const isolatedBot = {
            botId: 'writing-bot',
            name: '硬隔离写作助手',
            agent: 'antigravity' as const,
            model: 'gemini-3-pro',
            effort: 'high',
            memoryEnabled: false,
            allowDelegation: true,
            skillScope: { mode: 'only' as const, allow: ['ego-browser'] },
            scopePath: '/tmp/bots/writing-bot',
            avatar: 'steward' as const,
            mascot: 'creator' as const,
            summary: '只装写作与浏览器技能',
        };
        f.deps.resolveBot = vi.fn(async (botId: string) => {
            if (botId === 'writing-bot') return isolatedBot;
            if (botId === 'disabled-bot') {
                return { ...isolatedBot, botId: 'disabled-bot', allowDelegation: false };
            }
            if (botId === 'claude-bot') {
                return { ...isolatedBot, botId: 'claude-bot', agent: 'claude' as const };
            }
            return null;
        });
        f.deps.listDelegatableBots = vi.fn(async () => ([{
            botId: isolatedBot.botId,
            name: isolatedBot.name,
            summary: isolatedBot.summary,
            agent: isolatedBot.agent,
            model: isolatedBot.model,
            effort: isolatedBot.effort,
            memoryEnabled: isolatedBot.memoryEnabled,
            skillScope: isolatedBot.skillScope,
        }]));

        // V4 roles-list with includeBots=true returns delegatable bots; V1/V2/V3/legacy-V4 omit bots.
        const listedV4WithBots = await f.service.handle({
            action: 'roles-list',
            parentSessionId: f.parent.id,
            protocolVersion: 4,
            includeBots: true,
        });
        expect(listedV4WithBots.success).toBe(true);
        expect(listedV4WithBots.bots).toHaveLength(1);
        expect(listedV4WithBots.bots?.[0].botId).toBe('writing-bot');

        const listedV2 = await f.service.handle({ action: 'roles-list', parentSessionId: f.parent.id, protocolVersion: 2 });
        expect(listedV2.success).toBe(true);
        expect(listedV2.bots).toBeUndefined();

        const listedV4Legacy = await f.service.handle({ action: 'roles-list', parentSessionId: f.parent.id, protocolVersion: 4 });
        expect(listedV4Legacy.success).toBe(true);
        expect(listedV4Legacy.bots).toBeUndefined();

        const listedV1 = await f.service.handle({ action: 'roles-list', parentSessionId: f.parent.id });
        expect(listedV1.success).toBe(true);
        expect(listedV1.bots).toBeUndefined();

        // Fail closed when allowDelegation is false, agent is claude, or bot does not exist.
        const blockedDisabled = await f.service.handle({
            action: 'start',
            parentSessionId: f.parent.id,
            protocolVersion: 3,
            requestId: 'req-bot-disabled',
            intent: 'explicit',
            botId: 'disabled-bot',
            prompt: 'Run disabled bot',
            wait: false,
        });
        expect(blockedDisabled.success).toBe(false);

        const blockedClaude = await f.service.handle({
            action: 'start',
            parentSessionId: f.parent.id,
            protocolVersion: 3,
            requestId: 'req-bot-claude',
            intent: 'explicit',
            botId: 'claude-bot',
            prompt: 'Run claude bot',
            wait: false,
        });
        expect(blockedClaude.success).toBe(false);
        expect(blockedClaude.error).toMatch(/Claude/i);

        // Allowed Antigravity isolated bot succeeds on protocolVersion 4, strips botId from published delegationV2 summaries,
        // forwards botBinding to spawn, sets stripParentSystemPrompt=true, and re-validates policy on revision.
        const started = await f.service.handle({
            action: 'start',
            parentSessionId: f.parent.id,
            protocolVersion: 4,
            requestId: 'req-bot-start',
            intent: 'explicit',
            botId: 'writing-bot',
            prompt: 'Write draft v1',
            wait: false,
        });
        expect(started.success).toBe(true);
        expect(started.task?.botId).toBe('writing-bot');
        expect(started.task?.roleId).toBeUndefined();
        expect(started.task?.agent).toBe('antigravity');

        // Published delegationV2 summaries must stay strictly V2-compatible (no botId).
        const lastPublishTasks = (f.deps.publish as ReturnType<typeof vi.fn>).mock.calls.at(-1)?.[1] as Array<Record<string, unknown>> | undefined;
        expect(lastPublishTasks?.some((t) => 'botId' in t)).toBe(false);

        // V1 cancel on a botId task fails without mutating cancelRequested.
        const v1Cancel = await f.service.handle({
            action: 'cancel',
            parentSessionId: f.parent.id,
            taskId: started.task!.id,
        });
        expect(v1Cancel.success).toBe(false);

        const firstSent = await f.nextSent(0);
        expect(firstSent.options.stripParentSystemPrompt).toBe(true);
        expect(f.deps.spawn).toHaveBeenCalledWith(
            expect.anything(),
            expect.objectContaining({ agent: 'antigravity', model: 'gemini-3-pro', effort: 'high' }),
            expect.anything(),
            expect.objectContaining({
                botBinding: expect.objectContaining({
                    botId: 'writing-bot',
                    scopePath: '/tmp/bots/writing-bot',
                    memoryEnabled: false,
                    skillScope: { mode: 'only', allow: ['ego-browser'] },
                }),
            }),
        );

        finish(firstSent, 'Draft v1 complete');
        await vi.waitFor(async () => {
            const read = await f.service.handle({
                action: 'read',
                parentSessionId: f.parent.id,
                protocolVersion: 4,
                taskId: started.task!.id,
            });
            expect(read.task?.status).toBe('completed');
        });
        const revised = await f.service.handle({
            action: 'start',
            parentSessionId: f.parent.id,
            protocolVersion: 4,
            requestId: 'req-bot-revise',
            intent: 'explicit',
            taskId: started.task!.id,
            prompt: 'Tighten intro',
            wait: false,
        });
        expect(revised.success).toBe(true);
        expect(revised.task?.botId).toBe('writing-bot');
        const secondSent = await f.nextSent(1);
        expect(secondSent.options.stripParentSystemPrompt).toBe(true);

        // Revoking allowDelegation after v2 blocks any further taskId revision.
        finish(secondSent, 'Draft v2 complete');
        await vi.waitFor(async () => {
            const read = await f.service.handle({
                action: 'read',
                parentSessionId: f.parent.id,
                protocolVersion: 4,
                taskId: started.task!.id,
            });
            expect(read.task?.status).toBe('completed');
        });
        isolatedBot.allowDelegation = false;
        const blockedRevise = await f.service.handle({
            action: 'start',
            parentSessionId: f.parent.id,
            protocolVersion: 4,
            requestId: 'req-bot-revise-revoked',
            intent: 'explicit',
            taskId: started.task!.id,
            prompt: 'Should fail after revocation',
            wait: false,
        });
        expect(blockedRevise.success).toBe(false);
    });

    it('supports blind steward reviews without parent history and summarizes structured review verdicts for steward', async () => {
        const f = await fixture();
        f.deps.prepareAttachedHistory = vi.fn();
        const human = { authority: 'human-app' as const };
        expect(f.service.getSessionReviewContext(f.parent.id)).toBeNull();

        // Non-review steward work still requires parent history attachment.
        const rejectedBackend = await f.service.handle({
            action: 'start', protocolVersion: 4, requestId: 'backend-no-history', parentSessionId: f.parent.id,
            intent: 'explicit', title: 'Backend', prompt: 'Implement feature', attachParentHistory: false,
            route: { agent: 'codex', model: 'gpt-6.3-astra', effort: 'max' },
            steward: { work: 'backend', project: f.parent.directory, connection: 'codex', profileId: f.parent.accountProfileId! },
        }, undefined, human);
        expect(rejectedBackend.success).toBe(false);

        // Blind steward review succeeds without prepareAttachedHistory and counts for steward assignment accounting.
        const blindReq = {
            action: 'start' as const, protocolVersion: 4 as const, requestId: 'blind-review-1', parentSessionId: f.parent.id,
            intent: 'explicit' as const, title: 'Blind Review', prompt: 'Inspect auth.ts for regressions', attachParentHistory: false,
            route: { agent: 'codex' as const, model: 'gpt-6.3-astra', effort: 'max' },
            steward: { work: 'review' as const, project: f.parent.directory, connection: 'codex' as const, profileId: f.parent.accountProfileId! },
        };
        const started = await f.service.handle(blindReq, undefined, human);
        expect(started.success).toBe(true);
        expect(f.service.hasStewardAssignment(f.parent.id, blindReq.requestId)).toBe(true);
        const sent = await f.nextSent();
        expect(sent.options).toMatchObject({ readOnly: true, permissionMode: 'read-only' });
        expect(sent.options.attachedHistory).toBeUndefined();
        expect(f.deps.prepareAttachedHistory).not.toHaveBeenCalled();

        // Complete the blind review with a structured paws-verdict block containing P0/P1/P2 findings.
        const verdictReply = [
            'Found critical and major issues.',
            '```paws-verdict',
            JSON.stringify({
                decision: 'request-changes',
                summary: 'Token check can be bypassed on fallback path',
                findings: [
                    { id: 'P2-1', severity: 'P2', title: 'Minor naming nit', impact: 'style', evidence: 'auth.ts:10', suggestedFix: 'rename' },
                    { id: 'P1-1', severity: 'P1', title: 'Missing timeout guard', impact: 'hangs', evidence: 'auth.ts:42', suggestedFix: 'add timeout' },
                    { id: 'P0-1', severity: 'P0', title: 'Fallback skips signature check', impact: 'auth bypass', evidence: 'auth.ts:88', suggestedFix: 'verify signature' },
                ],
            }),
            '```',
        ].join('\n');
        finish(sent, verdictReply);
        await vi.waitFor(() => {
            const ctx = f.service.getSessionReviewContext(f.parent.id);
            expect(ctx?.reviewRounds).toBe(1);
            expect(ctx?.recentDelegations[0]).toMatchObject({
                title: 'Blind Review',
                agent: 'codex',
                status: 'completed',
                readOnly: true,
                isolated: true,
                versionCount: 1,
                verdict: {
                    decision: 'request-changes',
                    summary: 'Token check can be bypassed on fallback path',
                    p0: 1,
                    p1: 1,
                    p2: 1,
                    topFindings: [
                        { severity: 'P0', title: 'Fallback skips signature check', evidence: 'auth.ts:88' },
                        { severity: 'P1', title: 'Missing timeout guard', evidence: 'auth.ts:42' },
                    ],
                },
            });
        });

        // Unsealed blind-review batch stays hidden; once sealed, multiple batch reviewers count as 1 review round.
        let batchSealed = false;
        f.service.setBatchReadGuard(() => batchSealed);
        for (const slotId of ['slot-1', 'slot-2']) {
            await f.service.startBatchTask({
                parent: f.parent,
                requestId: `batch-req-${slotId}`,
                batchId: '11111111-1111-1111-1111-111111111111',
                batchSlotId: slotId,
                batchRole: 'reviewer',
                title: `Batch ${slotId}`,
                prompt: 'Blind check',
                route: { agent: 'codex', model: 'gpt-6.3-astra', effort: 'high' },
            });
            const batchSent = await f.nextSent(slotId === 'slot-1' ? 1 : 2);
            finish(batchSent, `Batch review ${slotId} ok`);
        }
        await vi.waitFor(() => {
            expect(f.service.findTaskByRequestId(f.parent.id, 'batch-req-slot-1')?.task.status).toBe('completed');
            expect(f.service.findTaskByRequestId(f.parent.id, 'batch-req-slot-2')?.task.status).toBe('completed');
        });
        expect(f.service.getSessionReviewContext(f.parent.id)?.reviewRounds).toBe(1);
        batchSealed = true;
        const sealedCtx = f.service.getSessionReviewContext(f.parent.id);
        expect(sealedCtx?.reviewRounds).toBe(2);
        expect(sealedCtx?.recentDelegations.filter(item => item.title.startsWith('Batch '))).toHaveLength(1);
    });
});
