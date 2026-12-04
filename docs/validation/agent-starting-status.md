# Agent 启动状态验收

用户要求参考 T3 Code 的品牌图标与明确启动文案，删除会话顶部切换横幅。复用现有会话框架、CodingAgentIcon、阅读宽度与当前主题，不增加输入区内容。原参考与截图均由用户提供；未采集前后对比截图，需求已询问、待回复。

## 实现与检查

| Case | 通过标准 | 已有证据 |
| --- | --- | --- |
| Startup | 从切换开始即在最新聊天末尾显示目标 Agent 图标和启动文案；无顶部横幅 | 真实 activity store 的组件回归；SessionView 的空源与 reservation 前集成回归 |
| Recovery | 未知回执可确认/重试，明确失败说明需要恢复；同次恢复不接受重复点击 | 组件的 async recovery 回归；原 durable runtime/queue 回归 |
| Ownership | 新请求不沿用旧请求的品牌或重试锁；完成后退出，旧 source 不污染新 target | 请求匹配的 RED→GREEN 回归，独立只读复审 |
| Placement | 普通与 continuation 聊天均只在最新窗口展示；保留历史阅读 | 真实 ChatList/ConversationTranscript 的 Web/Android 分支回归 |

全量 App：714 文件、7,321 项通过。App `pnpm typecheck` 通过；Android runtime 契约包含在已通过的定向与全量集合中。production Expo Web export 通过，实际运行和设备结果仍须在部署后分别验证。

初次全量出现一个布局测试因新组件引入原生 SVG 依赖而无法解析；该布局 fixture 按既有隔离方式 mock 启动状态表面，启动与恢复行为由独立真实组件测试覆盖。修复后重新全量通过，未删除断言或放宽测试。

独立评审发现“缺本地 ownership 被误写成失败”和“同 source 的旧 activity 被用于新 request”两个边界，均修复并取得 RED→GREEN 证据；复审无剩余实质问题。未改发送权限、消息身份、恢复 API、worker 或服务器协议，没有新增查询循环。

## 交付边界

以上为源码、组件与构建证据。前后对比截图尚未获要求；正式 Web、现有 CI 的 preview/production OTA、原用户 Chrome 与实体手机的实际加载，分别以本次发布回执为准，不由这些测试替代。没有新增 native 依赖、权限、包名或 runtime，不需要新 APK。
