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

/**
 * Deterministic bootstrap instruction for a Project Small Steward session.
 * Never claims pre-approved destructive actions; always gates on a 3-line human plan first.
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
