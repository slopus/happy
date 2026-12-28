import { canResumeAntigravity } from '@slopus/happy-wire';
import type { Machine, Session } from '@/sync/storageTypes';
import { isArchivedLifecycleState } from './sessionLifecycle';
import { isMachineOnline } from './machineUtils';

export type SessionResumeAvailability =
    | 'hidden'
    | 'missing-machine'
    | 'missing-backend-id'
    | 'wrong-machine'
    | 'machine-offline'
    | 'rpc-unavailable'
    | 'available';

export function resolveSessionResumeAvailability(input: {
    isConnected: boolean;
    hasMachineId: boolean;
    hasBackendResumeId: boolean;
    hasMachine: boolean;
    machineOnline: boolean;
    rpcAvailable?: boolean;
}): SessionResumeAvailability {
    // Resume restarts the worker; a failed *turn* does not disconnect it.
    if (input.isConnected) return 'hidden';
    if (!input.hasMachineId) return 'missing-machine';
    if (!input.hasBackendResumeId) return 'missing-backend-id';
    if (!input.hasMachine) return 'wrong-machine';
    if (!input.machineOnline) return 'machine-offline';
    if (input.rpcAvailable === false) return 'rpc-unavailable';
    return 'available';
}

export function sessionResumeAvailability(session: Pick<Session, 'metadata'>, machine: Machine | null | undefined, isConnected: boolean) {
    const metadata = session.metadata;
    const agy = metadata?.flavor === 'antigravity';
    return resolveSessionResumeAvailability({
        isConnected,
        hasMachineId: Boolean(metadata?.machineId),
        hasBackendResumeId: agy
            ? canResumeAntigravity(metadata) && Number.isSafeInteger(metadata.hostPid) && (metadata.hostPid ?? 0) > 0
            : Boolean(metadata?.claudeSessionId || metadata?.codexThreadId),
        hasMachine: Boolean(machine && machine.id === metadata?.machineId),
        machineOnline: Boolean(machine && isMachineOnline(machine)),
        rpcAvailable: (!agy || machine?.metadata?.antigravityResume === 1) && machine?.metadata?.resumeSupport?.rpcAvailable !== false,
    });
}

export function canScheduleAntigravitySession(session: Session, machine: Machine | null | undefined): boolean {
    return session.active || (canResumeAntigravity(session.metadata) && !!session.metadata.hostPid
        && !!machine && machine.id === session.metadata.machineId && machine.metadata?.antigravityResume === 1
        && machine.metadata.scheduledTasksAntigravity === 1);
}

/** Only user delivery can wake an inactive worker. Reading history never starts one. */
export function canWakeAntigravity(session: Session, machine: Machine | null | undefined): boolean {
    const meta = session.metadata;
    return session.active === false && session.presence !== 'online'
        && meta?.flavor === 'antigravity'
        && !isArchivedLifecycleState(meta.lifecycleState) && !meta.conversationDeletePlan && !meta.conversationSwitch
        && session.agentState?.turnStatus?.status !== 'running'
        && sessionResumeAvailability(session, machine, false) === 'available';
}
