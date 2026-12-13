import { createHash } from 'node:crypto';

/** Explicit reports and fallback reports share one relay identity per revision. */
export function taskDoneMailId(taskId: string, version: number): string {
    const digest = createHash('sha256').update(JSON.stringify(['task_done', taskId, version])).digest('hex');
    return 'mail_' + digest.slice(0, 24);
}
