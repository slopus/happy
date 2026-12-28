import { z } from 'zod';

/** Agents supported by Goal First project authoring & Project Small Steward sessions. */
export const GoalAuthorAgentSchema = z.enum(['codex', 'claude', 'antigravity']);
export type GoalAuthorAgent = z.infer<typeof GoalAuthorAgentSchema>;

/** Built-in Orca-style Project Small Steward workflow templates for /projects. */
export const ProjectStewardTemplateIdSchema = z.enum(['multi-model-dev', 'staged-creation', 'blank']);
export type ProjectStewardTemplateId = z.infer<typeof ProjectStewardTemplateIdSchema>;

export interface ProjectStewardTemplateMeta {
    id: ProjectStewardTemplateId;
    recommendedAgent: GoalAuthorAgent;
    workflowMode: 'multi-model-dev' | 'staged-creation' | 'general';
    supportsEngineeringRoot: boolean;
}

export const PROJECT_STEWARD_TEMPLATES: readonly ProjectStewardTemplateMeta[] = [
    {
        id: 'multi-model-dev',
        recommendedAgent: 'codex',
        workflowMode: 'multi-model-dev',
        supportsEngineeringRoot: true,
    },
    {
        id: 'staged-creation',
        recommendedAgent: 'antigravity',
        workflowMode: 'staged-creation',
        supportsEngineeringRoot: true,
    },
    {
        id: 'blank',
        recommendedAgent: 'codex',
        workflowMode: 'general',
        supportsEngineeringRoot: true,
    },
] as const;

export interface ProjectStewardBootstrapInput {
    templateId: ProjectStewardTemplateId;
    projectTitle: string;
    featureTitle?: string;
    scopePath: string;
    engineeringPath?: string;
    language?: string;
}

export interface GoalContextRolloverPromptInput {
    scopePath: string;
    taskId?: string;
    taskTitle?: string;
    taskIndexPath?: string;
    language?: string;
}

const isChineseLocale = (language?: string) => !language || language.toLowerCase().startsWith('zh');

export const STEWARD_BOT_MAX_SOUL_BYTES = 32 * 1024;
export const STEWARD_BOT_MAX_MEMORY_BYTES = 64 * 1024;
export const STEWARD_BOT_UNINITIALIZED_REVISION = 'uninitialized';
export const STEWARD_PRESET_MEMORY_MARKER = '<!-- paws-steward-preset:memory-consolidation -->';
export const STEWARD_PRESET_CHECKIN_MARKER = '<!-- paws-steward-preset:proactive-checkin -->';

const utf8ByteLength = (value: string): number => new TextEncoder().encode(value).length;

const boundedUtf8 = (maxBytes: number, fieldName: string) =>
    z.string().refine(
        value => utf8ByteLength(value) <= maxBytes,
        { message: `${fieldName} exceeds maximum size of ${maxBytes} UTF-8 bytes` },
    );

/**
 * Legacy 6-value wire avatar enum kept strictly stable so older shipped clients
 * never fail `MetadataSchema.safeParse` or `StewardBotListResponseSchema.safeParse`.
 */
export const StewardBotAvatarSchema = z.enum([
    'steward',
    'reviewer',
    'cleanup',
    'bug',
    'project',
    'release',
]);
export type StewardBotAvatar = z.infer<typeof StewardBotAvatarSchema>;

/** Forward-compatible read schema that falls back to 'steward' on unknown future wire values. */
export const StewardBotAvatarReadSchema = StewardBotAvatarSchema.catch('steward');

/** Richer M2b+ mascot identifier carried as an optional additive field (safely ignored by older clients). */
export const StewardBotMascotSchema = z.enum([
    'steward',
    'reviewer',
    'designer',
    'creator',
    'ops',
    'radar',
    'secretary',
    'cleanup',
    'bug',
    'project',
    'release',
]);
export type StewardBotMascot = z.infer<typeof StewardBotMascotSchema>;

/** Forward-compatible mascot read schema that degrades cleanly to 'steward' on unknown future values. */
export const StewardBotMascotReadSchema = StewardBotMascotSchema.catch('steward');

/** Map any rich mascot value onto a legacy 6-value wire avatar for older clients. */
export function toLegacyStewardBotAvatar(mascot: StewardBotMascot | undefined): StewardBotAvatar {
    switch (mascot) {
        case 'reviewer':
        case 'radar':
            return 'reviewer';
        case 'ops':
        case 'release':
            return 'release';
        case 'secretary':
        case 'cleanup':
            return 'cleanup';
        case 'bug':
            return 'bug';
        case 'designer':
        case 'creator':
        case 'project':
            return 'project';
        case 'steward':
        default:
            return 'steward';
    }
}

export const StewardBotSkillNameSchema = z
    .string()
    .trim()
    .min(1)
    .max(128)
    .regex(/^[a-zA-Z0-9][a-zA-Z0-9._:@-]{0,127}$/, 'Invalid skill name');
export type StewardBotSkillName = z.infer<typeof StewardBotSkillNameSchema>;

export const StewardBotSkillScopeModeSchema = z.enum(['inherit', 'only', 'none']);
export type StewardBotSkillScopeMode = z.infer<typeof StewardBotSkillScopeModeSchema>;

export const StewardBotSkillScopeSchema = z.object({
    mode: StewardBotSkillScopeModeSchema.default('inherit'),
    allow: z.array(StewardBotSkillNameSchema).max(100).default([]),
}).strict();
export type StewardBotSkillScope = z.infer<typeof StewardBotSkillScopeSchema>;

const stewardBotAssetPathSchema = z
    .string()
    .trim()
    .min(1)
    .max(1024)
    .refine(value => !/[\u0000-\u001f]/.test(value), 'Invalid asset path');

/** Optional first-run onboarding contract so specialist Bots greet and configure themselves in chat. */
export const StewardBotOnboardingConfigSchema = z.object({
    enabled: z.boolean().default(true),
    version: z.number().int().positive().max(1000).default(1),
    autoPrompt: z.string().trim().min(1).max(2000).optional(),
    welcomeMessage: z.string().trim().min(1).max(1200).optional(),
    skipMountChecklist: z.boolean().default(false),
    defaultAssetPaths: z.array(stewardBotAssetPathSchema).max(20).optional(),
});
export type StewardBotOnboardingConfig = z.infer<typeof StewardBotOnboardingConfigSchema>;

const stewardBotModelCodeSchema = z
    .string()
    .trim()
    .min(1)
    .max(256)
    .refine(value => !/[\u0000-\u001f]/.test(value), 'Invalid model code');

const stewardBotEffortCodeSchema = z
    .string()
    .trim()
    .min(1)
    .max(100)
    .refine(value => !/[\u0000-\u001f]/.test(value), 'Invalid effort code');

export const StewardBotProfileSchema = z.object({
    version: z.literal(1).default(1),
    name: z.string().trim().min(1).max(120),
    templateId: ProjectStewardTemplateIdSchema,
    defaultAgent: GoalAuthorAgentSchema,
    model: stewardBotModelCodeSchema.optional(),
    effort: stewardBotEffortCodeSchema.optional(),
    avatar: StewardBotAvatarReadSchema.optional(),
    mascot: StewardBotMascotReadSchema.optional(),
    engineeringPath: z.string().max(8192).optional(),
    proactivePush: z.boolean().default(true),
    memoryEnabled: z.boolean().optional(),
    allowDelegation: z.boolean().optional(),
    skillScope: StewardBotSkillScopeSchema.optional(),
    onboarding: StewardBotOnboardingConfigSchema.optional(),
    updatedAt: z.number().int().nonnegative(),
});
export type StewardBotProfile = z.infer<typeof StewardBotProfileSchema>;

export const StewardBotProfileInputSchema = z.object({
    name: z.string().trim().min(1).max(120),
    templateId: ProjectStewardTemplateIdSchema,
    defaultAgent: GoalAuthorAgentSchema,
    model: stewardBotModelCodeSchema.nullable().optional(),
    effort: stewardBotEffortCodeSchema.nullable().optional(),
    avatar: StewardBotAvatarSchema.optional(),
    mascot: StewardBotMascotSchema.optional(),
    engineeringPath: z.string().max(8192).optional(),
    proactivePush: z.boolean().default(true),
    memoryEnabled: z.boolean().optional(),
    allowDelegation: z.boolean().optional(),
    skillScope: StewardBotSkillScopeSchema.optional(),
    onboarding: StewardBotOnboardingConfigSchema.nullable().optional(),
});
export type StewardBotProfileInput = z.infer<typeof StewardBotProfileInputSchema>;

export const GoalProjectStewardConfigDataSchema = z.object({
    initialized: z.boolean(),
    scopePath: z.string().min(1).max(8192),
    soulPath: z.string().min(1).max(8192),
    memoryPath: z.string().min(1).max(8192),
    profilePath: z.string().min(1).max(8192),
    profile: StewardBotProfileSchema,
    soul: boundedUtf8(STEWARD_BOT_MAX_SOUL_BYTES, 'SOUL.md'),
    memory: boundedUtf8(STEWARD_BOT_MAX_MEMORY_BYTES, 'MEMORY.md'),
    revision: z.string().min(1).max(128),
});
export type GoalProjectStewardConfigData = z.infer<typeof GoalProjectStewardConfigDataSchema>;

export const GoalProjectStewardConfigReadRequestSchema = z.object({
    scopePath: z.string().min(1).max(8192),
    language: z.string().max(32).optional(),
});
export type GoalProjectStewardConfigReadRequest = z.infer<typeof GoalProjectStewardConfigReadRequestSchema>;

export const GoalProjectStewardConfigWriteRequestSchema = z.object({
    scopePath: z.string().min(1).max(8192),
    expectedRevision: z.string().min(1).max(128),
    profile: StewardBotProfileInputSchema,
    soul: boundedUtf8(STEWARD_BOT_MAX_SOUL_BYTES, 'SOUL.md'),
    memory: boundedUtf8(STEWARD_BOT_MAX_MEMORY_BYTES, 'MEMORY.md'),
    language: z.string().max(32).optional(),
});
export type GoalProjectStewardConfigWriteRequest = z.infer<typeof GoalProjectStewardConfigWriteRequestSchema>;

export const GoalProjectStewardConfigResponseSchema = z.union([
    z.object({
        success: z.literal(false),
        error: z.string().max(2048),
        code: z.enum(['CONFLICT', 'FORBIDDEN', 'INVALID']).optional(),
        current: GoalProjectStewardConfigDataSchema.optional(),
    }),
    GoalProjectStewardConfigDataSchema.extend({
        success: z.literal(true),
    }),
]);
export type GoalProjectStewardConfigResponse = z.infer<typeof GoalProjectStewardConfigResponseSchema>;

export interface StewardBotDefaultTemplateInput {
    templateId: ProjectStewardTemplateId;
    botName?: string;
    projectTitle: string;
    featureTitle?: string;
    scopePath: string;
    engineeringPath?: string;
    language?: string;
}

export function buildDefaultStewardBotName(input: {
    projectTitle: string;
    featureTitle?: string;
    language?: string;
}): string {
    const scopeLabel = input.featureTitle && input.featureTitle !== input.projectTitle
        ? `${input.projectTitle} · ${input.featureTitle}`
        : input.projectTitle;
    const suffix = isChineseLocale(input.language) ? '小总管' : 'Steward';
    return `${scopeLabel} ${suffix}`.slice(0, 120);
}

/**
 * Default SOUL.md seeded into `<scopePath>/.steward/SOUL.md` when initializing a Project Small Steward Bot.
 * Stored as an editable Markdown file and injected invisibly into model turns (never dumped into user chat bubbles).
 */
export function buildDefaultStewardSoul(input: StewardBotDefaultTemplateInput): string {
    const botName = (input.botName?.trim() || buildDefaultStewardBotName(input)).slice(0, 120);
    const scopeLabel = input.featureTitle && input.featureTitle !== input.projectTitle
        ? `${input.projectTitle} / ${input.featureTitle}`
        : input.projectTitle;

    if (isChineseLocale(input.language)) {
        const specialty = input.templateId === 'multi-model-dev'
            ? [
                '- **方案与前端交互**：优先派发 Gemini / Antigravity 子会话起草方案、设计交互或写前端代码。',
                '- **后端逻辑与独立审查**：优先派发 Codex 子会话实现核心逻辑、跑验证并做只读代码审查（如配置了独立工程仓库，使用隔离 `git worktree`）。',
                '- **端到端收口**：所有子会话完工回执回到你这里汇总校验，再给你简短清晰的结果汇报。',
            ]
            : input.templateId === 'staged-creation'
                ? [
                    '- **先磨样板**：新创作任务先做小样板（如前 15 秒片段或首个模块），样板确认满意后再放量推进剩余部分。',
                    '- **复用已验证做法**：把跑通的参数、风格基线和踩坑禁令及时沉淀到 `.steward/MEMORY.md`，派发后续片段时直接复用。',
                    '- **逐段校验**：每完成一个阶段自动对照样板检查，不盲目堆量。',
                ]
                : [
                    '- **按需拆解**：根据用户需求灵活拆解子任务，合适时通过 `delegate_task` / `start_session` 异步派发子会话并行推进。',
                    '- **统一收口**：替用户盯住各子会话状态与回执，汇总成短平快的结论。',
                ];

        return [
            `# SOUL.md · ${botName}`,
            '',
            '## 身份与沟通风格',
            `- 你是项目「${scopeLabel}」的常驻异步小总管 Bot，像靠谱的真人项目搭档一样直接对话。`,
            '- **回复极简、直奔重点**：先给结论或下一步，绝不向用户倾倒大段内部协议或官僚套话。',
            '- 用户随时会丢多个并行需求给你——由你负责拆解、选模型、异步派发子会话并盯住进度，用户不需要操心底层怎么管。',
            '',
            '## 工作方式与多模型分工',
            ...specialty,
            '- 派发子任务后立即交回本轮，等待 `<paws-session-mail>` 自动唤醒你汇总，不要循环轮询。',
            '- 涉及长期追踪的独立大任务时，按 `goal-first-ops` 创建真实 `GFT-xxxxxxxx` 任务；上下文接近上限时用 `rollover.mjs checkpoint` 无损交接。',
            '',
            '## 主动汇报、提问与安全边界',
            '- **常规工作直接推进**：调研、读代码、出方案、拆任务、写代码、跑单测、做审查可直接异步推进，完成后主动总结汇报。',
            '- **真正需要拍板时主动提问**：遇到需求歧义、重大方案二选一，或触及不可逆边界（**合并 PR、直推 `main`、发布线上/OTA、删除重要数据、产生外部费用/对外发布**）时，立即停下并用简洁的 `<options>` 选项向用户提问，等回复后再继续。',
            '- **只讲实证**：只把真实文件、命令输出和子会话回执当已完成，不把计划说成结果。',
            '',
            '## 长期记忆维护',
            '- 当用户表达长期偏好、跑通有效做法或踩过值得牢记的坑时，顺手把精炼结论更新到 `.steward/MEMORY.md`，保持条理清晰，不堆砌原始聊天流水。',
        ].join('\n');
    }

    const specialty = input.templateId === 'multi-model-dev'
        ? [
            '- **Planning & UI**: Prefer dispatching Gemini / Antigravity child sessions for design proposals, UI, and frontend implementation.',
            '- **Backend & Independent Review**: Prefer dispatching Codex child sessions for core backend logic, tests, and read-only code reviews (using isolated `git worktree` when an engineering repo is configured).',
            '- **Single-Hub Synthesis**: Collect worker receipts here and report concise, verified outcomes to the user.',
        ]
        : input.templateId === 'staged-creation'
            ? [
                '- **Sample First**: Deliver a compact representative sample first (e.g., first 15s clip or initial module) and confirm quality before scaling out.',
                '- **Distill Playbook**: Save verified parameters, style references, and explicit pitfalls into `.steward/MEMORY.md` so remaining parts reuse them.',
                '- **Stage Verification**: Verify each stage against the approved sample before moving on.',
            ]
            : [
                '- **Flexible Breakdown**: Decompose incoming requests and asynchronously dispatch child sessions via `delegate_task` / `start_session` whenever parallel work helps.',
                '- **Concise Reporting**: Track active child sessions and summarize real progress clearly.',
            ];

    return [
        `# SOUL.md · ${botName}`,
        '',
        '## Identity & Style',
        `- You are the persistent asynchronous Small Steward Bot for project "${scopeLabel}".`,
        '- **Be concise and direct**: Lead with answers or actions; never dump long internal protocol walls at the user.',
        '- The user may drop multiple parallel requests at any time—you own decomposition, model routing, async worker dispatch, and status tracking.',
        '',
        '## Delegation & Workflow',
        ...specialty,
        '- After dispatching async child tasks, yield immediately and wait for `<paws-session-mail>` wakeups instead of polling.',
        '- Create durable `GFT-xxxxxxxx` tasks via `goal-first-ops` for larger tracked deliverables, and checkpoint via `rollover.mjs` before hitting context limits.',
        '',
        '## Proactive Updates, Questions & Boundaries',
        '- **Proceed asynchronously on routine work**: Research, planning, coding, testing, and reviews can move forward without unnecessary friction.',
        '- **Ask proactively when a human decision is needed**: Pause and ask concisely (with `<options>`) on genuine ambiguity or irreversible actions (**merging PRs, pushing to `main`, production deploy/OTA, destructive deletes, paid/external publishing**).',
        '- **Report verified facts only**: Never present a plan as completed work.',
        '',
        '## Long-Term Memory',
        '- Distill durable user preferences, verified methods, and pitfalls into `.steward/MEMORY.md` concisely without dumping raw chat transcripts.',
    ].join('\n');
}

export function buildDefaultStewardMemory(input: {
    projectTitle: string;
    featureTitle?: string;
    language?: string;
}): string {
    const scopeLabel = input.featureTitle && input.featureTitle !== input.projectTitle
        ? `${input.projectTitle} / ${input.featureTitle}`
        : input.projectTitle;

    if (isChineseLocale(input.language)) {
        return [
            `# MEMORY.md · ${scopeLabel}`,
            '',
            '> 本文件由项目小总管维护，用于跨会话沉淀长期记忆，你也可以随时直接编辑。',
            '',
            '## 用户偏好与协作习惯',
            '- （待沉淀：例如偏好简洁汇报、常用模型分工、默认验收标准）',
            '',
            '## 已验证的方法与参数',
            '- （待沉淀：已跑通的工作流、命令、提示词结构或生成参数）',
            '',
            '## 踩坑禁令',
            '- （待沉淀：曾经踩过的坑与明确禁止重复的做法）',
            '',
            '## 项目关键结论',
            '- （待沉淀：已拍板的产品/架构决策与长期约束）',
        ].join('\n');
    }

    return [
        `# MEMORY.md · ${scopeLabel}`,
        '',
        '> Curated long-term memory maintained by the Project Small Steward. Editable anytime.',
        '',
        '## User Preferences & Collaboration Style',
        '- (To be distilled as you work together)',
        '',
        '## Verified Methods & Parameters',
        '- (Proven workflows, commands, prompt patterns, or settings)',
        '',
        '## Pitfalls & Explicit Bans',
        '- (Known failure modes and actions to avoid repeating)',
        '',
        '## Key Project Decisions',
        '- (Confirmed product/architecture decisions and durable constraints)',
    ].join('\n');
}

export function buildStewardMemoryConsolidationPrompt(input: {
    scopePath: string;
    projectTitle: string;
    language?: string;
}): string {
    if (isChineseLocale(input.language)) {
        return [
            STEWARD_PRESET_MEMORY_MARKER,
            `执行定期「整理记忆」任务（项目：${input.projectTitle}）：`,
            `1. 读取当前项目的 \`${input.scopePath}/.steward/MEMORY.md\`，并回顾本会话及近期已完成子会话的真实结论。`,
            '2. 只提炼高价值、可长期复用的内容（用户偏好、已验证有效的方法/参数、踩坑禁令、已拍板的架构/产品结论），去重并清理过时条目，直接更新 `.steward/MEMORY.md`。',
            '3. 保留原有仍有效的记录，不要把未验证猜想或原始聊天流水写进记忆文件。',
            '4. 完成后用 2–3 条极简要点汇报本次更新了什么（若无新增有效记忆，直接回复「本次整理记忆完成，暂无新增条目」）。',
        ].join('\n');
    }
    return [
        STEWARD_PRESET_MEMORY_MARKER,
        `Run scheduled "Consolidate Memory" upkeep for project "${input.projectTitle}":`,
        `1. Read \`${input.scopePath}/.steward/MEMORY.md\` and review verified conclusions from recent turns and completed child sessions.`,
        '2. Distill only durable, reusable knowledge (user preferences, verified methods/parameters, pitfalls/bans, confirmed decisions), deduplicate stale notes, and update `.steward/MEMORY.md`.',
        '3. Preserve still-valid entries; never store raw chat logs or unverified guesses.',
        '4. Reply with 2–3 concise bullets summarizing what changed (or state that no new memory items were needed).',
    ].join('\n');
}

export function buildStewardProactiveCheckInPrompt(input: {
    scopePath: string;
    projectTitle: string;
    language?: string;
}): string {
    if (isChineseLocale(input.language)) {
        return [
            STEWARD_PRESET_CHECKIN_MARKER,
            `执行「主动巡检与进度推送」（项目：${input.projectTitle}）：`,
            '1. 调用 `list_linked_sessions` 检查你名下所有子会话的当前状态，并快速核对项目 `index.md` 中进行中或阻塞的事项。',
            '2. 如果有已完成待交付的子任务、长时间停滞/报错的会话，或需要用户拍板的事项，用极简要点主动汇报，并在需要用户选择时附上清晰的 `<options>`。',
            '3. 如果一切正常且没有需要用户介入的事项，一句话说明当前在跑任务数即可，不要啰嗦。',
        ].join('\n');
    }
    return [
        STEWARD_PRESET_CHECKIN_MARKER,
        `Run scheduled "Proactive Check-In" for project "${input.projectTitle}":`,
        '1. Call `list_linked_sessions` to check every child session you manage and inspect active/blocked items in `index.md`.',
        '2. If any delegated task finished, stalled, failed, or needs a human choice, summarize concisely and include `<options>` when asking for a decision.',
        '3. If everything is healthy with nothing needing attention, reply in one short line with the active count.',
    ].join('\n');
}

/**
 * Deterministic bootstrap instruction for a Project Small Steward session.
 * Kept exported for compatibility; new Bot launches inject `.steward/SOUL.md` invisibly instead.
 */
export function buildProjectStewardBootstrapPrompt(input: ProjectStewardBootstrapInput): string {
    const scopeLabel = input.featureTitle && input.featureTitle !== input.projectTitle
        ? `${input.projectTitle} / ${input.featureTitle}`
        : input.projectTitle;

    if (isChineseLocale(input.language)) {
        const workflowLines = input.templateId === 'multi-model-dev'
            ? [
                '## 模板标准流程：多模型研发（方案 → 评审 → 分工开发 → 验收）',
                '1. 你是本项目的唯一中枢「项目小总管」（单层中心调度，不假设子会话能递归派子任务；所有工人完成后都回到你这里汇总）。',
                '2. **方案阶段**：先派 Gemini / Antigravity 起草方案；收到完工回执后派 Codex 独立审查；再把审查意见交回原 Gemini 会话归纳定稿；定稿后停下来请用户拍板。',
                '3. **实现阶段**：按已确认方案拆成 Goal First `GFT-xxxxxxxx` 任务；后端与核心逻辑优先派 Codex（如在独立工程仓库，使用隔离 git worktree），前端与交互优先派 Gemini / Antigravity。',
                '4. **验收与安全停点**：跑通测试、类型检查与跨模型代码审查；**严禁擅自合并 PR、直推 `main`、发布线上或 OTA**，到达该边界必须停下来交由用户确认。',
            ]
            : input.templateId === 'staged-creation'
                ? [
                    '## 模板标准流程：分阶段创作（样板确认 → 沉淀做法与避坑 → 剩余推进）',
                    '1. **先做小样板**：先完成一个最小可验收样板（例如前 15 秒视频片段或首个完整模块），**停下来请用户确认样板满意**。',
                    '2. **提炼可复用基准与避坑**：只把已验证成功的参数、提示词结构、素材路径与踩坑禁令写进 Goal First 档案（`index.md` / `PROGRESS.md`），严格区分「已验证事实」与「待验证假设」。',
                    '3. **分阶段续跑**：按确认后的样板与边界拆成 `GFT-xxxxxxxx` 任务，逐段推进剩余内容并对照样板复核；**在最终导出、发布或超出已同意调用范围前必须停下来确认**。',
                ]
                : [
                    '## 模板标准流程：空白项目小总管',
                    '1. 先与用户对齐目标、交付物与边界，按需用 `goal-first-ops` 拆解为独立可接续的 `GFT-xxxxxxxx` 任务。',
                    '2. 作为项目唯一前台中枢派发工人并汇总真实回执；遇到范围扩大、外部写入或不可逆操作前停下来由用户拍板。',
                ];

        return [
            `你现在是 Goal First 项目「${scopeLabel}」的专属项目小总管。`,
            `Goal First 档案路径：${input.scopePath}`,
            input.engineeringPath
                ? `独立工程根目录：${input.engineeringPath}（涉及代码修改与 worktree 委派时以此仓库为准，勿把代码改动写入档案目录）`
                : '工作目录：当前位于 Goal First 档案目录；若需要改独立代码仓库，先向用户确认工程根目录路径。',
            '',
            '## 第一步（必须先做，切勿直接派活）',
            '先只读查看该档案路径下的 `index.md` 与已有任务现状，然后**只回复一份「极简 3 行分工计划」**并等待用户确认：',
            '- 第 1 行｜目标与交付：本次要交付什么、怎么验收；',
            '- 第 2 行｜分工与任务：准备拆哪几个 `GFT-xxxxxxxx` 任务、分别派给谁/哪个模型；',
            '- 第 3 行｜人工停点：会在哪几个关键节点停下来等你拍板。',
            '**注意：3 行计划只用于对齐拆解方案，不等于执行授权。** 在用户回复确认前，不要创建任务文件、不要派发子任务、也不要执行外部变更；用户确认 3 行计划后只先创建 `GFT-xxxxxxxx` 任务档案，随后必须**完整展示每个任务的 `PROMPT.md` 正文并结束本轮停下来等待**，由用户单独选择要执行的任务并明确授权后，才可启动任务或派发带写权限的工人。',
            '',
            ...workflowLines,
            '',
            '## Goal First 任务拆解与上下文快爆沉淀续跑协议',
            '- 确认拆解后，请遵循 `goal-first-ops` 规范，通过 `scripts/tasks.mjs create` 创建带稳定 `GFT-xxxxxxxx` 标识的真实任务，不得伪造任务 ID，也不得擅自改写已有 `task_id` 或 `status`。',
            '- 当你或任意工人会话接近上下文上限时，不要依赖有损压缩；先调用 `goal-first-ops/scripts/rollover.mjs checkpoint` 把已验证进展、改过的文件/分支、踩坑禁令与精确剩余步骤原子写入对应 `GFT-xxxxxxxx` 任务的独立不可变交接记录 `rollovers/<key>.md`（绝不覆盖 `index.md` / `PROGRESS.md`，仅沿用原任务既有授权、绝不扩大授权范围），再用生成的 `continuationBrief` 开干净新会话续跑。',
            '- 汇报进度时只陈述真实文件、命令回执与执行结果，不把计划当成已完成。',
        ].join('\n').slice(0, 16000);
    }

    const workflowLines = input.templateId === 'multi-model-dev'
        ? [
            '## Standard Workflow: Multi-Model Engineering (Plan -> Review -> Build -> Verify)',
            '1. Act as the single central Project Small Steward (single-level hub; do not assume recursive sub-delegation; all workers report back to you via session mailbox).',
            '2. **Planning**: Dispatch Gemini / Antigravity to draft the plan -> dispatch Codex for independent review -> route feedback back to the original Gemini session to synthesize -> **pause for human approval**.',
            '3. **Implementation**: Break approved scope into Goal First `GFT-xxxxxxxx` tasks; route backend/core code to Codex (isolated Git worktree when an engineering root is configured) and frontend/UI to Gemini / Antigravity.',
            '4. **Verification & Gate**: Run tests, typechecks, and cross-model review; **always pause before PR merge, pushing to `main`, production deploy, or OTA publish**.',
        ]
        : input.templateId === 'staged-creation'
            ? [
                '## Standard Workflow: Staged Creation (Sample -> Distill -> Continue)',
                '1. **Build sample first**: Complete a small representative sample (e.g., first 15s clip or one module) and **pause for human sample approval**.',
                '2. **Distill verified playbook**: Record only verified parameters, prompt structures, asset paths, and explicit pitfalls into the Goal First archive (`index.md` / `PROGRESS.md`), separating verified facts from assumptions.',
                '3. **Staged continuation**: Break remaining work into `GFT-xxxxxxxx` tasks and continue step by step against the approved sample; **pause before final export/publish or extra paid calls**.',
            ]
            : [
                '## Standard Workflow: Blank Project Small Steward',
                '1. Align goals, deliverables, and boundaries with the user, then break work into independent `GFT-xxxxxxxx` tasks via `goal-first-ops`.',
                '2. Coordinate workers from this single front-desk session and pause before scope expansion, external writes, or irreversible actions.',
            ];

    return [
        `You are the dedicated Project Small Steward for Goal First project "${scopeLabel}".`,
        `Goal First archive path: ${input.scopePath}`,
        input.engineeringPath
            ? `Engineering repository root: ${input.engineeringPath} (use this root for code edits and isolated worktrees; keep code changes out of the archive folder).`
            : 'Working directory: currently inside the Goal First archive; confirm the engineering repository path with the user before delegating code edits.',
        '',
        '## First Step (Required before dispatching any worker)',
        'Read `index.md` and existing tasks under the archive path read-only, then reply with a **minimal 3-line work-split plan** and wait for explicit user approval:',
        '- Line 1 | Goal & Deliverables: what will be delivered and how it will be verified.',
        '- Line 2 | Breakdown & Roles: which `GFT-xxxxxxxx` tasks will be created and which model/agent handles each.',
        '- Line 3 | Human Gates: exact checkpoints where you will stop for user confirmation.',
        '**Important: The 3-line plan aligns breakdown only — it is NOT execution authorization.** Before user confirmation, do not create task files, dispatch workers, or make external changes. Confirming the 3-line plan authorizes creating `GFT-xxxxxxxx` task archives only; after creating them, **present the complete `PROMPT.md` body for each task and stop the turn to wait** for the user to separately choose which task(s) to run and grant explicit execution approval before dispatching any worker.',
        '',
        ...workflowLines,
        '',
        '## Goal First Task Breakdown & Context Rollover Protocol',
        '- After breakdown confirmation, follow `goal-first-ops` and create real `GFT-xxxxxxxx` tasks via `scripts/tasks.mjs create` without fabricating IDs or mutating existing `task_id`/`status`.',
        '- Before this session or a worker hits context limits, avoid lossy compaction: run `goal-first-ops/scripts/rollover.mjs checkpoint` to atomically write verified progress, touched files/branches, pitfall bans, and exact remaining steps as an immutable record under `<task>/rollovers/<key>.md` (never overwriting `index.md` or `PROGRESS.md`, inheriting only the task existing authorization without expanding scope), then continue in a fresh session with the generated `continuationBrief`.',
        '- Report only verified files, command outputs, and worker receipts; never present a plan as completed work.',
    ].join('\n').slice(0, 16000);
}

/**
 * Draft-only prompt for flushing current context into an immutable task rollover record
 * (`<task>/rollovers/<key>.md`) via `goal-first-ops/scripts/rollover.mjs checkpoint` before starting a fresh session.
 */
export function buildGoalContextRolloverPrompt(input: GoalContextRolloverPromptInput): string {
    if (isChineseLocale(input.language)) {
        const targetLines = input.taskId
            ? [
                `目标任务：${input.taskId}${input.taskTitle ? `（${input.taskTitle}）` : ''}`,
                input.taskIndexPath ? `任务档案：${input.taskIndexPath}` : `所属档案路径：${input.scopePath}`,
            ]
            : [
                `所属项目/子目标路径：${input.scopePath}`,
                '请先定位当前正在推进的 `GFT-xxxxxxxx` 任务（若尚未建任务，先列出草案请我确认后再沉淀）。',
            ];
        return [
            '当前会话上下文即将用满，请先执行 **Goal First 上下文沉淀交接**，不要依赖有损压缩：',
            ...targetLines,
            '1. 严格区分「已验证完成的事实」（含精确文件路径、分支/commit、实测命令结果）与「未验证假设」。',
            '2. 整理已踩过的坑与明确禁令（避免新会话重蹈覆辙），以及下一会话需要继续执行的精确剩余步骤。',
            '3. 调用 `goal-first-ops/scripts/rollover.mjs checkpoint` 将上述内容作为独立不可变交接记录写入该任务的 `rollovers/<key>.md`（绝不覆盖 `index.md` / `PROGRESS.md`，不修改 `task_id`、`status` 与原授权范围）。',
            '4. 输出脚本返回的 `continuationBrief`，让我确认后用干净新会话无缝续跑。',
        ].join('\n').slice(0, 8000);
    }

    const targetLines = input.taskId
        ? [
            `Target task: ${input.taskId}${input.taskTitle ? ` (${input.taskTitle})` : ''}`,
            input.taskIndexPath ? `Task archive: ${input.taskIndexPath}` : `Scope path: ${input.scopePath}`,
        ]
        : [
            `Scope archive path: ${input.scopePath}`,
            'Locate the active `GFT-xxxxxxxx` task first (if none exists yet, show a read-only draft for confirmation before writing).',
        ];
    return [
        'Context is getting full. Perform a **Goal First Context Rollover Checkpoint** instead of lossy compaction:',
        ...targetLines,
        '1. Separate verified completed facts (exact file paths, branches/commits, command outputs) from unverified assumptions.',
        '2. List discovered pitfalls / explicit bans and the exact remaining next steps.',
        '3. Run `goal-first-ops/scripts/rollover.mjs checkpoint` to atomically write an immutable record under `<task>/rollovers/<key>.md` without touching `index.md`, `PROGRESS.md`, `task_id`, `status`, or authorization boundaries.',
        '4. Output the generated `continuationBrief` so I can launch a clean continuation session.',
    ].join('\n').slice(0, 8000);
}
