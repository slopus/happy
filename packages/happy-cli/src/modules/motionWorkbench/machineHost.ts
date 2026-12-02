/** Machine-owned editor transport for existing sessions. It never controls their agent workers. */
import { createHash, randomUUID } from 'node:crypto';
import { lstat, realpath } from 'node:fs/promises';
import { isAbsolute, join, resolve } from 'node:path';
import {
    MotionMachineRequestSchema, type MotionMachineRequest, type MotionMachineSessionChange,
    type MotionWorkbenchResult,
} from '@slopus/happy-wire';
import { z } from 'zod';
import { createMotionWorkbenchHandlers } from './bridge';
import { createMotionEditor } from './editor';
import { motionActivityIsBusy } from './activity';
import type { MotionProjectActivity } from './contextTools';
import { readMotionProjectContext, hasMotionContextAccess } from './projectContext';
import { MotionWorkbenchError } from './errors';

export type MotionMachineSession = {
    id: string;
    /** A non-secret fingerprint of the server, machine and retained record encryption identity. */
    authority: string;
    metadata: { machineId?: string; path?: string; lifecycleState?: string; conversationDeletePlan?: unknown; hostPid?: number; motionProjectLinks?: Array<{ projectPath: string; projectId: string }> };
    agentState?: { turnStatus?: { status?: string }; requests?: Record<string, unknown>; queuedMessages?: number } | null;
};
type Owner = { links?: MotionMachineSession['metadata']['motionProjectLinks']; workerPid?: number; busy: boolean; sessionId: string; path: string; root: string; stamp: string; authority: string };
type Handlers = ReturnType<typeof createMotionWorkbenchHandlers>;
type Editor = ReturnType<typeof createMotionEditor>;
type Runtime = Owner & { handlers: Handlers; editor: Editor; bindings: Set<string>; requests: number; activeWork: boolean; activityGeneration: number; used: number; disposed: boolean };
type Binding = { runtime: Runtime; phase: 'opening' | 'ready'; projectPath: string };
type Options = {
    machineId: string;
    catalogDirectory: string;
    resolveSession(sessionId: string): Promise<MotionMachineSession>;
    currentAuthority?(sessionId: string): string | undefined;
    onChange(change: MotionMachineSessionChange): void | Promise<void>;
    executable?: string;
    limits?: { sessions?: number; bindings?: number };
    /** Injection boundaries exercise ownership independently of a native editor installation. */
    createHandlers?: typeof createMotionWorkbenchHandlers;
    createEditor?: typeof createMotionEditor;
};
const digest = (input: unknown) => createHash('sha256').update(JSON.stringify(input)).digest('hex');
const failure = (code: ConstructorParameters<typeof MotionWorkbenchError>[0], message: string) => new MotionWorkbenchError(code, message);
const boundMethods = new Set(['motionWorkbenchState', 'motionWorkbenchResource', 'motionWorkbenchOperation', 'motionWorkbenchView', 'motionWorkbenchRetain', 'motionWorkbenchStop', 'motionWorkbenchClose']);
const previewRoutes = new Set(['preview/ack', 'preview/capture']);

export function createMotionMachineHost(options: Options) {
    const runtimes = new Map<string, Runtime>();
    const bindings = new Map<string, Binding>();
    const stoppingProjects = new Set<string>();
    const sessionLimit = Math.max(1, Math.min(options.limits?.sessions ?? 16, 32));
    const bindingLimit = Math.max(1, Math.min(options.limits?.bindings ?? 8, 16));
    let disposed = false, clock = 0;
    const current = (runtime: Runtime) => !disposed && !runtime.disposed && runtimes.get(runtime.sessionId) === runtime;

    function release(runtime: Runtime) {
        if (runtime.disposed) return;
        runtime.disposed = true;
        runtime.editor.dispose();
        for (const id of runtime.bindings) if (bindings.get(id)?.runtime === runtime) bindings.delete(id);
        runtime.bindings.clear();
        if (runtimes.get(runtime.sessionId) === runtime) runtimes.delete(runtime.sessionId);
    }
    function assertCurrent(runtime: Runtime) {
        if (!current(runtime)) throw failure('BINDING_NOT_FOUND', 'The motion-project owner changed. Reopen the project.');
    }
    async function directoryIdentity(path: string) {
        const root = await realpath(path), stat = await lstat(root, { bigint: true });
        if (!stat.isDirectory()) throw failure('PROJECT_NOT_ALLOWED', 'The conversation workspace is unavailable.');
        return { root, dev: stat.dev.toString(), ino: stat.ino.toString() };
    }
    async function resolveOwner(sessionId: string): Promise<Owner> {
        const session = await options.resolveSession(sessionId);
        const metadata = session?.metadata;
        if (session?.id !== sessionId || !session.authority || session.authority.length > 512
            || metadata?.machineId !== options.machineId || typeof metadata.path !== 'string' || !isAbsolute(metadata.path)
            || metadata.conversationDeletePlan || ['archived', 'archiveRequested'].includes(metadata.lifecycleState ?? '')) {
            throw failure('PROJECT_NOT_ALLOWED', 'This machine cannot verify the conversation workspace.');
        }
        if (options.currentAuthority && options.currentAuthority(sessionId) !== session.authority) throw failure('PROJECT_NOT_ALLOWED', 'The retained conversation encryption owner changed.');
        const directory = await directoryIdentity(metadata.path);
        if (options.currentAuthority && options.currentAuthority(sessionId) !== session.authority) throw failure('PROJECT_NOT_ALLOWED', 'The retained conversation encryption owner changed.');
        return { sessionId, path: metadata.path, root: directory.root, authority: session.authority,
            workerPid: metadata.hostPid, links: metadata.motionProjectLinks,
            busy: motionActivityIsBusy(session.agentState),
            stamp: digest([sessionId, options.machineId, session.authority, metadata.path, directory]) };
    }
    function retainedOwner(runtime: Runtime) {
        if (!options.currentAuthority) return;
        let authority: string | undefined;
        try { authority = options.currentAuthority(runtime.sessionId); } catch { /* Missing or unreadable retained identity fails closed. */ }
        if (authority !== runtime.authority) {
            release(runtime);
            throw failure('PROJECT_NOT_ALLOWED', 'The retained conversation encryption owner changed. Reopen the project.');
        }
    }
    async function localOwner(runtime: Runtime) {
        assertCurrent(runtime);
        retainedOwner(runtime);
        const directory = await directoryIdentity(runtime.path);
        if (runtime.stamp !== digest([runtime.sessionId, options.machineId, runtime.authority, runtime.path, directory])) {
            release(runtime);
            throw failure('PROJECT_NOT_ALLOWED', 'The conversation directory changed. Reopen its project artifacts.');
        }
        assertCurrent(runtime);
        retainedOwner(runtime);
    }
    async function freshOwner(sessionId: string, expected?: Runtime): Promise<Owner> {
        const observed = expected ?? runtimes.get(sessionId);
        let owner: Owner;
        try { owner = await resolveOwner(sessionId); }
        catch (error) {
            const previous = runtimes.get(sessionId);
            if (previous && previous === observed) release(previous);
            throw error;
        }
        if (disposed) throw failure('BINDING_NOT_FOUND', 'The machine editor transport has closed.');
        const previous = runtimes.get(sessionId);
        if ((observed && previous !== observed) || (previous && previous.stamp !== owner.stamp)) {
            // A delayed request may only release the exact runtime it observed.
            // It must never dispose a newer replacement occupying this session slot.
            if (previous && previous === observed) release(previous);
            throw failure('PROJECT_NOT_ALLOWED', 'The conversation workspace or encryption owner changed. Reopen its project artifacts.');
        }
        return owner;
    }
    function runtimeFor(owner: Owner): Runtime {
        const previous = runtimes.get(owner.sessionId);
        if (previous) { previous.used = ++clock; previous.workerPid = owner.workerPid; return previous; }
        if (runtimes.size >= sessionLimit) {
            const idle = [...runtimes.values()].filter(runtime => !runtime.bindings.size && !runtime.requests && !runtime.activeWork).sort((a, b) => a.used - b.used)[0];
            if (!idle) throw failure('BUSY', 'Close an existing motion editor before opening another conversation workspace.');
            release(idle);
        }
        // Separate session grants as well as native bindings, within the account-scoped private directory.
        const catalogDirectory = join(options.catalogDirectory, digest([owner.sessionId, owner.authority]));
        const runtime = { ...owner, bindings: new Set<string>(), requests: 0, activeWork: false, activityGeneration: 0, used: ++clock, disposed: false } as Runtime;
        runtime.handlers = (options.createHandlers ?? createMotionWorkbenchHandlers)(owner.root, options.executable, catalogDirectory);
        runtime.editor = (options.createEditor ?? createMotionEditor)(owner.root, {
            executable: options.executable, catalogDirectory,
            onExpired(bindingId) {
                if (bindings.get(bindingId)?.runtime === runtime) bindings.delete(bindingId);
                runtime.bindings.delete(bindingId);
            },
            async canStop(bindingId, projectPath) {
                if ([...bindings].some(([id, binding]) => id !== bindingId && binding.projectPath === projectPath)) throw failure('BUSY', 'This film is open in another conversation or window.');
                const owner = await freshOwner(runtime.sessionId, runtime);
                if (owner.busy) throw failure('BUSY', 'The film conversation still has an active AI task.');
                for (const candidate of runtimes.values()) {
                    if (candidate === runtime || ![...candidate.bindings].some(id => bindings.get(id)?.projectPath === projectPath)) continue;
                    if ((await freshOwner(candidate.sessionId, candidate)).busy) throw failure('BUSY', 'Another film conversation still has an active AI task.');
                }
            },
            onChange(bindingId, sequence) {
                if (!current(runtime) || bindings.get(bindingId)?.runtime !== runtime || bindings.get(bindingId)?.phase !== 'ready') return;
                try { void Promise.resolve(options.onChange({ sessionId: runtime.sessionId, bindingId, sequence })).catch(() => {}); }
                catch { /* Publishing failure does not trigger retries or close a shared native project. */ }
            },
        });
        runtimes.set(owner.sessionId, runtime);
        return runtime;
    }
    function bindingFor(request: Extract<MotionMachineRequest, { method: 'motionWorkbenchState' | 'motionWorkbenchResource' | 'motionWorkbenchOperation' | 'motionWorkbenchView' | 'motionWorkbenchRetain' | 'motionWorkbenchStop' | 'motionWorkbenchClose' }>): { runtime: Runtime; binding: Binding } {
        const binding = bindings.get(request.input.bindingId);
        if (!binding || binding.runtime.sessionId !== request.sessionId) throw failure('BINDING_NOT_FOUND', 'This editor binding does not belong to the conversation.');
        assertCurrent(binding.runtime);
        if (binding.phase !== 'ready' && request.method !== 'motionWorkbenchClose') throw failure('BUSY', 'This motion editor is still opening.');
        return { runtime: binding.runtime, binding };
    }
    async function handleControl(request: Exclude<MotionMachineRequest, { method: 'motionWorkbenchState' | 'motionWorkbenchResource' | 'motionWorkbenchOperation' | 'motionWorkbenchView' | 'motionWorkbenchRetain' | 'motionWorkbenchStop' | 'motionWorkbenchClose' }>): Promise<MotionWorkbenchResult<unknown>> {
        const before = runtimes.get(request.sessionId);
        const owner = await freshOwner(request.sessionId, before);
        const runtime = runtimeFor(owner);
        runtime.requests++;
        try {
            let result: MotionWorkbenchResult<unknown>;
            if (request.method === 'motionWorkbenchOpen') {
                if (bindings.size >= bindingLimit || runtime.bindings.size >= 2) throw failure('BUSY', 'Close an existing motion editor before opening another.');
                const id = request.input.bindingId ?? randomUUID();
                if (bindings.has(id)) throw failure('BUSY', 'This motion editor binding is already owned.');
                const projectPath = resolve(runtime.root, request.input.projectPath);
                if (stoppingProjects.has(projectPath)) throw failure('BUSY', 'This film is stopping.');
                const binding: Binding = { runtime, phase: 'opening', projectPath };
                bindings.set(id, binding); runtime.bindings.add(id);
                let retained = false;
                try {
                    const opened = await runtime.editor.open({ ...request.input, bindingId: id });
                    result = opened;
                    assertCurrent(runtime);
                    if (opened.ok) {
                        await freshOwner(request.sessionId, runtime);
                        if (bindings.get(id) !== binding || opened.value.bindingId !== id) throw failure('BINDING_NOT_FOUND', 'The motion editor opening was cancelled or its owner changed.');
                        binding.phase = 'ready'; retained = true;
                    }
                } finally {
                    if (!retained) {
                        if (bindings.get(id) === binding) bindings.delete(id);
                        runtime.bindings.delete(id);
                        await runtime.editor.close({ bindingId: id });
                    }
                }
                return result;
            }
            switch (request.method) {
                case 'motionWorkbenchList': result = await runtime.handlers.list(request.input); break;
                case 'motionWorkbenchRegister': result = await runtime.handlers.register(request.input); break;
                case 'motionWorkbenchInspect': result = await runtime.handlers.inspect(request.input); break;
                case 'motionWorkbenchContext': {
                    result = await readMotionProjectContext(runtime.handlers, runtime.editor, request.input, () => owner.links);
                    break;
                }
                case 'motionWorkbenchPrepareReview': result = await runtime.handlers.prepareReview(request.input); break;
            }
            assertCurrent(runtime);
            if (result.ok) {
                const owner = await freshOwner(request.sessionId, runtime);
                if (request.method === 'motionWorkbenchContext' && !hasMotionContextAccess(owner.links, (result.value as { snapshot: { projectId: string; projectPath: string } }).snapshot)) throw failure('PROJECT_NOT_ALLOWED', 'The film association changed while reading its context.');
            }
            return result;
        } finally { runtime.requests--; }
    }
    async function handleBound(request: Extract<MotionMachineRequest, { method: 'motionWorkbenchState' | 'motionWorkbenchResource' | 'motionWorkbenchOperation' | 'motionWorkbenchView' | 'motionWorkbenchRetain' | 'motionWorkbenchStop' | 'motionWorkbenchClose' }>): Promise<MotionWorkbenchResult<unknown>> {
        // Close remains available offline and for a planned ID whose opening failed.
        if (request.method === 'motionWorkbenchClose' && !bindings.has(request.input.bindingId)) return { ok: true, value: { closed: true } };
        const { runtime, binding } = bindingFor(request);
        runtime.requests++; runtime.used = ++clock;
        try {
            if (request.method === 'motionWorkbenchClose') {
                try { return await runtime.editor.close(request.input); }
                finally { if (bindings.get(request.input.bindingId) === binding) bindings.delete(request.input.bindingId); runtime.bindings.delete(request.input.bindingId); }
            }
            if (request.method === 'motionWorkbenchRetain') {
                retainedOwner(runtime);
                const result = await runtime.editor.retain(request.input);
                assertCurrent(runtime);
                return result;
            }
            await localOwner(runtime);
            let result: MotionWorkbenchResult<unknown>;
            if (request.method === 'motionWorkbenchStop') {
                await freshOwner(request.sessionId, runtime);
                if (stoppingProjects.has(binding.projectPath)) throw failure('BUSY', 'This film is stopping.');
                stoppingProjects.add(binding.projectPath);
                try {
                    result = await runtime.editor.stop(request.input);
                    if (result.ok) { if (bindings.get(request.input.bindingId) === binding) bindings.delete(request.input.bindingId); runtime.bindings.delete(request.input.bindingId); }
                } finally { stoppingProjects.delete(binding.projectPath); }
                return result;
            } else if (request.method === 'motionWorkbenchView') {
                result = await runtime.editor.view(request.input);
                assertCurrent(runtime);
            } else if (request.method === 'motionWorkbenchOperation') {
                const mutation = request.input.body !== undefined && !previewRoutes.has(request.input.route);
                if (mutation) await freshOwner(request.sessionId, runtime);
                result = await runtime.editor.operation(request.input);
                assertCurrent(runtime);
                if (mutation && result.ok) await freshOwner(request.sessionId, runtime);
            } else {
                // Opaque binding ownership plus the editor's canonical project/grant recheck
                // authorizes resource chunks without an HTTP metadata read per 256 KiB.
                result = request.method === 'motionWorkbenchState'
                    ? await runtime.editor.state(request.input) : await runtime.editor.resource(request.input);
                assertCurrent(runtime);
            }
            retainedOwner(runtime);
            return result;
        } finally { runtime.requests--; }
    }
    return {
        async activity(request: MotionProjectActivity): Promise<MotionWorkbenchResult<{ updated: true }>> {
            try {
                const retained = runtimes.get(request.sessionId);
                if (!request.busy && !retained) return { ok: true, value: { updated: true } };
                if (!request.busy && retained?.workerPid === request.workerPid) {
                    const generation = ++retained.activityGeneration;
                    const result = await retained.editor.activity(false);
                    if (result.ok && current(retained) && retained.workerPid === request.workerPid && retained.activityGeneration === generation) retained.activeWork = false;
                    return result;
                }
                const owner = await freshOwner(request.sessionId);
                if (!owner.workerPid || owner.workerPid !== request.workerPid) throw failure('PROJECT_NOT_ALLOWED', 'The film task worker changed.');
                const runtime = runtimeFor(owner);
                runtime.activityGeneration++;
                runtime.activeWork = request.busy;
                return await runtime.editor.activity(request.busy, owner.links?.map(link => link.projectPath) ?? []);
            } catch { return { ok: false, error: { code: 'PROJECT_NOT_ALLOWED', message: 'The film task worker could not be verified.' } }; }
        },
        async handle(input: unknown): Promise<MotionWorkbenchResult<unknown>> {
            try {
                if (disposed) throw failure('BINDING_NOT_FOUND', 'The machine editor transport has closed.');
                const request = MotionMachineRequestSchema.parse(input);
                return boundMethods.has(request.method)
                    ? await handleBound(request as Parameters<typeof handleBound>[0])
                    : await handleControl(request as Parameters<typeof handleControl>[0]);
            } catch (error) {
                if (error instanceof z.ZodError) return { ok: false, error: { code: 'INVALID_REQUEST', message: 'Invalid machine motion-project request.' } };
                if (error instanceof MotionWorkbenchError) return { ok: false, error: { code: error.code, message: error.message } };
                return { ok: false, error: { code: 'PROJECT_NOT_ALLOWED', message: 'The machine could not verify the motion-project conversation owner.' } };
            }
        },
        dispose() { if (disposed) return; disposed = true; for (const runtime of runtimes.values()) release(runtime); bindings.clear(); },
    };
}
