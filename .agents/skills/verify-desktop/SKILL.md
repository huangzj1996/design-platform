---
name: verify-desktop
description: 在真实 Electron 窗口中验收 Design AI 桌面设计编辑器。修改或排查设计稿保存重开、画布与选区、图层树与属性检查器、撤销重做、MCP 或内置 Agent 时使用。用 Playwright 复测用户路径和截图，用 electron-driver 探查新交互，保留操作、画面和磁盘证据。
---

# 验证桌面设计编辑器

先读[功能地图](features/README.md)，选出本次变更涉及的入口和断言。按仓库 [AGENTS.md](../../../AGENTS.md) 和[桌面测试指南](../../../docs/desktop-testing.md) 工作。下面的命令都在仓库根目录执行。

## 启动（Launch）

需要可交互的桌面、Node.js 26、仓库指定的 pnpm 和已安装的工作区依赖。手动新建的工作树仅在尚未初始化时执行 `node --run setup:worktree`。无需启动开发服务器、下载浏览器或登录模型服务。

```powershell
pnpm build:driver
if ($LASTEXITCODE -ne 0) { throw '测试构建失败' }
node .agents/skills/verify-desktop/scripts/run.mjs
```

无参数时运行[连续操作用例](../../../apps/desktop/test/playwright/journey.e2e.spec.ts)。从空主页新建，绘制画框，等自动保存，分别从画布和图层树重选，改宽度，撤销重做，保存、关闭并从最近使用重开。成功时同一画框从 200 × 140 变为 240 × 140，磁盘文件与重开后的属性一致。进程随测试退出。

- [Playwright 夹具](../../../apps/desktop/test/playwright/desktop.ts)用 `apps/desktop/out/playwright/build/main.cjs` 启动真实 Electron，窗口内容为 1200 × 720，设备缩放系数为 1。每例新建临时目录 `design-ai-playwright-*`，分别用 `--user-data-dir` 指向 `profile`、`DESIGN_AI_PROJECT_DIR` 指向 `projects`。首次打开无需预置设计稿。
- [测试配置](../../../apps/desktop/scripts/test-profile.mjs)从本机回环地址分配首选端口，重启沿用该配置。MCP 实际地址以本窗口「MCP 设置」为准。测试实例的数据相互隔离，但构建目录共用。按仓库配置串行执行，源码变化后先关测试窗口，再重新构建。勿接管日常使用的窗口。

## 只读体检（Doctor）

遇到异常先确认窗口归属。在无参数流程中，第一步自动检查启动进程存活、渲染进程属于本实例、主入口与渲染页来自当前仓库的 `apps/desktop/out/playwright/`，并核对两个临时路径。新实例要等 `home-empty` 可见、`home-create` 可用才开始。只读检查失败时先查 `stdout.log`、`stderr.log` 和失败截图。

使用 electron-driver 时，先看 `start_app({})` 返回的 `url` 和 `screenshotsDir`，再将以下代码作为 `js` 参数传给已启动实例的 `eval_main`。

```js
return {
  pid: process.pid,
  entry: process.argv.find(s => s.endsWith('main.cjs')),
  profile: electron.app.getPath('userData'),
  projects: process.env.DESIGN_AI_PROJECT_DIR,
  windows: electron.BrowserWindow.getAllWindows().map(w => w.webContents.getURL())
}
```

确认入口为本仓库的测试构建，窗口指向 `renderer/main_window/index.html`。两个目录应在同一个临时目录下，父目录名与截图目录上一级的 `design-ai-driver-*` 一致。初次启动再调用 `wait_for_selector({"selector":"[data-testid=home-empty]"})` 和 `snapshot({})`，确认有「新建设计稿」。操作中复查当前页面的预期控件，不要求回到空主页。

涉及 MCP 时，核对「运行中」、本窗口显示的地址（`127.0.0.1` 上的 `/mcp`）、客户端和目录权限。无凭据返回 401 仅说明接口拒绝匿名访问，授权后还应以 `list_directories` 核对可见目录。发现非测试目录、旧构建或不明窗口就停止操作，按下方流程清理自己启动的实例。

## 操作与辅助脚本（Drive / Helpers）

[run.mjs](scripts/run.mjs) 调用本地 Playwright CLI。已构建且源码未变时，可直接传入 [Playwright 目录](../../../apps/desktop/test/playwright) 中的用例文件名，多个文件以空格分隔，`-g` 筛选标题。每次调用分配独立证据目录。

```powershell
node .agents/skills/verify-desktop/scripts/run.mjs frame.e2e.spec.ts shapes.visual.spec.ts
node .agents/skills/verify-desktop/scripts/run.mjs mcp-tasks.e2e.spec.ts -g '同一路径重建|共享会话和编辑锁'
node .agents/skills/verify-desktop/scripts/run.mjs mcp-login.e2e.spec.ts agent.e2e.spec.ts
```

- 先跑对应地图里的真实路径。无参数用例只覆盖上述连续操作。需要扩大范围时，先确认没有开启 `DESIGN_AI_LIVE_CODEX` 或指定成品路径，再用 `pnpm test:e2e`、`pnpm test:visual` 或 `pnpm test:desktop` 自行构建并测试。默认结果目录 `apps/desktop/out/test-results/` 会被下次运行复用，复测前把所需证据另存。
- 对新交互，先执行 `pnpm build:driver`，成功后调用项目的 `electron-driver.start_app({})`，做体检，用 `snapshot` 找控件，优先用角色、名称和 `data-testid`。绘制画框时依次用 `click` 选择 `[data-testid=home-create]`、`[data-testid=sidebar-tab-layers]`、`[data-testid=tool-frame]`。仅画布手势使用经确认的坐标，`drag` 传 `fiberFallback: false`。用 `screenshot({"name":"frame-selected"})` 取证。无交互工具时，`pnpm test:driver` 可跑相同驱动的固定冒烟流程。
- React 控件交互用 React Testing Library 补查，如 `pnpm exec vitest run apps/desktop/test/undo-redo.test.tsx`。编辑规则用 `pnpm test:property` 运行 fast-check。随机失败保留 seed、path 和最小反例。两者均不替代真实窗口验收。

## 证据（Evidence）

`run.mjs` 在 `apps/desktop/out/verify-desktop/` 下为每次运行建独立目录并打印绝对路径。该目录由 Git 忽略。按入口注明操作、预期、实际、证据路径和未覆盖项。

| 文件 | 核查内容 |
| --- | --- |
| `run.json`、`stdout.log`、`stderr.log` | 提交、工作树是否有改动、Node 版本、调用参数、退出码、实际执行或跳过的用例 |
| `results/` 下的 `trace.zip`、`01-home` 至 `07-reopened` 的 PNG 和 ARIA 快照 | 无参数流程的动作、界面和可访问名称。用 `pnpm exec playwright show-trace` 后接追踪文件的完整路径检查各步操作与断言，画面见同目录 PNG |
| `02-auto.json`、`05-saved.json` | 清理前从临时项目复制的设计稿，按同一元素 ID 对照磁盘尺寸和界面 |
| `screenshots/`、`results/` 下的失败附件 | 已有用例按需生成的截图、失败上下文和差异图。普通用例通过时可能只有运行日志 |

只从用户界面或公开客户端发起操作，核对磁盘、重开结果或另一客户端读到的状态。不要直接改内存、调用组件处理器或写目标文件来构造成功。只在已有外部边界替代系统选择框、模型进程等，说明替代范围。声称无写入、无外发时要观察文件、请求或调用记录。缺少前提就记录失败及缺失项，不放宽断言，不用更新截图基准消除差异。

缺陷回归先在修复前运行同一输入和断言，记录版本、命令、预期与实际值。若已经修改，在隔离环境复查旧版本。修复后重跑并补查共享入口。编译失败、无关超时或跳过都不能作为复现或通过的证据。

## 清理（Cleanup）

- Playwright 夹具在成功和失败后都关闭自己的实例并移除临时数据。每次运行后核对退出码、实际通过数和证据文件。无参数流程还在夹具退出后检查临时根目录已消失，成功后确认最后一张截图与两份 JSON 仍能打开。
- 手动探查时在 `finally` 中调用 `stop_app({})`，失败重试前也要调用。核对体检记录中的临时目录已移除。只处理本次创建的实例，禁止按进程名批量结束 Electron 或清空共享临时目录。
- 保留本次证据和 `apps/desktop/.electron-driver/` 下的截图及调用日志。驱动会记录参数，禁止传入密钥、真实稿件或令牌。分享日志、截图和追踪前检查敏感信息。功能入口变化后用 `$maintain-verification-skill` 更新地图并实际复测。
