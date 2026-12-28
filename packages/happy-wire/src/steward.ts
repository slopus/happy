import { StewardRouteSchema, StewardRoutingSchema, StewardRoutingChangeSchema, StewardWorkSchema } from './stewardRouting';
export * from './stewardRouting';
import * as z from 'zod';

export const STEWARD_PROTOCOL_VERSION = 1 as const;

export const StewardModeSchema = z.enum(['hint', 'auto']);
export type StewardMode = z.infer<typeof StewardModeSchema>;

export const StewardTalkativenessSchema = z.enum(['quiet', 'balanced', 'chatty']);
export type StewardTalkativeness = z.infer<typeof StewardTalkativenessSchema>;

export const StewardEngineSchema = z.enum(['codex', 'antigravity', 'claude']);
export type StewardEngine = z.infer<typeof StewardEngineSchema>;

export const StewardEffortSchema = z.string().regex(/^[a-zA-Z0-9][a-zA-Z0-9_-]{0,63}$/);
export type StewardEffort = z.infer<typeof StewardEffortSchema>;

export const StewardTargetAgentSchema = z.enum(['codex', 'claude', 'antigravity']);
export type StewardTargetAgent = z.infer<typeof StewardTargetAgentSchema>;

export const StewardSuggestionKindSchema = z.enum(['handoff', 'delegate', 'parallel', 'sidechat', 'compact', 'commentary']);
export type StewardSuggestionKind = z.infer<typeof StewardSuggestionKindSchema>;

export const DEFAULT_STEWARD_THRESHOLDS = {
    minTurns: 1,
    minChars: 80,
    cooldownTurns: 0,
    allowWithDraft: true,
} as const;

export const StewardThresholdsSchema = z.object({
    minTurns: z.number().int().min(1).max(20).default(DEFAULT_STEWARD_THRESHOLDS.minTurns),
    minChars: z.number().int().min(0).max(2000).default(DEFAULT_STEWARD_THRESHOLDS.minChars),
    cooldownTurns: z.number().int().min(0).max(20).default(DEFAULT_STEWARD_THRESHOLDS.cooldownTurns),
    allowWithDraft: z.boolean().default(DEFAULT_STEWARD_THRESHOLDS.allowWithDraft),
});
export type StewardThresholds = z.infer<typeof StewardThresholdsSchema>;

/**
 * Explicit default-free patch schema so Zod v4 never materializes inner field
 * defaults and resets untouched thresholds on partial updates.
 */
export const StewardThresholdsPatchSchema = z.object({
    minTurns: z.number().int().min(1).max(20).optional(),
    minChars: z.number().int().min(0).max(2000).optional(),
    cooldownTurns: z.number().int().min(0).max(20).optional(),
    allowWithDraft: z.boolean().optional(),
}).strict();
export type StewardThresholdsPatch = z.infer<typeof StewardThresholdsPatchSchema>;

export const DEFAULT_STEWARD_AUTO_ADVANCE_MAX_STEPS = 8 as const;
export const STEWARD_AUTO_ADVANCE_COUNTDOWN_MS = 5_000 as const;

export const StewardAutoAdvancePhaseSchema = z.enum([
    'armed',
    'judging',
    'countdown',
    'delivering',
    'paused',
    'completed',
]);
export type StewardAutoAdvancePhase = z.infer<typeof StewardAutoAdvancePhaseSchema>;

export const StewardAutoAdvanceStopReasonSchema = z.enum([
    'completed',
    'needs_human',
    'safety_block',
    'step_limit',
    'error',
    'user_stopped',
    'session_offline',
]);
export type StewardAutoAdvanceStopReason = z.infer<typeof StewardAutoAdvanceStopReasonSchema>;

export const StewardAutoAdvancePendingSchema = z.object({
    decisionId: z.string().min(1).max(128),
    turnKey: z.string().min(1).max(200),
    promptText: z.string().trim().min(1).max(2000),
    reason: z.string().trim().min(1).max(280),
    sendAt: z.number().int().nonnegative(),
    totalMs: z.number().int().positive().max(60_000),
});
export type StewardAutoAdvancePending = z.infer<typeof StewardAutoAdvancePendingSchema>;

export const StewardAutoAdvanceStatusSchema = z.object({
    sessionId: z.string().min(1).max(128),
    enabled: z.boolean(),
    phase: StewardAutoAdvancePhaseSchema,
    stepCount: z.number().int().nonnegative(),
    maxSteps: z.number().int().min(1).max(30),
    pending: StewardAutoAdvancePendingSchema.nullable().optional(),
    lastActionSummary: z.string().max(280).nullable().optional(),
    stopReason: StewardAutoAdvanceStopReasonSchema.nullable().optional(),
    stopSummary: z.string().max(320).nullable().optional(),
    updatedAt: z.number().int().nonnegative(),
});
export type StewardAutoAdvanceStatus = z.infer<typeof StewardAutoAdvanceStatusSchema>;

export const StewardConfigSchema = z.object({
    routing: StewardRoutingSchema.optional(),
    enabled: z.boolean().default(true),
    mode: StewardModeSchema.default('hint'),
    talkativeness: StewardTalkativenessSchema.default('chatty'),
    autoAdvanceMaxSteps: z.number().int().min(1).max(30).default(DEFAULT_STEWARD_AUTO_ADVANCE_MAX_STEPS),
    engine: StewardEngineSchema.default('codex'),
    model: z.string().trim().min(1).max(128).default('default'),
    effort: StewardEffortSchema.default('default'),
    thresholds: StewardThresholdsSchema.default(() => ({ ...DEFAULT_STEWARD_THRESHOLDS })),
});
export type StewardConfig = z.infer<typeof StewardConfigSchema>;

export const DEFAULT_STEWARD_CONFIG: StewardConfig = {
    enabled: true,
    mode: 'hint',
    talkativeness: 'chatty',
    autoAdvanceMaxSteps: DEFAULT_STEWARD_AUTO_ADVANCE_MAX_STEPS,
    engine: 'codex',
    model: 'default',
    effort: 'default',
    thresholds: { ...DEFAULT_STEWARD_THRESHOLDS },
};

export const StewardConfigPatchSchema = z.object({
    routingChange: StewardRoutingChangeSchema.optional(),
    enabled: z.boolean().optional(),
    mode: StewardModeSchema.optional(),
    talkativeness: StewardTalkativenessSchema.optional(),
    autoAdvanceMaxSteps: z.number().int().min(1).max(30).optional(),
    engine: StewardEngineSchema.optional(),
    model: z.string().trim().min(1).max(128).optional(),
    effort: StewardEffortSchema.optional(),
    thresholds: StewardThresholdsPatchSchema.optional(),
}).strict();
export type StewardConfigPatch = z.infer<typeof StewardConfigPatchSchema>;

export const StewardMemoryKindSchema = z.enum(['preference', 'action_grant']);
export type StewardMemoryKind = z.infer<typeof StewardMemoryKindSchema>;

export const StewardMemoryPolaritySchema = z.enum(['positive', 'negative']);
export type StewardMemoryPolarity = z.infer<typeof StewardMemoryPolaritySchema>;

export const StewardMemoryScopeSchema = z.enum(['session', 'project', 'global']);
export type StewardMemoryScope = z.infer<typeof StewardMemoryScopeSchema>;

export const StewardMemoryStateSchema = z.enum(['active', 'revoked']);
export type StewardMemoryState = z.infer<typeof StewardMemoryStateSchema>;

/**
 * Aligned with confirmation-ops: preferences guide light hints & option tags,
 * while action_grant is strictly separate and never auto-promoted from preference.
 */
export const StewardMemoryRuleSchema = z.object({
    id: z.string().min(1).max(128),
    key: z.string().min(1).max(128),
    kind: StewardMemoryKindSchema.default('preference'),
    polarity: StewardMemoryPolaritySchema.default('positive'),
    scope: StewardMemoryScopeSchema.default('project'),
    scopeTarget: z.string().max(512).nullable().optional(),
    trigger: z.string().trim().min(1).max(400),
    choice: z.string().trim().min(1).max(400),
    state: StewardMemoryStateSchema.default('active'),
    evidenceCount: z.number().int().min(0).default(1),
    evidenceLabel: z.string().max(80).default('采纳'),
    note: z.string().max(400).nullable().optional(),
    supersedes: z.string().max(128).nullable().optional(),
    createdAt: z.number().int().nonnegative(),
    updatedAt: z.number().int().nonnegative(),
});
export type StewardMemoryRule = z.infer<typeof StewardMemoryRuleSchema>;

export const StewardSuggestionSchema = z.object({
    assignment: z.object({
        work: StewardWorkSchema,
        route: StewardRouteSchema,
        isolated: z.boolean().optional(),
    }).optional(),
    kind: StewardSuggestionKindSchema,
    targetAgent: StewardTargetAgentSchema.optional(),
    reason: z.string().trim().min(1).max(280),
    ctaLabel: z.string().trim().min(1).max(64).optional(),
    prefillText: z.string().max(4000).optional(),
    memoryKey: z.string().max(128).optional(),
    matchedPreferenceId: z.string().max(128).optional(),
}).refine(
    value => value.kind === 'commentary' || Boolean(value.ctaLabel?.trim()),
    { message: 'ctaLabel is required for actionable suggestions', path: ['ctaLabel'] },
);
export type StewardSuggestion = z.infer<typeof StewardSuggestionSchema>;

export const StewardOptionGroupSchema = z.object({
    key: z.string().min(1).max(256),
    items: z.array(z.string().trim().min(1).max(400)).min(1).max(12),
});
export type StewardOptionGroup = z.infer<typeof StewardOptionGroupSchema>;

export const StewardOptionRecommendationSchema = z.object({
    optionGroupKey: z.string().min(1).max(256).optional(),
    optionIndex: z.number().int().min(0).max(50),
    optionText: z.string().trim().min(1).max(400),
    basis: z.string().trim().min(1).max(240),
    memoryKey: z.string().max(128).optional(),
    matchedPreferenceId: z.string().max(128).optional(),
});
export type StewardOptionRecommendation = z.infer<typeof StewardOptionRecommendationSchema>;

export const StewardTokenUsageSchema = z.object({
    inputTokens: z.number().int().nonnegative().nullable(),
    cachedInputTokens: z.number().int().nonnegative().nullable(),
    outputTokens: z.number().int().nonnegative().nullable(),
    reported: z.boolean(),
});
export type StewardTokenUsage = z.infer<typeof StewardTokenUsageSchema>;

export const StewardJudgmentOutcomeSchema = z.enum([
    'silent',
    'suggested',
    'option_recommended',
    'accepted',
    'dismissed',
    'suppressed',
    'skipped',
    'cancelled',
    'error',
]);
export type StewardJudgmentOutcome = z.infer<typeof StewardJudgmentOutcomeSchema>;

export const StewardFeedbackSchema = z.enum(['up', 'down']);
export type StewardFeedback = z.infer<typeof StewardFeedbackSchema>;

export const StewardJudgmentRecordSchema = z.object({
    id: z.string().min(1).max(128),
    sessionId: z.string().min(1).max(128),
    turnId: z.string().min(1).max(160),
    projectPath: z.string().max(512).nullable().optional(),
    language: z.string().max(32).optional(),
    createdAt: z.number().int().nonnegative(),
    durationMs: z.number().int().nonnegative(),
    engine: StewardEngineSchema,
    model: z.string().min(1).max(128),
    effort: StewardEffortSchema.nullable().optional(),
    outcome: StewardJudgmentOutcomeSchema,
    summary: z.string().max(320),
    suggestion: StewardSuggestionSchema.nullable().optional(),
    optionRecommendation: StewardOptionRecommendationSchema.nullable().optional(),
    feedback: StewardFeedbackSchema.nullable().optional(),
    feedbackNote: z.string().max(400).nullable().optional(),
    memoryKey: z.string().max(128).nullable().optional(),
    usage: StewardTokenUsageSchema,
});
export type StewardJudgmentRecord = z.infer<typeof StewardJudgmentRecordSchema>;

export const StewardModelUsageSchema = z.object({
    runs: z.number().int().nonnegative(),
    reportedRuns: z.number().int().nonnegative(),
    inputReportedRuns: z.number().int().nonnegative().default(0),
    cachedReportedRuns: z.number().int().nonnegative().default(0),
    outputReportedRuns: z.number().int().nonnegative().default(0),
    inputTokens: z.number().int().nonnegative(),
    cachedInputTokens: z.number().int().nonnegative(),
    outputTokens: z.number().int().nonnegative(),
});
export type StewardModelUsage = z.infer<typeof StewardModelUsageSchema>;

export const StewardUsageBucketSchema = z.object({
    runs: z.number().int().nonnegative(),
    silent: z.number().int().nonnegative(),
    suggested: z.number().int().nonnegative(),
    accepted: z.number().int().nonnegative(),
    dismissed: z.number().int().nonnegative(),
    cancelled: z.number().int().nonnegative(),
    errors: z.number().int().nonnegative().default(0),
    totalDurationMs: z.number().int().nonnegative(),
    byModel: z.record(z.string(), StewardModelUsageSchema),
});
export type StewardUsageBucket = z.infer<typeof StewardUsageBucketSchema>;

export const StewardUsageStatsSchema = z.object({
    today: StewardUsageBucketSchema,
    last7d: StewardUsageBucketSchema,
    all: StewardUsageBucketSchema,
});
export type StewardUsageStats = z.infer<typeof StewardUsageStatsSchema>;

export function createEmptyStewardUsageBucket(): StewardUsageBucket {
    return {
        runs: 0,
        silent: 0,
        suggested: 0,
        accepted: 0,
        dismissed: 0,
        cancelled: 0,
        errors: 0,
        totalDurationMs: 0,
        byModel: {},
    };
}

export const StewardDigestMessageSchema = z.object({
    role: z.enum(['user', 'assistant']),
    text: z.string().max(1800),
});
export type StewardDigestMessage = z.infer<typeof StewardDigestMessageSchema>;

export const StewardPeerSessionStatusSchema = z.enum([
    'running',
    'awaiting_permission',
    'awaiting_gate',
    'completed_unread',
    'failed',
    'idle',
]);
export type StewardPeerSessionStatus = z.infer<typeof StewardPeerSessionStatusSchema>;

export const StewardPeerSessionDigestSchema = z.object({
    // Ephemeral opaque label (e.g. "peer-1"); never a real session ID.
    label: z.string().trim().min(1).max(24),
    // Optional safe project directory basename only; never message-derived titles.
    project: z.string().trim().min(1).max(40).optional(),
    sameProject: z.boolean(),
    status: StewardPeerSessionStatusSchema,
    ageMinutes: z.number().int().min(0).max(10080),
});
export type StewardPeerSessionDigest = z.infer<typeof StewardPeerSessionDigestSchema>;

export const StewardAdviseRequestSchema = z.object({
    modelRouting: z.literal(true).optional(),
    // Opt in on v2 clients that support commentary suggestions and talkativeness config.
    stewardV2: z.literal(true).optional(),
    // Opt in only on clients that observe encrypted daemon state.
    allowDeferred: z.literal(true).optional(),
    action: z.literal('advise'),
    requestId: z.string().min(1).max(128),
    sessionId: z.string().min(1).max(128),
    turnId: z.string().min(1).max(160),
    preferredModels: z.object({
        codex: z.string().min(1).max(128).optional(),
        antigravity: z.string().min(1).max(128).optional(),
        claude: z.string().min(1).max(128).optional(),
    }).optional(),
    currentAgent: z.string().min(1).max(64),
    availableAgents: z.array(StewardTargetAgentSchema).max(6).default([]),
    canOpenSideChat: z.boolean().default(false),
    projectPath: z.string().max(512).nullable().optional(),
    language: z.string().max(32).optional(),
    turnCount: z.number().int().min(0).max(10000),
    lastAssistantChars: z.number().int().min(0).max(500000),
    hasDraft: z.boolean().optional(),
    contextUsagePercent: z.number().min(0).max(100).nullable().optional(),
    recentMessages: z.array(StewardDigestMessageSchema).min(1).max(8),
    peerSessions: z.array(StewardPeerSessionDigestSchema).max(5).optional(),
    options: z.array(z.string().trim().min(1).max(400)).max(12).optional(),
    optionGroups: z.array(StewardOptionGroupSchema).max(6).optional(),
});
export type StewardAdviseRequest = z.infer<typeof StewardAdviseRequestSchema>;

export const StewardUpsertMemoryRequestSchema = z.object({
    action: z.literal('upsert_memory'),
    stewardV2: z.literal(true).optional(),
    id: z.string().min(1).max(128).optional(),
    key: z.string().min(1).max(128).optional(),
    polarity: StewardMemoryPolaritySchema.default('positive'),
    scope: StewardMemoryScopeSchema.default('project'),
    scopeTarget: z.string().max(512).nullable().optional(),
    trigger: z.string().trim().min(1).max(400),
    choice: z.string().trim().min(1).max(400),
    note: z.string().max(400).nullable().optional(),
    language: z.string().max(32).optional(),
});
export type StewardUpsertMemoryRequest = z.infer<typeof StewardUpsertMemoryRequestSchema>;

export const StewardRpcRequestSchema = z.discriminatedUnion('action', [
    z.object({ action: z.literal('codex_catalog') }),
    z.object({
        action: z.literal('get_state'),
        stewardV2: z.literal(true).optional(),
        sessionId: z.string().min(1).max(128).optional(),
    }),
    z.object({
        action: z.literal('update_config'),
        stewardV2: z.literal(true).optional(),
        patch: StewardConfigPatchSchema,
    }),
    z.object({
        action: z.literal('set_session_mute'),
        stewardV2: z.literal(true).optional(),
        sessionId: z.string().min(1).max(128),
        muted: z.boolean(),
    }),
    StewardAdviseRequestSchema,
    z.object({
        action: z.literal('cancel'),
        requestId: z.string().min(1).max(128).optional(),
        sessionId: z.string().min(1).max(128).optional(),
    }),
    z.object({
        action: z.literal('record_outcome'),
        stewardV2: z.literal(true).optional(),
        logId: z.string().min(1).max(128),
        outcome: z.enum(['accepted', 'dismissed']),
        language: z.string().max(32).optional(),
    }),
    z.object({
        action: z.literal('record_feedback'),
        stewardV2: z.literal(true).optional(),
        logId: z.string().min(1).max(128),
        feedback: StewardFeedbackSchema,
        note: z.string().max(400).nullable().optional(),
        sessionId: z.string().min(1).max(128).optional(),
        language: z.string().max(32).optional(),
    }),
    StewardUpsertMemoryRequestSchema,
    z.object({
        action: z.literal('toggle_memory_state'),
        stewardV2: z.literal(true).optional(),
        id: z.string().min(1).max(128),
        state: StewardMemoryStateSchema,
    }),
    z.object({
        action: z.literal('delete_memory'),
        stewardV2: z.literal(true).optional(),
        id: z.string().min(1).max(128),
    }),
    z.object({
        action: z.literal('set_session_auto_advance'),
        stewardV2: z.literal(true).optional(),
        sessionId: z.string().min(1).max(128),
        enabled: z.boolean(),
        language: z.string().max(32).optional(),
    }),
    z.object({
        action: z.literal('cancel_auto_advance_pending'),
        stewardV2: z.literal(true).optional(),
        sessionId: z.string().min(1).max(128),
        decisionId: z.string().min(1).max(128).optional(),
    }),
    z.object({
        action: z.literal('send_auto_advance_now'),
        stewardV2: z.literal(true).optional(),
        sessionId: z.string().min(1).max(128),
        decisionId: z.string().min(1).max(128),
    }),
]);
export type StewardRpcRequest = z.infer<typeof StewardRpcRequestSchema>;

export const StewardStateSnapshotSchema = z.object({
    modelRouting: z.literal(true).optional(),
    stewardV2: z.literal(true).optional(),
    autoAdvanceSupported: z.literal(true).optional(),
    blindReviewSupported: z.literal(true).optional(),
    protocolVersion: z.literal(STEWARD_PROTOCOL_VERSION),
    dynamicModels: z.literal(true).optional(),
    revision: z.number().int().nonnegative().default(0),
    config: StewardConfigSchema,
    sessionMuted: z.boolean(),
    sessionAutoAdvance: StewardAutoAdvanceStatusSchema.nullable().optional(),
    recentLogs: z.array(StewardJudgmentRecordSchema),
    memories: z.array(StewardMemoryRuleSchema),
    stats: StewardUsageStatsSchema,
});
export type StewardStateSnapshot = z.infer<typeof StewardStateSnapshotSchema>;

export const StewardRpcResponseSchema = z.discriminatedUnion('success', [
    z.object({
        success: z.literal(true),
        deferredTicket: z.string().uuid().optional(),
        revision: z.number().int().nonnegative().optional(),
        codexModels: z.array(z.object({
            code: z.string().min(1).max(128),
            value: z.string().min(1),
            isDefault: z.boolean().optional(),
            supportedEffortLevels: z.array(StewardEffortSchema),
        })).max(1024).optional(),
        state: StewardStateSnapshotSchema.optional(),
        autoAdvance: StewardAutoAdvanceStatusSchema.nullable().optional(),
        record: StewardJudgmentRecordSchema.nullable().optional(),
        memory: StewardMemoryRuleSchema.optional(),
        stats: StewardUsageStatsSchema.optional(),
        cancelled: z.boolean().optional(),
    }),
    z.object({
        success: z.literal(false),
        error: z.string(),
        errorCode: z.string().optional(),
    }),
]);
export type StewardRpcResponse = z.infer<typeof StewardRpcResponseSchema>;
