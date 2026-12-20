import { describe, expect, it } from 'vitest';
import {
    GLOBAL_STEWARD_BOT_ID,
    StewardBotConfigWriteRequestSchema,
    StewardBotCreateRequestSchema,
    StewardBotCreateResponseSchema,
    StewardBotHandoffSnapshotSchema,
    StewardBotLaunchRequestSchema,
    StewardBotLaunchResponseSchema,
    StewardBotListResponseSchema,
    StewardBotSessionBindingSchema,
    StewardBotThreadContextReadRequestSchema,
    StewardBotThreadContextResponseSchema,
    StewardBotThreadContextSchema,
    StewardBotThreadContextWriteRequestSchema,
    buildBlankStewardBotDefaults,
    buildGlobalStewardSeedDefaults,
    getStewardBotTemplate,
    listStewardBotTemplateCategories,
    listStewardBotTemplates,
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

        expect(StewardBotLaunchRequestSchema.parse({
            botId: GLOBAL_STEWARD_BOT_ID,
            requestId: 'req-2',
            goalProject: {
                projectPath: '/goals/projects/happy',
                title: 'Happy / Paws',
                engineeringPath: '/code/happy',
            },
            attachedSessions: [{ sessionId: 'sess-1', title: 'Prior discussion' }],
            threadTitle: 'M2a Bot upgrades',
        })).toMatchObject({
            botId: GLOBAL_STEWARD_BOT_ID,
            goalProject: { title: 'Happy / Paws', engineeringPath: '/code/happy' },
            attachedSessions: [{ sessionId: 'sess-1', title: 'Prior discussion' }],
            threadTitle: 'M2a Bot upgrades',
        });
    });

    it('validates Layer 2 thread context schemas and target exclusivity', () => {
        expect(StewardBotThreadContextReadRequestSchema.safeParse({
            sessionId: 'sess-123',
            botId: GLOBAL_STEWARD_BOT_ID,
        }).success).toBe(true);

        expect(StewardBotThreadContextReadRequestSchema.safeParse({
            sessionId: 'sess-123',
            scopePath: '/goals/projects/happy',
        }).success).toBe(true);

        // Must reject missing or dual target, or traversal sessionIds.
        expect(StewardBotThreadContextReadRequestSchema.safeParse({
            sessionId: 'sess-123',
            botId: GLOBAL_STEWARD_BOT_ID,
            scopePath: '/goals/projects/happy',
        }).success).toBe(false);
        expect(StewardBotThreadContextReadRequestSchema.safeParse({
            sessionId: '../escape',
            botId: GLOBAL_STEWARD_BOT_ID,
        }).success).toBe(false);

        expect(StewardBotThreadContextWriteRequestSchema.parse({
            sessionId: 'sess-123',
            botId: GLOBAL_STEWARD_BOT_ID,
            goalProject: null,
            attachedSessions: [{ sessionId: 'other-1', title: 'Ref chat' }],
        })).toMatchObject({
            sessionId: 'sess-123',
            goalProject: null,
            attachedSessions: [{ sessionId: 'other-1', title: 'Ref chat' }],
        });

        const parsedContext = StewardBotThreadContextSchema.parse({
            sessionId: 'sess-123',
            updatedAt: 42,
        });
        expect(parsedContext).toEqual({
            sessionId: 'sess-123',
            goalProject: null,
            attachedSessions: [],
            updatedAt: 42,
        });

        expect(StewardBotThreadContextResponseSchema.safeParse({
            success: true,
            context: parsedContext,
        }).success).toBe(true);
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

    it('provides localized 5+1 specialist templates, blank defaults, create RPC schemas, and handoff snapshot metadata', () => {
        const zhTemplates = listStewardBotTemplates('zh-Hans');
        const enTemplates = listStewardBotTemplates('en');
        expect(zhTemplates).toHaveLength(6);
        expect(enTemplates).toHaveLength(6);
        expect(zhTemplates.map(t => t.id)).toEqual([
            'arch-reviewer',
            'ui-designer',
            'visual-creator',
            'infra-ops',
            'oss-radar',
            'knowledge-sec',
        ]);
        expect(listStewardBotTemplateCategories('zh-Hans')).toHaveLength(5);
        expect(getStewardBotTemplate('ui-designer', 'zh-Hans')?.avatar).toBe('project');
        expect(getStewardBotTemplate('ui-designer', 'zh-Hans')?.mascot).toBe('designer');
        // Every template keeps wire avatar strictly within legacy 6 values for shipped M2a clients.
        const legacyAvatars = new Set(['steward', 'reviewer', 'cleanup', 'bug', 'project', 'release']);
        for (const tpl of zhTemplates) {
            expect(legacyAvatars.has(tpl.avatar)).toBe(true);
        }
        // Forward-compatible read schemas fall back gracefully on unknown future avatar/mascot values.
        expect(StewardBotSessionBindingSchema.parse({
            botId: 'future-bot',
            scope: 'global',
            name: 'Future Bot',
            avatar: 'future-avatar',
            mascot: 'future-mascot',
        })).toMatchObject({ avatar: 'steward', mascot: 'steward' });
        expect(getStewardBotTemplate('unknown-id', 'zh-Hans')).toBeNull();
        expect(buildBlankStewardBotDefaults('zh-Hans').name).toBe('自定义专岗 Bot');
        expect(buildBlankStewardBotDefaults('en').name).toBe('Custom Specialist Bot');

        expect(StewardBotCreateRequestSchema.parse({
            requestId: 'req-create-1',
            templateId: 'arch-reviewer',
            language: 'zh-Hans',
        })).toMatchObject({ requestId: 'req-create-1', templateId: 'arch-reviewer' });

        expect(StewardBotCreateRequestSchema.parse({
            requestId: 'req-create-blank',
            name: '发布助手',
            mascot: 'ops',
            defaultAgent: 'codex',
        })).toMatchObject({ name: '发布助手', mascot: 'ops', defaultAgent: 'codex' });

        expect(StewardBotCreateResponseSchema.parse({
            success: true,
            created: true,
            bot: {
                botId: 'arch-reviewer',
                scope: 'global',
                name: '架构审稿 & 排障官',
                avatar: 'reviewer',
                templateId: 'multi-model-dev',
                defaultAgent: 'codex',
                scopePath: '/tmp/bots/arch-reviewer',
                proactivePush: true,
                initialized: true,
                updatedAt: 100,
            },
        }).success).toBe(true);

        const handoff = StewardBotHandoffSnapshotSchema.parse({
            sourceSessionId: 'sess-src-1',
            status: 'mounted',
            snapshotId: 'snap-1',
            itemCount: 18,
            attachmentCount: 2,
            mountedAt: 200,
        });
        expect(StewardBotLaunchRequestSchema.parse({
            botId: GLOBAL_STEWARD_BOT_ID,
            requestId: 'req-handoff-1',
            handoffSourceSessionId: 'sess-src-1',
        }).handoffSourceSessionId).toBe('sess-src-1');
        expect(StewardBotLaunchResponseSchema.parse({
            success: true,
            sessionId: 'sess-bot-2',
            bot: {
                botId: GLOBAL_STEWARD_BOT_ID,
                scope: 'global',
                name: '大总管',
                avatar: 'steward',
                templateId: 'multi-model-dev',
                defaultAgent: 'antigravity',
                scopePath: '/tmp/bots/global-steward',
                proactivePush: true,
                initialized: true,
                updatedAt: 100,
            },
            handoff,
        }).success).toBe(true);
    });
});
