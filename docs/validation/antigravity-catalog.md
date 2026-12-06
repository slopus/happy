# Antigravity 模型目录加载修复验收

基线：`5f7293c0366961581eecaf74e480bb992895a429`。本次只在 sibling worktree 开发，根仓库保持干净 main。

## 行为与边界

- daemon 启动后只预热一次；缓存按原生可执行文件、账号相关配置和目录隔离。
- 已有名单先返回；过期或不同目录触发后台串行探测，客户端通过一次带快照时间的刷新命令接收结果，无定时轮询。
- 同账号、同机器换目录时保持可见名单；迟到响应不能覆盖新目录或新账号。
- 打开菜单通过 daemon 的轻量路径校验原生身份；有效缓存不再次启动 agy。旧 daemon 沿用原来的只含 directory 请求。
- 默认推理强度只从原生当前模型支持的档位回显，后台更新不写入用户草稿；未确认目录的历史默认值不进入自动启动或回复接力请求。
- 输入区沿用现有组件，没有新增常驻内容、按钮或文案；颜色、布局、浮层关闭方式未变。
- 原生探测只执行 initialize/session-new，不发送 prompt 或更改模型配置；成功结果不等待进程回收，下次探测仍等待旧进程真正退出。

## 验证

| 项目 | 结果 |
| --- | --- |
| App 全量 | 714 文件 / 7,337 项通过 |
| App 定向（新建、选择器、目录 Hook、Web/Native 暂存、默认项、runtime 契约） | 190 项通过 |
| App 类型检查 | 通过 |
| wire 目录协议 | 5 项通过，含条件刷新及拒绝额外进程参数 |
| CLI 定向 / 类型检查 | 最终 50 项通过，类型检查通过；包括过期刷新、RPC 条件刷新、跨目录预热与进程退出门禁 |
| 独立源码评审 | 发现 4 个重要问题；均以失败回归补修，见下表 |
| 真实 native ACP | 冷读取 5,438ms，随后缓存命中 1ms；nativeReads=1，8 个模型、4 个强度，目录与 observedAt 正确复用 |

真实计时由 candidate reader 调用本机已安装 agy 获得，不代表网页端到端耗时，也不包含首次预热尚未完成的等待。

### 独立评审补修

1. 客户端新鲜快照跳过原生身份校验：进入或打开菜单仍通过 daemon 校验；等待时快照只作显示。
2. 回复接力使用其他目录的历史默认模型/强度：未经当前原生目录确认的自动启动保留 native automatic。
3. 后台刷新已完成后客户端又启动一遍：刷新命令携带 expectedObservedAt，仅在目标目录尚未产生更晚快照时启动探测。
4. 旧 daemon 不接受 refresh 字段：缺少目录来源的旧协议响应沿用 legacy 请求。

评审曾提出 ENOENT 子进程无法回收的假设；核对当前 Node 的 exitCode 后撤回，没有据此修改生产代码。

### daemon 测试缺口

`src/daemon/run.codexAccounts.test.ts` 本机 52 项中有 41 项失败。代表用例 `forwards model and effort only to the spawned Codex worker` 在去除新增预热调用后，仍在既有 afterEach 的 stopped 等待失败；该代表用例的 body 通过。其余失败未逐一完成基线排除，不能将整组描述为通过或全部已确认既有问题。

失败用例：
- real daemon Codex spawn paths > starts a cross-account fork with the selected credentials (tmux=false) 1415ms
- real daemon Codex spawn paths > starts a cross-account fork with the selected credentials (tmux=true) 1354ms
- real daemon Codex spawn paths > forwards model and effort only to the spawned Codex worker 2692ms
- real daemon Codex spawn paths > rejects the pending launch when the worker exits before the startup webhook 2489ms
- real daemon Codex spawn paths > restarts an inactive never-used thread in the same Paws session without requiring a rollout 5168ms
- real daemon Codex spawn paths > keeps the live worker running when resume authorization cannot be prepared 3359ms
- real daemon Codex spawn paths > deduplicates concurrent resume requests for the same live session 4022ms
- real daemon Codex spawn paths > does not restart a worker when another device has already recovered the failed turn 2297ms
- real daemon Codex spawn paths > restores an offline modern completed worker with its original thread 4535ms
- real daemon Codex spawn paths > does not replace a modern worker that reconnects during recovery (initially active=true) 2010ms
- real daemon Codex spawn paths > refuses to replace a live tmux session that the daemon cannot stop safely 2473ms
- real daemon Codex spawn paths > retries a finished ordinary session on the daemon heartbeat after an upload outage 4140ms
- real daemon Codex spawn paths > redeems and attaches the actual direct/tmux spawn (tmux=true) 4198ms
- real daemon Codex spawn paths > never spawns on a rejected grant (tmux=false) 1490ms
- real daemon Codex spawn paths > never spawns on a rejected grant (tmux=true) 1514ms
- never marks a dispatched regular continuation as safe to repeat after webhook timeout 1415ms
- marks a rejected account launch as safe to retry before any worker is dispatched 1624ms
- reads an exact source snapshot and preserves source identity when launching the opposite agent 1804ms
- recovers a target whose worker exited after its startup response was lost 3254ms
- rejects a Claude source with thinking=true and active=true before any output 3261ms
- rejects a Claude source with thinking=undefined and active=true before any output 1379ms
- recovers an unknown startup target from persisted metadata after daemon restart 2008ms
- allows a stopped Claude worker with a stale thinking flag to be continued 2361ms
- waits for the old native wrapper and final history checkpoint before restoring a fresh App segment 3396ms
- forwards the conversation selection into the first fresh Codex worker launch 2009ms
- forwards the conversation selection into the first resumed Codex worker launch 2442ms
- keeps the native writer alive when the newly selected account grant fails 1637ms
- recovers a legacy tool body only from fresh decrypted native/source bindings 1119ms
- cancels only an unsent, fully stopped candidate (alreadyDelivered=false) 2234ms
- cancels only an unsent, fully stopped candidate (alreadyDelivered=true) 2844ms
- cancels only an unsent, fully stopped candidate (alreadyDelivered=partial-history) 2654ms
- proves persisted antigravity cancellation after daemon restart (live=true, lineage=missing-ready) 2474ms
- proves persisted codex cancellation after daemon restart (live=true, lineage=full-ready) 2661ms
- proves persisted antigravity cancellation after daemon restart (live=false, lineage=missing-ready) 1540ms
- proves persisted antigravity cancellation after daemon restart (live=true, lineage=parent-conflict) 2158ms
- proves persisted antigravity cancellation after daemon restart (live=true, lineage=request-conflict) 1426ms
- proves persisted antigravity cancellation after daemon restart (live=true, lineage=agent-conflict) 2838ms
- proves persisted antigravity cancellation after daemon restart (live=true, lineage=missing-starting) 1698ms
- proves persisted antigravity cancellation after daemon restart (live=true, lineage=missing-receipt) 1909ms
- launches a fresh managed Codex child without inheriting a parent native account audit 1721ms
- reads the exact frozen root archive while archived/busy and rejects a later durable clear 3523ms

## 当前交付状态

- 源码和本机自动化检查已保存；PR 与 CI 状态在后续交付记录中更新。
- 截图需求已询问，尚未收到答复；未采集前后截图，也未为截图搭建环境。
- 尚未执行浏览器端到端、原生手机或用户当前设备验收；没有将组件模拟测试称为真机验收。
- 未重启或替换当前 daemon，未发布生产 Web、production OTA、APK 或 npm 包。后续执行端需要加载新 CLI 才能使用 daemon 缓存/预热。
- Keychain 单独变更且账号配置文件/环境未变化时，元数据指纹无法保证立即识别；仍依靠按需过期原生刷新，未声称该边界已验证。
- 本次只有共享 JS 与 CLI/schema 变更，没有原生依赖、权限、runtime 或 APK 身份变化。PR preview OTA 由已有 CI 构建，不重复本机发布；手机实际加载另验。

原始日志在本 worktree 的 ignored `packages/happy-app/test-results/antigravity-catalog/`；没有把日志或凭据写入共享 Skill。
