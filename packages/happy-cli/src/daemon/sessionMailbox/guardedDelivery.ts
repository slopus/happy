import axios from 'axios';
import { ConversationWriteGuardSchema, portableNativeSourceIdentity, type ConversationWriteGuard } from '@slopus/happy-wire';
import type { Metadata } from '@/api/types';
import type { TrackedSession } from '@/daemon/types';

type Snapshot = { metadata: Metadata; metadataVersion: number };
type MailTransport = {
    machineId: string;
    serverUrl: string;
    token: string;
    findSession(id: string): TrackedSession | undefined;
    fetchSnapshot(id: string, tracked: TrackedSession): Promise<Snapshot | null>;
};

function assertWritable(snapshot: Snapshot | null, machineId: string): asserts snapshot is Snapshot {
    const m = snapshot?.metadata;
    if (!m || m.machineId !== machineId || m.application || m.sandbox?.enabled
        || m.lifecycleState === 'archived' || m.lifecycleState === 'archiveRequested'
        || m.conversationDeletePlan || m.conversationSwitch) {
        throw new Error('Session mail destination is unavailable, restricted or changing');
    }
}

// The addressee is fixed by the link. Never redirect mail to a newly selected worker.
async function readGuard(input: MailTransport, targetId: string, pid: number, tracked: TrackedSession) {
    const target = await input.fetchSnapshot(targetId, tracked);
    assertWritable(target, input.machineId);
    if (target.metadata.hostPid !== pid) throw new Error('Session mail worker changed');
    const rootId = target.metadata.conversationRootSessionId ?? targetId;
    let root = target;
    if (rootId !== targetId) {
        const retained = input.findSession(rootId);
        if (!retained?.encryption || retained.happySessionId !== rootId || target.metadata.conversationActiveSessionId !== undefined) {
            throw new Error('Cannot verify session mail conversation root');
        }
        const snapshot = await input.fetchSnapshot(rootId, retained);
        assertWritable(snapshot, input.machineId);
        root = snapshot;
    }
    if ((root.metadata.conversationRootSessionId ?? rootId) !== rootId
        || (root.metadata.conversationActiveSessionId ?? rootId) !== targetId
        || root.metadata.path !== target.metadata.path) {
        throw new Error('Session mail recipient is not the active conversation member');
    }
    return {
        guard: ConversationWriteGuardSchema.parse({
            rootSessionId: rootId,
            rootMetadataVersion: root.metadataVersion,
            targetMetadataVersion: target.metadataVersion,
        }),
        identity: JSON.stringify([rootId, portableNativeSourceIdentity(root.metadata), root.metadata.hostPid,
            portableNativeSourceIdentity(target.metadata), target.metadata.crossAgentRequestId]),
    };
}

const STALE_FENCE_RETRY_DELAYS_MS = [0, 75, 175, 350] as const;

export async function deliverGuardedMail(
    input: MailTransport, targetId: string, pid: number, tracked: TrackedSession,
    message: { localId: string; content: string }, assertCurrent: () => void,
    options?: { staleFenceRetryDelaysMs?: readonly number[] },
): Promise<void> {
    const post = (conversationGuard: ConversationWriteGuard) => {
        assertCurrent();
        return axios.post(
            `${input.serverUrl}/v3/sessions/${encodeURIComponent(targetId)}/messages`,
            { messages: [{ ...message, conversationGuard }] },
            { headers: { Authorization: `Bearer ${input.token}` }, timeout: 15_000, maxRedirects: 0,
                validateStatus: status => status < 500 },
        );
    };
    const postWithLostAckRetry = async (conversationGuard: ConversationWriteGuard) => {
        try {
            return await post(conversationGuard);
        } catch (error) {
            // The relay may have committed before the connection failed. Repeat only
            // the identical guarded ciphertext so a lost ACK cannot cause a new write.
            if (!axios.isAxiosError(error) || (error.response && error.response.status < 500)) throw error;
            return await post(conversationGuard);
        }
    };

    const retryDelays = options?.staleFenceRetryDelaysMs ?? STALE_FENCE_RETRY_DELAYS_MS;
    const initial = await readGuard(input, targetId, pid, tracked);
    let response = await postWithLostAckRetry(initial.guard);
    for (let attempt = 0; attempt < retryDelays.length; attempt += 1) {
        const isProvenStaleNonAdmission = response.status === 409
            && response.data?.error === 'conversation-write-fence-stale'
            && Array.isArray(response.data.messages)
            && response.data.messages.length === 0;
        if (!isProvenStaleNonAdmission) break;
        const delayMs = retryDelays[attempt];
        if (delayMs > 0) {
            await new Promise<void>(resolve => setTimeout(resolve, delayMs));
        }
        assertCurrent();
        // Only an explicit non-admission permits a new plan for the same identity.
        const fresh = await readGuard(input, targetId, pid, tracked);
        if (fresh.identity !== initial.identity) throw new Error('Session mail conversation changed');
        response = await postWithLostAckRetry(fresh.guard);
    }
    const rows = response.data?.messages;
    if (response.status !== 200 || !Array.isArray(rows) || rows.length !== 1
        || rows[0]?.localId !== message.localId || !Number.isSafeInteger(rows[0].seq) || rows[0].seq < 1) {
        const rawError = typeof response.data?.error === 'string'
            ? response.data.error.replace(/[\u0000-\u001f\u007f]+/g, ' ').trim().slice(0, 120)
            : '';
        const serverError = rawError ? `: ${rawError}` : '';
        throw new Error(`Session mail write was not acknowledged (HTTP ${response.status}${serverError})`);
    }
}
