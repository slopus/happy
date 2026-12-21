import { describe, expect, it } from 'vitest';
import {
    SESSION_AUTO_RESUME_CONTINUE_PROMPT,
    SessionAutoResumeConfigSchema,
    SessionAutoResumeStatusSchema,
    SessionTurnCompletedNotificationSchema,
    SessionTurnFailedNotificationSchema,
    classifyAutoResumeError,
} from './sessionAutoResume';

describe('sessionAutoResume wire contracts', () => {
    it('parses default config and status payloads cleanly', () => {
        const cfg = SessionAutoResumeConfigSchema.parse({});
        expect(cfg).toEqual({
            enabled: true,
            maxConsecutiveAttempts: 2,
            maxHourlyAttempts: 6,
        });

        const status = SessionAutoResumeStatusSchema.parse({
            state: 'scheduled',
            turnKey: 'turn-1:1700000000',
            attempt: 1,
            maxAttempts: 2,
            updatedAt: 1700000001,
            nextAttemptAt: 1700015001,
            errorCode: 'network-reset',
            reason: 'ECONNRESET',
            retryable: true,
        });
        expect(status.state).toBe('scheduled');
        expect(SESSION_AUTO_RESUME_CONTINUE_PROMPT).toContain('请接着上一轮未完成的任务继续');
    });

    it('validates worker failure and completion IPC notifications', () => {
        expect(SessionTurnFailedNotificationSchema.safeParse({
            sessionId: 'sess-1',
            workerPid: 12345,
            turnId: 'turn-9',
            updatedAt: 1700000000,
            retryable: true,
            errorCode: 'network-reset',
            reason: 'socket hang up',
        }).success).toBe(true);

        expect(SessionTurnCompletedNotificationSchema.safeParse({
            sessionId: 'sess-1',
            workerPid: 12345,
            updatedAt: 1700000050,
        }).success).toBe(true);

        expect(SessionTurnFailedNotificationSchema.safeParse({
            sessionId: '',
            workerPid: -1,
            updatedAt: 0,
            retryable: true,
        }).success).toBe(false);
    });

    it('classifies permanent errors as non-retryable and transient/stall errors as retryable', () => {
        expect(classifyAutoResumeError('HTTP 401 Unauthorized: invalid API key')).toMatchObject({
            retryable: false,
            errorCode: 'auth',
        });
        expect(classifyAutoResumeError('RESOURCE_EXHAUSTED: quota exceeded')).toMatchObject({
            retryable: false,
            errorCode: 'quota',
        });
        expect(classifyAutoResumeError('AcpImagePromptError: unsupported image')).toMatchObject({
            retryable: false,
            errorCode: 'image-prompt',
        });
        expect(classifyAutoResumeError('ENOENT: working directory missing')).toMatchObject({
            retryable: false,
            errorCode: 'invalid-directory',
        });
        expect(classifyAutoResumeError('Model change was not confirmed')).toMatchObject({
            retryable: false,
            errorCode: 'unsupported-model',
        });
        expect(classifyAutoResumeError('Unsupported reasoning effort: ultra')).toMatchObject({
            retryable: false,
            errorCode: 'unsupported-model',
        });
        expect(classifyAutoResumeError('Failed to confirm reasoning effort')).toMatchObject({
            retryable: false,
            errorCode: 'unsupported-model',
        });

        expect(classifyAutoResumeError('read ECONNRESET')).toMatchObject({
            retryable: true,
            errorCode: 'network-reset',
        });
        expect(classifyAutoResumeError('ACP worker unresponsive')).toMatchObject({
            retryable: true,
            errorCode: 'stall-timeout',
        });
        expect(classifyAutoResumeError('HTTP 503 Service Unavailable')).toMatchObject({
            retryable: true,
            errorCode: 'upstream-5xx',
        });
        expect(classifyAutoResumeError('')).toMatchObject({
            retryable: true,
            errorCode: 'worker-exit',
        });
    });
});
