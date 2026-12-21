import { z } from 'zod';

/**
 * Standard continuation prompt used by session-native auto-resume.
 * Mirrors the manual failed-turn continue button so resumed turns behave identically.
 */
export const SESSION_AUTO_RESUME_CONTINUE_PROMPT =
    '请接着上一轮未完成的任务继续。先检查已有改动和执行结果，避免重复操作，然后完成剩余工作。';

export const SESSION_AUTO_RESUME_DEFAULT_MAX_CONSECUTIVE = 2;
export const SESSION_AUTO_RESUME_DEFAULT_MAX_HOURLY = 6;
export const SESSION_AUTO_RESUME_BACKOFF_MS = [15_000, 45_000] as const;

export const SessionAutoResumeStateValueSchema = z.enum([
    'scheduled',
    'resuming',
    'exhausted',
    'skipped',
]);
export type SessionAutoResumeStateValue = z.infer<typeof SessionAutoResumeStateValueSchema>;

export const SessionAutoResumeStatusSchema = z.object({
    state: SessionAutoResumeStateValueSchema,
    turnKey: z.string().min(1).max(200),
    attempt: z.number().int().min(0).max(20),
    maxAttempts: z.number().int().min(1).max(20),
    updatedAt: z.number(),
    nextAttemptAt: z.number().optional(),
    errorCode: z.string().max(120).optional(),
    reason: z.string().max(400).optional(),
    retryable: z.boolean().optional(),
});
export type SessionAutoResumeStatus = z.infer<typeof SessionAutoResumeStatusSchema>;

export const SessionAutoResumeConfigSchema = z.object({
    enabled: z.boolean().default(true),
    maxConsecutiveAttempts: z.number().int().min(1).max(5).default(SESSION_AUTO_RESUME_DEFAULT_MAX_CONSECUTIVE),
    maxHourlyAttempts: z.number().int().min(1).max(20).default(SESSION_AUTO_RESUME_DEFAULT_MAX_HOURLY),
});
export type SessionAutoResumeConfig = z.infer<typeof SessionAutoResumeConfigSchema>;

export const SessionAutoResumeConfigReadResponseSchema = z.discriminatedUnion('success', [
    z.object({
        success: z.literal(true),
        config: SessionAutoResumeConfigSchema,
    }),
    z.object({
        success: z.literal(false),
        error: z.string(),
    }),
]);
export type SessionAutoResumeConfigReadResponse = z.infer<typeof SessionAutoResumeConfigReadResponseSchema>;

export const SessionAutoResumeConfigWriteRequestSchema = z.object({
    enabled: z.boolean().optional(),
    maxConsecutiveAttempts: z.number().int().min(1).max(5).optional(),
    maxHourlyAttempts: z.number().int().min(1).max(20).optional(),
});
export type SessionAutoResumeConfigWriteRequest = z.infer<typeof SessionAutoResumeConfigWriteRequestSchema>;

export const SessionAutoResumeConfigWriteResponseSchema = SessionAutoResumeConfigReadResponseSchema;
export type SessionAutoResumeConfigWriteResponse = SessionAutoResumeConfigReadResponse;

export const SessionTurnFailedNotificationSchema = z.object({
    sessionId: z.string().trim().min(1).max(256),
    workerPid: z.number().int().positive(),
    turnId: z.string().max(200).optional(),
    updatedAt: z.number().int().nonnegative(),
    retryable: z.boolean(),
    errorCode: z.string().max(120).optional(),
    reason: z.string().max(400).optional(),
});
export type SessionTurnFailedNotification = z.infer<typeof SessionTurnFailedNotificationSchema>;

export const SessionTurnCompletedNotificationSchema = z.object({
    sessionId: z.string().trim().min(1).max(256),
    workerPid: z.number().int().positive(),
    turnId: z.string().max(200).optional(),
    updatedAt: z.number().int().nonnegative(),
});
export type SessionTurnCompletedNotification = z.infer<typeof SessionTurnCompletedNotificationSchema>;

export interface AutoResumeErrorClassification {
    retryable: boolean;
    errorCode: string;
    reason: string;
}

const NON_RETRYABLE_PATTERNS: ReadonlyArray<{ code: string; pattern: RegExp }> = [
    { code: 'image-prompt', pattern: /AcpImagePromptError|could not process this image|attachment(?:s)? (?:unsupported|failed|error)/i },
    { code: 'auth', pattern: /\b(?:401|403)\b|unauthorized|unauthenticated|invalid[_ ]?api[_ ]?key|token expired|not logged in|login required|authentication failed/i },
    { code: 'quota', pattern: /RESOURCE_EXHAUSTED|insufficient_quota|usage limit|credit balance|billing|quota exceeded|rate limit.*reset|too many requests.*reset/i },
    { code: 'permission', pattern: /permission denied|\bEACCES\b|\bEPERM\b|read-only(?: mode| locked)?/i },
    { code: 'invalid-directory', pattern: /\bENOENT\b|no such file or directory|working directory.*(?:missing|not found|unavailable)/i },
    { code: 'archived', pattern: /session (?:is )?archived|session not found/i },
    { code: 'unsupported-model', pattern: /model change (?:failed|was not confirmed)|unsupported model|(?:unsupported|failed to confirm) reasoning effort/i },
];

const RETRYABLE_PATTERNS: ReadonlyArray<{ code: string; pattern: RegExp }> = [
    { code: 'stall-timeout', pattern: /ACP worker unresponsive|未能确认停止|没有新进展|timed? ?out|\bETIMEDOUT\b/i },
    { code: 'network-reset', pattern: /\bECONNRESET\b|\bECONNREFUSED\b|\bEPIPE\b|socket hang up|network|stream (?:closed|ended|reset)|unexpected EOF|connection (?:closed|lost|reset)/i },
    { code: 'upstream-5xx', pattern: /\b(?:500|502|503|504)\b|internal server error|bad gateway|service unavailable|overloaded/i },
];

/**
 * Deterministic classifier separating permanent/non-retryable turn errors
 * from transient process/network/stall failures eligible for bounded auto-resume.
 */
export function classifyAutoResumeError(rawReason: string | undefined | null): AutoResumeErrorClassification {
    const cleaned = (rawReason ?? '').replace(/\s+/g, ' ').trim().slice(0, 320);
    if (!cleaned) {
        return {
            retryable: true,
            errorCode: 'worker-exit',
            reason: 'Worker exited unexpectedly before completing the turn.',
        };
    }
    for (const rule of NON_RETRYABLE_PATTERNS) {
        if (rule.pattern.test(cleaned)) {
            return {
                retryable: false,
                errorCode: rule.code,
                reason: cleaned,
            };
        }
    }
    for (const rule of RETRYABLE_PATTERNS) {
        if (rule.pattern.test(cleaned)) {
            return {
                retryable: true,
                errorCode: rule.code,
                reason: cleaned,
            };
        }
    }
    return {
        retryable: true,
        errorCode: 'transient-failure',
        reason: cleaned,
    };
}
