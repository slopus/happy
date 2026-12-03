# 上下文交接分隔条

## 来源与范围

用户提供的 T3 Code 截图决定交接条的构图：居中标题、交换图标、两端品牌图标和模型名称，以及左右细分隔线。用户提供的 Paws 截图和原 `ConversationTranscript` 组件是底稿。直接复用原列表、主题、字体和 `CodingAgentIcon`；只替换带交接端点的边界，不调整消息、背景皮肤或输入区域。

端点各自从所属会话的 `metadata.models` 读取显示名，未命中时保留模型 code；源会话未加载时显示破折号，不猜测型号或执行器。旧版接续边界、只读旧记录和等待交接提示保持原条件。

## 验证（2026-12-03）

- 132 项相关回归通过：`continuationTranscript.test.ts` 及三个 `ConversationTranscript` 套件。新增断言覆盖两端同 code、不同目录的名称隔离，以及缺失源与未知型号的回退。
- `pnpm --filter happy-app typecheck` 通过。
- `pnpm --filter happy-app export:web` 通过。
- 独立代码审阅未发现阻塞问题。
- Ego 中运行实际 `ContextHandoffDivider`、React Native Web、品牌资产和字体；仅用适配层提供翻译及主题颜色，数据为公开演示值。检查浅色、深色和 `ginghamDark`，每种主题分别用 960px/320px 容器展示普通型号、长自定义名称、缺失源及等待提示，共 18 个边界。所有子元素均处于所属边界内；左右细线等宽，320px 时仍各有 12px；实际计算文字颜色随主题变化。这是组件 DOM/几何验证，不代表完整 App、原生 Android、屏幕阅读器或用户原设备验收。
- 首轮窄容器中的细线被压到 0px，已增加 12px 下限并重新验证上述所有组合。
- 截图已询问，尚待用户回复；没有采集、发布或上报截图。截图不作为默认合并门禁。

## 发布边界

共享 React Native 代码，无原生依赖、权限、图标包或 runtime 变更。合并后按既有 CI 分别核验 Web 与适用 OTA；源码检查和制品发布不能替代用户当前设备加载后的检查。
