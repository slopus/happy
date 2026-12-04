# Agent 启动状态

用户已明确指定：参考 T3 Code 的 Agent 图标与“正在启动 Antigravity”行，移除 Paws 会话顶部“正在切换 Agent”横幅。参考图为本轮明确上传的图片；原界面、组件和运行状态沿前一轮只读诊断。

采用对话流末尾的轻量状态行，复用 CodingAgentIcon、Typography、当前主题 textSecondary 与阅读宽度。没有卡片背景，不新增输入区内容。起始状态显示目标 Agent；未知回执或刷新后缺少本地 ownership 时显示正在确认启动状态，只有明确失败回执显示需要恢复，并沿原 recoverConversationSwitch 提供重试。进行中的确定操作不开放并发重试。完成后该行消失。

对比方案：保留顶部横幅违背当前要求；把状态塞进输入框会改变已认可的输入区域；采用聊天内容末尾的状态行符合参考与现有 transcript visualBottom 插槽。布局、品牌图标和文案细节由本次实现决定，不记录为用户已逐项验收。

状态沿现有 reservation、durable submission 和本地 operation ownership；只为本地 ownership 补充目标 Agent 展示信息，不改变发送/恢复权限、持久数据或 worker 协议。无法可靠取得目标名时使用 Agent 通用名，不猜源 Agent。原待发草稿和附件保持原契约。

验收：正常启动、未知回执重试、异常恢复、完成收尾；普通与 continuation 聊天均位于最新内容末尾，历史窗口不重复展示；空源会话启动时也可见。主题与窄宽度复用语义样式，屏幕阅读器可获状态且保留重试按钮。共享 RN JS 改动不涉及 native/runtime/APK；Web 和 Android 制品、真实设备分别记录。前后截图已询问，未回复不采集也不阻塞必要验证。
