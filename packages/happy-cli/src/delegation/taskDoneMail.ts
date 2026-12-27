import { createHash } from 'node:crypto';

/** Explicit reports and fallback reports share one relay identity per revision. */
export function taskDoneMailId(taskId: string, version: number): string {
    const digest = createHash('sha256').update(JSON.stringify(['task_done', taskId, version])).digest('hex');
    return 'mail_' + digest.slice(0, 24);
}

export function batchSummaryFromSessionId(batchId: string): string {
    return `batch-${batchId}`.slice(0, 128);
}

export function batchSummaryRequestId(batchId: string, sealedRevision: number): string {
    const rev = Math.max(1, sealedRevision);
    const direct = `batch-done.${batchId}.${rev}`;
    if (direct.length <= 128) return direct;
    const digest = createHash('sha256').update(JSON.stringify(['batch-done', batchId, rev])).digest('hex').slice(0, 32);
    return `batch-done.${digest}.${rev}`;
}

/** Sealed batch summaries share one deterministic relay identity per batch revision. */
export function batchDoneMailId(batchId: string, sealedRevision: number): string {
    const fromSessionId = batchSummaryFromSessionId(batchId);
    const requestId = batchSummaryRequestId(batchId, sealedRevision);
    const digest = createHash('sha256').update(JSON.stringify([fromSessionId, requestId])).digest('hex');
    return 'mail_' + digest.slice(0, 24);
}
