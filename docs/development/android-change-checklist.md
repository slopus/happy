# Android 改动检查清单

这份清单适用于 `packages/happy-app` 中会影响 Android 的代码、配置、依赖、界面或数据格式改动。它和 Android OPS、发布规范及项目专用记录配合使用，不能替代真实设备验收。

## 写代码前

- [ ] 说明本次改动涉及哪些范围。选择 JS/UI、原生模块或 Expo plugin、权限、package/runtime、OTA、网络请求、主题交互、输入格式和发布中的适用项。
- [ ] 读取 `CLAUDE.md` 的 Android 构建与 OTA 章节，以及 Android OPS 的通用基线和当前项目 operation。
- [ ] 确认变体契约仍来自 `packages/happy-app/scripts/ota-runtime-config.js` 和 `ota-runtime-versions.json`。不要在代码、命令或文档中复制另一份映射。
- [ ] 判断是否需要匹配 APK。原生模块、权限、package、runtime、Expo plugin 或原生资源变化必须出匹配 APK。纯 JS 改动才可以只走 OTA。

## 写代码时

- [ ] Android 原生组件只使用 React Native Android 实际支持的属性和 `accessibilityRole`。Web 专用的 `role="listbox"` 保留在 Web 文件中，原生选择器使用项目统一的 `SettingsSelect`。
- [ ] 请求超时使用 `withRequestTimeout` 或同等的 AbortController 实现。共享代码和 Android 代码禁止使用 `AbortSignal.timeout`。
- [ ] 设置页、弹层和主题交互使用语义主题 token。需要检查自适应、深色、浅色、选中态、按下态、弹层关闭和冷启动持久化。
- [ ] 输入框、键盘、返回键和外部点击关闭行为按 Android 交互检查。密码、恢复码、令牌和个人数据不得写入日志、截图、测试报告或命令行参数。
- [ ] 密钥或数据格式解析必须复用统一入口，并保留历史格式。至少覆盖原始格式、带填充格式、分组格式、空格和大小写、非法输入以及会产生歧义的截断输入。禁止靠实际鉴权尝试格式。

## 提交前自动门禁

在 `packages/happy-app` 目录的依赖已安装时运行：

```bash
pnpm typecheck
pnpm test:android-write-gate
```

`test:android-write-gate` 固定包含以下检查：

- Android 静态兼容性扫描
- package、channel 和 runtime 契约
- 主题配色包和设置选择器回归
- 原始密钥、分组备份码和手动恢复回归

如果改动超出这些测试的覆盖范围，应再运行对应的测试文件，并在 PR 中说明原因和结果。CI 会在 Android 应用 PR 和 `main` 上执行这组门禁。

## 运行时验收

下列范围至少需要 API 级别 36 的独立模拟器或实体 Android 设备验证一次，并记录设备、包名、channel、runtimeVersion、更新 ID 和结果：

- [ ] UI、选择器、弹层、输入框、键盘、导航、权限或主题行为
- [ ] 网络请求、超时、重试、取消和离线恢复
- [ ] 账号恢复、密钥格式或本地数据迁移
- [ ] 原生模块、权限、推送、深链或启动流程

验收应包含正常路径、返回或取消、冷启动后的状态，以及适用的错误路径。模拟器通过不能写成实体手机或 TalkBack 已通过。未执行的项标记为“尚未验证”，并写明阻塞原因。

## 发布前

- [ ] 重新核对 APK/OTA 的 package、channel、runtimeVersion 和原生变更边界。
- [ ] APK 改动通过 clean prebuild、架构、签名、权限、完整性和安装验证。
- [ ] JS-only 改动通过 `pnpm ota:verify --commit <merge-sha> --channel production --check-latest`，并确认线上更新 ID 和 manifest。
- [ ] 记录回滚入口。OTA 和 APK 的回滚方式分开说明。

## PR 记录格式

PR 描述应保留下面四种状态之一，并在“证据”列写命令、测试文件、设备或报告位置：

| 检查项 | 状态 | 证据 |
| --- | --- | --- |
| 自动门禁 | 已验证 / 失败 |  |
| 运行时验收 | 已验证 / 不适用 / 尚未验证 |  |
| APK 或 OTA | 已验证 / 不适用 / 尚未验证 |  |
| 实体手机和 TalkBack | 已验证 / 不适用 / 尚未验证 |  |

“不适用”必须附一句范围理由。自动化测试、模拟器、发布回执和实体手机验收分别记录，不能互相替代。
