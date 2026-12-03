import { ConversationWriteFenceRegistrationSchema, ConversationWriteFenceReceiptSchema, portableNativeSourceIdentity } from '@slopus/happy-wire';
import { assertAccountRuntime, getRuntimeAccountSelection } from '@/auth/accountRuntime';
import { apiSocket } from './apiSocket';
import { storage } from './storage';
import { sync } from './sync';
import { t } from '@/text';

const changed = () => new Error(t('session.agentSwitchChanged'));

type Enrollment = { rootId: string; encryption: NonNullable<ReturnType<typeof sync.encryption.getSessionEncryption>> };
const MAX_CACHED_ENROLLMENTS = 4096;
// The server never permits an enrolled session to bind to another root. Cache
// only that immutable fact, never a metadata version or switch authority. A new
// account, Sync encryption owner or session key starts with no confirmed facts.
const enrollments = new WeakMap<typeof sync.encryption, {
    account: ReturnType<typeof getRuntimeAccountSelection>;
    serverId: string;
    members: Map<string, Enrollment>;
}>();

type EnrollmentScope = {
    version: number;
    members: Array<{ sessionId: string; metadataVersion: number }>;
    keys: Map<string, Enrollment['encryption']>;
    identities: Map<string, string>;
    assertOwnership(): void;
    assertRoot(): void;
};

/** User-triggered enrollment. Persisted server bindings survive opaque metadata and old clients. */
export async function enrollConversationWriteFence(rootId: string, candidateId?: string): Promise<void> {
    assertAccountRuntime();
    const account = getRuntimeAccountSelection();
    const encryption = sync.encryption;
    const serverId = sync.serverID;
    if (!encryption) throw changed();
    const assertOwner = () => {
        assertAccountRuntime();
        if (getRuntimeAccountSelection() !== account || sync.encryption !== encryption || sync.serverID !== serverId) throw changed();
    };
    const cached = enrollments.get(encryption);
    const confirmed = cached?.account === account && cached.serverId === serverId ? cached.members : new Map<string, Enrollment>();
    const isEnrolled = (id: string) => {
        const entry = confirmed.get(id);
        if (!entry || entry.encryption !== encryption.getSessionEncryption(id)) return false;
        if (entry.rootId !== rootId) throw changed();
        return true;
    };
    const identityOf = (id: string): string | undefined => {
        const session = storage.getState().sessions[id], metadata = session?.metadata;
        if (!metadata) return;
        // Native startup may update catalogs/configuration and therefore
        // metadata versions. Such updates never authorize a different
        // lineage, context, request, worker or historical source frontier.
        return JSON.stringify([id, portableNativeSourceIdentity(metadata), metadata.hostPid,
            metadata.crossAgentRequestId, metadata.conversationActiveSessionId, metadata.conversationSwitch,
            metadata.lifecycleState, metadata.conversationDeletePlan,
            id === candidateId ? null : [session.seq, session.lastMessageAt]]);
    };

    async function collect(previous?: EnrollmentScope): Promise<EnrollmentScope> {
        previous?.assertOwnership(); assertOwner();
        if (!await sync.refreshConversationSession(rootId)) throw changed();
        previous?.assertOwnership(); assertOwner();
        const rootEncryption = encryption.getSessionEncryption(rootId);
        const root = storage.getState().sessions[rootId];
        if (!rootEncryption || !root?.metadata || root.metadata.conversationRootSessionId && root.metadata.conversationRootSessionId !== rootId) throw changed();
        const version = root.metadataVersion;
        const activeId = root.metadata.conversationActiveSessionId ?? rootId;
        const members: EnrollmentScope['members'] = [];
        const keys: EnrollmentScope['keys'] = new Map();
        const identities = new Map<string, string>();
        const seen = new Set<string>();
        const assertOwnership = () => {
            assertOwner();
            for (const [id, key] of keys) if (encryption.getSessionEncryption(id) !== key) throw changed();
        };
        const assertRoot = () => {
            assertOwnership();
            const current = storage.getState().sessions[rootId];
            if (encryption.getSessionEncryption(rootId) !== rootEncryption || !current?.metadata || current.metadataVersion !== version
                || (current.metadata.conversationActiveSessionId ?? rootId) !== activeId) throw changed();
            // Ordinary first enrollment can run while its active model emits
            // more output. Freeze the complete frontier only when recovering
            // this operation's explicit stale registration, not globally.
            if (previous) for (const [id, identity] of identities) if (identityOf(id) !== identity) throw changed();
        };
        const addMember = (id: string) => {
            const session = storage.getState().sessions[id];
            const key = encryption.getSessionEncryption(id);
            const identity = identityOf(id);
            if (!key || !identity) throw changed();
            if (previous && previous.identities.get(id) !== identity) throw changed();
            keys.set(id, key); identities.set(id, identity);
            if (!isEnrolled(id)) members.push({ sessionId: id, metadataVersion: session.metadataVersion });
        };
        let id = activeId;
        for (;;) {
            if (seen.has(id) || seen.size >= 100) throw changed();
            seen.add(id);
            // A stale registration gets a fresh pass of every source, including
            // members whose immutable server enrollment is already cached.
            if (id !== rootId && (previous || !isEnrolled(id)) && !await sync.refreshConversationSession(id)) throw changed();
            previous?.assertOwnership(); assertRoot();
            const member = storage.getState().sessions[id];
            if (!member?.metadata || member.metadata.machineId !== root.metadata.machineId || member.metadata.path !== root.metadata.path
                || member.metadata.conversationRootSessionId && member.metadata.conversationRootSessionId !== rootId
                || id !== rootId && member.metadata.conversationActiveSessionId !== undefined) throw changed();
            addMember(id);
            if (id === rootId) break;
            const predecessor = member.metadata.continuationOfSessionId;
            if (!predecessor) throw changed();
            id = predecessor;
        }
        if (candidateId && !seen.has(candidateId)) {
            if ((previous || !isEnrolled(candidateId)) && !await sync.refreshConversationSession(candidateId)) throw changed();
            previous?.assertOwnership(); assertRoot();
            const candidate = storage.getState().sessions[candidateId];
            if (!candidate?.metadata || candidate.metadata.continuationOfSessionId !== activeId
                || candidate.metadata.machineId !== root.metadata.machineId || candidate.metadata.path !== root.metadata.path
                || candidate.metadata.conversationRootSessionId && candidate.metadata.conversationRootSessionId !== rootId) throw changed();
            addMember(candidateId);
        }
        assertRoot();
        if (previous && (identities.size !== previous.identities.size || [...previous.identities.keys()].some(id => !identities.has(id)))) throw changed();
        return { version, members, keys, identities, assertOwnership, assertRoot };
    }

    async function register(scope: EnrollmentScope): Promise<'registered' | 'stale'> {
        scope.assertRoot();
        // Even this fast path has just refreshed authoritative root state and
        // checked every predecessor/candidate. Only immutable facts are reused.
        if (!scope.members.length) return 'registered';
        const body = ConversationWriteFenceRegistrationSchema.parse({ expectedMetadataVersion: scope.version, members: scope.members });
        const response = await apiSocket.request(`/v3/sessions/${encodeURIComponent(rootId)}/conversation-write-fence`, {
            method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body),
        });
        scope.assertOwnership();
        if (!response.ok) {
            if ([404, 428, 501].includes(response.status)) throw new Error(t('session.agentSwitchUpgradeRequired'));
            const failure = await response.json().catch(() => null) as { error?: string } | null;
            scope.assertOwnership();
            // Only this exact transactional rejection proves no registration
            // was admitted. Unknown/lost responses and other conflicts stop.
            if (response.status === 409 && failure?.error === 'conversation-write-fence-stale') return 'stale';
            scope.assertRoot();
            if (failure?.error === 'conversation-write-fence-scheduled-task-bound') throw new Error(t('session.agentSwitchScheduledBinding'));
            throw changed();
        }
        scope.assertRoot();
        const receipt = ConversationWriteFenceReceiptSchema.parse(await response.json());
        scope.assertRoot();
        if (receipt.rootSessionId !== rootId || receipt.rootMetadataVersion !== scope.version) throw changed();
        for (const [id, key] of scope.keys) confirmed.set(id, { rootId, encryption: key });
        while (confirmed.size > MAX_CACHED_ENROLLMENTS) confirmed.delete(confirmed.keys().next().value!);
        enrollments.set(encryption, { account, serverId, members: confirmed });
        return 'registered';
    }

    const initial = await collect();
    if (await register(initial) === 'registered') return;
    // A single explicit CAS-conflict recovery, never a status-query loop or a
    // replacement operation. Revalidate the same complete scope before retry.
    const refreshed = await collect(initial);
    if (await register(refreshed) !== 'registered') throw changed();
}
