# MCP 与内置 Agent 编辑

设计者可给外部客户端授予目录权限，也可在设计稿中直接发送需求。两种入口共享同一稿的编辑锁。停止、失败或重试后，要能解释哪些修改保留、哪一方还能写入。

## Sub-features

- `mcp-access` 授权、只读和读写、撤权、内部与外部访问。
- `mcp-batch` 外部客户端分批创建、失败回滚、重试和桌面接手。
- `mcp-lock` 同稿互斥、不同路径和不同稿件、停止与旧任务迟到。
- `agent-delegate` 主智能体分派按钮改色，协作者按范围整批提交，撤权后手动接管。
- `agent-parallel` 已有页面的多个区域并行绘制，逐批保存并整轮停止、撤销与重做。
- `agent-messages` 主智能体定向转发协作说明，核对收件分派、权限与脱敏。
- `agent-queue` 同轮按人数上限排队、空位补位和公开上下文交接。
- `agent-edit` 发送提示词、查看运行记录、停止、失败后重发。
- `agent-conversation` 输入与复制、切换和管理对话、独立草稿、跨稿运行与阅读位置。
- `agent-running-count` Agent 标签仅显示当前稿正在执行绘制或修复子任务的协作者人数。
- `agent-history` 分页与重启恢复、异常中断、实际属性前值与连续追问。
- `agent-tools` 查看调用参数和结果、放大截图、关稿释放图片。
- `agent-subtasks` 按子任务查看进度，展开核对各次执行、失败原因和脱敏记录。
- `agent-retry` 协作者独立超时，按同一子任务重试或改派，保留已提交成果。
- `agent-stop` 一键停止整轮、手动接手与关稿重开，提交结果未知时提示核对并禁止重放。
- `agent-pause` 暂停冲突分派，释放名额，单独移动元素后按最新稿恢复原子任务。
- `agent-design` 空白稿生成可编辑页面，检查指南加载、内容和排版。
- `agent-collaboration-live` 用真实本机 Codex 分区新增订单页，核对同一轮的协作者人数、绘制、检查、保存与重开。
- `agent-pages` 同稿新增页面，沿用参考页或指定新尺寸和风格。
- `agent-page-frame` 主智能体创建页面和有序区域，按真实 ID 分派绘制并整轮撤销。
- `agent-handoff` 手改标题后加列、局部追问、停止接手、整轮撤销与重开。
- `mcp-read` 分页、截图、资源警告与日志脱敏。
- `mcp-inspect` 查询可见布局的潜在异常，截取有遮挡和裁剪的区域，按版本复核。
- `agent-review` 指定对象只读检查、按证据申请修复、复查、停止及接手。
- `agent-repair` 主智能体申请修复，协作者按两层范围执行，全部完成后主智能体逐轮取证复查。
- `agent-review-ready` 全部绘制子任务成功且末批回执确认后，主智能体统一检查组合结果。
- `agent-coordinator-check` 主智能体独立检查，切换稿件和对话后仍在原对话报告，停止即撤权。
- `agent-origins` 创建来源、跨对话混合、旧 ID 复用、增量检查和完整重查。

## How to get to it (user POV)

- 从主页或编辑区标签栏打开「MCP 设置」，开启外部访问，填写客户端名称，添加客户端，保存一次性令牌，点「我已保存」后添加项目目录并选择权限。外部客户端使用设置页给出的本机地址连接。
- 在已打开的可编辑设计稿中，从「设计提示词」输入需求，点「发送提示词」。左侧「Agent」显示 Codex 运行记录，可在提示词面板点「停止」。外部任务则可从对应标签的「停止 … 的写入」按钮终止。

- 点 Agent 顶部的对话标题管理历史，点「＋」新建。也可以从「图层」底部向显示的对话发送。运行时切到另一对话预写需求，点提示返回运行中的对话。
- 在消息中展开工具名称查看详情，点击预览图放大。上滚阅读旧消息，点「回到最新」恢复跟随。
- 在「子任务」中查看已完成数，展开一项工作，按次查看协作者的回复和工具记录。只可在提示词面板停止整轮。
- 在对话中发送「只检查第一张订单页的购买按钮」。查看「视觉检查」和展开的工具详情。对照「检查并修复整个订单页」，检查修改范围、复查结论和仍需补查的区域。修复中按「停止」，手动改稿，撤销整轮。
- 在空白稿中直接描述页面用途。生成后从「图层」选中文字，在画布上双击修改。选中控件或列表画框，在属性检查器改圆角或间距。在原对话追问或要求再做一页。

## Driving it with Playwright

Preconditions:

- **停止与中断。** 运行 `node .agents/skills/verify-desktop/scripts/run.mjs agent-stop.e2e.spec.ts agent-conversations.e2e.spec.ts -g '停止排队|回执丢失|异常退出后保留'`。对照 `187-jobs.png` 和 `187-stopped.png`，排队、暂停、待重试和执行中的四项一起停止，撤销和重做覆盖整轮。手改宽度至 280，下一轮用旧协作者凭据提交 99 像素的请求，确认返回 401，核对 `187-manual.png` 和 `187-stop.json` 中的拒绝结果和读回值。对照 `187-unknown.png`、`187-reopened.png` 和 `187-unknown.json`，单独注入回执时序故障，末批提交后延迟传递真实回执，让主智能体退出，核对提示、版本 2、两张卡片与关闭重开后的结果。另查 `146-interrupted.png` 和 `pnpm exec vitest run apps/desktop/test/agent-stop.test.ts`，核对异常退出不重放、15 秒回执超时、实例清理前撤权。用 `pnpm exec vitest run apps/desktop/test/agent.test.tsx -t 停止时撤销` 单独注入迟到的异步许可，核对分派已停止、下一轮已开始时旧请求返回 TASK_INACTIVE。

- 使用隔离项目、动态端口和仅本轮有效的测试凭据。常规回归用[可控 Codex 进程](../../../../apps/desktop/test/playwright/agent-client.ts)替代模型，保留真实窗口、写入任务与本机 MCP。真实模型与回环端点的命令见 [M5 桌面测试指南](../../../../docs/desktop-testing.md#m5-页面生成与续改)。

- **原生指南。** 用 `agent-skill.e2e.spec.ts` 在开发构建、无指南对照和 Forge 成品分别发送创建、查询、局部修改和委派汇报。查看脱敏请求，区分目录、显式引用和独立正文，核对两份指南全文、主智能体和协作者各自的设计工具清单、其他服务零请求，并确认模型请求中的实际图片和工具预览逐字节相同。
- **定向转发。** 运行 `node .agents/skills/verify-desktop/scripts/run.mjs agent-messages.e2e.spec.ts`。在已有公共导航旁绘制客户、订单和登录页。核对 `182-delivery.json` 与 `182-reused.png`，只有客户和订单页收到说明，越界修改原导航整批拒绝。手动移动客户页副本，核对 `182-edited.png` 和落盘位置。对照 `182-private.json` 的单独回复、未转发消息和互发拒绝，检查对话库脱敏。对照 `182-isolation.json` 核对换岗、跨稿或下一轮夹带无效收件人时整次拒绝，旧分派无法再汇报。
- **空白稿生成。** 用 `agent-design-live.e2e.spec.ts` 对照三类需求。检查每组 `.request.json`、截图、原生稿和重开稿。用 `agent-handoff-live.e2e.spec.ts` 实改客户记录、按钮和间距，拉长手机规格检查换行与购买操作下移，分别修改官网标题和主操作。加列前后在首条记录输入长客户名，检查列对齐、下一行顺延、分页文字仍在页面内。放大 CRM 顶栏，检查帮助图标的圆弧在图标内。
- **线上协作。** 依照 [M7 桌面测试指南](../../../../docs/desktop-testing.md#m7-协作绘制与统一检查) 单独运行真实模型。用 `agent-collaboration-live.e2e.spec.ts` 手改客户标题后新增订单页。对照 `orders-manual`、`orders-running-2.png`、`orders.timeline.json` 和 `orders.tools.json`，核对多人重叠、主智能体先建框、协作者分区绘制、主智能体在完成后取同一新版本布局与截图。核对 `orders-after`、`orders-undo`、`orders-redo`、`orders-reopen`、`orders-edited` 的图层顺序、分页、导航变量、标题和隐藏元素。另查 `home-*` 从空稿生成后整轮撤销重做，`color-*` 仅一人修改按钮底色。用 `agent-review-live.e2e.spec.ts` 另验分页越界、获准修复及有意叠放。
- **同稿新增。** 用 `agent-pages-live.e2e.spec.ts` 手改客户页宽度后新增订单页。检查 `156-01` 至 `156-08` 的坐标、变量绑定、撤销重做和重开。指定深色平板版只改变新页。沿用未指明的版本时核对澄清问题和整稿不变。
- **建框和分区绘制。** 运行 `node .agents/skills/verify-desktop/scripts/run.mjs agent-page-frame.e2e.spec.ts`。空白稿建客户页，双击手改标题，新建对话要求在右侧加订单页。核对 `179-tools.json` 中夹带内容、覆盖隐藏色块、主智能体直接写入、分派后建框和协作者越权调整的拒绝结果。对照 `179-footer.png` 与 `179-orders.png`，分页先完成仍在列表下方。对照 `179-customer`、`179-undo` 和 `179-redo` 的截图与 JSON，核对原页、标题、隐藏元素、整轮撤销和重做，再只检查新对话生成的内容，核对页面、区域和文字 ID。
- **接手续改。** 在没有负责人列的生成稿中手改标题，再用 `agent-handoff-live.e2e.spec.ts` 加列，核对各行、原数据和标题。对照 `crm-undo`、`crm-redo` 和 `crm-reopen`。重开后查询、查看别的图层、仅改原按钮。用 `agent.e2e.spec.ts` 检查停止和失败后迟到批次返回 401，查询和无净变化后还能撤销及两次重做，对照 `157-*`。

- **授权。** `node .agents/skills/verify-desktop/scripts/run.mjs mcp-access.e2e.spec.ts mcp.e2e.spec.ts`。外部关闭时内部仍能查规范。开启后重启，分别用两个客户端读目录，确认一个读写、一个只读。撤销前者后只有后者能继续读。端口冲突应提示新地址，重启和退出后验证端口使用和释放。
- **外部编辑。** `node .agents/skills/verify-desktop/scripts/run.mjs mcp-login.e2e.spec.ts`。检查错误令牌返回 401。用 `create_document` 和 `begin_task` 在后台建稿，`batch_design` 先建卡片再填内容。重发首批应返回原 ID 与版本。失败批次不改变版本 2 或按钮圆角 4，用新批次修正后版本为 3。`end_task` 后手动修改标题、保存重开，再用 `batch_get` 核对标题和样式。
- **互斥。** `node .agents/skills/verify-desktop/scripts/run.mjs mcp-tasks.e2e.spec.ts agent.e2e.spec.ts -g '硬链接|共享会话和编辑锁|旧任务不能影响下一轮|双方不能抢占'`。通过目录联接和真实路径访问同一稿，确认看到相同元素。外部持锁时发送按钮禁用，内部持锁时外部开始任务失败。另一稿仍可编辑。停止后立即开始下一轮，旧任务请求结束应失败，新锁仍生效。
- **硬链接写入。** `node .agents/skills/verify-desktop/scripts/run.mjs mcp-tasks.e2e.spec.ts agent-save.e2e.spec.ts -g '硬链接'`。分别在打开原稿前、后创建硬链接。对照 `search_documents` 和 `get_editor_state` 的打开状态，确认任一路径持锁时另一路径不能开始任务。仅授权别名所在目录并写入，结束后检查别名文件中的卡片，目录外原稿应逐字节不变。
- **对话恢复。** 在首条进度到达前用标签栏停止，检查原对话和新对话都能发送。保存一批修改再重载窗口，应显示「已中断」，新任务还能读到已保存的元素。后台任务结束后打开历史，核对排序与重启后一致，当前草稿不丢字。
- **属性前值。** 在另一对话中分批删除并重建相同 ID 的矩形，再回原对话追问。检查发给模型的上下文中已去掉旧矩形的宽度变化，同时保留未删除按钮的宽度变化。补测整轮撤销与重做，运行 `pnpm exec vitest run apps/desktop/test/agent.test.tsx apps/desktop/test/conversation-store.test.ts packages/editor-core/test/editor-session.test.ts`。
- **长对话。** 连发超过 20 轮，回到第一轮，再新建对话并切回。第一轮仍在视口中。用 `design token: brand.primary，标题不变` 作为草稿，重启后核对原文。
- **委派改色。** 运行 `node .agents/skills/verify-desktop/scripts/run.mjs agent.e2e.spec.ts -g '主智能体委派'`。创建登录卡片后发送「把登录按钮改成蓝色」。核对两个独立进程、主智能体不能直接改稿、协作者无法启动检查或扩大权限。对照 `178-delegation.json`、`178-blue.png` 与 `178-undo.png`，确认夹带标题被整批拒绝、仅按钮改色、一次撤销恢复原色。下一轮改宽度后停止，手动改为 245，核对旧凭据返回 401 及 `178-manual.png`。
- **跨区移动。** 运行 `node .agents/skills/verify-desktop/scripts/run.mjs agent-pause.e2e.spec.ts`。上限 1 人时把列表内的筛选按钮移入工具栏。对照 `186-paused.png`、`186-moved.png`、`186-resumed.png` 和 `186-handoff.json`，暂停时人数隐藏，画框工具仍禁用，正式检查被拒。同一人取得三次不同授权，临时授权仅能移动按钮，恢复前须读回已提交的表头。核对进度 2/2、修复剩余 3 轮和整轮撤销后的 `186-undo.png`。多人时对照 `186-only-conflicts.png`、`186-stop.json`，列表与工具栏暂停，导航仍可提交，整轮停止后不能恢复。另运行 `pnpm exec vitest run apps/desktop/test/agent-pause.test.ts`，验证暂停六分钟、名额补位、剩余重试次数与提交前撤权。
- **内置编辑。** `node .agents/skills/verify-desktop/scripts/run.mjs agent.e2e.spec.ts agent-save.e2e.spec.ts`。用 `page.getByRole('textbox', { name: '设计提示词' })` 和「发送提示词」发起一轮。在「Codex 运行记录」对照失败批次与修正操作。停止并重发后旧凭据返回 401，已提交的卡片保留，失败后再编辑可保存新标题。对照 `screenshots/130-rejected.png`、`130-fixed.png`、`133-failed.png` 和 `133-retry.png`。
- **分区并行。** 运行 `node .agents/skills/verify-desktop/scripts/run.mjs agent-parallel.e2e.spec.ts`。打开已有客户页，分别委派导航、筛选区和列表。检查三人同时运行、跨区域读取、同名批次各自生效，重发只生效一次。对照 `180-nav-list.png` 和 `180-results.json`，筛选区混入移动导航文字时整批拒绝。导航完成后仍可保存，停止整轮后旧凭据均返回 401。用 Ctrl+Z、Ctrl+Shift+Z 核对 `180-saved.png`、`180-undo.png` 与 `180-redo.png`。另查重叠分派被拒，双稿各五人时外部客户端不能抢锁，停止一稿不影响另一稿。
- **对话与任务。** `node .agents/skills/verify-desktop/scripts/run.mjs agent-conversations.e2e.spec.ts mcp-tasks.e2e.spec.ts`。多选子元素，对照内部和外部实时读稿、撤销与恢复颜色。由图层发送，切换对话与稿件，核对登录稿绘制时显示 1，另稿独立检查和登录稿停止后隐藏数字。检查目录联接、硬链接和撤权。异常退出重开后只保留确认保存的批次，原轮显示「已中断」，新一轮使用手动修改后的稿件。查看 `138-selection.png`、`146-interrupted.png`、`147-history.png`、`148-draft.png`、`149-parallel.png`。
- **当前稿协作者人数。** 运行 `node .agents/skills/verify-desktop/scripts/run.mjs agent-parallel.e2e.spec.ts agent-review.e2e.spec.ts -g '标签只显示|两份稿可各有五名|三轮多批修复'`。同窗客户稿、订单稿各启动五人。订单稿改下轮上限为 1，后台完成三项后切稿。对照 `184-orders-five.png`、`184-customers-five.png` 和 `184-orders-two.png`，确认客户稿仍为 5，订单稿显示 2 和「已完成 3/5」。新建对话时仍显示 2，第四项完成后变为 1。对照 `184-tools.json` 和 `184-orders-check.png`，最后一人完成、主智能体检查、整轮停止和外部写入时均隐藏数字。用 `184-repair.png`、`184-recheck.png` 核对修复时显示 1，复查时再次隐藏。
- **输入与阅读。** `node .agents/skills/verify-desktop/scripts/run.mjs agent-reading.e2e.spec.ts`。输入中文、换行、预写下轮需求。将不透明度填成 130 后发送应留在图层面板，改成 80 再发送。核对八行高度、复制原文、外部图片请求、回到最新、重开后分页及上下文边界。查看 `139-reading.png`、`140-input.png`、`148-refused.png`、`141-markdown.png`、`143-history.png`。
- **工具记录与截图。** `node .agents/skills/verify-desktop/scripts/run.mjs agent-tools.e2e.spec.ts mcp-screenshot.visual.spec.ts`。对照拒绝、修正和重试时各自的参数与结果。切稿后检查截图归属，重开后只留尺寸、警告和「截图未保留」。检查迟到结果、数据库与设置页。查看 `150-rejected.png`、`151-preview.png`、`151-reopened.png`。
- **超时、重试与改派。** 运行 `node .agents/skills/verify-desktop/scripts/run.mjs agent-retry.e2e.spec.ts`。对照 `185-header.png`、`185-rows.png`、`185-handoff.json`，改派后读回同一个表头并只补数据行，旧写入和汇报返回 401，两次执行只计 1/1。对照 `185-incomplete.png`、`185-attempts.png`、`185-failed.json`，原人重试后等待另一人接手，三次均失败仍保留表头和筛选条件。进度为 1/2，拒绝第四次执行和正式检查，展开核对每次执行者与原因。运行 `pnpm exec vitest run apps/desktop/test/agent-retry.test.ts`，通过可控时钟和本机 MCP 核对五分钟临界点、各自续期、排队补位、停止后不可重试。接手时核对隐藏子树、读取深度、分页、分片和提交前版本。建框或其他分派写入后，新批超限应返回最新版本，原批重放仍返回原版本。
- **子任务进度。** 运行 `node .agents/skills/verify-desktop/scripts/run.mjs agent-tools.e2e.spec.ts`，对照 `183-completed.png`、`183-reopened.png`、`183-attempt.txt`、`183-failed.png`。查看登录卡片进度从 0/1 到 1/1，切稿并切回原对话检查执行者、耗时、工具记录和公开回复。重开应显示「截图未保留」，失败后停止整轮仍显示 0/2 和两项各自的结果。用 `pnpm exec vitest run apps/desktop/test/agent-subtasks.test.tsx` 补查多次尝试的历史，重试、改派和重复完成只计一项。
- **真实连续追问。** 按下方真实模型说明单独设置 `DESIGN_AI_LIVE_CODEX=1` 和新的 `DESIGN_AI_EVIDENCE` 目录，执行 `pnpm exec playwright test -c apps/desktop/playwright.config.ts agent-live.e2e.spec.ts -g M4`。依次核对绿色按钮、改蓝、手改标题、增大、恢复原色和重开改圆角的六张截图及实际属性。
- **读取与资源。** `node .agents/skills/verify-desktop/scripts/run.mjs mcp-search.e2e.spec.ts mcp-screenshot.visual.spec.ts`。核对读回已提交值、连续分页无重复或遗漏、截图尺寸及资源缺失和损坏时的警告。打开「MCP 设置」的「调用记录」复核无令牌、正文或图片数据。
- **布局与区域截图。** 用 `inspect-layout.e2e.spec.ts`、`mcp-region.visual.spec.ts` 和 `mcp-screenshot.visual.spec.ts` 核对 CRM 分页文字底边 1048.3、手机规格宽 56 且换成八行。对照 `162-overlay`、`162-button` 和分段截图中的像素、警告和版本。重开后预览释放。用 `packages/mcp-server/test/inspect.test.ts` 再测未打开文件在同一版本号下内容变化时拒绝旧游标。
- **主智能体只读检查。** 运行 `node .agents/skills/verify-desktop/scripts/run.mjs agent-review.e2e.spec.ts -g '主智能体只检查|指定按钮只读'`。创建订单页后发送「只检查订单页」，新建对话并切换到另一稿。核对本轮只有一个 Codex 进程，主智能体不能建框、绘制、分派、申请修复或跨稿读取，外部客户端不能调用内部检查与分派工具。返回原对话，对照 `176-review.json` 和 `176-review.png` 确认按钮越界 20 像素。再检查当前对话生成的内容并停止，核对 `176-stopped.png`、旧凭据返回 401、磁盘内容不变且一次撤销移除原页面。
- **检查与修复。** 用 `agent-review.e2e.spec.ts` 对照 `164-check`、`164-unverified` 和只读前后的实际 JSON。连续三轮复查后拒绝第四轮和旧批次写入。用 `169-stopped` 验证停止后立即撤销。用 `170-partial` 对照缺失资源页未改、其余两页已修复，重开后仍能读到结果。
- **委派修复。** 运行 `node .agents/skills/verify-desktop/scripts/run.mjs agent-review.e2e.spec.ts agent-review-handoff.e2e.spec.ts`。上限设为 1，新增订单页，绘制时改为 5。核对 `189-clipped.png`、`189-repair.png` 和 `189-repair.json`，分页被裁剪 20，列表和分页获准后仍由原协作者逐项接手。跨任务改分页、夹带列表子项均整批拒绝，未获准的子项不能跨区移动。分页第一次提交后失败，重试先读回 42 高再改为 40，复查后仍余两轮。核对 `189-rechecked.png`、`189-undo.png`，复查时人数隐藏，页面保持 180 高，一次撤销清空，一次重做恢复。对照 `189-rounds.json` 的三次新版本与末次越界，第四次修复被拒。补查缺图、停止以及保留手改标题和有意越界的附页。单独要求修复时，未取得许可不能先建框或分派。用 `pnpm exec vitest run packages/mcp-server/test/page-frames.test.ts packages/mcp-server/test/review.test.ts` 核对单独修复和混合设计请求、同父置顶仅记直接移动对象。
- **绘制完成后统一检查。** 运行 `node .agents/skills/verify-desktop/scripts/run.mjs agent-queue.e2e.spec.ts agent-review.e2e.spec.ts -g '两人处理八页|ID 已复用|列表绘制期间|三页一处资源缺失'`。对照 `188-pending.png`、`181-jobs.json`，两人画八页，注入回执时序故障。末批已显示但回执未到时仍为 7/8，拒绝检查，收到真实回执后才检查版本 8。在 agent-stop.test.ts 核对末批被拒、发布前退出时仍报告失败，只有重试成功才可检查。对照 `188-failed.png`，排队任务失败后保留已绘页面并拒绝检查。对照 `188-restored` 和 `188-clipped` 的截图与 JSON，列表绘制时分页越界不能申请修复，最终正常时画框保持 180 高，仍被裁剪时重新取证并报告越界 20。对照 `170-partial.png`，缺图的按钮只列为未核实，独立修复仍保留。
- **来源和增量。** 用 `agent-save.e2e.spec.ts` 在首次保存导入稿前后各创建一个卡片，重开核对两个卡片均归原对话，导入标题保持无归属。用 `agent-origins.e2e.spec.ts` 在新对话复制、替换和重用旧 ID，核对跨十轮、停止、撤销、重做及改名重开后的待查对象。用 `agent-review-handoff.e2e.spec.ts` 核对手改标题后加列、分页推移、限定范围和跨页遮挡。用 `agent-review.e2e.spec.ts` 对比 `172-incremental`、`172-full`，十页中变动及上次缺图的页面补查，其余八页复用。另用 `agent-review-live.e2e.spec.ts` 复查 M5 原稿和正常构图，按[桌面测试指南](../../../../docs/desktop-testing.md)单独运行真实模型。
- **补测重试。** `pnpm exec vitest run packages/mcp-server/test/batches.test.ts` 验证丢失响应后只创建一次、失败后换批次成功、重发原失败批次仍返回原诊断和版本。改动分页时，另在取到游标后修改设计稿再续读，记录续读版本、失败原因与有无额外写入，不能用连续翻页代替。

## Gotchas

- 不把默认端口当成本次实例。使用[客户端辅助函数](../../../../apps/desktop/test/playwright/mcp-client.ts)在测试进程内传递凭据，新建客户端前后都不要抓取含令牌的快照、截图或追踪。
- 外部客户端的目录权限与内置 Agent 的单轮权限分开验证。模型进程替身只能证明集成路径。`run.mjs` 不运行 `*-live.e2e.spec.ts`。需要真实模型时，按[桌面测试指南](../../../../docs/desktop-testing.md)确认已登录和外发范围，该流程会发送临时设计稿相关内容并消耗额度。
- 新写的客户端流程在 `finally` 中关闭自己的连接。不要用实际项目目录作为授权或删除测试数据。

### `agent-queue` 协作者空闲后立即补位

- Preconditions: 隔离项目中新建空稿，使用可控 Codex 进程和真实本机 MCP。执行 `node .agents/skills/verify-desktop/scripts/run.mjs agent-queue.e2e.spec.ts`。
- 设 2 人并安排 8 页。对照 `181-queued.png`、`181-jobs.json` 和 `181-pages.png`，核对 2 人执行、6 项排队。第 2 项一直执行到最后，另一人从第 1 项接手第 3～8 项，每次换授权，8 次提交依次增加版本，进度从 0/8 到 8/8。
- 设 1 人，核对相关任务带上前项的脱敏回复，独立任务重置上下文。旧凭据写入返回 401，跨轮不可延续旧任务。排队期间删除并复用 ID 时拒绝过期任务，两个排队项范围重叠时先处理可执行的独立任务。
- 从 5 人运行中改为 2 人，核对 `181-five.png`。前置任务尚未完成时独立任务可以补足 5 人，下一轮最多 2 人。切换另一稿独立执行，原稿仍可后台补位提交。

### `agent-collaborator-limit` 按对话设置协作者人数上限

- 在 Agent 或图层面板的提示词底部点「最多 5 人」，可选 1～5 人，主智能体不占名额。运行中的对话显示「下轮」，此时的调整在下一次成功发送后生效。
- 执行 `node .agents/skills/verify-desktop/scripts/run.mjs agent-conversations.e2e.spec.ts agent-reading.e2e.spec.ts -g '协作者人数上限|图层输入中文'`。在 Agent 为客户页选 2 人，从图层核对。新建订单页对话默认 5 人，在图层选 3 人。切换并重启后分别恢复 2 和 3。对照 `177-layers.png`、`177-reopened.png` 和两份 JSON，设计稿字节相同、显示已保存且无法撤销。
- 从 Agent 发送后将上限从 5 改为 2，等首轮结束再从图层发送。对照 `177-running.png` 和 `177-limits.json`，可控 Codex 两轮各收到一个设置，依次为 5、2。核对 `148-refused.png` 中属性无效时保留草稿和 4 人设置，修正后才开始一轮。实际并发人数由调度用例核对。
