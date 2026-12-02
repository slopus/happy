/** Machine-owned editor transport for existing sessions. It never controls their agent workers. */
import { createHash, randomUUID } from 'node:crypto';
import { lstat, realpath } from 'node:fs/promises';
import { isAbsolute, join } from 'node:path';
import {
    MotionMachineRequestSchema, type MotionMachineRequest, type MotionMachineSessionChange,
    type MotionWorkbenchResult,
} from '@slopus/happy-wire';
import { z } from 'zod';
import { createMotionWorkbenchHandlers } from './bridge';
import { createMotionEditor } from './editor';
import { MotionWorkbenchError } from './errors';

export type MotionMachineSession = {
    id: string;
    /** A non-secret fingerprint of the server, machine and retained record encryption identity. */
    authority: string;
    metadata: { machineId?: string; path?: string; lifecycleState?: string; conversationDeletePlan?: unknown };
};
type Owner = { sessionId: string; path: string; root: string; stamp: string; authority: string };
type Handlers = ReturnType<typeof createMotionWorkbenchHandlers>;
type Editor = ReturnType<typeof createMotionEditor>;
type Runtime = Owner & { handlers: Handlers; editor: Editor; bindings: Set<string>; requests: number; used: number; disposed: boolean };
type Binding = { runtime: Runtime; phase: 'opening' | 'ready' };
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
const boundMethods = new Set(['motionWorkbenchState', 'motionWorkbenchResource', 'motionWorkbenchOperation', 'motionWorkbenchClose']);
const previewRoutes = new Set(['preview/ack', 'preview/capture']);

export function createMotionMachineHost(options: Options) {
    const runtimes = new Map<string, Runtime>();
    const bindings = new Map<string, Binding>();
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
        if (previous) { previous.used = ++clock; return previous; }
        if (runtimes.size >= sessionLimit) {
            const idle = [...runtimes.values()].filter(runtime => !runtime.bindings.size && !runtime.requests).sort((a, b) => a.used - b.used)[0];
            if (!idle) throw failure('BUSY', 'Close an existing motion editor before opening another conversation workspace.');
            release(idle);
        }
        // Separate session grants as well as native bindings, within the account-scoped private directory.
        const catalogDirectory = join(options.catalogDirectory, digest([owner.sessionId, owner.authority]));
        const runtime = { ...owner, bindings: new Set<string>(), requests: 0, used: ++clock, disposed: false } as Runtime;
        runtime.handlers = (options.createHandlers ?? createMotionWorkbenchHandlers)(owner.root, options.executable, catalogDirectory);
        runtime.editor = (options.createEditor ?? createMotionEditor)(owner.root, {
            executable: options.executable, catalogDirectory,
            onChange(bindingId, sequence) {
                if (!current(runtime) || bindings.get(bindingId)?.runtime !== runtime || bindings.get(bindingId)?.phase !== 'ready') return;
                try { void Promise.resolve(options.onChange({ sessionId: runtime.sessionId, bindingId, sequence })).catch(() => {}); }
                catch { /* Publishing failure does not trigger retries or close a shared native project. */ }
            },
        });
        runtimes.set(owner.sessionId, runtime);
        return runtime;
    }
    function bindingFor(request: Extract<MotionMachineRequest, { method: 'motionWorkbenchState' | 'motionWorkbenchResource' | 'motionWorkbenchOperation' | 'motionWorkbenchClose' }>): { runtime: Runtime; binding: Binding } {
        const binding = bindings.get(request.input.bindingId);
        if (!binding || binding.runtime.sessionId !== request.sessionId) throw failure('BINDING_NOT_FOUND', 'This editor binding does not belong to the conversation.');
        assertCurrent(binding.runtime);
        if (binding.phase !== 'ready' && request.method !== 'motionWorkbenchClose') throw failure('BUSY', 'This motion editor is still opening.');
        return { runtime: binding.runtime, binding };
    }
    async function handleControl(request: Exclude<MotionMachineRequest, { method: 'motionWorkbenchState' | 'motionWorkbenchResource' | 'motionWorkbenchOperation' | 'motionWorkbenchClose' }>): Promise<MotionWorkbenchResult<unknown>> {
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
                const binding: Binding = { runtime, phase: 'opening' };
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
                case 'motionWorkbenchPrepareReview': result = await runtime.handlers.prepareReview(request.input); break;
            }
            assertCurrent(runtime);
            if (result.ok) await freshOwner(request.sessionId, runtime);
            return result;
        } finally { runtime.requests--; }
    }
    async function handleBound(request: Extract<MotionMachineRequest, { method: 'motionWorkbenchState' | 'motionWorkbenchResource' | 'motionWorkbenchOperation' | 'motionWorkbenchClose' }>): Promise<MotionWorkbenchResult<unknown>> {
        // Close remains available offline and for a planned ID whose opening failed.
        if (request.method === 'motionWorkbenchClose' && !bindings.has(request.input.bindingId)) return { ok: true, value: { closed: true } };
        const { runtime, binding } = bindingFor(request);
        runtime.requests++; runtime.used = ++clock;
        try {
            if (request.method === 'motionWorkbenchClose') {
                try { return await runtime.editor.close(request.input); }
                finally { if (bindings.get(request.input.bindingId) === binding) bindings.delete(request.input.bindingId); runtime.bindings.delete(request.input.bindingId); }
            }
            await localOwner(runtime);
            let result: MotionWorkbenchResult<unknown>;
            if (request.method === 'motionWorkbenchOperation') {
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
