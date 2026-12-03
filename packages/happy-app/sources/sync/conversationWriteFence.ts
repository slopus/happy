import { ConversationWriteFenceRegistrationSchema, ConversationWriteFenceReceiptSchema } from '@slopus/happy-wire';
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
    if (!await sync.refreshConversationSession(rootId)) throw changed();
    assertOwner();
    const rootEncryption = encryption.getSessionEncryption(rootId);
    if (!rootEncryption) throw changed();
    const cached = enrollments.get(encryption);
    const confirmed = cached?.account === account && cached.serverId === serverId ? cached.members : new Map<string, Enrollment>();
    const isEnrolled = (id: string) => {
        const entry = confirmed.get(id);
        if (!entry || entry.encryption !== encryption.getSessionEncryption(id)) return false;
        if (entry.rootId !== rootId) throw changed();
        return true;
    };
    const root = storage.getState().sessions[rootId];
    if (!root?.metadata || root.metadata.conversationRootSessionId && root.metadata.conversationRootSessionId !== rootId) throw changed();
    const version = root.metadataVersion;
    const activeId = root.metadata.conversationActiveSessionId ?? rootId;
    const members: Array<{ sessionId: string; metadataVersion: number }> = [];
    const memberEncryptions = new Map<string, Enrollment['encryption']>();
    const seen = new Set<string>();
    const assertRoot = () => {
        assertOwner();
        const current = storage.getState().sessions[rootId];
        if (encryption.getSessionEncryption(rootId) !== rootEncryption || !current?.metadata || current.metadataVersion !== version
            || (current.metadata.conversationActiveSessionId ?? rootId) !== activeId) throw changed();
    };
    const addMember = (id: string) => {
        const sessionEncryption = encryption.getSessionEncryption(id);
        if (!sessionEncryption) throw changed();
        memberEncryptions.set(id, sessionEncryption);
        if (!isEnrolled(id)) members.push({ sessionId: id, metadataVersion: storage.getState().sessions[id].metadataVersion });
    };
    let id = activeId;
    for (;;) {
        if (seen.has(id) || seen.size >= 100) throw changed();
        seen.add(id);
        if (id !== rootId && !isEnrolled(id) && !await sync.refreshConversationSession(id)) throw changed();
        assertRoot();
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
        if (!isEnrolled(candidateId) && !await sync.refreshConversationSession(candidateId)) throw changed();
        assertRoot();
        const candidate = storage.getState().sessions[candidateId];
        if (!candidate?.metadata || candidate.metadata.continuationOfSessionId !== activeId
            || candidate.metadata.machineId !== root.metadata.machineId || candidate.metadata.path !== root.metadata.path
            || candidate.metadata.conversationRootSessionId && candidate.metadata.conversationRootSessionId !== rootId) throw changed();
        addMember(candidateId);
    }
    assertRoot();
    // Even this fast path has just refreshed the authoritative root and checked
    // every current predecessor/candidate. Only irreversible enrollment is reused.
    if (!members.length) return;
    const body = ConversationWriteFenceRegistrationSchema.parse({ expectedMetadataVersion: version, members });
    const response = await apiSocket.request(`/v3/sessions/${encodeURIComponent(rootId)}/conversation-write-fence`, {
        method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body),
    });
    assertRoot();
    if (!response.ok) {
        if ([404, 428, 501].includes(response.status)) throw new Error(t('session.agentSwitchUpgradeRequired'));
        const failure = await response.json().catch(() => null) as { error?: string } | null;
        assertRoot();
        if (failure?.error === 'conversation-write-fence-scheduled-task-bound') throw new Error(t('session.agentSwitchScheduledBinding'));
        throw changed();
    }
    const receipt = ConversationWriteFenceReceiptSchema.parse(await response.json());
    assertRoot();
    if (receipt.rootSessionId !== rootId || receipt.rootMetadataVersion !== version) throw changed();
    for (const [id, sessionEncryption] of memberEncryptions) {
        if (encryption.getSessionEncryption(id) !== sessionEncryption) throw changed();
    }
    // Publish the entire receipt together; failures and uncertain ACKs never
    // establish a cache entry for this attempted registration.
    for (const [id, sessionEncryption] of memberEncryptions) confirmed.set(id, { rootId, encryption: sessionEncryption });
    // Old receipts are an optional optimization. Eviction only causes a fresh,
    // server-checked registration; long-running accounts cannot grow this map
    // without bound while creating independent conversations.
    while (confirmed.size > MAX_CACHED_ENROLLMENTS) confirmed.delete(confirmed.keys().next().value!);
    enrollments.set(encryption, { account, serverId, members: confirmed });
}
