# Web / OTA 发布优化

## 自动 OTA 的范围

`scripts/classify-ota-impact.cjs` 是 preview / production 的共同判定入口。它在安装依赖或导出 Android bundle 前运行，无需额外依赖。

| 改动 | 自动 OTA |
| --- | --- |
| 仅 `.web.ts` / `.web.tsx` / `.web.js` 等平台实现，或 App 的 `public/` Web 资源 | 跳过构建与上传 |
| 仅文档、类型声明、测试、E2E、开发演示或发布工具 | 跳过 |
| 手机代码、共享 `.ts` / `.tsx`、共享资源，或与 Web 文件混合 | 合并 `main` 后自动发 production；PR 预览改为按需触发 |
| package、lockfile、原生目录、plugin 或 runtime 等敏感配置 | 沿用兼容性门禁，跳过 OTA 并明确提示匹配原生包 |
| `ota-preview.yml` 手动 `workflow_dispatch` | 带 `pr_number` 或分支 diff 时默认仍执行兼容性判定，拒绝 fork PR，默认 `--skip-latest`；仅显式 `allow_native_override=true` 才越过原生门禁 |

### 按需预览与零整包下载验收

- `ota-preview.yml` 仅在 PR 添加一次性标签 `ota-preview`（受理后自动移除）或 `workflow_dispatch` 时运行；同一 `pr_head_sha` 已有通过校验的预览版本时自动复用，跳过重复 `expo export` 与上传。
- `publish-ota.js` 上传后核对 OSS 服务端 `Size + ETag`，并在切换 `latest.json` 前对公开主包 URL 做 0 字节正文 `HEAD` 探测，将 `bundleSha256 / bundleSize / bundleEtag / manifestSha256 / ciRunId` 写入 `meta/*.json` 与 PR/commit 评论。
- 所有 Agent 统一通过 `pnpm ota:verify` 核验可信 CI Run、不可变 manifest/meta 与主包 `HEAD`，常规验收不再把完整 JS 主包从公网下载回本机。

组件名含 Desktop 或 JSX 里有 `Platform.OS === 'web'`，都不能证明共享模块在手机初始化时没有影响。Web 专用实现应放在 `.web.*` 文件，原生入口通过平台文件隔离；不要为了跳过 OTA 给共享目录加宽泛白名单。历史上同时改过 `SidebarNavigator.tsx` / `GoalBoardButton.tsx` 的提交仍会保守归为共享变更。

Git diff 使用 `--no-renames` 同时检查删除和新增路径，防止把移动手机实现到 `.web` 错当成对手机无影响。缺失或不可用的比较提交会令判定失败，不会继续发布。

## 自动 Web 生产部署的增量判定

`web-production-deploy.yml` 保留 `on.push.branches: [main]`，不在 GitHub 事件层使用 `paths` 过滤：因为工作流启用了 `PAWS_WEB_SKIP_SUPERSEDED=1`，如果 Web 提交 `A` 在排队/上传期间被随后的非 Web 提交 `B` 取代并放弃切换 OSS，直接用 `paths` 过滤掉 `B` 会导致 `A` 静默漏发。

相反，`scripts/classify-web-impact.cjs` 在 `concurrency: paws-web-production` 串行队列内、`Guard exact merged main revision` 之后与 `Install pnpm` 之前运行（无需 `pnpm install`、SSH 或 Aliyun CLI）：

1. 读取公开 OSS 标记 `web/current/.paws-release-revision` 获取当前线上实际生效的 40 位 SHA（`<live_sha>`）。
2. 在本地完整 Git 历史中校验 `<live_sha>` 是 `HEAD_SHA` 的祖先，并用 `git diff --name-only --no-renames -z <live_sha> <HEAD_SHA>` 取得全部增量变更路径。
3. 采用 **fail-closed（保守放行）** 规则：仅当全部变更均命中已验证不影响 Web 构建/入口的非 Web 路径（如 `packages/happy-cli/**`、`packages/happy-server/**`、其他独立非 Web workspace 包、`docs/**`、`*.md`、测试/E2E、原生构建目录、非 Web workflow 及 OTA-only 脚本）时才跳过构建、上传与服务器切换，并输出 `Paws Web deployment skipped (no Web impact)` summary。
4. 以下情况一律保守执行完整 Web 生产部署：`workflow_dispatch` 手动触发、线上 marker 不可达或格式非法、`<live_sha>` 等于 `HEAD_SHA`（重跑失败任务）、`<live_sha>` 非当前祖先、Git diff 失败，或变更包含任何未知路径、Web/Canvas/Bots/happy-wire 代码、`app.config.js` / `ota-runtime-config.js`、依赖锁文件或部署/Caddy 脚本。

## 完整 Web release 的复用

上传前读取 `web/current/.paws-release-revision`，将它作为候选来源。在上一份不可变 release 中，大小和单对象/已知分片 ETag 均与本地内容一致的文件，通过 OSS 服务端批量复制到新 SHA 目录；变化或缺失的文件才从 Runner 上传。

来源标记缺失或格式不可用时退回完整上传。OSS 列举/读取失败不会被伪装成“对象不存在”。同 SHA 目录中已有内容不同仍然拒绝覆盖；复制后的全部对象仍做校验。复制中断可通过已有目标对象校验继续补齐，复制内容损坏会在公开资源更新和正式入口切换前失败。

新目录仍保留完整版本，可用于独立校验、原子切换和回退；不会把旧资源删除，也不会将上传完成当作正式激活。日志分别统计 Runner 上传、OSS 内复制、目标目录已有复用的文件数与字节。

```sh
node --test scripts/classify-ota-impact.test.cjs scripts/classify-web-impact.test.cjs scripts/ota-delivery-workflows.test.mjs scripts/pr-feature-context.test.cjs packages/happy-app/scripts/publish-ota.test.mjs packages/happy-app/scripts/verify-ota.test.mjs scripts/upload-web-assets.test.mjs scripts/deploy-web.test.mjs scripts/web-production-deploy.test.mjs
```

这些测试使用本地 Git 仓库和 OSS CLI 替身，验证判定及对象校验/复制/失败边界。实际云端耗时改善必须在优化合并后的生产 workflow 中另行测量，不能把本地替身耗时当作上线收益。


## 项目画布的两个已批准入口

正式主入口保持 `https://47.115.228.20:8443`。用户于 2026-11-28 特别授权的既有
次要入口 `https://121.43.32.242:8443` 使用同一份 `web/releases/<sha>/`，没有
新增存储、付费服务或第二次 Web 构建。许可预检逐一检查真实 hostname，运行时只对已通过
许可的精确 origin 注入画布配置，禁止把其他端口或相似主机名带入范围。

两个 origin 的 `/dsh-image-canvas/<sha>/<allowlisted-file>` 均由 Caddy 同源代理到
OSS，保留 iframe、图片 blob 与 CSP 的原有关系。JS/CSS 使用压缩，字体及其他静态文件
沿用不可变缓存；跨 Web 提交的相同文件继续通过已有 OSS 内容校验与内部复制复用。
不存在或不允许的画布路径返回 404，不回落到主 SPA HTML。

同一 main workflow 先完成主入口部署与验收，再独立配置和验收次要画布代理。次要失败
必须明确呈现为失败；次要代理有独立备份和回滚，不撤掉已验收的主入口。若现有 CI 公钥
尚未安装到次要主机，从 `paws-web-deploy-public-key` artifact 取公钥经授权安装；不复制
个人私钥、不关闭 SSH 主机校验，也不打印许可或私钥。浏览器核心操作仍须从用户当前设备
实际验收，HTTP 字节校验不能替代这一步。
