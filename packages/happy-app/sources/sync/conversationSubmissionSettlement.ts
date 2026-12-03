import { portableNativeSourceIdentity } from '@slopus/happy-wire';
import type { Metadata } from './storageTypes';
import type { ConversationSubmissionJob } from './conversationSubmissionQueue';

/** Exact delivery receipts settle the first input even when another device has
 * since moved authority. Following local input never inherits that old lease. */
export async function settleDeliveredConversationSubmission(job: ConversationSubmissionJob, deps: {
    acknowledgeFirst(): Promise<void>;
    scope(): Promise<{ root: Metadata | null; target: Metadata | null }>;
    promote(id: string, mode: ConversationSubmissionJob['followers'][number]['modeMeta']): Promise<void>;
    fail(id: string): Promise<void>;
}) {
    const remote = job.remote;
    if (!remote?.deliveryConfirmed || remote.status !== 'completed' || !job.request
        || remote.requestId !== job.id || remote.rootId !== job.rootId || remote.sourceId !== job.sourceId
        || remote.targetId !== job.request.record.targetId || remote.localIds.length !== job.request.localIds.length
        || remote.localIds.some((id, index) => id !== job.request!.localIds[index])) throw new Error('Conversation delivery proof unavailable');
    await deps.acknowledgeFirst();
    if (!job.followers.length) return;
    let scope: Awaited<ReturnType<typeof deps.scope>> | undefined;
    try { scope = await deps.scope(); } catch { /* Unverified followers remain recoverable. */ }
    const root = scope?.root;
    const target = scope?.target;
    const rootProof = job.request.liveContextSources.find(source => source.sessionId === job.rootId);
    const usable = !!root && !!target && !root.conversationDeletePlan && !target.conversationDeletePlan
        && !root.conversationSwitch && root.conversationActiveSessionId === remote.targetId
        && ![root.lifecycleState, target.lifecycleState].some(state => ['archived', 'archiveRequested'].includes(state ?? ''))
        && target.conversationRootSessionId === job.rootId && target.continuationOfSessionId === job.sourceId
        && root.machineId === job.args.machineId && target.machineId === job.args.machineId
        && root.path === job.args.path && target.path === job.args.path
        && !target.portableContextBoundary && target.portableContext?.id === job.request.contextId
        && target.portableContext.sha256 === job.request.contextSha256
        && (!rootProof || portableNativeSourceIdentity(root) === rootProof.identity);
    for (const follower of job.followers) {
        if (usable) await deps.promote(follower.recoveryId, follower.modeMeta);
        else await deps.fail(follower.recoveryId);
    }
}
