# Coding Agent 支持与实时模型目录开发规范

> 适用范围：所有涉及 Coding Agent 选择、执行路由、权限映射、会话绑定、模型或推理强度（effort）配置的共享契约（`happy-wire`）、CLI/Daemon 运行时（`happy-cli`）与全端界面（`happy-app`）。
> 本规范是对 [模型目录读取审计与约束](../validation/model-catalog-read-audit.md) 的正式升格与跨引擎扩展；后续新增或修改相关能力时，必须先阅读并遵守本规范。

---

## 一、受支持的 Coding Agent 事实源与主力红线

1. **单一产品事实源**：当前产品支持的 Coding Agent 列表以 [`packages/happy-wire/src/codingAgents.ts`](../../packages/happy-wire/src/codingAgents.ts) 中的 `supportedCodingAgentIds`（`codex`、`claude`、`opencode`、`antigravity`）为准。禁止在业务模块里凭记忆随意写局部白名单。
2. **主力引擎 P0 红线**：**`codex` 与 `antigravity`（AGY）是 Paws 当前日常主力引擎**（与既有基线 `claude` 共同构成核心支持面）。任何面向用户的执行引擎选择或自动化能力，默认必须以 `supportedCodingAgentIds` 为起点评估，且**不得再出现只硬编码 `['codex', 'claude']` 而遗漏 `antigravity` 的新实现**。
3. **底层能力缺口须显式声明，严禁静默降级或假装支持**：
   - 若某引擎因原生协议或运行时尚未补齐关键能力（例如 Antigravity 无独立 `acceptEdits` 权限档位；OpenCode 尚无 daemon 级实时模型目录 RPC 与定时任务 attestation），必须满足三件事：
     1. 通过 `MachineMetadataSchema` 能力位（如 `scheduledTasksAntigravity: 1`、`antigravityModelCatalog: 1`、`codexModelCatalog: 1`）做旧 daemon 兼容门禁；
     2. 权限映射坚持 **fail-closed（保守降级）**——缺细粒度档位时落回更严格的询问或只读策略，严禁静默提权到 `bypassPermissions` / `yolo`；
     3. 在本文第三节的能力矩阵与 PR 说明中显式登记边界，而不是静默隐藏。

---

## 二、实时模型目录（Live Model Catalog）强制规则

所有绑定机器、目录或账号的选模型与推理强度界面，必须同时遵守以下 9 条规则：

1. **实时目录优先，禁止静态表当主数据源**：优先读取目标引擎的原生实时目录 RPC（`useCodexModelCatalog`、`useAntigravityModelCatalog`、`useClaudeModelCatalog`、`useMagpieModelCatalog`），并提供显式单次刷新动作。禁止在连接可用时把 `getHardcodedModelModes(...)` 当主列表展示。
2. **严格作用域隔离**：目录请求与缓存的 scope 至少包含 `machineId`、`directory`（Codex 还须包含账号绑定 `codexAccountProfileId`）。异步回调必须校验当前 scope，丢弃过期响应，绝不跨机器、跨目录或跨账号串用模型列表。
3. **禁止拼接静态回退与实时目录**：实时目录有效时只展示服务端返回的真实模型；静态列表或历史会话元数据只能作为机器离线、旧 daemon 或该引擎尚无 live catalog RPC（如当前 OpenCode）时的兼容回退，严禁与实时结果合并拼接。
4. **同源解析 Effort（推理强度）**：模型对应的 effort 选项必须从同一份目录解析（`supportedEffortLevels` / `thoughtLevels`），禁止从另一个模型、另一个连接或硬编码清单猜测。接入 Antigravity 时必须一并透传 `currentModelCode`、`thoughtLevels` 与 `currentThoughtLevelCode`。
5. **仅以当次已校验的实时响应判定模型下线**：
   - Codex 仅在 `fresh === true`、Antigravity 仅在 `verified === true` 且实时列表非空时，才把已保存但不在新目录中的模型和 effort 回退为机器默认；
   - 缓存快照、网络错误、加载中状态或旧连接结果严禁触发清理，避免误删用户配置。
6. **版本化本地缓存容错**：写入本地存储（如 MMKV）的目录缓存必须使用带版本号的 Zod schema 校验；解析失败或损坏时删除坏值并继续走实时拉取，不得阻断页面。
7. **单次事件驱动刷新，严禁轮询**：仅在切换机器/目录/账号/Agent、更新 CLI 或用户主动点击刷新时发起单次读取，禁止 `setInterval` 或定时轮询。
8. **旧 Daemon 向前兼容门禁**：新增引擎执行能力或目录 RPC 时，必须在 CLI `initialMachineMetadata` 与 `ApiMachineClient` 重连元数据补发链路中同时宣告能力位，并在前端 `MachineMetadataSchema` 校验该能力位；遇到未升级 daemon 时明确提示升级或优雅回退。
9. **向统一读取入口收敛**：后续新页面或改造存量页面时，应优先抽离/复用按 `agent` 自动分发的统一模型目录读取层（路由 Codex / Antigravity / Claude / OpenCode），避免每个页面重复手写 3 套独立 hook 判断。

---

## 三、全仓 Agent 支持与实时模型目录能力矩阵（活文档）

> 每次新增支持引擎、补齐实时模型目录或改变边界时，必须在同一 PR 中同步更新下表，诚实区分「已支持」与「待收口」。

| 功能入口 | 关键源码 | 支持的 Agent | 实时模型目录状态 | 已知边界 / 待收口项 |
| --- | --- | --- | --- | --- |
| **原会话恢复与发消息唤醒** | `packages/happy-cli/src/agent/acp/runAcp.ts`、`packages/happy-app/sources/sync/sessionSendRecovery.ts` | `codex`、`claude`、`antigravity` | 原会话恢复支持三者。发送前自动唤醒按各自条件启用。 | Antigravity 使用 ACP `session/load`。原机器须支持 `antigravityResume: 1`，工作目录和 `antigravitySessionId` 须与已保存记录一致。旧记录缺少 ID 时仍可新建会话接续。原生加载失败时保留待发内容，禁止自动改投新会话。OpenCode 尚未验证同类恢复链路。 |
| **定时任务与 Webhook（含右侧栏自动化 / Steward Bot 预设）** | `packages/happy-wire/src/scheduledTasks.ts`、`packages/happy-app/sources/components/scheduledTasks/TaskEditor.tsx`、`packages/happy-cli/src/agent/acp/runAcp.ts` | `codex`、`claude`、`antigravity` | Codex ✅ / Claude ✅ / Antigravity ✅ | 1. Antigravity 默认「每次运行开启新聊天」，完成后退出进程并保留会话。定时任务可绑定在线会话，或在原机器有 `scheduledTasksAntigravity: 1` 和 `antigravityResume: 1` 时绑定已保存原生 ID 的已退出会话。<br>2. Antigravity 权限保守映射：`read-only`/`plan` → ACP 只读拦截，`default`/`acceptEdits` → 逐项询问，`yolo` → `bypassPermissions`。<br>3. 编辑器新建时间计划默认选中全权自动，Webhook 默认只读；保留已有任务的权限。MCP 支持显式指定 `permissionMode: 'yolo'` 及跨会话管理本机同账号下非 `local-handler` 的定时任务（省略权限时新建仍默认 `read-only`），创建 Antigravity 任务时继续拒绝不支持的 `acceptEdits`。会话按执行端报告的定时回合权限显示，普通追问仍使用交互权限。<br>4. OpenCode 尚未接入定时任务 attestation 与实时目录 RPC。 |
| **Coding Agents 设置页（默认模型）** | `packages/happy-app/sources/components/codingAgents/CodingAgentsSettings.tsx`、`packages/happy-app/sources/components/codingAgents/AgentDefaultsFields.tsx` | `codex`、`claude`、`opencode`、`antigravity` | Codex ✅ / Antigravity ✅ / Claude ✅；OpenCode 无 RPC | Antigravity（含 `thoughtLevels`）与 Claude 均按选中机器实时拉取，点击「检查」或升级 CLI 后同步刷新；仅在 fresh/verified 非空响应下回退已下线默认覆盖；OpenCode 暂缺 daemon 实时目录 RPC。 |
| **新建会话 / 会话内切 Agent / 侧聊** | `packages/happy-app/sources/components/SessionConfigPanel.tsx`、`packages/happy-app/sources/hooks/useSessionAgentComposer.shared.ts`、`packages/happy-app/sources/components/sideChat/useSideChatDraftModeSelector.ts` | `codex`、`claude`、`opencode`、`antigravity` | Codex ✅ / Antigravity ✅ / Claude ✅ / Magpie ✅；OpenCode 无 RPC | 新建会话、会话内切 Agent 与侧聊均已按机器、目录及 Codex 账号绑定接入 `useCodexModelCatalog` 与刷新入口（无历史会话也可拉取实时列表与 per-model effort / Fast 支持）；旧 daemon 缺 `codexModelCatalog` 能力位时回退同账号历史会话元数据；OpenCode 暂缺实时目录 RPC。 |
| **委派角色管理（Agent Roles）** | `packages/happy-wire/src/delegation.ts`、`packages/happy-app/sources/components/delegation/DelegationRoleManager.tsx` | `codex`、`antigravity` | Codex ✅ / Antigravity ✅ / Magpie ✅ | Codex（按账号绑定隔离）与 Antigravity（含 `thoughtLevels`）均优先读取实时目录，不与历史会话拼接，并复用既有刷新入口；旧 daemon 缺能力位时回退同机器/同账号历史会话元数据；角色执行器当前限定为 `codex` 与 `antigravity`。 |
| **Steward Bot 创建与编辑（含硬隔离白名单与记忆/委派开关）** | `packages/happy-wire/src/stewardBot.ts`、`packages/happy-app/sources/components/bots/useStewardBotModelOptions.ts`、`BotTemplateGalleryModal.tsx`、`StewardBotWorkbench.tsx` | `antigravity`、`codex`、`claude` | Codex ✅ / Antigravity ✅ / Claude ✅ | 1. 三引擎均通过 `useStewardBotModelOptions` 按 `(machineId, directory, codexAccountProfileId)` 读取实时目录与同源 effort，无静态硬编码模型表；未拉取到或已下线历史值保留显示而不静默覆盖。<br>2. 独立硬隔离对话支持三引擎（Antigravity `--gemini-dir`、Codex 隔离 `CODEX_HOME` + `skip_host_skill_discovery`、Claude `settingSources: []` + local plugin）；通过 `delegate_task(botId)` 从主会话委派当前仅支持 `antigravity` 与 `codex`，对 `claude` Bot 显式 fail-closed 提示。<br>3. OpenCode 暂未接入 Steward Bot 引擎选择与实时目录 RPC。 |
| **Steward 路由与裁判** | `packages/happy-wire/src/steward.ts`、`packages/happy-app/sources/components/steward/StewardRouteDialog.tsx`、`useStewardModelOptions.ts` | 裁判（`StewardEngineSchema`）：`codex`、`antigravity`、`claude`；路由连接（`StewardRouteDialog` / `StewardConnectionSchema`）：`codex`、`antigravity`、`magpie` | Antigravity ✅ / Claude ✅ / Magpie ✅ / 无绑定 Codex ✅；**绑定账号 Codex 待补接 `useCodexModelCatalog`** | 绑定 Codex 账号时目前仍回退读取历史会话元数据；路由连接暂不包含 `claude` / `opencode`。 |
| **Goal First 工作台新建会话（PC Web + 移动端）** | `packages/happy-app/sources/components/goalBoard/GoalDraftComposer.tsx`、`packages/happy-app/sources/components/goalBoard/goalDraftRuntime.ts`、`packages/happy-app/sources/components/SessionConfigPanel.tsx` | `codex`、`claude`、`opencode`、`antigravity` | Codex ✅ / Antigravity ✅ / Claude ✅ / Magpie ✅；OpenCode 无 RPC | 点击项目/任务「新建会话」0ms 原地进入草稿态，通过 `SessionConfigPanel` 的 `lockedWorkspace` 严格按当前项目/任务目录与机器作用域拉取实时目录与 effort，不改写 `/new` 全局目录；首条消息发送后按所选引擎拉起并经跨端 `goalAssociationChange` 绑定目标（旧 daemon 降级目录识别）；OpenCode 暂缺实时目录 RPC。 |
| **Goal Board 卡片直接拉起** | `packages/happy-app/sources/sync/goalBoard.ts` | 仅 `codex`、`claude` | — | `GoalAuthorAgentSchema` 已支持 `antigravity`，`goalBoard.ts` 局部守卫仍未放开 AGY，待收口。 |
| **Discussion 讨论模式** | `packages/happy-app/sources/sync/discussionMode.ts`、`packages/happy-app/sources/components/ComposeHome.tsx` | 仅 `codex`、`claude` | — | 暂未接入 Antigravity / OpenCode。 |

---

## 四、提交与 PR 验收检查清单

修改或新增涉及 Agent 选择、执行或模型目录的功能时，提交前须核对：

- [ ] **引擎覆盖**：已覆盖 `codex` 与 `antigravity`（以及适用基线 `claude`）；如排除某个 `supportedCodingAgentIds` 成员，已在本文矩阵和 PR 说明中写出明确技术原因。
- [ ] **实时目录**：已按作用域接入对应引擎的原生目录 RPC 与刷新入口，未用静态表替代实时目录，且 effort 从同源目录解析。
- [ ] **失效清理与回退**：仅在 fresh/verified 实时响应中清理已下线模型；机器离线、旧 daemon 或刷新失败时保持安全回退。
- [ ] **权限与能力门禁**：旧 daemon 缺能力位时拦截并提示升级；无对应原生权限档位时保守降级，绝不静默提权。
- [ ] **自动化测试**：至少覆盖一个实时目录返回新模型与 effort 的用例、一个作用域/能力位门禁或降级用例，以及一个权限映射/失效清理回归用例。
- [ ] **矩阵同步**：如本次改动改变了任意功能的 Agent 支持面或实时目录状态，已同步更新本文第三节矩阵。
