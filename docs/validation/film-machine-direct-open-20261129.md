# 影片工程机直达正式实现验收

日期：2026-11-29
分支：`feat/film-direct-open`

## 用户 Case

| Case | 结果 | 证据 |
| --- | --- | --- |
| 从项目产物打开影片 | pass（隔离测试） | `MotionArtifactPanel.test.tsx`：打开动作标为「打开影片工程机」，仍先验证工程身份，再发起打开请求 |
| 影片工程机不自动打开文件管理 | pass（代码与组件测试） | `SessionFileWorkspaceProvider.test.tsx`：打开请求关闭文件工作区并产生 `motionProjectRequest`；`SessionView` 将其渲染到右侧 `MotionWorkbench` |
| 直接工作台可关闭/收起 | pass（代码路径） | 桌面/抽屉关闭动作先执行 `prepareLeave`，成功后清理直达请求；工作台自身关闭也清理抽屉状态 |
| 未保存内容保护 | pass（隔离测试） | provider 的 leave guard 拒绝时不切换影片；选择器保持打开并显示未保存提示 |
| 会话切换隔离 | pass（隔离测试） | provider 以会话变更清理直达请求，不把影片工作台交给下一条会话 |
| 文件入口保持独立 | pass（代码路径） | 影片入口调用 `openMotionProject` 直达工作台；文件查看仍由独立的文件入口和文件工作区路径处理 |

## 实现路径

```txt
MotionArtifactPanel
└─ motionWorkbenchRegister
   └─ FileWorkspaceContext.openMotionProject
      ├─ resolveSessionFilePath + root 校验
      ├─ await prepareLeave()
      ├─ 关闭文件工作区视觉面板
      └─ motionProjectRequest
         └─ SessionView
            └─ 右侧/抽屉 MotionWorkbench
```

`MotionWorkbench` 继续使用原有绑定、资源读取、标注和导出链路；这次只改变打开宿主，不复制工程或修改影片数据。

## 测试

- `pnpm --filter happy-app exec vitest run sources/-session/SessionView.agentSpace.test.tsx sources/components/fileWorkspace/SessionFileWorkspaceProvider.test.tsx sources/components/motionWorkbench/MotionArtifactPanel.test.tsx`
- 结果：3 个文件、128 项通过。
- `git diff --check`：通过。
- `pnpm --filter happy-app typecheck`：当前仓库 Expo Router 生成类型缺失，整体退出码 2，报告 107 个既有路由类型错误；本次新增直达逻辑未产生新的错误行。该环境问题需单独修复，未将其伪装为本功能通过。

## 浏览器与交付边界

本地 Metro Web 已成功打包。Ego 打开 `http://127.0.0.1:8081/` 后进入 Paws 登录页；当前浏览器会话没有可用登录态，因此无法在真实会话中完成影片选择与工作台的线上 E2E。本次没有部署正式 Web、没有修改生产数据，也没有声称浏览器 E2E 已通过。
