# 回复旁的一键跨 Agent 接力

## 约定与实现

用户已确认：仅最新已完成回复显示入口，隐藏当前 Agent，单击直接切换并发送，PC Web 与移动端一起支持；不可用的 Claude Code 保留灰色入口。显示短句“接着上面的回复，你怎么看？”，底层要求结合上下文补充视角、盲点或深入展开。

按钮位于回复动作条中，沿用 CodingAgentIcon、DesktopShortcutTooltip 和当前主题语义色。桌面常显最新回复入口并支持键盘提示；原生按钮为独立 44×44 点击区域。输入区域没有新增常驻内容。

显式目标提交复用现有 in-chat 交接、独立恢复副本、durable submission 与 ACK 去重。执行中的回复、权限请求、已排队消息、旧历史窗口、失败、离线、手动暂存切换和只读来源均不提供接力。保存恢复副本期间再次核对回复、目标启用状态及 Codex 账号绑定；旧回调与连点不能重复提交。

接力使用独立的系统生成消息，不读取或清空用户草稿。逻辑会话的 mounted owner 保留临时草稿作用域，接力后执行会话重建时恢复正在输入的文字与附件；文字同步写入快照，附件变更同步回 Web 会话草稿，避免重开丢失或复活。此临时作用域不新增全局缓存或持久附件服务，退出整个逻辑会话后仍沿现有持久化边界。

## 验收记录

2026-12-04，基线 992b1ff7c，功能源码 4d9a1424f，独立 sibling worktree。用户明确允许本次候选前端连接既有正式服务，测试完成后仅清理本轮数据。

| 项目 | 结果 | 证据范围 |
| --- | --- | --- |
| 接力、去重、失败恢复、短文案、目标配置变更 | 通过 | 共享 hook、真实 App submission adapter/spawner 与持久恢复回归 |
| 最新回复、忙碌、历史窗口、权限/队列、只读 | 通过 | SessionView、MessageView、Transcript 组件回归 |
| 草稿/附件跨重建与 Web 重开 | 通过 | 同步 store、真实 Web 附件 hook 回归；未代表原生实际命中 |
| 相关测试 | 通过 | 12 文件、502 项 |
| TypeScript | 通过 | happy-app typecheck |
| Web / Android bundle | 通过 | development Expo 双端 export；未构建 APK |
| 独立代码审查 | 通过 | 发现的附件草稿分歧已修复；补充目标配置变化再核验 |
| 完整候选 Web / 真实模型接力 | 通过 | 在线 Mac mini，Codex→AGY→Codex，3 条用户消息与 3 条完成回复；原链接保持 |
| 上下文 / 展示 / 最新回复入口 | 通过 | AGY 复述未出现在首条回答中的较早口令；两条短接力气泡；只在最新回答显示其他 Agent |
| 实际草稿 / 附件 / 刷新 | 通过 | 文字和未发送 TXT 跨两次交接保持；反向点击后继续输入仍保留；主动移除附件后刷新，当前 Codex、历史与文字保持且附件不复活 |
| 390px 窄屏 Web | 通过 | 页面无横向溢出，接力按钮 elementFromPoint 命中；不能替代原生设备 |
| 真实连点边界 | 局部通过 | 首次受理后原入口移除，未新增重复消息；两次底层 RPC 均实际派发的并发场景未测，重入锁另有自动回归 |
| 手机原生 / Claude 不可用实态 | 未执行 | 无已连接 Android 设备；本机 Claude 被声明可用，灰色禁用分支仅由组件回归覆盖 |
| 测试清理 | 通过 | 三个本轮会话逐个 404；专属目录无执行进程；候选认证移除、正式登录保持；浏览器任务空间与本机 HTTP 服务已关闭 |
| 前后截图 / 实测关键帧 | 前后对比未采集，关键帧已交付 | 实测关键帧按同一 session/run 发送到 Happy Skills；含业务侧栏的原图不公开提交 |
| PR 预览 / 正式发布 | 预览制品已核验，正式未发布 | PR preview manifest/meta、测试合并来源与实际主包 SHA-256 一致；手机未加载；未合并或发布 production |

回归命令：

```bash
pnpm --filter happy-app exec vitest run \
  sources/hooks/replyRelayDraft.test.tsx \
  sources/hooks/useSessionAgentComposer.web.test.tsx \
  sources/hooks/useSessionAgentComposer.native.test.tsx \
  sources/hooks/useSpawnSession.test.tsx \
  sources/hooks/useSpawnSession.conversation.test.tsx \
  sources/sync/conversationSubmissionRuntime.test.ts \
  sources/components/MessageView.forkActions.test.tsx \
  sources/components/ChatList.streaming.test.tsx \
  sources/components/ConversationTranscript.pagination.test.tsx \
  sources/-session/SessionView.agentSpace.test.tsx \
  sources/-session/SessionView.hydration.test.tsx \
  sources/utils/otaRuntimeConfig.test.ts
pnpm --filter happy-app typecheck
APP_ENV=development pnpm --filter happy-app exec expo export --platform web --platform android --output-dir /tmp/paws-reply-relay-export
```

实测使用实际候选完整 App、现有账号/服务与在线执行机，未启动隔离后端或替换 CLI。过程中没有观察到模型工具调用；未提交输入框保留的草稿或 TXT 附件。归一化消息 ID 在整页刷新后重建，验收应重新观察并用当前控件语义/前缀定位，不能等待旧 document 中的完整 ID。测试清理进行中的根对象短暂可读，最终页面完成后逐一读回三对象均为 404。

本次仅修改共享 JS，无 native、图标、权限或 package/channel/runtime 变化。后续发布可沿既有兼容 OTA，无需因本次改动重建 APK；实际发布和当前设备验收另行记录。
