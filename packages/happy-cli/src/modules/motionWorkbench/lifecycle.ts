import { randomUUID } from 'node:crypto';
import type { MotionEditorView } from '@slopus/happy-wire';

export const MOTION_BINDING_LEASE_MS = 90_000;
export function createBindingDeadline(expire: () => void, milliseconds = MOTION_BINDING_LEASE_MS) {
    let closed = false;
    let timer: ReturnType<typeof setTimeout>;
    const retain = () => {
        if (closed) return;
        clearTimeout(timer);
        timer = setTimeout(() => { if (closed) return; closed = true; expire(); }, milliseconds);
        timer.unref?.();
    };
    retain();
    return { retain, dispose() { closed = true; clearTimeout(timer); } };
}

type NativeConnection = { origin: string; api: string; state: Record<string, any> };
/** A native viewer connection, not a status monitor. Heartbeats publish only its cached view;
 * response commands are never consumed, and no project/status/storage scan runs on the timer.
 * The native host's existing30minute idle clock starts when its final viewer/job releases. */
export async function attachNativeStudioLease(native: NativeConnection, options: {
    fetcher?: typeof fetch; onLost?: () => void; intervalMs?: number;
} = {}) {
    const fetcher = options.fetcher ?? fetch;
    const attachment = { clientId: randomUUID(), attachmentId: randomUUID(), attachmentEpoch: 1 };
    let active = true, timer: ReturnType<typeof setInterval> | undefined;
    let view: MotionEditorView = { buildId: native.state.buildId, documentRevision: native.state.document.revision,
        generation: native.state.generation, playback: { time: 0, playing: false } };
    let pending: Promise<void> = Promise.resolve();
    const post = async (route: string, body: unknown) => {
        const response = await fetcher(native.origin + native.api + '/' + route, { method: 'POST', redirect: 'error',
            headers: { 'content-type': 'application/json' }, body: JSON.stringify(body), signal: AbortSignal.timeout(5000) });
        await response.body?.cancel();
        if (!response.ok) throw new Error('Native viewer connection is unavailable');
    };
    const report = () => {
        const task = pending.then(async () => {
            if (!active) return;
            await post('studio/report', { ...attachment, state: { revision: 0, locked: false, preview: {}, ...view }, visibility: 'visible' });
        });
        pending = task.catch(() => {});
        return task;
    };
    try { await post('studio/attach', attachment); await report(); }
    catch (error) { active = false; await post('clients/release', attachment).catch(() => {}); throw error; }
    timer = setInterval(() => {
        void report().catch(() => {
            if (!active) return;
            active = false; clearInterval(timer); options.onLost?.();
        });
    }, options.intervalMs ?? 1000);
    timer.unref?.();
    let release: Promise<void> | undefined;
    return {
        clientId: attachment.clientId,
        async update(next: MotionEditorView) { if (!active) throw new Error('Native viewer connection has closed'); view = next; await report(); },
        release() {
            if (release) return release;
            active = false; clearInterval(timer);
            release = pending.then(() => post('clients/release', attachment));
            return release;
        },
    };
}

export function assertNativeProjectStoppable(state: Record<string, any>, ownedClients: Set<string>) {
    if (!Array.isArray(state.studioSessions)) throw new Error('Cannot verify the other viewers of this film');
    for (const view of state.studioSessions) {
        if (typeof view?.clientId !== 'string' || typeof view.connected !== 'boolean') throw new Error('Cannot verify the other viewers of this film');
        if (view.connected && !ownedClients.has(view.clientId)) throw new Error('This film is still open in another window or device');
    }
    if (state.lifecycle?.saveError || state.documentConflict) throw new Error('The film has an unresolved save error');
    const exportPhase = state.export?.status ?? state.export?.phase;
    if (state.preparing || state.buildsInFlight > 0 || state.historyOperation
        || ['queued', 'running', 'rendering', 'preparing', 'cancelling'].includes(exportPhase)) throw new Error('The film still has running work');
}
