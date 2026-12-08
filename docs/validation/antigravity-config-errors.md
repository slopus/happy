# Antigravity 配置切换错误提示

## 问题与修改

运行中的 Antigravity worker 会拒绝 `setAcpConfig`，返回业务错误
`Session must be idle to change configuration`。RPC 传输成功后，客户端原先直接把这个
错误对象按成功配置解析，导致 `configOptions` 缺失的 Zod 诊断覆盖了真正原因。

客户端现在先识别业务错误，忙碌拒绝在简体中文下显示“会话必须空闲才能修改配置”。
无效成功响应及未确认的型号／强度使用可读提示，其他执行端错误继续传达其原因。
模型和强度仍须由 worker 确认后才保存，失败保留原选择并释放配置等待状态。

沿用原弹窗、选择器、主题及关闭行为；没有新增输入区内容、布局或排队机制。
本次不改变执行端空闲限制、原生依赖、权限、包名、OTA runtime 或频道契约。

## 验收 Case

| Case | 通过标准 | 证据 |
| --- | --- | --- |
| C1 运行中切换模型或推理强度 | 显示指定中文提示，保留选择，解除等待状态，允许稍后重试 | 真实 `sessionSetAgyConfig` 与 `useAgyConfig` 集成回归；传输返回忙碌业务错误 |
| C2 无效或未确认响应 | 显示可读错误，不暴露内部 schema 信息，不保存未确认配置 | 配置操作及 hook 回归 |
| C3 空闲切换 | 模型和强度分别得到原生确认及一致的会话元数据 | Mac mini 当前正式 daemon 新建专用 Antigravity worker 的真实加密 RPC；测试会话已归档 |

C3 通过既有 `setAcpConfig` 接口完成，未发送模型推理消息、修改用户原会话或重启 daemon。
原始会话身份、精确参数、时间和清理结果由 Happy OPS 本任务的私有诊断报告导航；不公开凭据或用户会话。

## 自动检查与复跑

以下 81 项回归及 App 完整类型检查通过：

```sh
pnpm --filter happy-app exec vitest run \
  sources/sync/ops.agyConfig.test.ts \
  sources/hooks/useAgyConfig.rpc.test.tsx \
  sources/hooks/useAgyConfig.test.tsx \
  sources/sync/ops.permissionMode.test.ts \
  sources/sync/ops.conversationPreparation.test.ts \
  sources/utils/otaRuntimeConfig.test.ts
pnpm --filter happy-app typecheck
```

## 证据边界

传输桩、真实操作与 hook 的集成回归验证了中文错误内容、失败不写入及空闲重试行为，
真实 RPC 验证了原生空闲配置切换；二者不能替代手机实际加载和原生弹窗验收。
本机 ADB 设备列表为空，未在用户安卓手机验证包名、Update ID、下载／重载或原生交互。
没有采集前后截图或录像，没有将模拟回归描述为实体手机通过。

发布由 PR preview 与合并后的既有 main CI 执行，具体版本和逐目标结果继续归同一私有报告。
