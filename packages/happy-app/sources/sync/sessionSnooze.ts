import { isApplicationSession } from '@slopus/happy-wire';
import { z } from 'zod';
import { getDelegationWait } from '@/utils/sessionDelegation';
import { isSessionArchived } from '@/utils/sessionLifecycle';
import type { Metadata, Session } from './storageTypes';

// Keep this optional extension in the passthrough envelope. A corrupt or newer
// reminder must never invalidate a whole session or hide it from navigation.
const timestamp = z.number().int().positive().max(8_640_000_000_000_000);
const snoozeSchema = z.object({
    at: timestamp,
    until: timestamp.nullable(), // null means indefinitely
    questions: z.array(z.string()).optional(),
}).refine(value => value.until === null || value.until > value.at);

export type SessionSnooze = z.infer<typeof snoozeSchema>;

export function readSessionSnooze(metadata: Metadata | null | undefined): SessionSnooze | undefined {
    if (!metadata?.sessionSnooze) return;
    return snoozeSchema.safeParse(metadata.sessionSnooze).data;
}

export function canSnoozeSession(session: Session): boolean {
    return !!session.metadata && !isApplicationSession(session.metadata) && !isSessionArchived(session)
        && getDelegationWait(session) !== 'delegation_input'
        && Object.values(session.agentState?.requests ?? {}).every(request => request.tool === 'AskUserQuestion');
}

export function makeSessionSnooze(session: Session, until: number | null, at: number): SessionSnooze {
    if (!canSnoozeSession(session)) throw new Error('Session cannot be snoozed');
    const questions = Object.keys(session.agentState?.requests ?? {});
    return snoozeSchema.parse({ at, until, ...(questions.length ? { questions } : {}) });
}

// A normal completion does not wake a running conversation. Pending approvals,
// new questions and fresh failures take precedence even over an indefinite snooze.
export function sessionWakeTime(snooze: SessionSnooze, session: Session): number | null {
    const turn = session.agentState?.turnStatus;
    if (!canSnoozeSession(session)
        || Object.keys(session.agentState?.requests ?? {}).some(id => !snooze.questions?.includes(id))
        || (turn?.status === 'failed' && turn.updatedAt > snooze.at)) return snooze.at;
    return snooze.until;
}

export function withSessionSnooze(metadata: Metadata, expected: SessionSnooze | undefined, next: SessionSnooze | undefined): Metadata {
    const current = readSessionSnooze(metadata);
    if (current?.at !== expected?.at || current?.until !== expected?.until) {
        throw new Error('Session reminder changed');
    }
    if (next) return { ...metadata, sessionSnooze: next };
    const { sessionSnooze: _removed, ...rest } = metadata;
    return rest;
}
