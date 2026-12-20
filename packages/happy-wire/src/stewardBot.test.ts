import { describe, expect, it } from 'vitest';
import {
    GLOBAL_STEWARD_BOT_ID,
    StewardBotConfigWriteRequestSchema,
    StewardBotLaunchRequestSchema,
    StewardBotListResponseSchema,
    StewardBotSessionBindingSchema,
    buildGlobalStewardSeedDefaults,
} from './stewardBot';
import { DelegateTaskInputSchema, DelegateTaskToolInputSchema } from './delegation';

describe('stewardBot wire contracts', () => {
    it('builds sensible global steward defaults anchored on antigravity/Gemini', () => {
        const zh = buildGlobalStewardSeedDefaults('zh-Hans');
        expect(zh.botId).toBe(GLOBAL_STEWARD_BOT_ID);
        expect(zh.name).toBe('大总管');
        expect(zh.defaultAgent).toBe('antigravity');
        expect(zh.avatar).toBe('steward');
        expect(zh.soul).toContain('SOUL.md');
        expect(zh.memory).toContain('MEMORY.md');

        const en = buildGlobalStewardSeedDefaults('en');
        expect(en.name).toBe('Global Steward');
        expect(en.defaultAgent).toBe('antigravity');
    });

    it('validates bot binding, list, config write, and launch RPC payloads', () => {
        expect(StewardBotSessionBindingSchema.parse({
            botId: GLOBAL_STEWARD_BOT_ID,
            scope: 'global',
            name: '大总管',
        })).toMatchObject({
            botId: 'global-steward',
            scope: 'global',
            avatar: 'steward',
        });

        expect(StewardBotListResponseSchema.parse({
            success: true,
            botsRoot: '/tmp/bots',
            bots: [{
                botId: GLOBAL_STEWARD_BOT_ID,
                scope: 'global',
                name: '大总管',
                avatar: 'steward',
                templateId: 'multi-model-dev',
                defaultAgent: 'antigravity',
                scopePath: '/tmp/bots/global-steward',
                proactivePush: true,
                initialized: true,
                updatedAt: 1000,
            }],
        }).success).toBe(true);

        expect(StewardBotConfigWriteRequestSchema.safeParse({
            botId: 'BAD ID!',
            expectedRevision: 'rev',
            profile: { name: 'x', templateId: 'blank', defaultAgent: 'codex', proactivePush: true },
            soul: 'a',
            memory: 'b',
        }).success).toBe(false);

        expect(StewardBotLaunchRequestSchema.parse({
            botId: GLOBAL_STEWARD_BOT_ID,
            requestId: 'req-1',
        })).toMatchObject({ botId: GLOBAL_STEWARD_BOT_ID, requestId: 'req-1' });
    });

    it('enforces explicit intent and mutual exclusion for reuseWorkspaceFromTaskId', () => {
        expect(DelegateTaskToolInputSchema.safeParse({
            requestId: 'req-reuse-1',
            intent: 'explicit',
            route: { agent: 'codex' },
            prompt: 'Review the branch',
            reuseWorkspaceFromTaskId: 'task-1',
        }).success).toBe(true);

        expect(DelegateTaskToolInputSchema.safeParse({
            requestId: 'req-reuse-auto',
            intent: 'automatic',
            roleId: 'reviewer',
            prompt: 'Review the branch',
            reuseWorkspaceFromTaskId: 'task-1',
        }).success).toBe(false);

        expect(DelegateTaskInputSchema.safeParse({
            requestId: 'req-reuse-conflict',
            route: { agent: 'codex' },
            prompt: 'Review',
            workspaceIsolation: 'worktree',
            reuseWorkspaceFromTaskId: 'task-1',
        }).success).toBe(false);

        expect(DelegateTaskInputSchema.safeParse({
            requestId: 'req-reuse-rev',
            taskId: 'task-2',
            prompt: 'Revise',
            reuseWorkspaceFromTaskId: 'task-1',
        }).success).toBe(false);
    });
});
