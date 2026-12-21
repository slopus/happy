# CLAUDE.md — Paws 协作约定

> Paws 最初源自 [slopus/happy](https://github.com/slopus/happy)，现已作为独立产品与代码线维护。
> GitHub 仍保留 fork/upstream 关系是平台与下游 fork 约束，不代表本仓库需要持续跟随上游。
> 本文件规定**分支模型**与 **worktree 开发流程**，所有在本仓库工作的 Claude 会话都必须遵守。

## 零、最高优先级规则：根仓库永远保持干净

- **根仓库工作区 `~/jacky-github/happy` 只保留给 `main`。**
- **根仓库必须始终与 `origin/main` 完全一致。** 不允许在这个工作区留下任何已跟踪改动、未跟踪文件、临时实验或功能分支。
- **所有实际开发一律在 sibling worktree 中进行**，目录形如 `../happy--<topic>`。
- 如果发现根仓库变脏，**第一优先级不是继续开发，而是先把改动迁移到 sibling worktree，并把根仓库恢复为干净的 `main`。**

根仓库的日常自检命令：

```bash
cd ~/jacky-github/happy
git status --short
git rev-parse HEAD
git rev-parse origin/main
```

- `git status --short` 必须为空。
- `HEAD` 必须等于 `origin/main`。
- 如果任一条件不满足，先修复根仓库状态，再继续其他任务。

## Paws Web 发布契约

本仓库中“部署 Web”、“上线 Web”、“Web 预览”或“让我在线测试”均指向唯一的正式
Paws Web 主 origin：`https://47.115.228.20:8443`。

- 合入 `main` 后，由 `.github/workflows/web-production-deploy.yml` 自动构建并发布；它是
  正式 Web 的唯一常规发布入口。
- 发布必须复用 `scripts/deploy-web.sh` 的原子切换，并先上传并校验 OSS 上的哈希资源。
- `scripts/deploy-web.sh` 只接受该正式 origin，且仅允许干净、与 `origin/main` 一致的
  `main`；不得从功能分支发布。
- 用户于 2026-11-28 明确授权修复既有次要入口 `https://121.43.32.242:8443` 的项目画布。
  它复用同一份 OSS release，由同一 main workflow 在主入口验收后配置严格的同源画布代理并
  单独验收；这不替代主入口，也不开放其他 origin。次要入口失败须明确报告并回滚它自己的
  代理变更，已验收的主入口保持在线。每个启用画布的精确 origin 都必须通过真实 tldraw
  许可校验，不得靠放宽域名或关闭许可检查启用。
- 未经用户明确要求，禁止以 Vercel、Cloudflare Pages、`cloudflared`、Wrangler、临时
  tunnel 或任何其他 origin/端口代替该正式入口。
- “在线测试”不授权把未合并分支发布到 `8443`。需要测试未合并分支时，应明确询问是否
  需要临时外部预览。
- OTA 的自动判定由 `scripts/classify-ota-impact.cjs` 统一管理：仅 Web 平台实现和 Web
  资源变更跳过手机 OTA；共享运行代码保守保留发布。新 Web 专用实现优先用 `.web.*`
  平台文件隔离，不按 Desktop 文件名或主观发布标签跳过共享代码。完整规则与资源复用
  见 [Web / OTA 发布优化](docs/releases/web-ota-delivery.md)。

## 浏览器自动化工具约束

- 禁止安装、调用或通过 `npx` 临时运行 `agent-browser`。
- 浏览器任务统一从 `browser-control` 路由；需要复用登录态且主能力不可用时，使用
  `ego-ops` 治理并由 `ego-browser`（Ego Lite）执行。
- `ego-browser` 与 `agent-browser` 是不同工具；不得因名称相近而互相替代。

## 一、远端与仓库

| 远端 | 地址 | 用途 |
|------|------|------|
| `origin` | `github.com/wangjs-jacky/happy` | Paws 的唯一开发与发布主场，所有成果推这里 |
| `upstream` | `github.com/slopus/happy` | 历史来源，只读；仅用于署名、考古或明确指定的单次参考，不做例行同步 |

## 二、分支模型

```
   origin/main           ← 【Paws 主分支】独立长期集成基线
        ▲
        │  Pull Request（不直接 push 功能 commit）
   feat/* · fix/*              ← 功能/修复分支，从 main 切出
```

- **`main` 是 Paws 的主分支**，是独立集成基线，所有成果最终汇入这里。
- **禁止把功能 commit 直接 push 到 `main`**，一律通过 PR 合入（`--base main`），保留评审与记录。
- 功能分支从 `main` 切出，开发完提 PR 回 `main`。

> ⚠️ 根目录 `AGENTS.md` 里的 "Sync To Main" 工作流针对的是上游语境的 `origin/main`。
> 在 Paws 独立开发语境中，「主分支」始终指 **`main`**，以本文件为准。

## 三、日常开发流程

```bash
# 1. 先把根仓库恢复到干净的 main
git switch main
git fetch origin
git reset --hard origin/main
git clean -fd

# 2. 从根仓库创建 sibling worktree（不要在根仓库直接开发）
git worktree add ../happy--<topic> -b <branch-name> main

# 3. 进入 worktree 开发、提交（提交信息见第六节）
cd ../happy--<topic>
pnpm install
git add -p && git commit

# 4. 推送到 fork
git push -u origin <branch-name>

# 5. 提 PR 到 main
gh pr create --repo wangjs-jacky/happy --base main --head <branch-name>
```

### PC/UI PR 截图按用户确认执行

PR 包含用户可见的 PC Web、布局、图标、状态或交互变化时，**前后截图不是默认合并门禁**。开始截图或为截图搭建环境前，先简短询问用户是否需要，并说明建议覆盖的场景及预计成本。

1. 用户明确要求截图时，按确认的场景范围提供前后对比；不自动扩展为所有可见 Case 的完整截图矩阵。已有明确要求或确认时不重复询问。
2. 用户确认不需要时，跳过截图。用户尚未回复时，不启动截图采集，继续代码评审和必要检查；未明确要求的截图不得成为合并阻碍，也不得把未回复写成用户已确认。
3. PR 正文的 Visual evidence 区块简要记录截图状态（用户要求 / 用户确认不需要 / 已询问待回复 / 不涉及可见变更）、确认范围和实际完成情况。不需要维护者豁免、GitHub 确认评论、权限核验或绑定 head SHA；仅当可见变更范围实质扩大时才重新确认截图范围。
4. 用户要求截图时，使用不可变 commit SHA 的仓库 URL 或 GitHub 上传附件，保持前后视口与缩放可比，并打开实际 PR 核对图片渲染。只对用户要求的场景检查证据完整性；不默认增加独立截图验收 Agent。
5. 使用根目录 [`.github/pull_request_template.md`](.github/pull_request_template.md) 的 Visual evidence 区块。只有用户要求逐 Case 截图时才填写 Case 矩阵和数量；未采集的截图或未执行的视觉验证如实说明，不得写成已通过。
6. 此规则仅调整截图采集与验收，不跳过代码评审、必要的自动化测试、适用的 typecheck、实际触发的 CI、merge message 确认或分支保护。用户已要求的 E2E 或视频验收仍按约定执行，不因截图选择自动增加或取消。

### 设计规范入口

设计、实现或评审任何用户可见页面/组件前，先读取
[设计规范入口](docs/design/README.md)，按本次改动遵循
[主题与视觉基础](docs/design/theme-and-visual-standard.md)及相关交互规范。
颜色、字体、间距、圆角、图标、状态、布局和组件复用以当前源码为事实源；不要另建手抄色板或绕过当前主题。

对话中查看角色、设置、引用或工具结果等辅助内容，优先使用右侧面板/抽屉或保留原对话的浮层，保持消息阅读位置、输入草稿与运行状态；具体按[对话流程连续性](docs/design/overlay-interaction-standard.md#会话中的辅助内容不打断主流程)验收。只有用户明确进入另一个任务/会话时才切换主流程。

每次接到或更新需求，先按[输入区域变更原则](docs/design/composer-interaction-standard.md)检查是否触及输入区域。**未经用户对具体内容、位置和触发方式的明确确认，不得向输入框内部或紧邻输入框的常驻区域新增文字、按钮、卡片、标签或功能条。** 功能需求、总体方案或上线授权不能代替这项确认；已有明确确认的行为不重复询问，现有已认可的附件、引用和批注按原契约保留。

### 浮层与外部点击关闭规范

新增、修改或评审菜单、下拉选择、自动补全、Popover、Dialog、Sheet 时，必须遵循
[浮层与外部点击关闭设计规范](docs/design/overlay-interaction-standard.md)。

### 设置页面前端样式与交互约束规范

新增、修改或评审设置弹窗、设置页表单、作用域筛选或配置行时，必须先读取并遵循
[设置页面前端设计与交互约束规范](docs/design/settings-interaction-standard.md)。

- 选项选择（≥3 项、含默认值继承、动态列表、设备/项目作用域）必须复用统一浮层下拉 `SettingsSelect`（原生移动端降级为弹层 Sheet），严禁在 `ItemGroup` 卡片内展开整块选项顶开布局，也严禁带 `>` 箭头静默循环切值。
- 跨设备/跨项目维度收敛至顶部 `SettingsScopeBar`；同一实体的启停/版本状态与参数配置合并为 Master-Detail，不纵向堆叠成滚动墙。
- 样式与组件复用以 `SettingsRow` / `SettingsSelect` / `SettingsScopeBar` / `ItemGroup` 为唯一事实源：保持“左标题说明 + 右紧凑控件 + 覆盖时单字段重置 `↺`”与 `hairline` 行分隔线，严格按画布/卡片/侧栏/选中语义 token 取色，不堆砌装饰性彩色大图标，严禁硬编码 hex 色值。

- 临时非模态浮层默认支持整页外点关闭、再次点击原触发器收起；内部操作和其他控件的正常点击不能被误吞。
- 只读模态可通过背景关闭；未保存编辑和确认/授权表面按内容保护规则处理，禁止统一套用“点外部全部关闭”。
- 外点关闭不抢走外部目标的焦点；Escape 只关闭正确层级。面板、触发器、Portal 和所属实例必须明确划定边界。
- 优先复用共用关闭能力，并验证跨栏、停止冒泡、重复触发及关闭后重开；存在 iframe、嵌套或草稿时补对应验收。共用 Hook 不等于已实现所有键盘/焦点/层级能力。

### Coding Agent 支持与实时模型目录规范

新增、修改或评审涉及 Coding Agent 选择、执行路由、权限映射、会话绑定或模型/推理强度（effort）选择的契约、CLI/Daemon 运行时和界面前，必须先读取并遵循
[Coding Agent 支持与实时模型目录开发规范](docs/development/agent-and-model-catalog-standard.md)。

- 产品级 Coding Agent 列表以 `packages/happy-wire/src/codingAgents.ts` 的 `supportedCodingAgentIds` 为唯一事实源；**`codex` 与 `antigravity`（AGY）为 P0 主力引擎**，严禁新功能再硬编码成仅 `['codex', 'claude']` 而遗漏 `antigravity`。底层暂缺的能力（如冷 `--resume`、细粒度权限档位或实时目录 RPC）必须通过 `MachineMetadataSchema` 能力位、保守权限映射和规范中的能力矩阵显式登记。
- 所有绑定机器、目录或账号的选模型界面，必须优先读取对应引擎的原生实时目录 RPC 并提供单次刷新入口（严禁轮询，严禁以静态表替代实时目录或拼接两者）；effort 须从同一目录解析，且仅允许在当次 fresh/verified 实时响应中清理已下线的旧保存模型。
- 每次扩展支持引擎或补齐实时目录后，须在同一 PR 中同步更新规范中的能力矩阵，并补齐覆盖新模型、作用域/能力位门禁及回退行为的自动化测试。

### 主题与交互表面颜色规范

变量来源、语义用途、新增流程与视觉验收见[主题与视觉基础](docs/design/theme-and-visual-standard.md)。

所有用户可见的界面和交互态都必须从**当前 Unistyles 主题的语义 token**取色；主题包不是仅供页面背景和主按钮使用的色板。该规则同时适用于 Android、iOS、PC Web。

- 组件不得为卡片、列表项、按钮、图标按钮、菜单项、导航项、文件夹入口等交互表面写死 `#...` 色值，也不得从某个主题包/基础主题直接挑色。需要新颜色时，先在主题定义中增加有语义的 token，再由组件消费该 token。
- 普通、hover、pressed、selected/active/focused、drag-over 等状态必须使用对应的语义表面 token。现有通用层级为：`surface`（普通）、`surfacePressed`（按下/hover）和 `surfaceSelected`（选中/激活）；不要用 `background`、焦糖色或其他默认主题颜色临时替代交互态。
- 主题包的 `light` 和 `dark` 两态必须完整覆盖交互表面层级。在 `sources/themePacks.ts` 的 `applyAccent` 中，`surfacePressed` 必须映射到当前主题包的 `surfaceHigh`，`surfaceSelected` 必须映射到 `surfaceHighest`，避免深蓝/深色主题仍露出基础焦糖暖色。
- 固定品牌资产、图片和明确不可主题化的内容色可以例外；例外必须是有意的产品设计，而不是为了省略 token。

主题相关改动的验收门禁：

1. 修改主题 token 或主题包映射时，为至少一个非默认深色主题补充/更新单测，断言交互态 token 来自该主题包；不得只验证默认焦糖主题。
2. 修改可见交互态时，在深色非默认主题（优先 `ginghamDark`）下检查普通、hover/pressed 和 selected/active 状态。用户要求 PC Web 前后截图时，在约定场景的证据中展示该主题状态。
3. 若发现某个主题下出现与当前主题不协调的残留底色，优先检查组件是否绕过 `theme.colors.*`，以及主题包是否遗漏了语义 token；不要用局部硬编码掩盖问题。

## 四、Worktree 开发流程（隔离开发，推荐）

需要在不打断当前工作区的前提下并行开发时，用 git worktree。约定如下（与全局 `~/.claude/CLAUDE.md` 一致）：

| 项目 | 约定 |
|------|------|
| **位置** | 仓库**同级目录（sibling）**：`../happy--<topic>`。**不要**放在仓库内部或 `.claude/worktrees/` 等工具默认路径 |
| **命名** | 目录 `happy--<topic>`；分支名直接用 `<topic>` slug，**不加 `worktree-` 前缀** |
| **基分支** | 一律从 `main` 切 |
| **根仓库** | `~/jacky-github/happy` 永远停留在干净的 `main`，不承载开发改动 |

### 创建

```bash
# 先确保根仓库是最新的 main
cd ~/jacky-github/happy
git switch main
git fetch origin
git reset --hard origin/main
git clean -fd

# 再从 main 切出隔离 worktree + 同名分支
git worktree add ../happy--<topic> -b <topic> main
```

### 安装依赖（pnpm monorepo）

本仓库是 **pnpm workspace**（`pnpm@10.11.0`，8 个 workspace 包）。worktree 里直接重新安装即可，pnpm 全局 store 会硬链接复用、很快：

```bash
cd ../happy--<topic>
pnpm install
```

> ❗ **不要**像普通 npm 项目那样 symlink 整个 `node_modules`：pnpm 的 `node_modules/.pnpm` 虚拟 store + 各 workspace 包各自的 `node_modules` 结构复杂，symlink 极易损坏。老老实实 `pnpm install`。

### 开发完成

```bash
# 推送并提 PR
git -C ../happy--<topic> push -u origin <topic>
gh pr create --repo wangjs-jacky/happy --base main --head <topic>

# 合并后清理 worktree 与分支
git worktree remove ../happy--<topic>
git branch -d <topic>

# 最后确认根仓库仍然是干净的 main
git -C ~/jacky-github/happy status --short
git -C ~/jacky-github/happy rev-parse HEAD
git -C ~/jacky-github/happy rev-parse origin/main
```

### 合并后发布核对（强制）

每次通过 PR 合并到 `main` 后，执行合并的 Agent 必须继续核对该合并提交触发的
生产发布，不能只报告 GitHub PR 已合并。使用合并 commit SHA 查询并等待对应 GitHub
Actions 结束，例如：

```bash
gh run list --repo wangjs-jacky/happy --commit <merge-sha> \
  --workflow 'Self-hosted OTA production (on merge to main)'
gh run list --repo wangjs-jacky/happy --commit <merge-sha> \
  --workflow 'Deploy Paws Web to production (on merge to main)'
```

- **OTA**：仅当合并命中 `ota-production.yml` 的路径过滤时才会产生 run。若 run 成功，
  从 job summary 或 merge commit comment 记录并报告 Update ID、stamp、channel、runtimeVersion
  与 manifest URL，并统一使用 `pnpm ota:verify --commit <merge-sha> --channel production --check-latest`
  完成只读核验（可信 CI Run + 轻量 manifest/meta + 主包公网 `HEAD`，**禁止常规整包下载 45 MB 主包重算 SHA-256**）。若仅 Web 或无手机运行文件变化使发布 job 跳过，报告“已跳过 OTA，
  无需因此重建 APK”。若 native-sensitive 检查使发布 job 跳过，必须明确报告“未发布 OTA”
  及需要匹配原生包的后续动作；若不命中路径过滤，则报告“未触发 OTA”，不得把它表述为
  已发布。失败或取消同样是发布未完成，必须报告并继续处理或交由维护者决定。
- **Web**：每次 `main` push 都会触发 `web-production-deploy.yml`，并在串行 `deploy` job 开头通过
  `scripts/classify-web-impact.cjs` 对比线上 OSS 当前发布标记（`web/current/.paws-release-revision`）
  与本次合并提交。必须等待 `Deploy Paws Web to production (on merge to main)` 结束并核对 workflow summary：
  - 若执行了发布，确认 summary 中的 commit 等于合并 commit、origin 为 `https://47.115.228.20:8443`；
  - 若因无 Web 相关改动而跳过（`Paws Web deployment skipped (no Web impact)`），报告“已跳过 Web 部署”及 summary 中显示的线上维持版本（`Live Web commit`），不得表述为重新发布了 Web；
  - 若被更新的 `main` 取代（`superseded`），继续跟踪取代它的最新 `main` 提交部署结果；
  - 失败或取消时不得声称 Web 已上线。
- 最终交付必须分别给出 OTA 与 Web 的 run URL、状态和结论。需要排查失败时，使用
  `gh run view <run-id> --log-failed`，不要手动重发生产 OTA 或直接部署 Web，除非维护者
  明确授权。

## 五、上游关系

### 当前支持的平台边界：Tauri 仅保留历史代码

- Paws 当前不支持 Tauri 桌面端，也没有 Tauri 支持计划。
- 仓库中的 Tauri 脚本、依赖、平台判断和其他相关实现来自上游或历史代码；保留这些代码不代表该平台受支持。
- 除非用户明确提出 Tauri 专项任务，否则不要为普通需求新增、维护或测试 Tauri 分支，也不要把 Tauri 纳入设计方案、兼容性判断、验收标准或发布流程。
- 不要仅因为 Tauri 当前不受支持而主动删除其历史代码；是否清理由用户另行决定。

- **不做例行 upstream sync。** Paws 的产品、品牌、发布和演进路线独立于原项目。
- `upstream` remote 只保留作历史署名与代码考古；不要把“落后 upstream”当成维护欠账。
- 如果某次任务明确要参考或移植上游实现，按普通第三方代码引入处理：先评估兼容性、许可和 Paws 现有行为，再通过独立 PR 合入。

## 六、构建与本机运行说明

- **构建单个包**：`cd packages/happy-cli && pnpm run build`（`node scripts/build-atomic.cjs`，产物在 `dist/`，已被 `.gitignore` 忽略）。
- **Mac mini 为内置盘不可变 release 模式**：全局 `paws`（以及兼容 alias `happy`，位于 `/Users/jacky/.nvm/versions/node/v24.20.0/bin/`）指向 `/Users/jacky/.local/share/paws-cli/current/bin/happy.mjs`，`current` 指向内置盘 `/Users/jacky/Deployments/paws-cli/releases/<release>/packages/happy-cli`（并保留 `previous` 回滚软链），不再 dev-link 到开发仓库。
  - 因此在开发仓库单独执行 `pnpm run build` **不会**直接切换本机正式 `paws` 或常驻 daemon；升级本机运行时须按 `happy-ops` 的 `update-cli` 流程从活动 release 克隆隔离候选、构建并受控切换 `current`。
  - daemon 给每个新会话 spawn 全新进程读取 `current/dist/`；**已在运行的存量会话**保留各自原进程与原代码（不热加载、不批量杀旧 worker），新开会话自动使用新版本。
- 只有当你想让**其他机器 / 其他人**用上改动时，才需要走「发 npm 包」流程。


## 六补充、Mac mini 上 Paws daemon / CLI 切换规范

> 本节只针对 Mac mini 这台执行机。它规定正式常驻 daemon 的唯一受控入口，避免因错误 Node、外置盘 cwd 或绕过 launchd 导致新建会话失败（如 `Session webhook timeout`）或误伤存量运行会话。

### 背景

Mac mini 的正式 Paws daemon 由 launchd 服务 `com.jacky.paws.daemon`（`~/Library/LaunchAgents/com.jacky.paws.daemon.plist`，`KeepAlive: true`、`ProcessType: Interactive`）托管，实际入口脚本为 `/Users/jacky/.local/bin/paws-daemon-launchd`，它固定从稳定环境启动 `$HOME/.local/share/paws-cli/current/dist/index.mjs daemon start-sync`：

- Node 固定使用 `/Users/jacky/.nvm/versions/node/v24.20.0/bin/node`（`v24.20.0`）
- 工作目录固定为 `/Users/jacky/.local/share/paws-cli`（留在内置盘，不依赖外置盘开发仓库）
- `HAPPY_SERVER_URL=http://127.0.0.1:3305`、`HAPPY_WEBAPP_URL=https://47.115.228.20:8443`
- `HTTP_PROXY` / `HTTPS_PROXY` / `ALL_PROXY` 指向 `http://127.0.0.1:10802`；`10802` 可用时设置 `HAPPY_CODEX_PROXY_URL=http://127.0.0.1:10802`（代理由 `com.jacky.paws.proxy` 托管）
- 显式 `unset SSL_CERT_FILE SSL_CERT_DIR`，使用系统信任库校验代理 TLS

历史故障模式：某个会话从外置盘 repo 目录或 Homebrew Node 环境直接重启了 daemon，导致 daemon 进程变成 `/opt/homebrew/Cellar/node/.../bin/node`、`PWD` 落在 `packages/happy-cli` 并脱离 launchd 托管，随后新建会话子进程异常退出、daemon 报 `Session webhook timeout`。

### 硬约束

1. 在 Mac mini 上不要直接运行裸 `happy daemon start`、`happy daemon restart`、`happy daemon stop`，也不要从外置盘 `packages/happy-cli` 目录启动 daemon；禁止为版本对齐批量杀存量 worker。
2. 不要依赖 `happy` shebang 的 `/usr/bin/env node` 启动 daemon；不同上下文可能解析到 Homebrew Node。
3. Mac mini 正式 daemon 始终通过 launchd 托管的唯一入口运行（原历史脚本 `happy-daemon-rc` 已废弃移除）：

```text
launchd (com.jacky.paws.daemon)
  -> /Users/jacky/.local/bin/paws-daemon-launchd
  -> /Users/jacky/.nvm/versions/node/v24.20.0/bin/node \
       /Users/jacky/.local/share/paws-cli/current/dist/index.mjs daemon start-sync
```

4. 升级 CLI 或受控切换 daemon 时，严格遵循 `happy-ops` `update-cli` 流程：在内置盘 `/Users/jacky/Deployments/paws-cli/releases/<release>` 从当前活动版克隆候选并保留既有叠层 → 原子构建、定向回归与可达分片符号校验 → 预检所有存量 worker 与原生 provider 均不与旧 daemon 共享 `pgid` → 原子切换 `~/.local/share/paws-cli/current`（同步维护 `previous`）→ 向旧 daemon 控制端口发送单次精确 `POST /stop`，由 launchd 自动按 `/Users/jacky/.local/bin/paws-daemon-launchd` 拉起新 daemon。不要手工脱离 launchd 运行 `daemon start`。

### 切换后的必检项

每次受控切换 `~/.local/share/paws-cli/current` 或触发 launchd 重启 daemon 后，必须检查：

```bash
readlink /Users/jacky/.local/share/paws-cli/current /Users/jacky/.local/share/paws-cli/previous
launchctl print "gui/$(id -u)/com.jacky.paws.daemon" | grep -E "pid =|state =|path =|paws-daemon-launchd"
LOG=$(ls -t ~/.happy/logs/*-daemon.log | head -1)
sed -n '1,60p' "$LOG"
lsof -nP -iTCP:10802 -sTCP:LISTEN
```

通过标准：

- `~/.local/share/paws-cli/current` 指向目标不可变 release 的 `packages/happy-cli`，`previous` 指向前一活动版
- daemon log 里的 `processArgv[0]` 是 `/Users/jacky/.nvm/versions/node/v24.20.0/bin/node`，`processArgv[1]` 是 `/Users/jacky/.local/share/paws-cli/current/dist/index.mjs`
- `nodeVersion` 是 `v24.20.0`
- `PWD` / `workingDirectory` 是 `/Users/jacky/.local/share/paws-cli`
- `serverUrl` 是 `http://127.0.0.1:3305`
- 日志出现 `Machine registered` 和 `Connected to server`，新 daemon 控制端口 `/list` 返回 HTTP `200`
- `127.0.0.1:10802` 有 `v2ray` 监听
- 切换前后的全部存量 CLI worker 与原生 provider 进程身份 100% 保持（`missing: []`、`changed: []`）

### 新会话 smoke check

如果用户反馈 App 里 Mac mini 在线但新建 Codex 会话失败，优先看 daemon 最新日志是否有：

- `spawn-happy-session`
- `Child PID ... exited with code 1`
- `Session webhook timeout`

修复后至少验证一次新会话能报告到 daemon。日志里必须出现：

- `Session started: ...`
- `Session reported`
- `startedFromDaemon: true`
- `flavor: "codex"`

### 排查顺序

1. `ssh macmini` 是否通，先排除整机/Tailscale 问题。
2. `lsof -nP -iTCP:10802 -sTCP:LISTEN`，确认代理还在（或检查 `com.jacky.paws.proxy`）。
3. `launchctl print "gui/$(id -u)/com.jacky.paws.daemon"` 和最新 `~/.happy/logs/*-daemon.log`，确认 daemon 由 launchd 托管、已连接本机服务（`http://127.0.0.1:3305`）并完成注册。
4. 如果失败发生在 `spawn-happy-session` 后，重点查 daemon 的 Node（`v24.20.0`）、`PATH`、`PWD`（`~/.local/share/paws-cli`），以及是否绕过了 launchd（`com.jacky.paws.daemon` / `paws-daemon-launchd`）或 `~/.local/share/paws-cli/current` 入口。

## 七、提交信息规范

```
<type>(<scope>): <简述>
```

- 提交信息只描述代码变更，不附加工具生成声明或 AI/Agent 联合作者署名。
- 保留 Git 当前配置的真实作者信息，不为 Claude、Codex、Paws 或其他工具添加署名。

- 推送/拉取前若需代理：`git config --global http.proxy http://127.0.0.1:10802`（https 同理），完成后 `--unset`。

## 七补充、Android 写码检查门禁

每次改动 `packages/happy-app` 中可能影响 Android 的代码、配置、依赖、界面或数据格式时，先阅读并逐项填写 [`docs/development/android-change-checklist.md`](docs/development/android-change-checklist.md)。提交前必须运行类型检查和 Android 写码门禁：

```bash
cd packages/happy-app
pnpm typecheck
pnpm test:android-write-gate
```

这组门禁检查 Android 原生角色、超时 API、设置与主题回归、密钥恢复格式和 package/channel/runtime 契约。涉及原生模块、权限、package、runtime、Expo plugin 或原生资源时，必须重新构建匹配 APK，不能只发布 OTA。涉及 UI、网络、输入格式或启动行为时，按清单在 API 36 模拟器或实体设备上验收，并在 PR 描述中区分已验证、不适用和尚未验证。未执行实体手机或 TalkBack 验收时，不得把模拟器结果写成全设备通过。

## 八、本地构建 Android APK 并发布到 GitHub Release

> 在本机直接构建可 sideload 的 Android APK，并作为构建产物发到 GitHub Release（不进 npm、不进商店）。所有命令在 `packages/happy-app/` 下执行。

### Android 构建变体契约

以下矩阵是安装包、OTA 路径和排障时的固定契约。**测试包指 `development` 变体**，不是 preview 包的别名。

| APP_ENV | 显示名称 | Android package | OTA channel | runtimeVersion |
|---|---|---|---|---|
| `development` | `Paws (dev)` | `build.paws.dev` | `preview` | `24` |
| `preview` | `Paws (preview)` | `build.paws.preview` | `preview` | `24` |
| `production` | `Paws` | `build.paws` | `production` | `25` |

- 机器可读的唯一来源是 `packages/happy-app/scripts/ota-runtime-config.js` 和 `ota-runtime-versions.json`；`app.config.js`、OTA 发布脚本和 CI 都必须消费/验证这份契约，不得另写一套映射。
- 改 package、channel、runtimeVersion、原生依赖、权限或 Expo plugin 都必须重新构建对应 APK。只发布 OTA 不能跨 runtime 补齐原生能力。
- `development` 与 `preview` 共用 preview OTA 路径，但 applicationId 不同，可与 production 并存安装。production 只读 production OTA。
- PR/CI 必须运行 `pnpm --filter happy-app exec vitest run sources/utils/otaRuntimeConfig.test.ts`；任何一列漂移都应在上传 OTA 前失败。

### 前置条件（本机已就绪，换机时核对）

- JDK 17（`java -version`）、`ANDROID_HOME` 已指向 Android SDK、`android/gradlew` 存在
- **无需自备 keystore**：`android/app/build.gradle` 中 release 签名回退到 `debug.keystore`，产物为 debug 签名，足够 sideload 安装/内测（**不可上架商店**）
- `plugins/certs/selfhosted_server.pem` 被 gitignore 排除；新 worktree prebuild 前必须从受信来源 provision，并核对证书指纹。缺少它时 prebuild 必须失败，不得绕过信任插件。

### 构建步骤

```bash
cd packages/happy-app

# 每个变体都必须 clean prebuild；package/channel/runtime 在构建期写入，不能复用上一个变体的 android/。
VARIANT=production # development | preview | production
APP_ENV="$VARIANT" NODE_ENV=production pnpm exec expo prebuild --platform android --clean

# 只构建真机 arm64 release APK；本机 Homebrew JDK/SDK 路径要显式传入，避免 Gradle 找错环境。
cd android
JAVA_HOME=/opt/homebrew/opt/openjdk@17/libexec/openjdk.jdk/Contents/Home \
ANDROID_HOME=/opt/homebrew/share/android-commandlinetools \
ANDROID_SDK_ROOT=/opt/homebrew/share/android-commandlinetools \
NODE_ENV=production APP_ENV="$VARIANT" \
./gradlew assembleRelease -PreactNativeArchitectures=arm64-v8a \
  --no-build-cache --console=plain

# 在构建下一个变体前，把产物复制为带 variant/runtime/SHA 的唯一文件名。
# android/app/build/outputs/apk/release/app-release.apk
```

> ⚠️ **务必带 `-PreactNativeArchitectures=arm64-v8a`**：依赖模块可能仍编译额外 ABI，但最终 APK 必须只包含 `lib/arm64-v8a/`。不能凭 Gradle 参数猜测，发布前用 `zipinfo`/`apkanalyzer` 实际断言。

> ⚠️ **native release 禁止使用共享 Gradle build cache**：Expo config plugin 的任务输出可能包含 sibling worktree 的绝对路径。旧 worktree 删除后复用该缓存，会让 `expoReleaseOverrideMaxSdkConflicts` 看似成功但实际没有修正最终 manifest。必须保留 `--no-build-cache`；若权限合并结果异常，先用 `./gradlew expoReleaseOverrideMaxSdkConflicts --rerun-tasks --no-build-cache` 重跑，再重新 assemble。发布门禁还必须断言最终 APK 中 `android.permission.BLUETOOTH` 不带 `maxSdkVersion`。

> 想直接装到连着的真机/模拟器而不出 APK 文件，用 `pnpm android:production`（会 install 而非只 assemble）。

### 发布到 GitHub Release

- GitHub Releases 公开列表只用于分发 Android 安装包；保留 Android 历史版本，不删除或复用已发布 tag。
- 同一代码 revision 的 `production` 与 `preview` 包放在一个 GitHub Release，标题使用 `Paws Android <version> · Production / Preview`，正文开头提供两个明确的 APK 下载入口。development 包仅在明确需要时另行交付。
- APK asset 文件名必须包含变体、runtime 和短 SHA；保留随包校验文件。包含 production 包的最新 Android Release 显式设为 Latest（`gh release edit <tag> --latest`）；仅 preview 的发布设为 prerelease，不抢占 Latest。
- CLI（包括 `@wangjs-jacky/paws` 与 `@wangjs-jacky/paws-agent`）仅发布 npm 并保留 Git tag，不创建 GitHub Release。发布 tarball 与 SHA-256 等 CI 凭据使用 Actions artifact 保存，并说明其保留期限。
- tag 必须以 `android-` 开头，并包含 App version 与 revision，例如 `android-v1.7.1-runtimes24-25-eb5c1a999`；不得覆盖已有 tag/release。
- Release notes 必须列出每个 asset 的 package/channel/runtime、签名性质、大小和 SHA-256。production sideload APK 仍是 debug 签名，不等于 Play Store 正式签名包。
- 发布后用 GitHub API 核对 `state=uploaded`、asset size/digest，并对 browser download URL 做最终 HTTP 200 检查。

### APK 发布门禁

每个 APK 都必须独立通过：

1. `aapt2 dump badging`：package/version 与矩阵一致。
2. `apkanalyzer manifest print` 或 `aapt2 dump resources`：channel/runtime 与矩阵一致。
   同时检查最终 APK 的 `android.permission.BLUETOOTH` 权限块不含 `maxSdkVersion`，避免 Android 12+ 蓝牙权限被错误截断到 API 30。
3. `zipinfo -1`：只出现 `lib/arm64-v8a/`。
4. `apksigner verify --verbose --print-certs`：签名有效且签名身份符合 sideload 约定。
5. `unzip -t`、文件大小、SHA-256：完整性通过。
6. GitHub Release asset：大小和 digest 与本地完全一致，下载 URL 最终 HTTP 200。

### 约定

- APK 是构建产物，**不提交进 git**（`*.apk` 已隐含在 prebuild 产物链路中，不要 `git add`）
- 不删除或复用已发布 tag；同一 App version 重发时在 tag/asset 中加入 runtime 与 commit SHA
- 此流程纯属本机/内测分发；正式商店包仍走 EAS（`pnpm release:build:appstore`）
- Expo 项目已切换至 `wangjs-jacky/paws`；本次仅核对并配置了 Android FCM。下次 iOS 构建或推送发布前，需在该项目配置对应 bundle ID 与 APNs 凭据。下次 EAS 商店构建前，还需核对新项目的远端 `versionCode` / `buildNumber`，避免远端自动递增从旧值重新开始。

## 九、自建 OTA：发布、版本管理与真机验证

> 改了 JS 层（RN 组件 / 逻辑，**无原生改动**）后，不必重新出 APK，直接推自建 OTA，真机冷启动即拉到更新。所有命令在 `packages/happy-app/` 下执行。

### 机制速记

- 自建 OTA 把 `expo export` 的产物上传到**阿里云 OSS 桶 `happy-app-ota-jacky`**（`oss-cn-hangzhou`），脚本 `scripts/publish-ota.js`。
- 新发布的主包与资源按内容哈希放在 `updates/<platform>/shared/{bundles,assets}/`，预览和生产 manifest 可以引用相同对象；发布时先核对 OSS 对象的大小与 MD5，只上传缺失内容。`manifests/<platform>/<runtime>/<channel>/<stamp>.json` 仍是独立版本和回滚入口。清理共享对象前必须确认所有保留的历史 manifest 都不再引用它，不能仅按上传日期删除。
- 发布用 OSS 凭证需要对目标桶拥有 `oss:ListObjects`、`oss:GetObject` 和 `oss:PutObject`；Web 的同桶复制也依赖这些权限。缺少列举权限时发布应直接失败，不能把远端对象当作不存在重新上传。
- Android 当前 production 使用 **`runtimeVersion: 25`**，development/preview 使用 **runtime 24**（见 `ota-runtime-versions.json`）。2026-09-30 更换 Firebase 原生配置和 Expo 推送项目时，Android 两个频道各前移一个 runtime，防止旧 OTA 覆盖新包中的推送修复。iOS 继续使用 production 24、development/preview 23（见 `ota-ios-runtime-versions.json`），由 `ios.runtimeVersion` 覆盖顶层值；发布脚本按平台选择版本。**runtimeVersion 必须和装机包完全一致**，否则该机器永远跳过这次更新——各 runtime 是互不相通的独立通道 `manifests/<platform>/<runtime>/<channel>/`。改 runtime 应修改对应平台的配置并运行契约测试；必须先出包含新原生配置的安装包，不能把此变更发布到旧 runtime。
- **频道（channel）分流**：App 端 `updates.url` 指向 FC 服务 `happy-oa-server-...fcapp.run`，请求头 `expo-channel-name` **按构建变体注入**（`app.config.js` 的 `otaChannel` 映射）：
  - **dev / preview 包 → `preview` 频道**（给开发在真机预览 PR）
  - **production 包 → `production` 频道**（线上正式用户）
  - FC 服务按该频道头取 `manifests/<platform>/<runtime>/<channel>/latest.json`；production 频道在新路径未命中时回退到旧的无 channel 路径（存量用户无感）。改 url / 频道映射都必须重新构建装机才生效。
- 凭证复用本机 `aliyun configure` 的默认 profile（`~/.aliyun/config.json`），脚本用 `aliyun ossutil` 上传，无需环境变量里写 AccessKey。

### 频道模型与常见误区（传承 · 反复踩过）

- **PR 预览改为按需发布，默认一律 `--skip-latest` 不覆盖共享 `preview/latest.json`**：对 `main` 提 PR 或追加推送不会再自动触发 `ota-preview.yml`。需要手机真机预览时，优先通过对话由 Agent 触发 `gh workflow run ota-preview.yml --repo wangjs-jacky/happy -f pr_number=<n>`，或在 PR 上添加一次性标签 `ota-preview`（受理后自动移除）。同一 `pr_head_sha` 已有通过校验的预览包时会自动复用，跳过重复构建与上传；仅在显式勾选 `update_latest: true`（或本机运行 `pnpm ota:selfhost:preview:latest`）时才会推进全局 `preview/latest.json`。想在真机看某个具体 PR，通过评论里的 stamp / deep link / App 内 Developer→OTA→OTA Versions 锁定该版本。
- **跨 Agent 验收复用（零整包下载）**：CI 发布时已核对 OSS 服务端 `Size + ETag` 并对主包执行 0 字节正文的公网 `HEAD` 探测，同时将 `bundleSha256 / bundleSize / bundleEtag / manifestSha256 / ciRunId` 写入 `meta/*.json` 与 PR/commit 评论。任何 Agent 验收 OTA 发布与制品一致性时，统一执行：
  - PR 预览：`pnpm ota:verify --pr <number> --channel preview`
  - 生产发布：`pnpm ota:verify --commit <merge-sha> --channel production --check-latest`
  常规验收**禁止**把完整 JS 主包从 OSS 公网 `GET` 回本机重算 SHA-256（仅排查疑似内容损坏时显式加 `--full-download`）。`ota:verify` 通过只代表发布与制品一致，不等同真机已下载或功能正常。
- **生产 OTA 不在 PR 的 checks 里**：`ota-production.yml` 触发条件是 **push 到 `main`（即合并 PR）**，不是 `pull_request`。所以它**不会出现在 PR 页面的检查列表**——合并后它作为一个**独立的 push 触发 run**（工作流名「Self-hosted OTA production (on merge to main)」）才跑。native-sensitive merge 会由兼容性 job 标记并跳过实际发布；JS-compatible merge 才会继续上传。盯着 PR checks 找生产 OTA 会误以为「没发」，去 **Actions 页**看那个 run 才对。preview OTA 才是按需挂在 PR 上的。
- **手机拉不到 OTA 的排查顺序**：设置→连点版本号→Developer→**Expo Constants**，核对 **Channel**（preview/production，决定拉哪条频道）+ **Runtime Version**（必须与该 runtime 的 OTA 通道一致，对不上永远跳过）+ **Update ID**（对上 `manifests/android/<rt>/<ch>/latest.json` 的 `id`）。再确认没在 OTA Versions 里锁死旧 stamp。FC 服务按请求头 `expo-runtime-version` 动态取路径，**改 runtime 不用重部署 FC**。

### 发布

```bash
cd packages/happy-app
pnpm ota:selfhost                # 发到 production 频道（= node scripts/publish-ota.js，缺省 production）
pnpm ota:selfhost:preview        # 发到 preview 频道并默认 --skip-latest（仅写独立 stamp，不覆盖 preview/latest.json）
pnpm ota:selfhost:preview:latest # 显式推送并覆盖共享 preview/latest.json（谨慎使用）
pnpm ota:verify --pr <n> --channel preview  # 跨 Agent 零整包下载验收（也可在仓库根目录运行 pnpm ota:verify）
# 也可手动指定：node scripts/publish-ota.js --channel <channel> --platform <android|ios>
```

- **PR 按需预览工作流**：`.github/workflows/ota-preview.yml` 仅在 PR 添加一次性标签 `ota-preview` 或手动 `workflow_dispatch`（推荐传 `pr_number`）时触发；命中 native-sensitive / web-only / no-runtime-change 时跳过发布并在 PR 评论说明原因。fork 来的 PR 由 same-repo 守卫拒绝，绝不暴露 `ALIYUN_OSS_ACCESS_KEY_ID` / `ALIYUN_OSS_ACCESS_KEY_SECRET`。
- 建议**先在功能分支提交并推送 PR 再按需触发 CI 预览**，避免本机重复打包；仅在明确需要本地验证未推送草稿时再使用 `pnpm ota:selfhost:preview`。
- **预览验收闭环（按需）**：完成本地测试/类型检查后，**不再默认自动发布预览 OTA**。只有用户明确要求在手机上体验、或任务需要真机预览验收时，才先用 `pnpm ota:verify --pr <n> --channel preview` 检查当前 `head` 是否已有可复用预览，未命中时再触发按需预览 CI；原生改动或 runtimeVersion 不兼容时仍走 APK 流程并明确说明阻塞。
- **OTA 回复格式**：只要这次交付里实际发布了 Paws OTA，给用户的回复里除人类可读说明外，还要额外附上一段结构化的
  `<happy-ota-preview> ... </happy-ota-preview>` 元数据块（标签名是兼容协议），方便客户端右侧面板直接提取和展示。
- 发布成功会打印「频道 / 新版本 id（UUID）/ manifest 地址」。OSS 上版本结构（按频道分层）：
  - `manifests/android/25/<channel>/latest.json` —— production 频道当前线上指针（preview 使用 runtime 24）
  - `manifests/android/25/<channel>/<毫秒时间戳>.json` —— 每次发布留的历史备份（JS 包从不删，故任意历史版本可回滚）

### 列出全部 OTA 版本 / 看当前线上

```bash
# 注意带上频道段（production / preview）
aliyun ossutil ls oss://happy-app-ota-jacky/manifests/android/25/production/ | grep -E '\.json'
```

- `latest.json` 与某个 `<时间戳>.json` 的 **ETag 相同** → 那个时间戳就是当前线上版本。
- 或直接 `pnpm ota:rollback`（生产频道）/ `pnpm ota:rollback:preview`（预览频道）：列出该频道所有历史版本并标注「← 当前线上」，选序号即把该版本覆盖回 `latest.json` 完成回滚。

### 真机验证「是否已拉到本次 OTA」

App 内 `useUpdates`（`sources/hooks/useUpdates.ts`）在**每次启动 + 每次切回前台**查更新，查到就后台下载并弹「**有可用更新**」横幅；点横幅 `reloadApp()` 重载进新包，不点则下次冷启动自动生效（`__DEV__` 下不查更新）。

两种验证手段：

1. **看行为**（最快）：完全杀掉 App 重开 → 等横幅 → 点它重载（或再冷启一次）→ 观察这次 OTA 的可见改动是否出现。
2. **看 Update ID**（最准）：
   - **设置 → 连点底部「版本号」那一行好几下** 解锁开发者模式（多击 hook 在 `SettingsView.tsx`，切 `devModeEnabled`）。
   - 出现 **Developer** 分组 → `/dev` → **Expo Constants**（`/dev/expo-constants`）。
   - **Update ID** 应等于发布时打印的那个 UUID；新 production 原生包的 **Runtime Version** 必须是 `25`（preview 为 `24`）。对上即真机正跑该 OTA。

> 服务端侧无法直接确认设备是否来拉（OSS 未开访问日志）；以真机上的 **Update ID / 行为** 为准。PostHog 有 `ota_update_available` / `ota_update_applied` 事件（带 `ota_version`）可作旁证。

### preview 版本浏览站 + App 定向切换（单设备锁定任意历史版本）

> 解决「回归验收时不知道真机当前跑哪个 commit 的 OTA」+ 想看某历史版本。**仅 preview 频道、仅本设备生效**，production 永远跟随 latest。

- **版本浏览站**（公开）：<https://wangjs-jacky.github.io/happy-ota-site/>
  列出 preview 频道全部历史版本（commit/时间），每行一个二维码，手机扫码即把本机锁定到该版本。
  托管在 **GitHub Pages**（仓库 `wangjs-jacky/happy-ota-site`）——⚠️ **阿里云所有默认域名**
  （OSS `*.aliyuncs.com`、FC `*.fcapp.run`）对 HTML 一律强制 `text/plain + Content-Disposition: attachment`
  （反钓鱼，不绑备案自定义域名改不了），所以网页**不能**托管在阿里云，最终用 GitHub Pages。
  网站源码 `packages/happy-app/ota-server/site/index.html`，改完同步到 happy-ota-site 仓库根 `index.html` 重推即可。
  页面前端直接 fetch OSS 列版本，依赖下面的 OSS 匿名 list + CORS。
- **App 内切换**：设置 → 连点版本号解锁开发者模式 → Developer → OTA → **OTA Versions**，
  列出版本、高亮当前运行/锁定项，点选即锁定该版本并重载，可一键「解除锁定回到最新」。
  页面底部有「诊断」分组（HTTP 状态/字节数/解析结果），排查真机拉不到版本时用。
- **机制**：App 用 `Updates.setExtraParamAsync('ota-target-stamp', <stamp>)` 把目标版本时间戳随
  `Expo-Extra-Params` 头发给 FC；FC（`ota-server/code/index.js`）仅在 preview 频道按该 stamp 取
  `manifests/android/24/preview/<stamp>.json`，取不到静默回退 latest。stamp 纯数字白名单防路径穿越。
  改 FC 后 `cd ota-server && s deploy --use-local -y` 重新部署。
- **依赖**：OSS 桶 `happy-app-ota-jacky` 对 `meta/` + `manifests/` 前缀开了匿名 `ListObjects`/`GetObject`
  （bucket policy，用 `oss:Prefix` 条件锁死只能列这两个前缀，不暴露 `updates/` 下 bundle）+ 一条 CORS 规则
  （`AllowedOrigin: *`，GET/HEAD）供网页跨域读取。**注意：该桶禁开静态网站托管**——一旦开启，标准域名的
  ListObjects API 会被网站模式拦截、返回 index.html，App/网页都拉不到版本（踩过）。
- **已知问题**：真机 App 内版本列表偶发拉不到（显示「暂无版本」），后端 curl 正常，疑似 RN 端 fetch/解析；
  已加诊断信息辅助定位，未最终收口。网站（GitHub Pages）与「当前状态」展示不受影响。

## 十、CLI 发 npm 包（@wangjs-jacky/paws）

> 让其他人不克隆代码即可使用 CLI：`npm i -g @wangjs-jacky/paws`，提供 `happy` / `paws` / `happy-mcp` / `paws-mcp` 四个命令。首发 1.2.0（2026-07-08，tag `cli-v1.2.0`）。

### 硬约束：Paws 使用的 happy-wire 必须 bundle 进 dist

- `packages/happy-cli/package.json` 中 `@slopus/happy-wire` **必须留在 `devDependencies`**（`workspace:*`），**严禁挪回 `dependencies`**。
- **Why**：pkgroll 只 bundle 不在 dependencies/peerDependencies 里的包。若放回 dependencies，发布时 `workspace:*` 会被替换成版本号，用户安装时从 npm 拉到的是**原项目发布的 zod3 版 wire**，与 Paws 的 zod4 代码不一致，运行直接报错。
- 发布前验证：`pnpm pack` 后解包确认 package.json 的 dependencies 不含 `@slopus/happy-wire`，且 `grep -E "from ['\"]@slopus/happy-wire" dist/*` 无外部 import（dist 里出现该字符串是内嵌 package.json 元数据，属正常）。

### 发布流程

```bash
# 1. 从 main 顶点建 release worktree（发布内容必须 = origin/main tip）
git worktree add ../happy--release-x.y.z -b release-x.y.z origin/main
cd ../happy--release-x.y.z && pnpm install

# 2. 先构建 happy-wire（其 exports 指向 dist/，不先构建 CLI 编译会失败）
pnpm --filter @slopus/happy-wire run build

# 3. 升 packages/happy-cli/package.json 的 version（提 PR 合入 main 后再发）

# 4. 发布（prepublishOnly 自动跑 build + 全量单测；node 用 v20+，本机默认 /usr/local/bin/node 是 v14 会挂）
cd packages/happy-cli
pnpm publish --publish-branch release-x.y.z

# 5. 打 tag（cli-v 前缀，与 android-v 系列区分）并推送
git tag cli-vX.Y.Z <发布时的 main tip> && git push origin cli-vX.Y.Z
# 到此完成版本追溯；不要为 CLI 创建 GitHub Release。
```

### 注意事项

- **`publishConfig` 必须保留 `"access": "public"`**（scoped 包缺它首发报 402）
- **npm token**：在 `~/.npmrc`（granular、限 `@wangjs-jacky` scope、90 天过期，当前批次 2026-10-06 到期；记录见全局 `~/.claude/CLAUDE.md`）。发布报 EOTP = token 没有免 2FA 权限，需重建 token
- **包体 ~113MB 属正常**：106MB 是 `tools/archives/` 的 ripgrep/difftastic 全平台二进制（上游同款设计，postinstall 解压当前平台），CLI 代码本体仅 ~2MB
- **冒烟验证**：新包首发后 registry 元数据传播需 1-2 分钟；在干净目录 `npm init -y && npm i @wangjs-jacky/paws --registry https://registry.npmjs.org`，跑 `./node_modules/.bin/paws --version`（注意：目录里没 package.json 时 npm 会向上找祖先目录安装，务必先 `npm init -y`）

<!-- ob-index:start -->
## Obsidian 知识库

> 索引路径：`/Users/jacky/jacky-github/jacky-obsidian/wiki/projects/happy/index.md`
> 渐进式加载：先读本概览，需要详情时读取索引文件，再读取具体文章。

| 文件 | 主题 | 何时读取 |
|------|------|----------|
| 如何让会话刷新后仍像本地应用一样可读.md | 本地历史库与低流量增量同步 | 修改历史加载、刷新恢复、删除同步或附件持久缓存时 |
| Happy 手机 E2E 视频验收与 PR 交付 SOP.md | 从需求到手机 MP4、Obsidian 双端同步与 PR 证据的完整验收 SOP | 用户要求手机回归、E2E 录屏、MP4 交付或 PR 携带视频证据时 |
| Happy 桌面三栏侧边栏交互验收.md | PC Web 左右侧边栏折叠、快捷键、拖拽及中间区约束的视频验收证据 | 回归桌面三栏布局、复跑侧边栏 Playwright Case 或查验录屏时 |
| 如何让-Finance-Card-稳定显示上证指数走势.md | Finance Card 通过腾讯财经 fallback 稳定显示上证指数走势 | 遇到 finance chart 拉取失败、A 股指数出卡失败、MCP finance 数据源不稳时 |
| 如何跑通-Codex-交互通知.md | Codex 需要用户交互时的通知端到端跑通手册 | 排查 Codex pending permission 手机通知、session-event push、Expo token 或 OTA 验证时 |
| structured-message-cards.md | 结构化 agent 输出驱动聊天自定义卡片 | 新增 `<happy-*>` typed block、聊天卡片或 sidebar 结构化展示时 |
| mascot-theme-fusion.md | 吉祥物×主题色合并联动（AI 出图到 OTA 全链路） | 改主题、吉祥物、主题色联动、出图抠图或 OTA 发布视觉改动时 |
| selfhost-ota-channel-preview.md | 自建 OTA 频道隔离 + PR 自动发预览流水线 | 调整 preview/production OTA、PR 预览发布或自建更新通道时 |
| pc-web-interaction-review-fix-loop.md | Paws PC Web 全站交互评审、独立选题/修复/验收与证据链 | 做 PC Web 交互评审、Picker 焦点修复或复用 Playwright 生产评审 Harness 时 |
| foreground-push-notification.md | 让会话通知在 App 前台也弹 + 点通知跳转会话 | 改推送通知行为、排查「收不到通知」时 |
| selfhost-server-deploy.md | 把服务端源码改动部署到阿里云 VPS（docker 离线叠层 + esbuild） | 部署/重建 happy-server、改服务端代码要上线时 |
| selfhost-intranet-deploy.md | 内网自托管实操手册（Docker Standalone + PGlite + 三端客户端配置 + 验证） | 在公司内网/隔离环境部署 happy-server，让 CLI+App 连内网时 |
<!-- ob-index:end -->
