# Paws 多 Agent 编排升级方案：硬熔断、轻量 DAG、进度卡与 5 套协作模板

> **目标仓库**：`wangjs-jacky/happy`（Paws）  
> **核查基线**：`main` @ `6b0223aef`（已包含 PR #1067 `async-session-mailbox`、PR #1072 `fix/agy-mcp-tool-budget`、PR #1074 统一用量总览、PR #1075 `update_steps` 清单卡、PR #1082 跨模型回信去重唤醒、PR #1085 单路委派上下文地图与独立 Git worktree 隔离）  
> **平台边界**：仅覆盖 PC Web、iOS、Android（Tauri 保持历史保留，不纳入设计、兼容性与验收范围）  
> **状态**：已确认默认值，Phase 1 实施中

---

## 已确认设计默认值

1. **单任务默认 `maxRevisions` 上限**：默认 **`2`**（首轮 `v1` + 最多 `2` 次自动修订 = 共 `3` 轮），可按任务在 `[0, 5]` 范围内配置；含人类手动放行的**绝对硬顶为 `8`**。
2. **代码膨胀预警阈值**：单文件净增 **`> 500` 行**，或测试文件净增 **`> 3x` 业务净增且超 `800` 行**，或连续两轮净增行数暴增 `> 2x` 且超 `400` 行时，标黄进入 Decision Gate（不直接杀任务，但阻止继续自动回环）。
3. **Template ①（Builder + Verifier）默认审稿策略**：默认采用**异构只读审稿**（如 Codex 编码 + Antigravity 只读审稿），同时降低同模型盲区与单一引擎额度翻倍消耗。
4. **落地节奏**：按 **Phase 1（最小硬熔断 + P0/P1 闸门 + Diff 膨胀采集 + Decision Gate + AGY 预算红线测试）→ Phase 2（轻量 DAG + Run 级预算 + 进度卡）→ Phase 3（5 套模板 + 用量联动）** 分期推进。

---

## 一、背景复盘与代码级根因诊断

并行开发+评审事故中，两个 Antigravity 会话在 6 小时内打地鼠 25~33 轮、终端裸跑 `codex exec` 56 次、耗尽 Codex Pro 一周 99% 额度，并将核心代码从 ~578 行膨胀至 2,112 行、测试膨胀至 3,808 行。

实地核查当前 `main`（`6b0223aef`）后，PR #1067 / #1072 / #1082 / #1085 已补齐异步邮箱、AGY MCP schema 压缩、跨模型去重唤醒与单路 worktree 隔离，但**仍有 4 个结构性缺口会导致同类失控再次发生**：

| # | 代码级现状（已核实路径） | 缺口 |
|---|---|---|
| **1** | `packages/happy-cli/src/daemon/delegation/service.ts:897`：`task.versions.length >= 100` | 单任务修订上限高达 **100 轮**，无默认 `maxRevisions` 硬熔断、无 P0/P1/P2 严重度收敛规则、无 `awaiting-decision` 人类决策闸门。 |
| **2** | `packages/happy-wire/src/sessionMail.ts:6`：`SESSION_MAIL_MAX_AUTO_HOPS = 3` | `hopCount` 只阻断 **mail ↔ mail** 互发循环，挡不住「父收 `task_done` → 再调 `delegate_task(taskId)` 或新建 `taskId` → 子完成发回执」的父驱动循环。 |
| **3** | `packages/happy-cli/src/daemon/delegation/store.ts` 与 `delegationPermissions.ts` | 任务仍为扁平单任务（无 `runId`、`dependsOn[]` 与 DAG 解锁）；跨引擎审稿仍要求父会话为 `yolo/bypassPermissions`，缺少只读降权白名单。 |
| **4** | `packages/happy-cli/src/codex/happyMcpSchemaProfile.ts` | Antigravity `1.5.21` 单 MCP Server eager schema 预算仅约 **15–16 KB**。当前工具目录已压在预算内，任何新增工具必须零膨胀并设严格字节红线测试。 |

核心产品痛点：**人类看不懂几百行底层 Diff，无法判断何时该停**。Decision Gate 必须向人类呈现**面向结果的收敛简报**（一句话结论 + 硬验证红绿灯 + 人话翻译的 P0/P1 分歧焦点 + 代码膨胀状态 + 明确的一键收口按钮）。

---

## 二、总体架构与核心原语分层

参考 `stablyai/orca` 的分层思想（Worktree 隔离 + Author/Reviewer 分离 + 模板化实例化），针对 Paws 裁剪出 4 个正交底层原语：
1. **`Run`**：编排容器与总预算（`maxTotalDispatches / maxCycles / maxParallelWorkers / maxWallClockMs`）。
2. **`Task Node`**：轻量 DAG 节点（`dependsOn[]`、`pending → ready → dispatched → running → awaiting-decision → completed/failed/cancelled`）。
3. **`Circuit Breaker & Decision Gate`**：后端强制熔断（单任务 + Run 级）、`ReviewVerdict` P0/P1 阻断与 P2 自动放行、Diff 膨胀检测与面向人类的收敛闸门。
4. **`Workspace Lease`**：直接复用并扩展 PR #1085 已落地的 `daemon/delegation/worktree.ts`，在 Phase 2 补齐多 Lane 作用域校验（`writeScopeGlobs` 交集冲突检测）与批量回收。

### 四项架构硬约束

1. **普通对话零感知、零负担**：严守 `docs/design/composer-interaction-standard.md`，不改动输入框常驻区域。
2. **AGY MCP 预算零溢出**：Phase 1 **0 个新增 MCP 工具**（复用 `COMPACT_PAYLOAD_TOOLS` 中的 `delegate_task`）；Phase 2–3 最多新增 1 个聚合紧凑工具 `orchestrate_run`；强制 CI 单测守卫完整 AGY 目录 **`<= 14,800 B`**。
3. **纯事件驱动，禁止轮询**：DAG 与熔断推进完全由 `onTaskSettled` 与加密 Metadata 推送驱动。
4. **人类拥有唯一放行权**：超限熔断后任何 Agent 无法自我加轮次，必须通过 App 侧认证 Machine RPC（`resolve-gate`）由人类显式放行。

---

## 三、核心设计一：后端强制熔断与面向人类的收敛机制

### 3.1 三层硬熔断防线

- **L1 单任务熔断（Phase 1 落地）**：
  - `TaskBudget = { maxRevisions: 2 (0..5), approvedExtraRevisions: 0, severityGate: 'p0-p1-block' | 'p0-only' | 'advisory-only' }`
  - 允许的最大版本数 `effectiveMaxVersions = Math.min(8, 1 + maxRevisions + approvedExtraRevisions)`。
  - 当任务当前版本数达到上限且 Agent 试图发起新修订时，后端**直接拒绝**并返回结构化错误码 `REVISION_LIMIT_REACHED`（含 `decisionGateId`、`nextAction: 'yield_to_user'`），并将当前任务转入/保持 `awaiting-decision` 闸门等待人类决策。
  - 当单任务在终态结算时检测到 **ReviewVerdict 存在未关闭 P0/P1 且已达默认修订上限**，或触发 **代码膨胀预警**，后端直接生成 `DecisionGate` 挂在任务上并推送到前端。
- **L2 Run 级总预算（Phase 2 落地）**：
  - `maxTotalDispatches`（默认 `6`）、`maxCycles`（默认 `2`）、`maxParallelWorkers`（默认 `3`）、`maxWallClockMs`（默认 `45 min`），堵死新建 `taskId` 绕过单任务限制。
- **L3 防绕行与膨胀护栏（Phase 1 落地）**：
  - `PARENT_DELEGATION_PROMPT` 明确禁止在收到 `REVISION_LIMIT_REACHED` / `AWAITING_DECISION` / `RUN_BUDGET_EXHAUSTED` 时退回终端裸跑 `codex exec` 或另起 `start_session` 绕过熔断。
  - 任务结算时对受管 worktree 或工作目录执行轻量 `git diff --numstat`（只读、短超时、非 Git 目录安全跳过）：
    - 单文件净增 `> 500` 行 → 触发 `bloatWarning`
    - 测试文件净增 `> 3x` 业务净增且 `> 800` 行 → 触发 `bloatWarning`
    - 相邻两轮净增行数暴涨 `> 2x` 且 `> 400` 行 → 触发 `bloatWarning`

### 3.2 结构化审稿回执（`ReviewVerdict`）与 P0/P1/P2 收敛规则

- 支持子会话在 `report_task_done` 或结果正文末尾的 ` ```paws-verdict ` JSON 代码块中输出结构化结论：
  - `decision`: `'approve' | 'approve-with-notes' | 'request-changes' | 'blocked'`
  - `checks`: `{ build?, typecheck?, tests?, testSummary? }`
  - `findings[]`: `{ id, severity: 'P0' | 'P1' | 'P2', title, impact, evidence?, suggestedFix?, builderPosition? }`
- **确定性收敛判定（后端强制执行）**：
  - `checks` 无 `fail` 且 `P0 == 0 && P1 == 0` → 即使存在 P2 也判定 **`approve-with-notes`**（直接放行，P2 仅作后续建议，**禁止自动触发下一轮修复**）。
  - 存在 `P0 / P1` 或 `checks` 有 `fail`：
    - 仍有剩余修订额度且未触发膨胀/震荡预警 → 允许继续定向修复（父会话在下一轮仅关闭 P0/P1）。
    - 已达修订上限 / 连续两轮 `P0+P1` 未下降（震荡）/ 触发膨胀预警 → **硬熔断，生成 `DecisionGate`**，交由人类拍板。

### 3.3 人类决策闸门（Decision Gate）与权限隔离

- 仅允许 **App 端认证 Machine RPC**（`action: 'resolve-gate'`，不暴露给 MCP 工具，防止 Agent 伪造人类审批！）执行以下动作：
  - `accept`：接受当前结果并收口（记录已知 P1/P2 为备注，关闭闸门）。
  - `grant-revision`：放行 `+1` 轮（`approvedExtraRevisions += 1`，不超过绝对硬顶 `8`，关闭当前闸门，可选附带一句人类补充指引）。
  - `cancel`：终止当前任务并关闭闸门。

---

## 四、协议与兼容设计（零破坏老版 App / Daemon / OTA）

- **`DelegationSnapshotV2Schema` 与 `DelegatedTaskSummarySchema` 严格保持 `.strict()` 兼容**：
  - 面向旧协议（`protocolVersion < 4`）与 `delegationV2` / legacy V1 的快照投影保持完全不变；
  - 新能力通过 `DelegationRequestSchema` 的 `protocolVersion: 4` 与顶层旁路 `Metadata` 字段（Phase 1：`delegationGatesV1` 轻量任务预算与闸门摘要映射，或随 `read` RPC 完整返回 `budget / verdict / diffStats / decisionGate`；Phase 2：统一演进至 `orchestrationV1`）传递。
  - **关键兼容点**：Phase 1 在 Session `Metadata` 中新增顶层可选字段 `delegationGovernanceV1`（`MetadataSchema` 为 `.passthrough()`，老客户端直接忽略不报错），承载每个任务的 `{ taskId, version, maxVersions, maxRevisions, approvedExtraRevisions, awaitingDecision, gateHeadline?, verdictCounts?, bloatWarning? }`；而 `delegationV2.tasks` 保持原样不加任何多余字段，老 App 零崩溃！

---

## 五、5 套按需触发模板与成本分级（Phase 3 落地）

1. **`builder-verifier`（P0 主力）**：`Plan → Build ↺ Verify(read-only 异构)`，`maxCycles=2 / maxTotalDispatches=6 / p0-p1-block`。
2. **`worktree-lanes`**：契约拆解 → 多独立 sibling worktree 并行（每 Lane `maxRevisions=1`，最多 3 并行）→ 文件交集冲突检测与集成。
3. **`review-team`**：发 PR 前 3 视角只读并行审稿（正确性 / 安全权限 / 架构与防膨胀），**强制 `maxRevisions=0` 单轮汇总不打地鼠**。
4. **`best-of-n`**：仅显式触发，`N=2..3` 隔离 worktree 竞速（每路 `maxRevisions=0`）→ 客观测试 + Judge 对比 → 人类一键采纳并清理落选 worktree。
5. **`model-council`**：仅显式触发，多模型只读盲评 + 综合共识/分歧矩阵，零写盘、零 worktree。

---

## 六、分期实施清单

- **Phase 1（本分支 `orchestration-phase1`）**：
  1. `packages/happy-wire`：扩展 `delegation.ts`（`TaskBudget`、`ReviewVerdict`、`DiffStats`、`DecisionGate`、结构化错误码 `errorCode`、人类专属 `resolve-gate` action、`DelegationGovernanceSnapshotV1`）。
  2. `packages/happy-cli`：
     - 新增 `daemon/delegation/verdict.ts`（`ReviewVerdict` 解析 + P0/P1/P2 确定性收敛 + 震荡检测）与 `daemon/delegation/diffStats.ts`（轻量 `git diff --numstat` 采集与代码膨胀预警）。
     - 改造 `daemon/delegation/store.ts` & `service.ts`：默认 `maxRevisions = 2`、绝对硬顶 `8`、超限拒绝返回 `REVISION_LIMIT_REACHED` 并自动挂起 `DecisionGate`、实现人类专属 `resolve-gate`（`accept` / `grant-revision` / `cancel`）且**严禁经由 MCP 暴露 `resolve-gate`**。
     - 更新 `delegation/delegationPrompt.ts` 与 `delegation/mcpTools.ts`、`codex/happyMcpSchemaProfile.ts`：增补防绕行指令，加入 AGY 完整工具目录 **`<= 14,800 B`** 硬红线测试。
     - 更新 `api/apiSession.ts`、`api/types.ts`、`daemon/delegationRuntime.ts`：支持旁路发布 `delegationGovernanceV1` 并在 `delegation` RPC 中向下兼容 V1/V2/V3/V4。
  3. `packages/happy-app`：
     - 更新 `sync/storageTypes.ts` & `sync/apiDelegation.ts`（新增 `resolveDelegatedTaskGate`）。
     - 增强 `components/delegation/DelegatedTaskGroup.tsx` 与 `DelegationPanel.tsx`：显示修订轮次 `v2/3`、P0/P1/P2 徽章、Diff 膨胀提示，以及内联 Decision Gate 卡片（人话简报 + 接受收口 / 放行 +1 轮 / 终止），严格使用 `theme.colors.*` 语义 Token、零输入框增量，补全全语言 i18n 与暗色非默认主题（`ginghamDark`）验证单测。
- **Phase 2（后续 PR）**：轻量 Run + Task DAG 事件驱动调度器、Run 级总预算、跨引擎只读降权白名单、`orchestrate_run` 紧凑工具、`OrchestrationRunCard` & 右侧面板。
- **Phase 3（后续 PR）**：5 套模板编译器、Best-of-N 清理、Model Council 盲评、PR #1074 用量预警联动。
