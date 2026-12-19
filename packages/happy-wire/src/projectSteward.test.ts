import { describe, expect, it } from 'vitest';
import {
    GoalAuthorAgentSchema,
    GoalBoardBindingSchema,
    GoalProjectSchema,
    GoalProjectStewardConfigWriteRequestSchema,
    PROJECT_STEWARD_TEMPLATES,
    ProjectStewardTemplateIdSchema,
    STEWARD_BOT_MAX_MEMORY_BYTES,
    STEWARD_BOT_MAX_SOUL_BYTES,
    StewardBotProfileSchema,
    buildDefaultStewardBotName,
    buildDefaultStewardMemory,
    buildDefaultStewardSoul,
    buildGoalContextRolloverPrompt,
    buildProjectStewardBootstrapPrompt,
    buildStewardMemoryConsolidationPrompt,
    buildStewardProactiveCheckInPrompt,
} from './index';

describe('projectSteward wire contracts', () => {
    it('accepts codex, claude and antigravity as Goal First authoring agents', () => {
        expect(GoalAuthorAgentSchema.parse('codex')).toBe('codex');
        expect(GoalAuthorAgentSchema.parse('claude')).toBe('claude');
        expect(GoalAuthorAgentSchema.parse('antigravity')).toBe('antigravity');
        expect(() => GoalAuthorAgentSchema.parse('unknown')).toThrow();
    });

    it('exposes the three built-in project steward templates and optional project engineeringPath', () => {
        expect(PROJECT_STEWARD_TEMPLATES.map(item => item.id)).toEqual([
            'multi-model-dev',
            'staged-creation',
            'blank',
        ]);
        for (const item of PROJECT_STEWARD_TEMPLATES) {
            expect(ProjectStewardTemplateIdSchema.parse(item.id)).toBe(item.id);
        }
        const parsed = GoalProjectSchema.parse({
            projectPath: '/goals/projects/happy',
            title: 'Happy',
            engineeringPath: '/repos/happy',
            features: [],
        });
        expect(parsed.engineeringPath).toBe('/repos/happy');
    });

    it('builds Chinese and English bootstrap prompts with 3-line plan gate, GFT breakdown and rollover rules', () => {
        const zhDev = buildProjectStewardBootstrapPrompt({
            templateId: 'multi-model-dev',
            projectTitle: 'Happy',
            featureTitle: '项目小总管',
            scopePath: '/goals/projects/happy/features/steward',
            engineeringPath: '/repos/happy',
            language: 'zh-Hans',
        });
        expect(zhDev).toContain('Happy / 项目小总管');
        expect(zhDev).toContain('极简 3 行分工计划');
        expect(zhDev).toContain('不等于执行授权');
        expect(zhDev).toContain('PROMPT.md');
        expect(zhDev).toContain('/repos/happy');
        expect(zhDev).toContain('scripts/tasks.mjs create');
        expect(zhDev).toContain('rollover.mjs checkpoint');
        expect(zhDev).toContain('严禁擅自合并 PR');

        const zhVideo = buildProjectStewardBootstrapPrompt({
            templateId: 'staged-creation',
            projectTitle: '60s 短片',
            scopePath: '/goals/projects/video',
            language: 'zh-Hans',
        });
        expect(zhVideo).toContain('先做小样板');
        expect(zhVideo).toContain('15 秒');
        expect(zhVideo).toContain('踩坑禁令');

        const enDev = buildProjectStewardBootstrapPrompt({
            templateId: 'multi-model-dev',
            projectTitle: 'Happy',
            scopePath: '/goals/projects/happy',
            engineeringPath: '/repos/happy',
            language: 'en',
        });
        expect(enDev).toContain('minimal 3-line work-split plan');
        expect(enDev).toContain('NOT execution authorization');
        expect(enDev).toContain('present the complete `PROMPT.md` body');
        expect(enDev).toContain('grant explicit execution approval');
        expect(enDev).toContain('scripts/tasks.mjs create');
        expect(enDev).toContain('rollover.mjs checkpoint');
        expect(enDev).toContain('always pause before PR merge');
    });

    it('builds draft-only context rollover prompts for task and project scopes', () => {
        const zhTask = buildGoalContextRolloverPrompt({
            scopePath: '/goals/projects/happy',
            taskId: 'GFT-abcd1234',
            taskTitle: '后端接口开发',
            taskIndexPath: '/goals/projects/happy/tasks/01/index.md',
            language: 'zh-Hans',
        });
        expect(zhTask).toContain('GFT-abcd1234');
        expect(zhTask).toContain('rollover.mjs checkpoint');
        expect(zhTask).toContain('continuationBrief');

        const enScope = buildGoalContextRolloverPrompt({
            scopePath: '/goals/projects/happy',
            language: 'en',
        });
        expect(enScope).toContain('/goals/projects/happy');
        expect(enScope).toContain('rollover.mjs checkpoint');
        expect(enScope).toContain('continuationBrief');
    });

    it('validates Steward Bot SOUL/MEMORY/profile schemas and default Bot templates', () => {
        const binding = GoalBoardBindingSchema.parse({
            featurePath: '/goals/projects/podcast',
            stewardBot: true,
        });
        expect(binding.stewardBot).toBe(true);

        const profile = StewardBotProfileSchema.parse({
            name: buildDefaultStewardBotName({ projectTitle: '播客工坊', language: 'zh-Hans' }),
            templateId: 'multi-model-dev',
            defaultAgent: 'codex',
            proactivePush: true,
            updatedAt: 1797512000000,
        });
        expect(profile.version).toBe(1);
        expect(profile.name).toBe('播客工坊 小总管');

        const soul = buildDefaultStewardSoul({
            templateId: 'multi-model-dev',
            projectTitle: '播客工坊',
            scopePath: '/goals/projects/podcast',
            language: 'zh-Hans',
        });
        expect(soul).toContain('SOUL.md');
        expect(soul).toContain('.steward/MEMORY.md');
        expect(soul).toContain('<options>');
        expect(soul).not.toContain('极简 3 行分工计划');

        const memory = buildDefaultStewardMemory({ projectTitle: '播客工坊', language: 'zh-Hans' });
        expect(memory).toContain('MEMORY.md');
        expect(memory).toContain('踩坑禁令');

        const consolidate = buildStewardMemoryConsolidationPrompt({
            scopePath: '/goals/projects/podcast',
            projectTitle: '播客工坊',
            language: 'zh-Hans',
        });
        expect(consolidate).toContain('/goals/projects/podcast/.steward/MEMORY.md');

        const checkin = buildStewardProactiveCheckInPrompt({
            scopePath: '/goals/projects/podcast',
            projectTitle: '播客工坊',
            language: 'en',
        });
        expect(checkin).toContain('list_linked_sessions');
        expect(checkin).toContain('<options>');

        expect(() => GoalProjectStewardConfigWriteRequestSchema.parse({
            scopePath: '/goals/projects/podcast',
            profile: {
                name: 'Bot',
                templateId: 'blank',
                defaultAgent: 'codex',
                proactivePush: true,
            },
            soul: 'ok',
            memory: 'ok',
        })).toThrow();

        expect(() => GoalProjectStewardConfigWriteRequestSchema.parse({
            scopePath: '/goals/projects/podcast',
            expectedRevision: 'rev-1',
            profile: {
                name: 'Bot',
                templateId: 'blank',
                defaultAgent: 'codex',
                proactivePush: true,
            },
            soul: 'a'.repeat(STEWARD_BOT_MAX_SOUL_BYTES + 1),
            memory: '',
        })).toThrow();

        expect(() => GoalProjectStewardConfigWriteRequestSchema.parse({
            scopePath: '/goals/projects/podcast',
            expectedRevision: 'rev-1',
            profile: {
                name: 'Bot',
                templateId: 'blank',
                defaultAgent: 'codex',
                proactivePush: true,
            },
            soul: '',
            memory: '中'.repeat(Math.ceil(STEWARD_BOT_MAX_MEMORY_BYTES / 3) + 1),
        })).toThrow();
    });
});
