# 设置页面前端设计与交互约束规范

适用范围：Paws PC Web 设置弹窗及所有设置类子页面（`sources/app/(app)/settings/**`、`sources/components/desktopSettings/**` 以及挂载在设置里的业务配置面板，如编程智能体、委派角色、大总管、已归档会话等）。原生移动端沿用相同的产品语义与控件边界，但弹层形态按触控与安全区降级为原生 Sheet/Modal，不照搬 Web 指针与 Portal 细节。Tauri 不在支持范围内。

核心原则：**配置项的展示与选择必须紧凑、可预期、不挤压页面布局；同类实体不割裂、不纵向堆叠成滚动墙。**

本规范与[主题与视觉基础](theme-and-visual-standard.md)、[浮层与外部点击关闭规范](overlay-interaction-standard.md)配合生效。颜色、间距、圆角与字号继续以当前 Unistyles 主题源码为唯一事实源。

---

## 1. 控件选型强制矩阵

新增或修改任何设置项时，必须先按数据类型与选项规模匹配对应控件，不得临时拼装手风琴或隐藏循环交互。

| 配置语义 | 强制控件 | 适用边界与交互要求 |
| --- | --- | --- |
| 布尔开关 | `Switch`（右侧对齐） | 变更即时生效或明确展示保存中/失败态；不配 `>` 箭头 |
| 2–3 个极短静态互斥枚举 | 右侧 `Segmented` 分段控件 或 `SettingsSelect` | 所有选项必须在当前行宽度内单行容纳且不截断；一旦超长、需附带说明或可能增长，改用 `SettingsSelect` |
| ≥3 项单选、含“代码默认/继承”项、动态拉取选项、设备/项目作用域 | **`SettingsSelect`**（浮层下拉） | 右侧紧凑触发器 `[当前值 ⌄]`，点击弹出 Portal 浮层列表，当前选中带 `✓`；不推挤下方内容高度；移动端降级为原生 Modal Sheet |
| 多选开关集合（如侧栏显示项） | **`SettingsSelect` 多选模式** | 触发器展示摘要（如 `已开启 3/3 项 ⌄`），浮层内点击逐项切换勾选状态，不关闭菜单直到外点/Escape/再点触发器 |
| 短文本、路径、数值、密钥 | 右侧或块内受控输入框 / Stepper | 明确可见标签，不用 placeholder 充当唯一标签；含未保存草稿时走编辑窗草稿保护 |
| 跳转二级详情页或外部链接 | `Item`（带 `>` 箭头或外链图标） | **`>` 箭头仅表示页面导航或跳转**，绝不用于原地展开或循环切值 |

### 明确禁止的反模式

1. **禁止内联展开替代下拉选择器**：不得在 `ItemGroup` 卡片内通过 `expanded && <View>...</View>` 把单选列表整块展开并顶开下方所有设置项（反例：旧版智能体默认设置、旧版事件音效展开条、旧版委派角色设备/推理强度展开、旧版大总管项目展开）。
2. **禁止无提示“盲点循环”**：不得在带 `>` 或普通 `Item` 行上点击静默循环切换枚举值（反例：旧版外观页的主题模式、Diff 样式、头像风格）。用户必须一次看见全部可选值。
3. **禁止把单选作用域铺成整块纵向行**：跨设备或跨项目切换不得在页面顶部平铺一整组 `Item` 单选行，必须收敛到顶部紧凑 **Scope Bar**（`SettingsScopeBar`）的下拉选择器中。
4. **禁止 `detail` 与 `rightElement` 静默互吞**：一行内需要同时展示“当前选中值/选择器”和“附属操作（如试听按钮、单字段重置 `↺`）”时，必须显式并排渲染，不得靠 `Item` 吞掉当前值导致用户看不到已选状态。
5. **禁止用已失效的旧覆盖值静默改写用户配置**：当本地保存了当前已不可用的历史值时，触发器如实显示该不可用标签，下拉列表不提供该无效项，且未重新选择前不静默覆盖存储值。

---

## 2. 设置面板样式、视觉层级与组件约束

后续所有设置页开发**必须直接复用**以下公共组件，不得在单个设置页里另起一套行样式、下拉按钮样式或卡片圆角体系：

| 界面结构 | 唯一复用入口（样式事实源） | 约束说明 |
| --- | --- | --- |
| 桌面设置两栏弹窗壳、面包屑、侧栏导航 | [`DesktopAppStack.tsx`](../../packages/happy-app/sources/components/DesktopAppStack.tsx)、[`DesktopSettingsSidebar.web.tsx`](../../packages/happy-app/sources/components/desktopSettings/DesktopSettingsSidebar.web.tsx)、[`DesktopSettingsBreadcrumb.web.tsx`](../../packages/happy-app/sources/components/desktopSettings/DesktopSettingsBreadcrumb.web.tsx) | 新设置页接入 `desktopSettingsNav.web.ts` 即可获得统一两栏壳层与搜索；禁止在子页面内重复绘制页面级大标题栏或关闭按钮 |
| 分组卡片容器 | [`ItemGroup.tsx`](../../packages/happy-app/sources/components/ItemGroup.tsx) | 统一承载卡片表面、标题与页脚说明；卡片宽度与 `SettingsScopeBar` 保持同宽左/右对齐 |
| 标准配置行 | [`SettingsRow.tsx`](../../packages/happy-app/sources/components/settings/SettingsRow.tsx) | 左标题说明 + 右紧凑控件 + 覆盖时单字段 `↺` 重置；自动与 `ItemGroup` 配合绘制行间 `hairline` 分隔线（末行自动隐藏） |
| 浮层下拉选择器 | [`SettingsSelect.web.tsx`](../../packages/happy-app/sources/components/settings/SettingsSelect.web.tsx) / [`SettingsSelect.tsx`](../../packages/happy-app/sources/components/settings/SettingsSelect.tsx) | 统一触发器高度（`default` / `compact`）、边框、圆角、右对齐倒三角、浮层边框阴影与选中态 `✓`；禁止各页面手写 `Pressable` 冒充下拉 |
| 顶部作用域筛选条 | [`SettingsScopeBar.tsx`](../../packages/happy-app/sources/components/settings/SettingsScopeBar.tsx) | 跨设备/项目筛选与批量操作入口统一放置于内容区顶部，使用 `size="compact"` 下拉与等高轻量按钮 |
| Master-Detail 双栏实体卡 | 参考 [`CodingAgentsSettings.tsx`](../../packages/happy-app/sources/components/codingAgents/CodingAgentsSettings.tsx) | 单张外框卡片内左右分栏，左栏定宽实体列表 + 右栏详情与参数区，窄屏自动上下堆叠 |

### 视觉层级与主题表面角色（严禁手抄色板或硬编码 hex）

设置面板严格按以下语义角色向当前 Unistyles 主题取色（准确数值以 [`theme.ts`](../../packages/happy-app/sources/theme.ts) 和 [`themePacks.ts`](../../packages/happy-app/sources/themePacks.ts) 为准）：

| 层级 / 元素 | 语义 Token | 视觉约束 |
| --- | --- | --- |
| 右侧设置画布背景 | `colors.groupped.background` | 衬托前景独立卡片；不得改成裸 `surface` 导致卡片融成一片 |
| 左侧导航栏 / 独立分组卡片 / 下拉浮层 | `colors.surface` | 统一卡片圆角与 `colors.divider` 细描边；浮层叠加 `colors.modal.border` 与 `colors.shadow.color` |
| Master-Detail 左栏 / 次级徽标底色 | `colors.surfaceHigh` | 与右侧详情 `surface` 形成克制的明暗层次，不抢主内容焦点 |
| 悬停与按下态 | `colors.surfacePressed` | 覆盖导航项、下拉触发器、下拉选项、重置/次级按钮 |
| 选中与激活态 | `colors.surfaceSelected` | 覆盖当前导航项、Master 选中实体、下拉已选项、展开态触发器 |
| 键盘聚焦环 | `colors.textLink` | 仅 `:focus-visible` 显示，不得移除焦点反馈或用硬编码蓝/焦糖色替代 |
| 标题 / 次要说明 / 分组标题 | `colors.text` / `colors.textSecondary` / `colors.groupped.sectionTitle` | 遵循左文右控信息密度；正文使用 `Typography.default()`，不靠缩字掩盖排版拥挤 |
| 分隔线 / 覆盖标记 / 危险操作 | `colors.divider` / `colors.accent` / `colors.textDestructive` | 卡片内相邻行保留 `hairline` 分隔线；已覆盖实体可用圆点或 `↺` 提示；删除类操作必须使用危险色 |

### 视觉克制红线

- **克制图标使用**：普通设置行（开关、下拉、文本选项）**不添加 29px 彩色装饰图标**。仅当图标承担实体识别职责时保留（如 Agent 品牌图标、第三方服务商 Logo、设备/项目缩写徽标）。
- **单字段重置（`↺`）优先于整页清空**：支持继承默认值或代码默认值的配置行，仅在存在用户覆盖时在控件紧邻左侧显示单字段 `↺` 重置按钮，避免无覆盖时产生视觉噪音。
- **严禁硬编码色值**：设置页组件及样式中禁止出现 `#5856D6`、`#FF9500`、`#FF3B30` 等字面量 hex；明暗态及至少一个非默认深色主题（优先 `ginghamDark`）必须无默认焦糖暖色残留。

---

## 3. 作用域条与 Master-Detail 布局规则

- **顶部作用域条（`SettingsScopeBar`）**：当页面数据受「设备（Machine）」或「项目（Project）」维度影响时，统一在内容区顶部放置单行紧凑作用域条（如 `位于 [设备 ⌄]`、`项目 [所有项目 ⌄] · 设备 [所有设备 ⌄]`）。多条件同时存在时可自动换行，并在筛选结果为空时提供一键重置筛选。
- **复杂实体合并为 Master-Detail**：同一实体的「启停开关 / 安装与版本状态 / 更新动作」与「默认参数配置」不得割裂在两个左侧导航页，也不得把 N 个实体的完整配置纵向堆成长墙。宽屏桌面（内容宽度 ≥ 680px）采用 **Master-Detail 双栏卡片**（左栏实体列表 + 状态 + 开关，右栏选中实体的操作与参数配置）；窄屏与原生移动端自动退化为紧凑实体选择器 + 详情区，保留完整功能与测试语义。
- **列表页的可筛选与可批量管理**：历史/归档类设置页（如「已归档会话」）须支持按核心维度（项目、设备）下拉筛选，并在需要批量清理或恢复时提供显式「选择」模式与带确认保护的批量操作栏。

---

## 4. 浮层下拉的关闭、层级与键盘闭环

`SettingsSelect` 属于[浮层与外部点击关闭规范](overlay-interaction-standard.md)中的**临时非模态选择器**，Web 端必须同时满足以下行为：

1. **防裁切 Portal 挂载**：浮层面板不得受 `ItemGroup` 的 `overflow: hidden` 或内部 `ScrollView` 裁切；桌面设置弹窗内优先 Portal 挂载至所属 `[data-testid="desktop-modal-root"]`（弹窗外回退至 `document.body`），采用 `position: fixed` 锚定触发器并随视口空间不足自动向上翻转与左右夹紧。
2. **互斥展开**：同一页面同时只展开一个 `SettingsSelect`；打开第二个下拉时自动关闭前一个。
3. **外点与重复触发**：复用 `useWebPopoverDismiss`，内部边界包含触发器与 Portal 面板；再次点击原触发器一次收起且不重开；外部点击只收起当前下拉，不阻断外部目标的正常交互与新焦点。
4. **Escape 单层消费**：下拉展开时按 `Escape`，必须在捕获阶段同时拦截 `keydown` 与匹配的 `keyup`（与 `DesktopSettingsSidebar` 保持一致），**只关闭下拉菜单，绝不穿透关闭外层设置弹窗**；输入法组合态不触发关闭。
5. **键盘与焦点**：触发器暴露 `aria-haspopup="listbox"` 与 `aria-expanded`；展开后支持 `ArrowDown` / `ArrowUp` / `Home` / `End` / `Enter` / `Space` / `Escape`；按 `Escape` 或单选完成关闭时将焦点返回触发器，点击外部控件关闭时不抢走外部焦点。
6. **滚动与销毁清理**：窗口缩放或容器滚动时重新校准位置（锚点离开视口时收起）；组件卸载、切路由或切换设置分组时清理所有监听与打开态。

---

## 5. 新增或评审设置页的最小验收清单

| 检查项 | 通过标准 |
| --- | --- |
| 控件选型 | 页面中不存在内联手风琴式下拉、盲点循环切值、或纵向平铺的设备单选组 |
| 浮层与层级 | 打开下拉后外点关闭、再点触发器收起、按 `Escape` 仅关下拉不关设置弹窗、打开第二个下拉自动关闭第一个 |
| 键盘与无障碍 | 触发器具备可读名称与 `aria-expanded`；支持方向键选择与 `Enter` 确认；覆盖项单字段重置可达 |
| 主题覆盖 | 源码无硬编码 hex；在浅色、深色与 `ginghamDark` 下普通/hover/选中/焦点表面与分隔线清晰 |
| 窄屏与移动端 | 宽屏 Master-Detail 与作用域条在窄屏/原生端可完整操作、无横向溢出或按钮不可达 |
| 异常与空态 | 离线、加载中、无数据、筛选结果为空（带重置入口）、已失效历史覆盖值均有明确反馈 |
