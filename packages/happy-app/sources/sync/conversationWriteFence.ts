import { ConversationWriteFenceRegistrationSchema, ConversationWriteFenceReceiptSchema } from '@slopus/happy-wire';
import { assertAccountRuntime } from '@/auth/accountRuntime';
import { apiSocket } from './apiSocket';
import { storage } from './storage';
import { sync } from './sync';
import { t } from '@/text';

const changed = () => new Error(t('session.agentSwitchChanged'));

/** User-triggered enrollment. Persisted server bindings survive opaque metadata and old clients. */
export async function enrollConversationWriteFence(rootId: string, candidateId?: string): Promise<void> {
    if (!await sync.refreshConversationSession(rootId)) throw changed();
    assertAccountRuntime();
    const root = storage.getState().sessions[rootId];
    if (!root?.metadata || root.metadata.conversationRootSessionId && root.metadata.conversationRootSessionId !== rootId) throw changed();
    const version = root.metadataVersion;
    const activeId = root.metadata.conversationActiveSessionId ?? rootId;
    const members: Array<{ sessionId: string; metadataVersion: number }> = [];
    const seen = new Set<string>();
    const assertRoot = () => {
        assertAccountRuntime();
        const current = storage.getState().sessions[rootId];
        if (!current?.metadata || current.metadataVersion !== version
            || (current.metadata.conversationActiveSessionId ?? rootId) !== activeId) throw changed();
    };
    let id = activeId;
    for (;;) {
        if (seen.has(id) || seen.size >= 100) throw changed();
        seen.add(id);
        if (id !== rootId && !await sync.refreshConversationSession(id)) throw changed();
        assertRoot();
        const member = storage.getState().sessions[id];
        if (!member?.metadata || member.metadata.machineId !== root.metadata.machineId || member.metadata.path !== root.metadata.path
            || member.metadata.conversationRootSessionId && member.metadata.conversationRootSessionId !== rootId
            || id !== rootId && member.metadata.conversationActiveSessionId !== undefined) throw changed();
        members.push({ sessionId: id, metadataVersion: member.metadataVersion });
        if (id === rootId) break;
        const predecessor = member.metadata.continuationOfSessionId;
        if (!predecessor) throw changed();
        id = predecessor;
    }
    if (candidateId && !seen.has(candidateId)) {
        if (!await sync.refreshConversationSession(candidateId)) throw changed();
        assertRoot();
        const candidate = storage.getState().sessions[candidateId];
        if (!candidate?.metadata || candidate.metadata.continuationOfSessionId !== activeId
            || candidate.metadata.machineId !== root.metadata.machineId || candidate.metadata.path !== root.metadata.path
            || candidate.metadata.conversationRootSessionId && candidate.metadata.conversationRootSessionId !== rootId) throw changed();
        members.push({ sessionId: candidateId, metadataVersion: candidate.metadataVersion });
    }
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
}
