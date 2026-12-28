import type { Machine, Session } from './storageTypes';
import { canWakeAntigravity } from '@/utils/sessionResumeAvailability';
import type { SpawnSessionResult } from './ops';

/** Concurrent sends must wait for the same worker before admitting any message to the outbox. */
export class SessionSendRecovery {
    private attempts = new Map<string, { owner: object; key: string; pending: Promise<void> }>();

    async ensure(session: Session | undefined, owner: object, resume: () => Promise<SpawnSessionResult>, machine?: Machine): Promise<void> {
        const metadata = session?.metadata;
        const turn = session?.agentState?.turnStatus;
        if (!session || !metadata) return;
        if (metadata.flavor === 'antigravity') {
            if (metadata.antigravityEphemeral && (session.active !== false || session.presence === 'online')) {
                throw new Error('session-recovery-unavailable');
            }
            if (session.active !== false || session.presence === 'online') return;
            // The very first input can precede publication of the native handle.
            // A disconnected conversation with history cannot accept a direct reply.
            if (metadata.antigravitySessionId === undefined && session.seq === 0 && !session.agentState?.turnStatus) return;
            if (!canWakeAntigravity(session, machine)) throw new Error('session-recovery-unavailable');
        } else {
            if (metadata.flavor !== 'codex' || !metadata.codexAccountProfileId
                || !metadata.codexThreadId || !turn || turn.status === 'running') return;
            // A capability describes the old worker, not whether it is still alive.
            if (turn.status !== 'failed' && (!metadata.hostPid
                || (session.active !== false && metadata.capabilities?.codexCredentialRecovery === true))) return;
        }
        const key = JSON.stringify([metadata.flavor, metadata.machineId, metadata.antigravitySessionId, metadata.hostPid,
            turn?.status, turn?.turnId, turn?.updatedAt]);
        const current = this.attempts.get(session.id);
        if (current?.owner === owner && current.key === key) return current.pending;
        const pending = (async () => {
            const result = await resume();
            if (result.type !== 'success') throw new Error(result.type === 'error' ? result.errorMessage : 'session-recovery-unavailable');
            if (result.sessionId !== session.id) throw new Error('session-recovery-id-changed');
        })();
        const attempt = { owner, key, pending };
        this.attempts.set(session.id, attempt);
        let succeeded = false;
        try {
            await pending;
            succeeded = true;
        } finally {
            // Only Codex caches success for the same failed turn. For a
            // disconnected ACP worker a prior wake is no proof of liveness.
            if ((!succeeded || metadata.flavor === 'antigravity') && this.attempts.get(session.id) === attempt) {
                this.attempts.delete(session.id);
            }
        }
    }
}
