import { createHmac, timingSafeEqual } from 'node:crypto';
import {
    SessionMailActivityRequestSchema,
    SessionMailKeepOpenRequestSchema,
    SessionMailListRequestSchema,
    SessionMailReportDoneRequestSchema,
    SessionMailReportMilestoneRequestSchema,
    SessionMailSendRequestSchema,
    type ListLinkedSessionsResponse,
    type SessionMailActivityRequest,
    type SessionMailKeepOpenRequest,
    type SessionMailKeepOpenResponse,
    type SessionMailListRequest,
    type SessionMailReportDoneRequest,
    type SessionMailReportMilestoneRequest,
    type SessionMailSendRequest,
    type SessionMailSendResponse,
} from '@slopus/happy-wire';

export interface DaemonSessionMailboxHandlers {
    listLinkedSessions(request: SessionMailListRequest): Promise<ListLinkedSessionsResponse>;
    sendMessage(request: SessionMailSendRequest): Promise<SessionMailSendResponse>;
    reportTaskDone(request: SessionMailReportDoneRequest): Promise<SessionMailSendResponse>;
    reportMilestone(request: SessionMailReportMilestoneRequest): Promise<SessionMailSendResponse>;
    setKeepOpen(request: SessionMailKeepOpenRequest): Promise<SessionMailKeepOpenResponse> | SessionMailKeepOpenResponse;
    recordActivity(request: SessionMailActivityRequest): Promise<{ success: boolean }> | { success: boolean };
}

export function sessionMailControlProof(token: string): string {
    return createHmac('sha256', token).update('paws-session-mail-local-v1').digest('hex');
}

export function createSessionMailboxControlHandler(token: string, handlers: DaemonSessionMailboxHandlers) {
    const expected = Buffer.from('PawsMail ' + sessionMailControlProof(token));
    const isAuthorized = (authorization: string | undefined): boolean => {
        const measured = Buffer.from(authorization ?? '');
        return measured.length === expected.length && timingSafeEqual(measured, expected);
    };

    return {
        async listLinkedSessions(authorization: string | undefined, body: unknown): Promise<{ status: number; result: ListLinkedSessionsResponse }> {
            if (!isAuthorized(authorization)) {
                return { status: 401, result: { success: false, error: 'Session mailbox authentication failed' } };
            }
            const parsed = SessionMailListRequestSchema.safeParse(body);
            if (!parsed.success) {
                return { status: 400, result: { success: false, error: 'Invalid session mail list request' } };
            }
            return { status: 200, result: await handlers.listLinkedSessions(parsed.data) };
        },
        async sendMessage(authorization: string | undefined, body: unknown): Promise<{ status: number; result: SessionMailSendResponse }> {
            if (!isAuthorized(authorization)) {
                return { status: 401, result: { success: false, delivered: false, reason: 'invalid_request', error: 'Session mailbox authentication failed' } };
            }
            const parsed = SessionMailSendRequestSchema.safeParse(body);
            if (!parsed.success) {
                return { status: 400, result: { success: false, delivered: false, reason: 'invalid_request', error: 'Invalid session message request' } };
            }
            return { status: 200, result: await handlers.sendMessage(parsed.data) };
        },
        async reportTaskDone(authorization: string | undefined, body: unknown): Promise<{ status: number; result: SessionMailSendResponse }> {
            if (!isAuthorized(authorization)) {
                return { status: 401, result: { success: false, delivered: false, reason: 'invalid_request', error: 'Session mailbox authentication failed' } };
            }
            const parsed = SessionMailReportDoneRequestSchema.safeParse(body);
            if (!parsed.success) {
                return { status: 400, result: { success: false, delivered: false, reason: 'invalid_request', error: 'Invalid task completion report request' } };
            }
            return { status: 200, result: await handlers.reportTaskDone(parsed.data) };
        },
        async reportMilestone(authorization: string | undefined, body: unknown): Promise<{ status: number; result: SessionMailSendResponse }> {
            if (!isAuthorized(authorization)) {
                return { status: 401, result: { success: false, delivered: false, reason: 'invalid_request', error: 'Session mailbox authentication failed' } };
            }
            const parsed = SessionMailReportMilestoneRequestSchema.safeParse(body);
            if (!parsed.success) {
                return { status: 400, result: { success: false, delivered: false, reason: 'invalid_request', error: 'Invalid bot milestone report request' } };
            }
            return { status: 200, result: await handlers.reportMilestone(parsed.data) };
        },
        async setKeepOpen(authorization: string | undefined, body: unknown): Promise<{ status: number; result: SessionMailKeepOpenResponse }> {
            if (!isAuthorized(authorization)) {
                return { status: 401, result: { success: false, error: 'Session mailbox authentication failed' } };
            }
            const parsed = SessionMailKeepOpenRequestSchema.safeParse(body);
            if (!parsed.success) {
                return { status: 400, result: { success: false, error: 'Invalid keepOpen request' } };
            }
            return { status: 200, result: await handlers.setKeepOpen(parsed.data) };
        },
        async recordActivity(authorization: string | undefined, body: unknown): Promise<{ status: number; result: { success: boolean } }> {
            if (!isAuthorized(authorization)) {
                return { status: 401, result: { success: false } };
            }
            const parsed = SessionMailActivityRequestSchema.safeParse(body);
            if (!parsed.success) {
                return { status: 400, result: { success: false } };
            }
            return { status: 200, result: await handlers.recordActivity(parsed.data) };
        },
    };
}
