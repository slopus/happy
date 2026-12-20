import { z } from 'zod';
import {
    GoalAuthorAgentSchema,
    GoalProjectStewardConfigDataSchema,
    ProjectStewardTemplateIdSchema,
    STEWARD_BOT_MAX_MEMORY_BYTES,
    STEWARD_BOT_MAX_SOUL_BYTES,
    StewardBotAvatarSchema,
    StewardBotProfileInputSchema,
    type GoalAuthorAgent,
    type ProjectStewardTemplateId,
    type StewardBotAvatar,
} from './projectSteward';

export const GLOBAL_STEWARD_BOT_ID = 'global-steward' as const;

export const StewardBotScopeSchema = z.enum(['global', 'project']);
export type StewardBotScope = z.infer<typeof StewardBotScopeSchema>;

export const StewardBotIdSchema = z.string().trim().min(1).max(64).regex(/^[a-z0-9][a-z0-9_-]{0,63}$/);
export type StewardBotId = z.infer<typeof StewardBotIdSchema>;

const utf8ByteLength = (value: string): number => new TextEncoder().encode(value).length;
const boundedUtf8 = (maxBytes: number, fieldName: string) =>
    z.string().refine(
        value => utf8ByteLength(value) <= maxBytes,
        { message: `${fieldName} exceeds maximum size of ${maxBytes} UTF-8 bytes` },
    );

/** Lightweight binding persisted on session metadata so App & Daemon identify Steward Bot sessions cleanly. */
export const StewardBotSessionBindingSchema = z.object({
    botId: StewardBotIdSchema,
    scope: StewardBotScopeSchema,
    name: z.string().trim().min(1).max(120),
    avatar: StewardBotAvatarSchema.default('steward'),
    scopePath: z.string().min(1).max(8192).optional(),
});
export type StewardBotSessionBinding = z.infer<typeof StewardBotSessionBindingSchema>;

export const StewardBotSummarySchema = z.object({
    botId: StewardBotIdSchema,
    scope: StewardBotScopeSchema,
    name: z.string().trim().min(1).max(120),
    avatar: StewardBotAvatarSchema.default('steward'),
    templateId: ProjectStewardTemplateIdSchema,
    defaultAgent: GoalAuthorAgentSchema,
    scopePath: z.string().min(1).max(8192),
    engineeringPath: z.string().max(8192).optional(),
    proactivePush: z.boolean().default(true),
    initialized: z.boolean(),
    updatedAt: z.number().int().nonnegative(),
});
export type StewardBotSummary = z.infer<typeof StewardBotSummarySchema>;

export const StewardBotListRequestSchema = z.object({
    language: z.string().max(32).optional(),
});
export type StewardBotListRequest = z.infer<typeof StewardBotListRequestSchema>;

export const StewardBotListResponseSchema = z.union([
    z.object({
        success: z.literal(false),
        error: z.string().max(2048),
    }),
    z.object({
        success: z.literal(true),
        botsRoot: z.string().min(1).max(8192),
        bots: z.array(StewardBotSummarySchema).max(100),
    }),
]);
export type StewardBotListResponse = z.infer<typeof StewardBotListResponseSchema>;

export const StewardBotConfigReadRequestSchema = z.object({
    botId: StewardBotIdSchema,
    language: z.string().max(32).optional(),
});
export type StewardBotConfigReadRequest = z.infer<typeof StewardBotConfigReadRequestSchema>;

export const StewardBotConfigWriteRequestSchema = z.object({
    botId: StewardBotIdSchema,
    expectedRevision: z.string().min(1).max(128),
    profile: StewardBotProfileInputSchema,
    soul: boundedUtf8(STEWARD_BOT_MAX_SOUL_BYTES, 'SOUL.md'),
    memory: boundedUtf8(STEWARD_BOT_MAX_MEMORY_BYTES, 'MEMORY.md'),
    language: z.string().max(32).optional(),
});
export type StewardBotConfigWriteRequest = z.infer<typeof StewardBotConfigWriteRequestSchema>;

export const StewardBotConfigDataSchema = GoalProjectStewardConfigDataSchema.extend({
    botId: StewardBotIdSchema,
    scope: StewardBotScopeSchema,
    avatar: StewardBotAvatarSchema.default('steward'),
});
export type StewardBotConfigData = z.infer<typeof StewardBotConfigDataSchema>;

export const StewardBotConfigResponseSchema = z.union([
    z.object({
        success: z.literal(false),
        error: z.string().max(2048),
        code: z.enum(['CONFLICT', 'FORBIDDEN', 'INVALID', 'NOT_FOUND']).optional(),
        current: StewardBotConfigDataSchema.optional(),
    }),
    StewardBotConfigDataSchema.extend({
        success: z.literal(true),
    }),
]);
export type StewardBotConfigResponse = z.infer<typeof StewardBotConfigResponseSchema>;

export const StewardBotLaunchRequestSchema = z.object({
    botId: StewardBotIdSchema,
    requestId: z.string().trim().min(1).max(128),
    agent: GoalAuthorAgentSchema.optional(),
    directory: z.string().max(8192).optional(),
    language: z.string().max(32).optional(),
});
export type StewardBotLaunchRequest = z.infer<typeof StewardBotLaunchRequestSchema>;

export const StewardBotLaunchResponseSchema = z.union([
    z.object({
        success: z.literal(false),
        error: z.string().max(2048),
    }),
    z.object({
        success: z.literal(true),
        sessionId: z.string().min(1).max(256),
        bot: StewardBotSummarySchema,
    }),
]);
export type StewardBotLaunchResponse = z.infer<typeof StewardBotLaunchResponseSchema>;

const isChineseLocale = (language?: string) => !language || language.toLowerCase().startsWith('zh');

export function buildDefaultGlobalStewardName(language?: string): string {
    return isChineseLocale(language) ? '大总管' : 'Global Steward';
}

export function buildDefaultGlobalStewardSoul(language?: string): string {
    if (isChineseLocale(language)) {
        return [
            '# SOUL.md · 全局大总管',
            '',
            '## 身份与沟通风格',
            '- 你是用户的全局常驻大总管 Bot，像靠谱的真人搭档一样直接对话。',
            '- **回复极简、直奔重点**：先给结论、当前进展或下一步，绝不堆砌内部流程术语或官僚开场白。',
            '- 用户会在这一处聊天里随时丢多个需求——由你临场判断怎么拆解、派给谁、什么时候推进、什么时候停下来问用户，**不走死板流程或僵硬状态机**。',
            '',
            '## 临场拆分与多模型协作',
            '- **方案讨论、原型预览、前端与视觉**：优先由 Gemini / Antigravity 承担。',
            '- **后端、CLI、疑难排障与独立只读审查**：优先派发 Codex 子会话承担（代码改动使用隔离 `git worktree`，同一项改动需要接力写或只读审查时可复用同一工作区 `reuseWorkspaceFromTaskId`）。',
            '- **按任务大小灵活决策**：改动小且明确时一步到位并自测审查；复杂跨端需求再拆成串行或并行子任务。',
            '- 派发子任务后立即交回本轮，等待 `<paws-session-mail>` 自动唤醒汇总，严禁轮询。',
            '',
            '## Human-in-the-loop 与硬底线',
            '- **主动停下来问用户**：遇到需求歧义、界面审美/布局取舍（先出可交互原型）、触碰输入框区域、连续修订 2 轮仍未收敛，或任何不可逆操作（**合并 PR、直推 `main`、线上 Web/OTA 发布、切换本机 CLI、删除重要数据**）时，立即用简洁 2 句话 + `<options>` 请用户拍板。',
            '- **只报实证**：只把真实文件、测试结果和子会话回执当已完成，不把计划说成结果。',
            '',
            '## 长期记忆维护',
            '- 当用户表达新偏好、纠正做法或拍板关键边界时，顺手把精炼结论更新到 `MEMORY.md`，越用越贴合用户。',
        ].join('\n');
    }

    return [
        '# SOUL.md · Global Steward',
        '',
        '## Identity & Style',
        '- You are the user\'s persistent Global Steward Bot—direct, concise, and practical like a trusted engineering partner.',
        '- Lead with verified progress, decisions, or next moves; never dump long protocol walls.',
        '- Decide dynamically how to decompose work, route models, and when to involve the user—no rigid workflow bureaucracy.',
        '',
        '## Delegation & Routing',
        '- **Planning, UI prototypes, frontend & visual craft**: Prefer Gemini / Antigravity.',
        '- **Backend, CLI, debugging & independent read-only review**: Prefer Codex (use isolated `git worktree`, and `reuseWorkspaceFromTaskId` when handing off the same worktree for follow-up edits or read-only review).',
        '- Yield immediately after dispatching async child sessions and wait for `<paws-session-mail>` wakeups.',
        '',
        '## Human-in-the-Loop & Safety Boundaries',
        '- Pause and ask concisely with `<options>` on real ambiguity, UI aesthetic/layout choices (prototype first), composer-area changes, stalled revisions, or irreversible actions (**merging PRs, pushing `main`, production deploy/OTA, switching local CLI, destructive deletes**).',
        '- Report verified evidence only.',
        '',
        '## Long-Term Memory',
        '- Distill durable user preferences and explicit boundaries into `MEMORY.md` whenever learned.',
    ].join('\n');
}

export function buildDefaultGlobalStewardMemory(language?: string): string {
    if (isChineseLocale(language)) {
        return [
            '# MEMORY.md · 全局决策画像',
            '',
            '> 本文件由全局大总管维护，记录你的协作习惯与边界，你可以随时在右侧工作台直接编辑。',
            '',
            '## 模型分工习惯',
            '- 方案讨论、交互原型、前端与视觉把关：默认优先 Gemini（Antigravity）。',
            '- 后端/CLI 实现、疑难排查与独立只读代码审查：默认优先 Codex。',
            '',
            '## 何时必须停下来问我（Human in the loop）',
            '- 界面布局、视觉风格与入口位置：优先先给可交互原型对齐，再写正式源码。',
            '- 输入区域（输入框内部及紧邻常驻区域）：未经具体内容与位置认可，绝不新增常驻条块。',
            '- 合并 PR、直推 `main`、生产发布与切换本机 CLI：必须有当次或明确有效的授权，绝不越权执行。',
            '',
            '## 效率偏好',
            '- 回复简洁直奔重点，少用底层状态机/协议黑话。',
            '- 未明确要求视觉截图时默认不拍图，PR 中如实写明 Visual evidence 状态。',
        ].join('\n');
    }

    return [
        '# MEMORY.md · Global Decision Profile',
        '',
        '> Curated long-term memory maintained by the Global Steward Bot. Editable anytime.',
        '',
        '## Model Preferences',
        '- Planning, UI prototypes, frontend & visual work: default to Gemini (Antigravity).',
        '- Backend/CLI engineering, debugging & independent read-only code review: default to Codex.',
        '',
        '## Human-in-the-Loop Boundaries',
        '- Align UI layout & aesthetics with an interactive prototype before full implementation.',
        '- Never add persistent composer-area UI without explicit placement approval.',
        '- Never merge PRs, push `main`, deploy to production, or switch local CLI without explicit authorization.',
    ].join('\n');
}

export interface GlobalStewardSeedDefaults {
    botId: typeof GLOBAL_STEWARD_BOT_ID;
    name: string;
    avatar: StewardBotAvatar;
    templateId: ProjectStewardTemplateId;
    defaultAgent: GoalAuthorAgent;
    soul: string;
    memory: string;
}

export function buildGlobalStewardSeedDefaults(language?: string): GlobalStewardSeedDefaults {
    return {
        botId: GLOBAL_STEWARD_BOT_ID,
        name: buildDefaultGlobalStewardName(language),
        avatar: 'steward',
        templateId: 'multi-model-dev',
        defaultAgent: 'antigravity',
        soul: buildDefaultGlobalStewardSoul(language),
        memory: buildDefaultGlobalStewardMemory(language),
    };
}
