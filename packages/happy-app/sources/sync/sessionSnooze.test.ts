import { describe, expect, it } from 'vitest';
import type { Session } from './storageTypes';
import { MetadataSchema } from './storageTypes';
import { canSnoozeSession, makeSessionSnooze, readSessionSnooze, sessionWakeTime, withSessionSnooze } from './sessionSnooze';
import { markSessionArchiveRequested, markSessionRestored } from '@/utils/sessionLifecycle';
import { localDateTime, parseLocalDateTime, tomorrowMorning, wakeLabel } from '@/utils/sessionSnoozeTime';

const metadata = { path: '/workspace', host: 'test', lifecycleState: 'running' };
const session = { id: 'session', metadata } as Session;
const question = { tool: 'AskUserQuestion', arguments: {}, createdAt: 50 };
const asking = { ...session, agentState: { requests: { old: question } } };

describe('session snooze', () => {
    it('keeps running and successful turns deferred, without hiding recent failures', () => {
        const snooze = makeSessionSnooze(session, 500, 100);
        for (const status of ['running', 'completed', 'failed'] as const) {
            const current = { ...session, agentState: { turnStatus: { status, updatedAt: 101 } } };
            expect(sessionWakeTime(snooze, current)).toBe(status === 'failed' ? 100 : 500);
        }
        expect(sessionWakeTime(snooze, { ...session, agentState: { turnStatus: { status: 'failed', updatedAt: 99 } } })).toBe(500);
    });

    it('defers only the questions already seen, never a permission or new question', () => {
        const snooze = makeSessionSnooze(asking, null, 100);
        expect(sessionWakeTime(snooze, asking)).toBeNull();
        expect(sessionWakeTime(snooze, { ...asking, agentState: { requests: { new: question } } })).toBe(100);
        const approval = { ...session, agentState: { requests: { old: { ...question, tool: 'Bash' } } } };
        expect(canSnoozeSession(approval)).toBe(false);
        expect(sessionWakeTime(snooze, approval)).toBe(100);
    });

    it('does not offer deferral in archive, application sessions or while a child needs input', () => {
        expect(canSnoozeSession({ ...session, metadata: markSessionArchiveRequested(metadata, 1) })).toBe(false);
        expect(canSnoozeSession({ ...session, metadata: { ...metadata, application: { appId: 'app', bindingId: 'id' } } })).toBe(false);
        expect(canSnoozeSession({ ...session, metadata: { ...metadata, delegatedTasks: [
            { parentSessionId: session.id, status: 'waiting-for-input' } as any,
        ] } })).toBe(false);
    });

    it('survives encrypted envelope projection, preserves edits and cannot erase a newer reminder', () => {
        const snooze = makeSessionSnooze(session, null, 100);
        const saved = MetadataSchema.parse(JSON.parse(JSON.stringify(withSessionSnooze(metadata, undefined, snooze))));
        expect(readSessionSnooze(saved)).toEqual(snooze);
        const newer = withSessionSnooze(saved, snooze, { at: 110, until: 200 });
        expect(() => withSessionSnooze(newer, snooze, undefined)).toThrow();
        expect(withSessionSnooze({ ...saved, name: 'edited' }, snooze, undefined)).toEqual({ ...metadata, name: 'edited' });
        expect(readSessionSnooze(markSessionArchiveRequested(saved, 200))).toBeUndefined();
        expect(readSessionSnooze(markSessionRestored(saved, 300))).toBeUndefined();
    });

    it('ignores damaged reminders without dropping the conversation', () => {
        for (const sessionSnooze of [{ at: 1 }, { at: 2, until: 1 }, { at: 3, until: 'never' }, { at: 4, until: 9e15 }]) {
            expect(readSessionSnooze(MetadataSchema.parse({ ...metadata, sessionSnooze }))).toBeUndefined();
        }
    });

    it('computes the next local calendar morning and rejects impossible custom dates', () => {
        const night = new Date(2026, 11, 31, 23, 30).getTime();
        const morning = tomorrowMorning(night);
        expect(localDateTime(morning)).toBe('2027-01-01T09:00');
        expect(parseLocalDateTime('2027-01-01T09:00')).toBe(morning);
        expect(wakeLabel(night + 3600000, night)).toBe('2027/1/1 00:30');
        expect(parseLocalDateTime('2027-02-29T09:00')).toBeUndefined();
        expect(parseLocalDateTime('')).toBeUndefined();
    });
});
