import { describe, expect, it } from 'vitest';
import { MessageMetaSchema } from './messageMeta';
import {
    ListLinkedSessionsInputSchema,
    ListLinkedSessionsResponseSchema,
    ReportTaskDoneInputSchema,
    SendSessionMessageInputSchema,
    SessionMailActivityRequestSchema,
    SessionMailKeepOpenRequestSchema,
    SessionMailMetaSchema,
    SessionMailReportDoneRequestSchema,
    SessionMailSendRequestSchema,
    SessionMailSendResponseSchema,
} from './sessionMail';

describe('sessionMail wire contracts', () => {
    it('validates SessionMailMetaSchema and integrates cleanly with MessageMetaSchema', () => {
        const mail = {
            mailId: 'mail_123',
            kind: 'task_done' as const,
            fromSessionId: 'sess_child',
            fromTitle: 'Check Codex Model',
            fromAgent: 'codex',
            toSessionId: 'sess_parent',
            taskId: 'task_123',
            subject: 'Verified current model',
            autoFallback: true,
            hopCount: 1,
        };
        expect(SessionMailMetaSchema.parse(mail)).toEqual(mail);

        const messageMeta = MessageMetaSchema.parse({
            sentFrom: 'paws-session-mail',
            displayText: '[来自 codex · Check Codex Model] Verified current model\n\nDone',
            sessionMail: mail,
        });
        expect(messageMeta.sessionMail).toEqual(mail);
        expect(messageMeta.displayText).toContain('Verified current model');

        // Strict checks: hopCount bounds, empty subject, extra keys
        expect(SessionMailMetaSchema.safeParse({ ...mail, hopCount: 11 }).success).toBe(false);
        expect(SessionMailMetaSchema.safeParse({ ...mail, hopCount: -1 }).success).toBe(false);
        expect(SessionMailMetaSchema.safeParse({ ...mail, subject: '   ' }).success).toBe(false);
        expect(SessionMailMetaSchema.safeParse({ ...mail, extra: 'nope' }).success).toBe(false);
        expect(SessionMailMetaSchema.safeParse({ ...mail, fromSessionId: '../escape' }).success).toBe(false);
    });

    it('rejects caller-supplied fromSessionId in public MCP inputs while requiring it in daemon requests', () => {
        const report = { requestId: 'req-1', status: 'succeeded' as const, summary: 'All tests passed' };
        expect(ReportTaskDoneInputSchema.parse(report)).toEqual(report);
        expect(ReportTaskDoneInputSchema.safeParse({ ...report, fromSessionId: 'spoof' }).success).toBe(false);
        expect(ReportTaskDoneInputSchema.safeParse({ ...report, summary: '  ' }).success).toBe(false);
        expect(SessionMailReportDoneRequestSchema.parse({ ...report, fromSessionId: 'sess_child' })).toEqual({
            ...report,
            fromSessionId: 'sess_child',
        });

        const send = {
            requestId: 'req-2',
            toSessionId: 'sess_parent',
            kind: 'reply' as const,
            subject: 'Received',
            body: 'Working on it',
            replyToMailId: 'mail_1',
        };
        expect(SendSessionMessageInputSchema.parse(send)).toEqual(send);
        expect(SendSessionMessageInputSchema.safeParse({ ...send, fromSessionId: 'spoof' }).success).toBe(false);
        expect(SendSessionMessageInputSchema.safeParse({ ...send, kind: 'task_done' }).success).toBe(false);
        expect(SendSessionMessageInputSchema.safeParse({ ...send, body: '' }).success).toBe(false);
        expect(SessionMailSendRequestSchema.parse({ ...send, fromSessionId: 'sess_child' })).toEqual({
            ...send,
            fromSessionId: 'sess_child',
        });

        expect(ListLinkedSessionsInputSchema.safeParse({}).success).toBe(true);
        expect(ListLinkedSessionsInputSchema.safeParse({ sessionId: 'spoof' }).success).toBe(false);
    });

    it('validates linked session listings, delivery responses, keepOpen and activity payloads', () => {
        const list = ListLinkedSessionsResponseSchema.parse({
            success: true,
            sessionId: 'sess_parent',
            sessions: [
                { sessionId: 'sess_child', relation: 'child', title: 'Audit', agent: 'codex', taskId: 'task-1', status: 'idle', keepOpen: true },
            ],
        });
        expect(list.sessions).toHaveLength(1);

        expect(SessionMailSendResponseSchema.parse({
            success: false,
            delivered: false,
            reason: 'hop_limit_reached',
            hopCount: 4,
            error: 'Auto-reply hop limit reached',
        })).toMatchObject({ delivered: false, reason: 'hop_limit_reached' });

        expect(SessionMailKeepOpenRequestSchema.parse({ sessionId: 'sess_child', keepOpen: true })).toEqual({
            sessionId: 'sess_child',
            keepOpen: true,
        });
        expect(SessionMailActivityRequestSchema.parse({ sessionId: 'sess_child', source: 'human', occurredAt: 1700000000000 })).toEqual({
            sessionId: 'sess_child',
            source: 'human',
            occurredAt: 1700000000000,
        });
        expect(SessionMailActivityRequestSchema.safeParse({ sessionId: 'sess_child', source: 'human', occurredAt: -1 }).success).toBe(false);
    });
});
