import { randomUUID } from 'node:crypto';
import type { StewardRpcRequest, StewardRpcResponse } from '@slopus/happy-wire';

// The relay normally waits 30 s. Keep genuinely fast replies inline (<= 3 s)
// and hand off slower LLM judgments to deferred completion promptly instead of
// holding an open WebSocket RPC ack slot for 15 s.
export const STEWARD_INLINE_MS = 3_000;

export async function deliverStewardReply(
    request: StewardRpcRequest,
    handle: (request: StewardRpcRequest) => Promise<StewardRpcResponse>,
    publish: (ticket: string) => Promise<void>,
): Promise<StewardRpcResponse> {
    const work = handle(request);
    if (request.action !== 'advise' || !request.allowDeferred) return work;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const deferred = new Promise<null>(resolve => { timer = setTimeout(() => resolve(null), STEWARD_INLINE_MS); });
    try {
        const result = await Promise.race([work, deferred]);
        if (result) return result;
        const ticket = randomUUID();
        // Persisted session logs remain authoritative. Never put an excerpt,
        // model decision, or session identifier into shared machine state.
        const notify = () => publish(ticket);
        void work.then(notify, notify).catch(() => {
            // Lost notifications are reconciled by the client's bounded read.
        });
        return { success: true, deferredTicket: ticket };
    } finally {
        clearTimeout(timer);
    }
}

export function appendStewardTicket(previous: readonly string[] | undefined, ticket: string) {
    return [...(previous ?? []).filter(id => id !== ticket), ticket].slice(-32);
}
