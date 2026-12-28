/** Bind one encrypted Paws session to the original native Antigravity thread. */
import { canResumeAntigravity } from '@slopus/happy-wire';
import { decodeBase64, encodeBase64 } from '@/api/encryption';
import type { Metadata, Session } from '@/api/types';
import type { SessionEncryptionData } from '@/daemon/types';
import { scheduledLaunchPermission, SCHEDULED_PERMISSION_ENV } from '@/daemon/scheduledTasks/permissions';

export function isAntigravityArchive(metadata: Metadata): boolean {
    return metadata.lifecycleState === 'archiveRequested' || metadata.lifecycleState === 'archived';
}

/** Only the exact archive snapshot selected by Restore may be reopened. */
export function sameAntigravityArchive(saved: Metadata, current: Metadata | null | undefined): boolean {
    return !!current && isAntigravityArchive(saved) && saved.lifecycleState === current.lifecycleState
        && saved.lifecycleStateSince === current.lifecycleStateSince;
}

export function assertAntigravityBinding(saved: Metadata, current: Metadata | undefined, machineId: string, allowRestore = false): void {
    if (!canResumeAntigravity(saved) || !canResumeAntigravity(current)
        || saved.machineId !== machineId || current.machineId !== machineId
        || !current.path || current.path !== saved.path || current.antigravitySessionId !== saved.antigravitySessionId
        || current.antigravityScheduledPermission !== saved.antigravityScheduledPermission
        || current.portableContextBoundary?.id !== saved.portableContextBoundary?.id
        || current.conversationSwitch || current.conversationDeletePlan
        || (isAntigravityArchive(current) && !allowRestore)) {
        throw new Error('Cannot verify the original Antigravity session on this machine.');
    }
}

export function sessionReconnectEnvironment(id: string, metadata: Metadata, encryption: SessionEncryptionData): Record<string, string> {
    return {
        HAPPY_RECONNECT_SESSION_ID: id,
        HAPPY_RECONNECT_ENCRYPTION_KEY: encodeBase64(encryption.encryptionKey),
        HAPPY_RECONNECT_ENCRYPTION_VARIANT: encryption.encryptionVariant,
        HAPPY_RECONNECT_SEQ: String(encryption.seq),
        HAPPY_RECONNECT_METADATA_VERSION: String(encryption.metadataVersion),
        HAPPY_RECONNECT_AGENT_STATE_VERSION: String(encryption.agentStateVersion),
        HAPPY_RECONNECT_METADATA_JSON: JSON.stringify(metadata),
    };
}

/** Consume all reconnect material before launching any native process or MCP server. */
export function takeAntigravityReconnect(agent: string, resumeId: string | undefined, env = process.env): Session | undefined {
    const reconnect: NodeJS.ProcessEnv = {};
    for (const key of Object.keys(env)) {
        if (!key.startsWith('HAPPY_RECONNECT_')) continue;
        reconnect[key] = env[key];
        delete env[key];
    }
    if (resumeId === undefined && !Object.keys(reconnect).length) return;
    const invalid = new Error('Invalid Antigravity reconnect data.');
    const id = reconnect.HAPPY_RECONNECT_SESSION_ID;
    const variant = reconnect.HAPPY_RECONNECT_ENCRYPTION_VARIANT;
    const key = reconnect.HAPPY_RECONNECT_ENCRYPTION_KEY;
    if (agent !== 'antigravity' || !resumeId || !id?.trim() || !key || (variant !== 'legacy' && variant !== 'dataKey')) throw invalid;
    const encryptionKey = decodeBase64(key);
    if (encryptionKey.length !== 32) throw invalid;
    const version = (value?: string) => {
        if (!value?.match(/^\d+$/) || !Number.isSafeInteger(Number(value))) throw invalid;
        return Number(value);
    };
    let metadata: Metadata;
    try { metadata = JSON.parse(reconnect.HAPPY_RECONNECT_METADATA_JSON ?? ''); }
    catch { throw invalid; }
    if (!canResumeAntigravity(metadata) || metadata.antigravitySessionId !== resumeId) throw invalid;
    const restoreVersion = reconnect.HAPPY_RECONNECT_RESTORE_VERSION;
    if (isAntigravityArchive(metadata) !== (restoreVersion !== undefined)
        || (restoreVersion !== undefined && version(restoreVersion) !== version(reconnect.HAPPY_RECONNECT_METADATA_VERSION))) throw invalid;
    const session: Session = {
        id, metadata, encryptionKey, encryptionVariant: variant, agentState: null,
        seq: version(reconnect.HAPPY_RECONNECT_SEQ),
        metadataVersion: version(reconnect.HAPPY_RECONNECT_METADATA_VERSION),
        agentStateVersion: version(reconnect.HAPPY_RECONNECT_AGENT_STATE_VERSION),
    };
    // A one-shot exit flag never follows a human reply. Keep the stricter
    // permission ceiling if a dedicated task has since been reconfigured.
    const saved = metadata.antigravityScheduledPermission;
    if (saved !== undefined) {
        if (!['read-only', 'default', 'yolo'].includes(saved)) throw invalid;
        const requested = scheduledLaunchPermission('antigravity', env);
        if (!requested || saved === 'read-only' || (saved === 'default' && requested === 'bypassPermissions')) {
            env[SCHEDULED_PERMISSION_ENV] = saved;
        }
    }
    return session;
}
