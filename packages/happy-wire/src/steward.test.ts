import { describe, expect, it } from 'vitest';
import {
    DEFAULT_STEWARD_CONFIG,
    STEWARD_PROTOCOL_VERSION,
    StewardConfigSchema,
    StewardRpcRequestSchema,
    StewardRpcResponseSchema,
    StewardStateSnapshotSchema,
    StewardSuggestionSchema,
    createEmptyStewardUsageBucket,
} from './steward';

describe('steward wire schemas', () => {
    it('provides Beta-enabled defaults with chatty talkativeness and the native Codex model and effort', () => {
        const parsed = StewardConfigSchema.parse({});
        expect(parsed).toEqual(DEFAULT_STEWARD_CONFIG);
        expect(parsed.enabled).toBe(true);
        expect(parsed.mode).toBe('hint');
        expect(parsed.talkativeness).toBe('chatty');
        expect(parsed.engine).toBe('codex');
        expect(parsed.model).toBe('default');
        expect(parsed.effort).toBe('default');
        expect(parsed.thresholds.minTurns).toBe(1);
        expect(parsed.thresholds.cooldownTurns).toBe(0);
        expect(parsed.thresholds.allowWithDraft).toBe(true);
    });

    it('accepts button-free commentary suggestions while requiring ctaLabel for actionable kinds', () => {
        const commentOnly = StewardSuggestionSchema.parse({
            kind: 'commentary',
            reason: '这个方案漏掉了断线重连时的幂等校验，动手前建议补一句约束。',
        });
        expect(commentOnly.kind).toBe('commentary');
        expect(commentOnly.ctaLabel).toBeUndefined();

        expect(StewardSuggestionSchema.safeParse({
            kind: 'handoff',
            reason: '建议交给 Codex 审查',
        }).success).toBe(false);
    });

    it('validates advise, feedback, and memory edit requests', () => {
        const advise = StewardRpcRequestSchema.parse({
            action: 'advise',
            requestId: 'req-1',
            sessionId: 'sess-1',
            turnId: 'turn-1',
            currentAgent: 'antigravity',
            availableAgents: ['codex', 'claude'],
            turnCount: 3,
            lastAssistantChars: 240,
            hasDraft: true,
            recentMessages: [
                { role: 'user', text: '整理一份完整方案' },
                { role: 'assistant', text: '方案已整理完成。' },
            ],
            peerSessions: [
                { label: 'peer-1', project: 'happy', sameProject: true, status: 'running', ageMinutes: 1 },
            ],
            options: ['先做预览', '派 Codex 审查只修 P0-P2'],
        });
        expect(advise.action).toBe('advise');
        expect(advise).not.toHaveProperty('allowDeferred');
        expect(StewardRpcRequestSchema.parse({ ...advise, allowDeferred: true })).toMatchObject({ allowDeferred: true });
        expect(StewardRpcRequestSchema.parse({ action: 'get_state', stewardV2: true })).toMatchObject({ action: 'get_state', stewardV2: true });
        const ticket = '24eeaf6d-37a5-42d6-8022-a1a07a888011';
        expect(StewardRpcResponseSchema.parse({ success: true, deferredTicket: ticket })).toEqual({ success: true, deferredTicket: ticket });
        expect(StewardRpcResponseSchema.safeParse({ success: true, deferredTicket: 'bad' }).success).toBe(false);

        const feedback = StewardRpcRequestSchema.parse({
            action: 'record_feedback',
            logId: 'log-1',
            feedback: 'down',
            note: '前端别建议 Codex',
        });
        expect(feedback.action).toBe('record_feedback');

        const upsert = StewardRpcRequestSchema.parse({
            action: 'upsert_memory',
            polarity: 'positive',
            scope: 'project',
            scopeTarget: '/repo/happy',
            trigger: '方案刚成稿时',
            choice: '优先建议交接给 Codex 交叉审阅',
        });
        expect(upsert.action).toBe('upsert_memory');

        // Regression P2-3: partial threshold patch MUST NOT inject defaults for omitted fields
        const patchReq = StewardRpcRequestSchema.parse({
            action: 'update_config',
            patch: { thresholds: { minTurns: 5 } },
        });
        expect(patchReq.action).toBe('update_config');
        if (patchReq.action === 'update_config') {
            expect(patchReq.patch.thresholds).toEqual({ minTurns: 5 });
        }
    });

    it('validates auto-advance config, status snapshots, and RPC requests', () => {
        const cfg = StewardConfigSchema.parse({});
        expect(cfg.autoAdvanceMaxSteps).toBe(8);

        const toggle = StewardRpcRequestSchema.parse({
            action: 'set_session_auto_advance',
            stewardV2: true,
            sessionId: 'sess-1',
            enabled: true,
            language: 'zh-Hans',
        });
        expect(toggle.action).toBe('set_session_auto_advance');

        const cancel = StewardRpcRequestSchema.parse({
            action: 'cancel_auto_advance_pending',
            sessionId: 'sess-1',
            decisionId: 'dec-1',
        });
        expect(cancel.action).toBe('cancel_auto_advance_pending');

        const sendNow = StewardRpcRequestSchema.parse({
            action: 'send_auto_advance_now',
            sessionId: 'sess-1',
            decisionId: 'dec-1',
        });
        expect(sendNow.action).toBe('send_auto_advance_now');

        const state = StewardStateSnapshotSchema.parse({
            protocolVersion: STEWARD_PROTOCOL_VERSION,
            autoAdvanceSupported: true,
            config: DEFAULT_STEWARD_CONFIG,
            sessionMuted: false,
            sessionAutoAdvance: {
                sessionId: 'sess-1',
                enabled: true,
                phase: 'countdown',
                stepCount: 1,
                maxSteps: 8,
                pending: {
                    decisionId: 'dec-1',
                    turnKey: 'turn-1:100',
                    promptText: '按选项 1 继续并提 PR',
                    reason: '单测已全绿，下一步明确',
                    sendAt: 105000,
                    totalMs: 5000,
                },
                updatedAt: 100000,
            },
            recentLogs: [],
            memories: [],
            stats: {
                today: createEmptyStewardUsageBucket(),
                last7d: createEmptyStewardUsageBucket(),
                all: createEmptyStewardUsageBucket(),
            },
        });
        const response = StewardRpcResponseSchema.parse({
            success: true,
            state,
            autoAdvance: state.sessionAutoAdvance,
        });
        expect(response.success).toBe(true);
    });

    it('validates full steward state snapshots and responses', () => {
        const state = StewardStateSnapshotSchema.parse({
            protocolVersion: STEWARD_PROTOCOL_VERSION,
            config: DEFAULT_STEWARD_CONFIG,
            sessionMuted: false,
            recentLogs: [],
            memories: [],
            stats: {
                today: createEmptyStewardUsageBucket(),
                last7d: createEmptyStewardUsageBucket(),
                all: createEmptyStewardUsageBucket(),
            },
        });
        const response = StewardRpcResponseSchema.parse({ success: true, state });
        expect(response.success).toBe(true);
    });
});
