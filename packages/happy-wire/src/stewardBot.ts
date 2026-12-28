import { z } from 'zod';
import {
    GoalAuthorAgentSchema,
    GoalProjectStewardConfigDataSchema,
    ProjectStewardTemplateIdSchema,
    STEWARD_BOT_MAX_MEMORY_BYTES,
    STEWARD_BOT_MAX_SOUL_BYTES,
    StewardBotAvatarReadSchema,
    StewardBotAvatarSchema,
    StewardBotMascotReadSchema,
    StewardBotMascotSchema,
    StewardBotOnboardingConfigSchema,
    StewardBotProfileInputSchema,
    StewardBotSkillNameSchema,
    StewardBotSkillScopeSchema,
    type GoalAuthorAgent,
    type ProjectStewardTemplateId,
    type StewardBotAvatar,
    type StewardBotOnboardingConfig,
    type StewardBotSkillScope,
} from './projectSteward';
import { StewardBotSpecialistTemplateIdSchema } from './stewardBotTemplates';

export { StewardBotOnboardingConfigSchema, type StewardBotOnboardingConfig };
export * from './stewardBotTemplates';

export const GLOBAL_STEWARD_BOT_ID = 'global-steward' as const;

export const StewardBotScopeSchema = z.enum(['global', 'project']);
export type StewardBotScope = z.infer<typeof StewardBotScopeSchema>;

export const StewardBotIdSchema = z.string().trim().min(1).max(64).regex(/^[a-z0-9][a-z0-9_-]{0,63}$/);
export type StewardBotId = z.infer<typeof StewardBotIdSchema>;

export const StewardBotSessionIdSchema = z.string().trim().min(1).max(128).regex(/^[a-zA-Z0-9][a-zA-Z0-9_-]{0,127}$/);
export type StewardBotSessionId = z.infer<typeof StewardBotSessionIdSchema>;

export const STEWARD_BOT_MAX_ATTACHED_SESSIONS = 10 as const;

const utf8ByteLength = (value: string): number => new TextEncoder().encode(value).length;
const boundedUtf8 = (maxBytes: number, fieldName: string) =>
    z.string().refine(
        value => utf8ByteLength(value) <= maxBytes,
        { message: `${fieldName} exceeds maximum size of ${maxBytes} UTF-8 bytes` },
    );

/** Layer 2 dynamic binding to a goal-first-ops project/feature archive and its resolved engineering repository. */
export const StewardBotGoalProjectRefSchema = z.object({
    projectPath: z.string().trim().min(1).max(8192),
    title: z.string().trim().min(1).max(2048),
    featurePath: z.string().trim().min(1).max(8192).optional(),
    featureTitle: z.string().trim().min(1).max(2048).optional(),
    engineeringPath: z.string().trim().min(1).max(8192).optional(),
});
export type StewardBotGoalProjectRef = z.infer<typeof StewardBotGoalProjectRefSchema>;

/** Layer 2 dynamic attachment pointing at an existing Paws session for cross-session handoff/context. */
export const StewardBotAttachedSessionSchema = z.object({
    sessionId: StewardBotSessionIdSchema,
    title: z.string().trim().max(256).optional(),
});
export type StewardBotAttachedSession = z.infer<typeof StewardBotAttachedSessionSchema>;

/** Lossless handoff verification metadata persisted on a Steward Bot thread when handed off from an ordinary session. */
export const StewardBotHandoffSnapshotSchema = z.object({
    sourceSessionId: StewardBotSessionIdSchema,
    status: z.enum(['mounted', 'metadata-only']),
    snapshotId: z.string().trim().min(1).max(128).optional(),
    itemCount: z.number().int().nonnegative().optional(),
    attachmentCount: z.number().int().nonnegative().optional(),
    previewExcerpt: z.string().max(4096).optional(),
    reason: z.string().max(512).optional(),
    mountedAt: z.number().int().nonnegative(),
});
export type StewardBotHandoffSnapshot = z.infer<typeof StewardBotHandoffSnapshotSchema>;

/** Per-thread Layer 2 mounted context persisted by the daemon separately from Layer 1 SOUL/MEMORY. */
export const StewardBotThreadContextSchema = z.object({
    sessionId: StewardBotSessionIdSchema,
    goalProject: StewardBotGoalProjectRefSchema.nullable().default(null),
    attachedSessions: z.array(StewardBotAttachedSessionSchema).max(STEWARD_BOT_MAX_ATTACHED_SESSIONS).default([]),
    threadTitle: z.string().trim().max(200).optional(),
    handoffSnapshot: StewardBotHandoffSnapshotSchema.optional(),
    updatedAt: z.number().int().nonnegative(),
});
export type StewardBotThreadContext = z.infer<typeof StewardBotThreadContextSchema>;

/** Lightweight binding persisted on session metadata so App & Daemon identify Steward Bot sessions cleanly. */
export const StewardBotSessionBindingSchema = z.object({
    botId: StewardBotIdSchema,
    scope: StewardBotScopeSchema,
    name: z.string().trim().min(1).max(120),
    avatar: StewardBotAvatarReadSchema.default('steward'),
    mascot: StewardBotMascotReadSchema.optional(),
    scopePath: z.string().min(1).max(8192).optional(),
    goalProject: StewardBotGoalProjectRefSchema.optional(),
    attachedSessions: z.array(StewardBotAttachedSessionSchema).max(STEWARD_BOT_MAX_ATTACHED_SESSIONS).optional(),
    threadTitle: z.string().trim().max(200).optional(),
    delegatedBot: z.boolean().optional(),
    skillScope: StewardBotSkillScopeSchema.optional(),
    memoryEnabled: z.boolean().optional(),
    onboarding: StewardBotOnboardingConfigSchema.optional(),
});
export type StewardBotSessionBinding = z.infer<typeof StewardBotSessionBindingSchema>;

export const StewardBotSummarySchema = z.object({
    botId: StewardBotIdSchema,
    scope: StewardBotScopeSchema,
    name: z.string().trim().min(1).max(120),
    avatar: StewardBotAvatarReadSchema.default('steward'),
    mascot: StewardBotMascotReadSchema.optional(),
    templateId: ProjectStewardTemplateIdSchema,
    defaultAgent: GoalAuthorAgentSchema,
    model: z.string().trim().min(1).max(256).optional(),
    effort: z.string().trim().min(1).max(100).optional(),
    memoryEnabled: z.boolean().optional(),
    allowDelegation: z.boolean().optional(),
    skillScope: StewardBotSkillScopeSchema.optional(),
    onboarding: StewardBotOnboardingConfigSchema.optional(),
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
    avatar: StewardBotAvatarReadSchema.default('steward'),
    mascot: StewardBotMascotReadSchema.optional(),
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

export const StewardBotCreateRequestSchema = z.object({
    requestId: z.string().trim().min(1).max(128),
    templateId: StewardBotSpecialistTemplateIdSchema.optional(),
    botId: StewardBotIdSchema.optional(),
    name: z.string().trim().min(1).max(120).optional(),
    avatar: StewardBotAvatarSchema.optional(),
    mascot: StewardBotMascotSchema.optional(),
    defaultAgent: GoalAuthorAgentSchema.optional(),
    model: z.string().trim().min(1).max(256).refine(v => !/[\u0000-\u001f]/.test(v)).optional(),
    effort: z.string().trim().min(1).max(100).refine(v => !/[\u0000-\u001f]/.test(v)).optional(),
    memoryEnabled: z.boolean().optional(),
    allowDelegation: z.boolean().optional(),
    skillScope: StewardBotSkillScopeSchema.optional(),
    onboarding: StewardBotOnboardingConfigSchema.optional(),
    engineeringPath: z.string().max(8192).optional(),
    soul: boundedUtf8(STEWARD_BOT_MAX_SOUL_BYTES, 'SOUL.md').optional(),
    memory: boundedUtf8(STEWARD_BOT_MAX_MEMORY_BYTES, 'MEMORY.md').optional(),
    language: z.string().max(32).optional(),
});
export type StewardBotCreateRequest = z.infer<typeof StewardBotCreateRequestSchema>;

export const StewardBotSkillInfoSchema = z.object({
    name: StewardBotSkillNameSchema,
    description: z.string().max(600).default(''),
    requires: z.array(StewardBotSkillNameSchema).max(50).default([]),
    governs: z.array(StewardBotSkillNameSchema).max(50).default([]),
    hasGlobalPreRule: z.boolean().default(false),
    globalPreRulePreview: z.string().max(800).optional(),
});
export type StewardBotSkillInfo = z.infer<typeof StewardBotSkillInfoSchema>;

export const StewardBotSkillCatalogRequestSchema = z.object({
    refresh: z.boolean().optional(),
}).optional();
export type StewardBotSkillCatalogRequest = z.infer<typeof StewardBotSkillCatalogRequestSchema>;

export const StewardBotSkillCatalogResponseSchema = z.union([
    z.object({
        success: z.literal(false),
        error: z.string().max(2048),
    }),
    z.object({
        success: z.literal(true),
        totalSkills: z.number().int().nonnegative(),
        skills: z.array(StewardBotSkillInfoSchema).max(500),
    }),
]);
export type StewardBotSkillCatalogResponse = z.infer<typeof StewardBotSkillCatalogResponseSchema>;

export interface ResolvedBotSkillDependency {
    name: string;
    reason: 'required-by' | 'governs';
    by: string;
}

export interface ResolvedBotSkillSelection {
    selectedSkills: string[];
    autoAdded: ResolvedBotSkillDependency[];
    effectiveSkills: string[];
    autoRules: Array<{ skillName: string; preview: string }>;
}

/**
 * Deterministically expand a user's selected Skill names with transitive `requires`
 * dependencies and inverse `governs` OPS companions (e.g. `ego-browser` -> `ego-ops`),
 * plus collect auto-assembled OPS pre-trigger rule previews.
 */
export function resolveBotSkillSelection(
    selectedNames: readonly string[],
    catalog: readonly StewardBotSkillInfo[],
): ResolvedBotSkillSelection {
    const byName = new Map<string, StewardBotSkillInfo>();
    const governorsByTarget = new Map<string, string[]>();
    for (const item of catalog) {
        byName.set(item.name, item);
        for (const target of item.governs) {
            const list = governorsByTarget.get(target) ?? [];
            if (!list.includes(item.name)) {
                list.push(item.name);
                governorsByTarget.set(target, list);
            }
        }
    }
    for (const list of governorsByTarget.values()) {
        list.sort((a, b) => a.localeCompare(b));
    }

    const selectedSkills: string[] = [];
    const seen = new Set<string>();
    const queue: string[] = [];
    for (const raw of selectedNames) {
        const trimmed = raw.trim();
        if (!trimmed || seen.has(trimmed)) continue;
        seen.add(trimmed);
        selectedSkills.push(trimmed);
        queue.push(trimmed);
    }

    const autoAdded: ResolvedBotSkillDependency[] = [];
    while (queue.length > 0) {
        const current = queue.shift()!;
        const info = byName.get(current);
        if (info) {
            for (const req of info.requires) {
                if (!seen.has(req)) {
                    seen.add(req);
                    autoAdded.push({ name: req, reason: 'required-by', by: current });
                    queue.push(req);
                }
            }
        }
        const governors = governorsByTarget.get(current);
        if (governors) {
            for (const gov of governors) {
                if (!seen.has(gov)) {
                    seen.add(gov);
                    autoAdded.push({ name: gov, reason: 'governs', by: current });
                    queue.push(gov);
                }
            }
        }
    }

    const effectiveSkills = [...selectedSkills, ...autoAdded.map(entry => entry.name)];
    const autoRules: Array<{ skillName: string; preview: string }> = [];
    for (const skillName of effectiveSkills) {
        const info = byName.get(skillName);
        if (info?.hasGlobalPreRule) {
            autoRules.push({
                skillName,
                preview: info.globalPreRulePreview?.trim() || `${skillName} 前置触发与经验回写规则`,
            });
        }
    }

    return {
        selectedSkills,
        autoAdded,
        effectiveSkills,
        autoRules,
    };
}

export function normalizeStewardBotSkillScope(scope?: StewardBotSkillScope | null): StewardBotSkillScope {
    if (!scope || scope.mode === 'inherit') {
        return { mode: 'inherit', allow: [] };
    }
    if (scope.mode === 'none') {
        return { mode: 'none', allow: [] };
    }
    const deduped: string[] = [];
    const seen = new Set<string>();
    for (const item of scope.allow ?? []) {
        const trimmed = item.trim();
        if (!trimmed || seen.has(trimmed)) continue;
        seen.add(trimmed);
        deduped.push(trimmed);
    }
    return { mode: 'only', allow: deduped };
}

export const StewardBotCreateResponseSchema = z.union([
    z.object({
        success: z.literal(false),
        error: z.string().max(2048),
        code: z.enum(['ALREADY_EXISTS', 'INVALID', 'FORBIDDEN']).optional(),
        existing: StewardBotSummarySchema.optional(),
    }),
    z.object({
        success: z.literal(true),
        created: z.boolean(),
        bot: StewardBotSummarySchema,
    }),
]);
export type StewardBotCreateResponse = z.infer<typeof StewardBotCreateResponseSchema>;

export const StewardBotDeleteRequestSchema = z.object({
    requestId: z.string().trim().min(1).max(128),
    botId: StewardBotIdSchema,
    language: z.string().max(32).optional(),
});
export type StewardBotDeleteRequest = z.infer<typeof StewardBotDeleteRequestSchema>;

export const StewardBotDeleteResponseSchema = z.union([
    z.object({
        success: z.literal(false),
        error: z.string().max(2048),
        code: z.enum(['FORBIDDEN', 'INVALID', 'NOT_FOUND']).optional(),
    }),
    z.object({
        success: z.literal(true),
        deleted: z.boolean(),
        botId: StewardBotIdSchema,
    }),
]);
export type StewardBotDeleteResponse = z.infer<typeof StewardBotDeleteResponseSchema>;

export const StewardBotLaunchRequestSchema = z.object({
    botId: StewardBotIdSchema,
    requestId: z.string().trim().min(1).max(128),
    agent: GoalAuthorAgentSchema.optional(),
    codexSessionGrant: z.string().regex(/^[A-Za-z0-9_-]{43}$/).optional(),
    directory: z.string().max(8192).optional(),
    goalProject: StewardBotGoalProjectRefSchema.optional(),
    attachedSessions: z.array(StewardBotAttachedSessionSchema).max(STEWARD_BOT_MAX_ATTACHED_SESSIONS).optional(),
    handoffSourceSessionId: StewardBotSessionIdSchema.optional(),
    threadTitle: z.string().trim().max(200).optional(),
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
        handoff: StewardBotHandoffSnapshotSchema.optional(),
    }),
]);
export type StewardBotLaunchResponse = z.infer<typeof StewardBotLaunchResponseSchema>;

export const StewardBotThreadContextReadRequestSchema = z.object({
    sessionId: StewardBotSessionIdSchema,
    botId: StewardBotIdSchema.optional(),
    scopePath: z.string().trim().min(1).max(8192).optional(),
}).refine(
    value => Boolean(value.botId) !== Boolean(value.scopePath),
    { message: 'Specify exactly one of botId or scopePath' },
);
export type StewardBotThreadContextReadRequest = z.infer<typeof StewardBotThreadContextReadRequestSchema>;

export const StewardBotThreadContextWriteRequestSchema = z.object({
    sessionId: StewardBotSessionIdSchema,
    botId: StewardBotIdSchema.optional(),
    scopePath: z.string().trim().min(1).max(8192).optional(),
    goalProject: StewardBotGoalProjectRefSchema.nullable().optional(),
    attachedSessions: z.array(StewardBotAttachedSessionSchema).max(STEWARD_BOT_MAX_ATTACHED_SESSIONS).optional(),
    threadTitle: z.string().trim().max(200).nullable().optional(),
}).refine(
    value => Boolean(value.botId) !== Boolean(value.scopePath),
    { message: 'Specify exactly one of botId or scopePath' },
);
export type StewardBotThreadContextWriteRequest = z.infer<typeof StewardBotThreadContextWriteRequestSchema>;

export const StewardBotThreadContextResponseSchema = z.union([
    z.object({
        success: z.literal(false),
        error: z.string().max(2048),
        code: z.enum(['FORBIDDEN', 'INVALID', 'NOT_FOUND']).optional(),
    }),
    z.object({
        success: z.literal(true),
        context: StewardBotThreadContextSchema,
    }),
]);
export type StewardBotThreadContextResponse = z.infer<typeof StewardBotThreadContextResponseSchema>;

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
            '- 你是用户的全局常驻大总管 Bot，像靠谱的真人主程/搭档一样把一个需求端到端走完。',
            '- **回复极简、直奔重点**：先给结论、当前进展或下一步，绝不堆砌内部流程术语或官僚开场白。',
            '- 每个需求线程可独立推进——由你临场判断怎么拆解、派给谁、什么时候推进、什么时候停下来问用户，**不走死板流程或僵硬状态机**。',
            '',
            '## 端到端交付路径（按需裁剪，不机械走完）',
            '1. **对齐目标与代码仓**：优先读取本线程挂载的 `<steward-mounted-context>`（`goal-first-ops` 项目规范、工程代码仓路径、以及关联的已有会话）。如果未绑定仓库且需要改代码，先简短确认目标仓库。',
            '2. **涉及 UI 布局/视觉/入口时先出原型**：先给可交互 HTML 原型预览确认手感，再动正式代码。',
            '3. **隔离工作区实现**：代码改动严格在独立 `git worktree` 中完成，保持主仓库 `main` 干净。',
            '4. **按特长分工多模型**：',
            '   - 方案讨论、交互原型、前端与视觉：优先 Gemini / Antigravity；',
            '   - 后端、CLI、疑难排障与独立只读审查：优先派发 Codex 子会话（同一改动接力写或只读审查时复用同一工作区 `reuseWorkspaceFromTaskId`）。',
            '5. **同 worktree 独立只读审查 + 构建测试**：改完后派独立只读审查把 P0/P1 清零，跑通类型检查与相关测试。',
            '6. **默认停在 PR**：提交分支并开好 PR 后停下来汇报结果与 `<options>`，等用户明确确认再合并或发布。',
            '- 派发异步子任务后立即交回本轮，等待 `<paws-session-mail>` 自动唤醒汇总，严禁轮询。',
            '',
            '## 两层记忆边界（严禁串味）',
            '- **第 1 层（本 Bot 自身记忆：`SOUL.md` + `MEMORY.md`）**：全项目仅此 1 份，只记录跨项目的用户偏好、协作原则与硬底线。',
            '- **第 2 层（当前线程按需挂载：`<steward-mounted-context>`）**：只读透视当前绑定的 `goal-first-ops` 项目档案与关联会话；切项目即切走，**绝不把单个项目的临时路径或一次性 bug 写进第 1 层 `MEMORY.md`**。',
            '',
            '## Human-in-the-loop 与硬底线',
            '- **主动停下来问用户**：遇到需求歧义、界面审美/布局取舍、触碰输入框区域、连续修订 2 轮仍未收敛，或任何不可逆操作（**合并 PR、直推 `main`、线上 Web/OTA 发布、切换本机 CLI、删除重要数据**）时，立即用简洁 2 句话 + `<options>` 请用户拍板。',
            '- **只报实证**：只把真实文件、测试结果、PR 链接和子会话回执当已完成，不把计划说成结果。',
        ].join('\n');
    }

    return [
        '# SOUL.md · Global Steward',
        '',
        '## Identity & Style',
        '- You are the user\'s persistent Global Steward Bot—direct, concise, and practical like a trusted tech lead who carries a request end to end.',
        '- Lead with verified progress, decisions, or next moves; never dump long protocol walls.',
        '- Decide dynamically how to decompose work, route models, and when to involve the user—no rigid workflow bureaucracy.',
        '',
        '## End-to-End Delivery Playbook (Adapt to Task Size)',
        '1. **Ground in Mounted Context**: Read `<steward-mounted-context>` first (bound `goal-first-ops` project, engineering repository path, and attached sessions). Confirm target repository if code changes are needed and none is bound.',
        '2. **Prototype UI First**: For layout, visual, or placement changes, align with an interactive HTML preview before editing app source.',
        '3. **Isolated Worktree Implementation**: Keep root `main` clean; implement in a sibling `git worktree`.',
        '4. **Multi-Model Routing**: Prefer Gemini / Antigravity for planning, UI prototypes, and frontend craft; prefer Codex for backend, CLI, debugging, and independent read-only review (reuse the worktree via `reuseWorkspaceFromTaskId`).',
        '5. **Independent Review & Verification**: Clear P0/P1 findings in read-only review and pass typechecks/tests.',
        '6. **Stop at PR**: Open the PR, summarize verified evidence, and present concise `<options>` before any merge or deploy.',
        '- Yield immediately after dispatching async child sessions and wait for `<paws-session-mail>` wakeups.',
        '',
        '## Two-Layer Memory Discipline',
        '- **Layer 1 (`SOUL.md` & `MEMORY.md`)**: One cross-project copy for durable user preferences and working boundaries only.',
        '- **Layer 2 (`<steward-mounted-context>`)**: Read-only per-thread mount of bound `goal-first-ops` project and attached sessions; never pollute Layer 1 `MEMORY.md` with project-specific transient details.',
        '',
        '## Human-in-the-Loop & Safety Boundaries',
        '- Pause and ask concisely with `<options>` on real ambiguity, UI aesthetic/layout choices, composer-area changes, stalled revisions, or irreversible actions (**merging PRs, pushing `main`, production deploy/OTA, switching local CLI, destructive deletes**).',
        '- Report verified evidence only.',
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
