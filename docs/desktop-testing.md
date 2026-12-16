# 桌面编辑器测试

运行 `pnpm start` 时默认不弹出开发者工具。需要启动时自动打开，可在开发环境设置 `DESIGN_AI_OPEN_DEVTOOLS=1`。加载本地构建的窗口会忽略此设置。

在仓库根目录安装依赖后，按改动范围选择命令。Playwright 使用项目依赖中的 Electron，需要可用的桌面会话，无需下载额外的浏览器。属性测试和组件测试可在无桌面的环境中运行。

## 合并前验收

在有桌面会话的 Windows x64 环境从根目录运行 `pnpm verify:pr`。脚本依次执行提交钩子的检查、工作区构建和类型检查、完整 Vitest、Electron 端到端与截图回归。遇到失败或聚焦的 `.only` 用例时停止。结果写入 `apps/desktop/out/verification-pr.json`。发布前用下方的全量验收补测桌面驱动和安装前的 Forge 成品。两个入口都跳过真实模型。

提交钩子通过 `pnpm lint` 执行 `pnpm check:desktop`，检查 Electron 进程边界，以及桌面包和验收技能内的 `.spec.*` 是否符合 [Playwright 的目录和文件名配置](../apps/desktop/playwright.config.ts)。这一步不启动 Electron。

## 跨入口回归

先从需求推导哪个操作顺序最容易出现“提示成功，结果错误”。在常规套件里用相同输入和断言对照修复前后，保留实际读回的结果。根据改动选择场景。

| 涉及范围   | 改变操作顺序                               | 从另一入口核对                                                             |
| ---------- | ------------------------------------------ | -------------------------------------------------------------------------- |
| 文件与授权 | 在打开原稿之前和之后分别创建硬链接         | 另一客户端不能抢锁。释放后写入授权别名，直接读取两个文件，确认原稿字节不变 |
| 导入与保存 | 首次发送前手动保存，或在首轮运行时首次保存 | 关闭后重开原生稿，核对对话、草稿和已提交内容                               |
| 任务与历史 | 首次进度前停止，或在批次提交后重载         | 检查是否能重发、旧请求是否被拒绝、重开后是否仅保留已提交批次               |

可从 [保存与写入用例](../apps/desktop/test/playwright/agent-save.e2e.spec.ts) 和 [任务互斥用例](../apps/desktop/test/playwright/mcp-tasks.e2e.spec.ts) 开始。模型检查只覆盖探针实际执行的顺序。若变异没有触发预期失败，先核对替身和其他保护条件，单独记录未检出的变异。

## 全量验收

在有桌面会话的 Windows x64 环境中，从仓库根目录运行 `pnpm verify`。脚本按顺序执行以下检查，任一步失败就停止并返回非零退出码。每次运行结束后查看 `apps/desktop/out/verification.json`，其中记录提交、工作区是否有未提交改动、运行环境、各步命令、耗时和结果。失败时按记录中的命令排查，修复后重新运行完整验收。

1. 运行 Lint、属性测试发现检查、格式和拼写检查，然后构建工作区并检查类型。
2. 运行完整 Vitest 套件，其中包含属性测试。接着在真实 Electron 窗口中串行运行端到端与截图回归测试，再运行桌面驱动冒烟测试。
3. 使用 Forge 重新打包，在新成品上复测下方的登录卡片流程。Windows 上优先复用与 Electron 依赖版本、架构和 SHA-256 校验值匹配的本地压缩包，找不到时沿用 Forge 的下载流程。成品测试结果保存在 `apps/desktop/out/test-results-forge/`，与开发构建的结果分开。

## 按范围验证

| 命令                                                      | 验证范围                                                                     |
| --------------------------------------------------------- | ---------------------------------------------------------------------------- |
| `pnpm exec vitest run apps/desktop/test/tab-bar.test.tsx` | React 标签栏的悬停、按键、切换和关闭                                         |
| `pnpm test:property`                                      | 设计稿显隐与布局、元素移动与历史、批量操作                                   |
| `pnpm test:e2e`                                           | 在真实窗口新建设计稿、拖出画框，核对图层选区和自动保存的 JSON                |
| `pnpm test:visual`                                        | 打开固定设计稿，对比画布截图                                                 |
| `pnpm test:desktop`                                       | 一次构建后运行以上两组 Playwright 测试                                       |
| `pnpm test:driver`                                        | 构建并通过 electron-driver 的 MCP 接口验证拖拽、自动保存、截图和临时目录清理 |

## M7 协作绘制与统一检查

在独立工作树用 `pnpm build:driver` 构建。先用可控 Codex 和真实 Electron 核对分工、授权和时序，再按需运行线上模型。其余用例及证据名见 [M7 验收记录](acceptance/m7.md)。

```powershell
node .agents/skills/verify-desktop/scripts/run.mjs agent-page-frame.e2e.spec.ts agent-queue.e2e.spec.ts agent-parallel.e2e.spec.ts
node .agents/skills/verify-desktop/scripts/run.mjs agent-review.e2e.spec.ts agent-stop.e2e.spec.ts
```

以下命令会使用本机 Codex 的登录状态及模型额度。只发送测试夹具和样稿副本。每次使用新目录，保持测试窗口可见。可用 `-g '订单'` 单测加页，或用 `-g '首页|改登录'` 单测两个对照。只复测纯色首页时，另设 `DESIGN_AI_SIMPLE_HOME=1` 并加 `-g 首页`，仍核对建框、协作者绘制、统一检查及整轮撤销重做。

```powershell
try {
  $env:DESIGN_AI_LIVE_CODEX = '1'
  $env:DESIGN_AI_EVIDENCE = Join-Path $PWD ('apps/desktop/out/m7/' + (Get-Date -Format yyyyMMdd-HHmmss))
  pnpm exec playwright test -c apps/desktop/playwright.config.ts agent-collaboration-live.e2e.spec.ts --reporter=list
  pnpm exec playwright test -c apps/desktop/playwright.config.ts agent-review-live.e2e.spec.ts -g 'crm|controls' --reporter=list
} finally {
  Remove-Item Env:DESIGN_AI_LIVE_CODEX, Env:DESIGN_AI_EVIDENCE, Env:DESIGN_AI_SIMPLE_HOME -ErrorAction SilentlyContinue
}
```

在 `.request.json` 查看原文和配置。`.timeline.json` 记录窗口中人数、进度及主智能体工具变化，时间从发送前起算，单位为毫秒。`.tools.json` 按面板分组，先列主智能体，再列各次执行，不能用数组顺序推断跨任务的时间关系。对照批次版本、检查阶段、复查取景和可见结果。新增页和修复旧稿是独立的模型轮次。指南全文和实际 PNG 传输用下方 M5 回环对照验证。

只保留脱敏的工具详情、独立窗口截图和可重开的设计稿。M7 新增用例输出的原生稿副本已移除根字段 `filePath`，M6 样本分享前仍要移除该字段。保留失败和未核实结果，勿复制测试账号配置、数据库、原始请求体或工具截图原图。

## M6 视觉检查与修复

先运行 `pnpm build:driver`，再用隔离窗口逐项验收。

```powershell
node .agents/skills/verify-desktop/scripts/run.mjs inspect-layout.e2e.spec.ts mcp-region.visual.spec.ts mcp-screenshot.visual.spec.ts
node .agents/skills/verify-desktop/scripts/run.mjs agent-origins.e2e.spec.ts agent-review.e2e.spec.ts agent-review-handoff.e2e.spec.ts
```

下节的开发构建、无指南对照和 Forge 回环测试同时检查两份原生指南与实际 PNG 传递。每轮核对 `design` 和 `review` 下的 `explicit`、`listed`、`body`。真实模型会使用本机 Codex 账号和额度。以下命令只发送 M5 证据包里的测试稿副本和人工构造的订单页。不要加入用户设计稿。

```powershell
try {
  $env:DESIGN_AI_LIVE_CODEX = '1'
  $env:DESIGN_AI_EVIDENCE = Join-Path $PWD ('apps/desktop/out/m6/' + (Get-Date -Format yyyyMMdd-HHmmss))
  pnpm exec playwright test -c apps/desktop/playwright.config.ts agent-review-live.e2e.spec.ts --reporter=list
} finally {
  Remove-Item Env:DESIGN_AI_LIVE_CODEX, Env:DESIGN_AI_EVIDENCE -ErrorAction SilentlyContinue
}
```

对照 `.request.json`、`.tools.json`、对话文字和 `before`、`after`、`reopen` 三份截图与原生稿。确认分页回到页内、规格换行改善、购买入口可见，业务原文、品牌叠放和有意裁剪保留。检查失败也保存证据。分享前移除本地路径，核对敏感信息。

## M5 页面生成与续改

先运行 `pnpm build:driver`。下面的回环测试使用真实 Electron、Codex CLI 和临时模型端点，不需要模型账号。端点只记录需求、工具名、引用和正文是否出现。检查三轮的 `explicit`、`listed`、`body`。只有 Playwright 构建的对照组应全部为假。成品复测前先运行 `pnpm package`。

```powershell
try {
  $env:DESIGN_AI_VERIFY_SKILL = '1'
  node .agents/skills/verify-desktop/scripts/run.mjs agent-skill.e2e.spec.ts
  $env:DESIGN_AI_WITHOUT_DESIGN = '1'
  $env:DESIGN_AI_VERIFY_SKILL = 'control'
  node .agents/skills/verify-desktop/scripts/run.mjs agent-skill.e2e.spec.ts
  $env:DESIGN_AI_VERIFY_SKILL = '1'
  $env:DESIGN_AI_FORGE_EXECUTABLE = (Resolve-Path apps/desktop/out/design-ai-win32-x64/design-ai.exe).Path
  pnpm --dir apps/desktop exec playwright test agent-skill.e2e.spec.ts --reporter=list --output out/test-results-forge-skill
} finally {
  Remove-Item Env:DESIGN_AI_VERIFY_SKILL, Env:DESIGN_AI_WITHOUT_DESIGN, Env:DESIGN_AI_FORGE_EXECUTABLE -ErrorAction SilentlyContinue
}
```

真实生成会将测试设计稿发往本机 Codex 配置的模型服务并消耗额度。只用测试内容。保持同一构建和模型配置，每次换一个新的证据目录。每组从独立空白稿和空白对话开始。对照组不安装或引用指南。保存真实结果时保留失败样本。

```powershell
$run = Join-Path $PWD ('.temp/m5/' + (Get-Date -Format yyyyMMdd-HHmmss))
try {
  $env:DESIGN_AI_LIVE_CODEX = '1'
  $env:DESIGN_AI_EVIDENCE = Join-Path $run 'control'
  $env:DESIGN_AI_WITHOUT_DESIGN = '1'
  pnpm exec playwright test -c apps/desktop/playwright.config.ts agent-design-live.e2e.spec.ts
  Remove-Item Env:DESIGN_AI_WITHOUT_DESIGN
  $env:DESIGN_AI_EVIDENCE = Join-Path $run 'design'
  pnpm exec playwright test -c apps/desktop/playwright.config.ts agent-design-live.e2e.spec.ts agent-pages-live.e2e.spec.ts
} finally {
  Remove-Item Env:DESIGN_AI_LIVE_CODEX, Env:DESIGN_AI_EVIDENCE, Env:DESIGN_AI_WITHOUT_DESIGN -ErrorAction SilentlyContinue
}
```

检查每份 `.request.json` 的原文、模型、推理强度和构建摘要。摘要便于比对配置，正文是否传入以回环请求为准。结合截图和重开后的 JSON 对比视觉、层次、业务内容、布局与可编辑性。原生稿包含临时文件路径，分享前去掉根字段 `filePath` 并检查截图和记录。

用生成稿复测编辑时，按实际内容选出元素，在样本目录写一份 `targets.json`。三个对象各有一个 `file` 字段，填写对应原生稿文件名。其余字段填写该稿的元素 ID。手改和续改都在临时副本上进行。

| 对象     | 选择的元素                                                                                                                            |
| -------- | ------------------------------------------------------------------------------------------------------------------------------------- |
| `crm`    | `title` 是标题文字，`add` 是新增按钮画框，`list` 是自动布局列表，`company` 是首条客户名文字，`rows` 按顺序列出表头和全部记录画框的 ID |
| `mobile` | `option` 是可选规格文字，`buy` 是购买按钮画框                                                                                         |
| `site`   | `title` 是主标题文字，`action` 是主操作画框                                                                                           |

若 CRM 已有负责人列，保留原稿。设置 `DESIGN_AI_EXTRA_PROMPT` 为「帮我设计一个 CRM 客户管理页面，初稿请省略负责人列。」并用全新目录运行 `agent-design-live.e2e.spec.ts -g extra`。把补充样本和原始样本分开记录。指定其他风格也可用此入口。结束后清除该变量。

下列命令假设三个样本放在同一目录，CRM 没有负责人列。若使用不同目录，分别指定样本与证据路径，用 `-g 'M5 手机|M5 官网|M5 独立修改|M5 长客户名'` 验证原始稿，用 `-g 'M5 手改标题'` 验证补充稿。加列后将对应的 `targets.json` 复制到续改证据目录，把 `crm.file` 改成 `crm-column.json`。将此目录作为样本，另设新证据目录并用 `-g 'M5 长客户名'` 再次验证。

```powershell
try {
  $env:DESIGN_AI_LIVE_CODEX = '1'
  $env:DESIGN_AI_SAMPLES = Join-Path $run 'design'
  $env:DESIGN_AI_EVIDENCE = Join-Path $run 'edits'
  pnpm exec playwright test -c apps/desktop/playwright.config.ts agent-handoff-live.e2e.spec.ts
} finally {
  Remove-Item Env:DESIGN_AI_LIVE_CODEX, Env:DESIGN_AI_SAMPLES, Env:DESIGN_AI_EVIDENCE
}
node .agents/skills/verify-desktop/scripts/run.mjs agent.e2e.spec.ts agent-conversations.e2e.spec.ts agent-save.e2e.spec.ts mcp-tasks.e2e.spec.ts
```

## M3 内置 Agent 验收

从仓库根目录运行 `pnpm test:desktop agent.e2e.spec.ts agent-save.e2e.spec.ts mcp.e2e.spec.ts`。这些用例通过临时目录中的可控进程驱动真实 Electron 和本机 MCP。它们验证授权、分批编辑、布局截图、停止重发、双稿互斥和保存重开。运行 `pnpm test` 可另查空闲超时、迟到事件、失败重试和撤销历史。

真实模型验收需要已配置并登录的本地 Codex CLI，会向当前模型服务发送临时设计稿的相关内容并消耗额度。先运行 `pnpm --dir apps/desktop verify:codex` 核对工具清单和真实规范查询，再在 PowerShell 中执行以下命令。

```powershell
$env:DESIGN_AI_LIVE_CODEX = '1'
$env:DESIGN_AI_EVIDENCE = Join-Path $PWD '.temp/m3/evidence'
try {
  pnpm test:desktop agent-live.e2e.spec.ts
} finally {
  Remove-Item Env:DESIGN_AI_LIVE_CODEX, Env:DESIGN_AI_EVIDENCE
}
```

[真实模型用例](../apps/desktop/test/playwright/agent-live.e2e.spec.ts)包含当前稿查询和 #123 的六个场景。每次发送启动独立进程，按工具调用、图层、属性及保存的 JSON 核对结果。截图目录可选，发布前检查图片中是否包含敏感信息。常规测试默认跳过真实模型用例。

## M2 本机 MCP 验收

从仓库根目录运行 `pnpm test:desktop --workers=1`。只复测[登录卡片](../apps/desktop/test/playwright/mcp-login.e2e.spec.ts)时可运行 `pnpm test:e2e mcp-login --workers=1`。使用官方 MCP Client SDK v2 通过本机 HTTP 访问 Electron，无需模型或 Codex。

1. 第一次启动时在设置页生成独立客户端并授予空项目目录读写权限。重启时沿用该临时用户目录，在另一个目录打开 A 稿。客户端从设置页取得实际地址，检查错误令牌返回 401，再用首次发放的令牌连接。
2. 客户端发现并调用全部 15 个工具，新建并查找 B 稿，在后台分批创建登录卡片、标题和按钮。任务中将「草稿」改名为「登录」，重发首批仍取得原 ID 和版本。读取元素、变量、布局及 320 × 180 PNG。含未定义变量的批次整体失败，改用新批次提交按钮样式。任务结束后 A 稿仍处于选中状态。
3. 在 B 稿按一次撤销回到空白，再重做恢复整轮。双击画布标题，改为「登录商城」，保存并关闭。项目目录只有 `登录.json`，调用记录中没有令牌、任务 ID、文案、变量引用或图片内容。从主页重开后，标题与按钮的蓝色填充和 12 px 圆角均保留。

桌面套件还验证内部认证、端口冲突、重启恢复、跨客户端隔离、停止与撤权、关闭和保存重试，以及整稿与子树 PNG 基准。另运行 `pnpm exec vitest run packages/mcp-server/test` 验证嵌套只读授权、目录链接、批次重试和断线回收。[空闲超时用例](../packages/mcp-server/test/idle.test.ts)使用真实 HTTP 和可控时钟，验证第 4 分钟续期后再空闲 5 分钟才释放锁。

### 在 Electron Forge 成品上复测

Windows x64 的 PowerShell 命令如下。先生成成品，随后让登录卡片用例用实际 EXE 执行第二次启动。

```powershell
pnpm build
pnpm package
$env:DESIGN_AI_FORGE_EXECUTABLE = (Resolve-Path apps/desktop/out/design-ai-win32-x64/design-ai.exe).Path
try {
  pnpm test:e2e mcp-login --workers=1
} finally {
  Remove-Item Env:DESIGN_AI_FORGE_EXECUTABLE
}
```

测试通过临时用户目录中的 `DevToolsActivePort` 连接成品渲染窗口，保留 Forge 的主进程调试限制。MCP 请求始终发往窗口设置页显示的地址。令牌只在测试进程内传递，结束时检查成品正常退出并清理临时目录。

### M2 验收结果

提交 `aead6fa` 在 Windows x64、Node 26.13.1、pnpm 12.21.0 和 Electron 45.4.1 下通过验收。

- Vitest 全部 82 个文件、1248 项测试通过，其中包含 7 项属性测试。
- 真实 Electron 窗口通过 32 项端到端测试和 7 项视觉测试。桌面驱动冒烟测试验证了画框拖拽、选中和自动保存。
- Windows x64 的 Forge 成品通过登录卡片用例，客户端成功发现并调用全部 15 个工具。验收范围不含安装程序。

首次并行验收时，默认端口 `17890` 被占用，元素建议测试读到了 MCP 端口冲突提示，导致 14 项失败。单独重跑 `pnpm test --maxWorkers=2 --testTimeout=30000` 后全部通过。

现在 Playwright 和桌面驱动为每个会话分配临时用户目录、设计稿目录和本机首选端口。重启沿用同一份设置。专门的端口冲突用例仍会占用指定端口，验证回退、重启和释放。与 MCP 无关的主进程单元测试不启动真实服务。

## 用 Codex 操作桌面应用

从仓库根目录启动 Codex，使用项目的 [MCP 配置](../.codex/config.toml)。可用 `codex mcp get electron-driver` 确认配置已加载。首次安装后，已打开的会话如果找不到工具，请重新打开项目。

1. 运行 `pnpm build:driver`，生成与 Playwright 共用的测试构建。修改应用源码后先停止窗口再重新构建。
2. 调用 `start_app`，参数为 `{}`。[项目适配脚本](../apps/desktop/scripts/electron-driver.mjs) 固定启动入口，每次分配独立的用户目录和设计稿目录。
3. 用 `snapshot` 查看界面，用 `click`、`drag` 操作控件或画布，再用 `screenshot` 查看实际渲染结果。
4. 调用 `stop_app` 关闭窗口并删除临时设计稿。截图和调用日志保留在 `apps/desktop/.electron-driver/`，已由 Git 忽略。

该工具可在主进程和渲染进程执行 JavaScript，日志会记录调用参数。仅在可信项目中使用测试数据，不要传入密钥或打开真实设计稿。

## 属性测试

`pnpm check:property` 将测试目录中的 fast-check 导入和属性测试文件与 Vitest 实际发现的文件对照。放在 Playwright 用例中、命名不符或未被 Vitest 收集的属性测试会使检查失败。`pnpm lint` 和 `pnpm test:property` 都会先于提交或测试完成这项检查。需要真实窗口的场景保留固定的端到端用例，随机操作放在对应包的属性测试中。

在对应包的 `test/` 目录创建 `*.property.test.ts`，使用 fast-check 生成数据，通过 Vitest 断言每组输入都应满足的规则。每条属性默认验证 100 组输入。可以用 `pnpm test:property -t "跨画框"` 按名称筛选。

失败时 fast-check 会缩小输入，输出反例和复现参数。将日志中的 `{ seed, path, endOnFailure: true }` 及其实际值临时作为 `fc.assert` 的第二个参数传入，保留原有的 `examples`，再运行同一条测试。修复后移除复现参数，可把最小反例加入 `examples`，参见 [移动与历史测试](../packages/editor-core/test/move-history.property.test.ts)。

## 添加桌面用例

- 组件测试放在 `apps/desktop/test/*.test.tsx`。参照 [tab-bar.test.tsx](../apps/desktop/test/tab-bar.test.tsx)，启用 jsdom，按需导入 jest-dom，使用 `userEvent.setup()` 模拟操作，并注册 `afterEach(cleanup)`。
- 桌面测试放在 `apps/desktop/test/playwright/`，文件名以 `.e2e.spec.ts` 或 `.visual.spec.ts` 结尾。从 `./desktop` 导入 `test` 和 `expect`，通过 `desktop` 获取应用、窗口和临时设计稿目录。每条测试使用单独的 Electron 用户目录。
- 测试构建使用桌面端 Vite 配置和应用入口，产物写入 `apps/desktop/out/playwright/`。改动 Forge 入口或窗口名称时同步检查 [构建脚本](../apps/desktop/scripts/build-playwright.mjs)。这些用例不覆盖打包后的安装程序。

## 截图基准

[画布用例](../apps/desktop/test/playwright/shapes.visual.spec.ts) 仅模拟系统文件选择框，实际读取固定 JSON，并截取画布中心区域。窗口内容尺寸固定为 1200 × 720，设备缩放系数为 1。

基准按操作系统保存在 `apps/desktop/test/playwright/snapshots/`，目前提供 Windows 基准。正常测试遇到缺失或不匹配的基准会失败。先查看 `apps/desktop/out/test-results/` 中的实际截图和差异图。

- 在新平台补齐缺失的基准可运行 `pnpm test:visual --update-snapshots=missing`。
- 确认渲染变化符合预期后，运行 `pnpm test:visual shapes.visual.spec.ts --update-snapshots=changed` 更新该用例。检查生成的 PNG，再运行 `pnpm test:visual` 复核。
