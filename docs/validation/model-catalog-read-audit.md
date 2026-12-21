# 模型目录读取审计与约束

更新时间 2026-12-22

## 结论

设置页的 Codex 默认模型下拉曾直接调用 `getHardcodedModelModes('codex')`。它绕过了运行中的 Codex 原生 `model/list`，因此不会看到 CLI 已经提供的新模型。2026-12-21 在本机 `codex-cli 0.177.3` 的原生目录中已观察到 `gpt-6.3-astra`，旧设置页的静态列表没有这个条目。

## 已修复路径

`CodingAgentsSettings` 现在按当前机器和 Codex 账号读取 `useCodexModelCatalog`，再把同一份目录传给 `AgentDefaultsFields`。目录请求带上机器 home directory 和绑定的账号 profile，避免跨机器或跨账号复用结果。模型对应的 reasoning effort 也使用这份目录中的 `supportedEffortLevels`。

用户在设置页检查或更新 Codex CLI 后，会触发一次目录刷新。没有目录能力、机器离线、账号读取失败或旧 daemon 时，页面保留静态兼容回退。回退列表已包含当前已知的 `gpt-6.3-astra`。静态回退不会与实时目录合并，避免把一个连接不支持的模型伪装成可选项。

每次成功读取的目录现在按账号、机器、目录和账号约束写入本地 MMKV 快照，最多保留 32 个作用域。下一次打开设置页或定时任务编辑器时，会先显示同一作用域的缓存，再发起一次原生刷新。刷新失败时继续使用经过作用域校验的快照，切换机器、目录或账号不会复用其他作用域的模型。

当保存的模型不再出现在一次成功的原生 `model/list` 响应中，设置页只显示代码默认值，不把旧模型继续放进下拉选项。定时任务编辑器将模型和 effort 一起回退到机器默认值，保存时省略已经失效的旧配置。缓存快照或刷新失败不会触发这个清理，避免把网络错误误判成模型下线。

MMKV 快照使用版本化 Zod 结构校验。JSON 损坏、版本未知或条目结构不合法时会删除坏值并返回空缓存，动态目录读取仍可继续。持久化属于加速和离线回退层，不会阻断原生目录请求。

## 模型读取清点

| 位置 | 读取方式 | 结论 |
| --- | --- | --- |
| `components/codingAgents/CodingAgentsSettings.tsx` | 机器/账号作用域的 `useCodexModelCatalog` | 已修复。设置页使用原生目录和持久缓存 |
| `components/codingAgents/AgentDefaultsFields.tsx` | 接收实时 options，缺少目录时调用 hardcoded fallback | 已修复。组件不再强制只读静态列表 |
| `components/scheduledTasks/TaskEditor.tsx` | `useCodexModelCatalog` | 已有动态读取，并复用同作用域缓存 |
| `components/SessionConfigPanel.tsx`、session composer | 会话 metadata 和连接目录 | 已有动态读取。缺目录时才回退到默认选项 |
| `components/steward/useStewardModelOptions.ts` | Steward 的原生 `codex_catalog` | 已有动态读取。Codex 使用独立 judge home |
| `utils/newSessionModeSelection.ts` | 调用方提供 `modelOptions`，缺少时才调用 fallback | 保留为无连接上下文时的纯解析回退 |
| `app/(app)/settings/agents.tsx` | 全局默认值，没有选定机器或账号上下文 | 保留静态回退。这里的设置跨机器生效，不能擅自展示某一台机器的私有目录 |
| `app/(app)/dev/session-composer.tsx` | 开发演示页面的 hardcoded options | 仅演示用途，不是生产模型选择入口 |
| `happy-wire/src/appChat.ts`、`daemon/appDelegation/restrictedCodex.ts` | 受限 App Chat 的固定安全 allowlist 和旧 runtime 默认值 | 协议安全边界，不作为普通设置页的模型目录。修改它需要单独验证 runtime 兼容性 |

## 以后必须遵守的规则

1. 任何绑定机器、目录或账号的可选模型界面，必须优先使用该连接的原生目录。禁止在连接存在时把 hardcoded 列表直接作为主数据源。
2. 目录读取的 scope 至少包含 machine id、目录和账号 profile。异步结果必须丢弃过期 scope 的响应。
3. 实时目录只使用服务端返回的模型。静态列表只能作为离线、旧 daemon 或没有连接上下文时的兼容回退，不能和实时结果拼接。
4. 模型对应的 effort 也要从同一份目录解析。不能从另一个连接、另一个模型或旧会话猜测支持范围。
5. 只有当前作用域一次成功的原生响应可以确认已选模型失效。缓存、错误响应和旧连接结果不能触发清理。
6. 版本化 MMKV 解析失败必须清除坏值并继续走动态读取，不能让本地坏缓存阻断设置页或定时任务编辑器。
7. CLI 更新、账号切换、机器切换和用户明确刷新属于单次事件触发。目录读取不使用轮询。
8. 新增模型相关 UI 时，回归测试至少覆盖一个目录中新增的模型、机器/账号 scope 以及目录不可用时的回退行为。
9. 动态目录成功后必须写入作用域缓存。缓存只能加速展示和离线回退，不能取代再次向当前连接刷新。

## 验证记录

- 原生验证在 2026-12-21 执行，`/Users/jacky/.local/bin/codex --version` 返回 `codex-cli 0.177.3`。
- 同一 CLI 的 app-server `model/list` 返回 `gpt-6.3-astra`，显示名为 `GPT-6.3-Astra`，并提供原生 reasoning effort 列表。
- `packages/happy-app/sources/components/codingAgents/CodingAgentsSettings.test.tsx` 覆盖了选中机器目录返回 `gpt-6.3-astra` 并出现在设置下拉的场景。
- `packages/happy-app/sources/components/modelModeOptions.test.ts` 覆盖了兼容回退列表。
- 当前分支已通过相关 Vitest 10 个文件、156 个测试，`pnpm --filter happy-app typecheck` 和 `git diff --check`。

本记录描述代码和测试状态，不代表已经合并、发布或在用户当前 Paws 客户端加载。发布后仍需在 Mac Mini 的真实设置入口复验一次模型下拉。
