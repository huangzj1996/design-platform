# 新建、保存与重开设计稿

设计者新建一份设计稿，在画布上编辑后关闭标签，再从主页打开同一份文件。重开后仍能选中原来的元素并继续编辑。

## Sub-features

- `doc-new` 从空主页、标签栏或编辑区新建。
- `doc-save` 区分自动保存、快捷键保存和保存失败后的重试。
- `doc-reopen` 从最近使用或打开设计稿进入文件。
- `doc-remove-missing` 在主页删除已移走或已从磁盘删除的设计稿记录。
- `doc-notice` 主页文件操作失败时查看、关闭浮动提示或等它自动消失。
- `doc-recreate` 删除后在同一路径重建，写入相同内容并重开。

## How to get to it (user POV)

- 在空主页点「新建设计稿」，在标签栏点加号，或在编辑区左上角「更多操作」里点「新建设计稿」。
- 编辑后等待自动保存或按 Ctrl+S。将鼠标移到设计稿标签，点击关闭按钮，在主页「最近使用」中点击对应记录。
- 也可从主页顶栏、空主页卡片或编辑区「更多操作」点「打开设计稿」。空主页另有「导入 Pencil 设计稿」。
- 在「文件」或「最近使用」中，点设计稿的「更多操作」→「删除」。原位置找不到文件时，直接移除旧记录并关闭对应标签，丢弃未保存的修改，保留移走的文件、本地对话和草稿。原文件仍在时，先确认是否移到回收站。
- 删除失败后在右下角点「查看详情」查看原因，点「关闭提示」或等待自动关闭。重命名时直接在文件名下查看校验结果。
- 保存失败后，在画布下方居中的「保存失败」提示里查看详情，解决文件问题后点「重试保存」。这条提示会保留重试入口。退出应用时还可选「取消关闭」继续编辑，或选「放弃修改并关闭」舍弃未保存的修改。

## Driving it with Playwright

Preconditions:

- 准备一个空临时项目。执行 `node .agents/skills/verify-desktop/scripts/run.mjs` 验证以下新建、保存和最近使用路径。常规端到端测试也会运行[这条用例](../../../../apps/desktop/test/playwright/journey.e2e.spec.ts)。
- **导入后首次保存**。`node .agents/skills/verify-desktop/scripts/run.mjs agent-save.e2e.spec.ts -g '手动保存后才首次发送|首次保存与改名'`。打开 Pencil 稿，手动修改后按 Ctrl+S。确认已写入原生 JSON，再发送需求、写下一条草稿，关闭并重开 JSON。检查保存后的对话和草稿都还在。另在首轮运行时首次保存，检查能新建空白对话、返回运行中的对话并停止任务。
- **删除失联记录。** `node .agents/skills/verify-desktop/scripts/run.mjs home-delete.e2e.spec.ts`。保留标签并从应用外移走文件，在「最近使用」网格中删除记录。另测关闭标签后从磁盘删除文件，在「文件」列表中删除记录。两次都应跳过回收站确认和回收操作，记录和对应标签消失，重启后不再显示。对照 `before.png`、`restarted.png`、会话文件和移走文件的字节。
- **丢弃未保存的修改。** `node .agents/skills/verify-desktop/scripts/run.mjs mcp-tasks.e2e.spec.ts -g '主页删除失联记录'`。后台写入出现未保存标记后移走原稿，在主页删除。核对标签关闭、迟到批次返回 `TASK_INACTIVE`、原路径没有重新生成文件、移走的文件内容不变。查看 `discarded.png`。
- **主页浮动提示。** `node .agents/skills/verify-desktop/scripts/run.mjs home-delete.e2e.spec.ts agent-files.e2e.spec.ts`。在网格和列表中点「删除」，分别在确认期间移走文件。核对记录位置不变、技术详情默认收起、提示可关闭且不阻挡切换视图。等第二次提示自动消失，核对记录和移走的文件内容仍在。查看 `missing.png`、`details.png` 和 `dismissed.png`。另查回收站不可用和打开失联文件时的 `145-delete-error.png`、`145-open-error.png`。

- **新建。** `await page.getByTestId('home-create').click()`，等「空白设计稿」出现。要绘制画框时，先切到「图层」并选择「画框」，再等 `canvas-stage` 出现。补测标签栏时用 `await page.getByTestId('tab-create').click()`。补测更多操作时点 `file-actions-toggle`，再用 `await page.locator('details').getByRole('button', { name: '新建设计稿' }).click()`。每次应多一个活动设计稿标签，旧稿仍可切回。
- **保存。** 按[画布步骤](canvas.md)拖出画框，先不按快捷键。等 `02-auto.json` 中只有一个与选中图层 ID 一致的 200 × 140 画框。把宽度改成 240 并完成[历史操作](history.md)，执行 `await page.keyboard.press('Control+s')`，核对 `tab-unsaved` 消失和 `05-saved.json` 中的 240 × 140。
- **保存失败。** `node .agents/skills/verify-desktop/scripts/run.mjs mcp-tasks.e2e.spec.ts -g '后台关闭保存失败|退出时同时停止'`。在隔离项目中让写入失败。关闭后台标签时检查 `save-retry.png` 中的重试按钮，重试成功后提示和原标签都消失。退出应用时检查 `save-on-exit.png` 中的三个操作，取消关闭后仍可重试，再次退出并恢复写入后核对两稿磁盘内容。
- **关闭重开。** 单稿时执行 `await page.getByRole('tab', { selected: true }).hover()` 和 `await page.getByTestId('tab-close').click()`。等编辑区卸载，核对 `home-project` 的 `data-file-path` 等于 `path.join(projectDir, '未命名.json')`。点击该记录，打开「图层」并选中原 ID，检查 `07-reopened` 的宽高。
- **补测打开。** `node .agents/skills/verify-desktop/scripts/run.mjs shapes.visual.spec.ts agent-save.e2e.spec.ts` 分别读取固定 JSON 和临时导入稿。前者对比画布，后者检查原文件未改、改名后只留下目标 JSON、重开保留已提交内容。两者都经 `page.getByTestId('home-empty').getByTestId('home-open')`。补测顶栏时先新建并关闭一稿，等 `home-empty` 消失后使用唯一的 `page.getByTestId('home-open')`。空主页导入用 `home-import`，编辑区用 `file-actions-toggle` 后的「打开设计稿」。沿用 [shapes 用例](../../../../apps/desktop/test/playwright/shapes.visual.spec.ts) 仅代理系统文件选择框，核对打开文件名与内容。
- **关联对话。** `node .agents/skills/verify-desktop/scripts/run.mjs agent-files.e2e.spec.ts`。分别在桌面和 MCP 改名后重开，确认副本无历史。核对删稿确认框的永久清除提示，取消和删除失败时保留历史。删除失联记录后把原稿移回原位置，通过「打开设计稿」重开，核对对话和草稿仍在。成功移入回收站后，同路径重建或恢复文件均无旧对话，另一稿仍有记录。查看 `145-renamed.png`、`145-record-removed.png`、`145-recreated.png`、`145-unaffected.png`。回收站操作仅在隔离项目中模拟。
- **补测重建和重试。** `node .agents/skills/verify-desktop/scripts/run.mjs mcp-tasks.e2e.spec.ts -g '同一路径重建|后台关闭保存失败'`。分别在移入回收站和删除失联记录后重建，核对新稿 ID 不同、同路径同内容可重开。保存失败重试后仅有已提交内容。该删除用例将回收站操作隔离在临时项目内。

## Gotchas

- 标签可能显示「新建聊天」，磁盘文件名为「未命名.json」。关闭按钮需先悬停标签，或对明确的关闭按钮按 Enter。切换到主页仍保留原标签，不能证明重开。
- 已保存提示与真实落盘分开核对。用 `expect.poll` 等文件内容，不能靠固定等待。自动保存与 Ctrl+S 的最终值可能相同。连续操作用例在按键前检查未保存标记，不据此推断单次写入耗时。
- 原生文件选择框、安装包和真实回收站不在上述测试范围内。多稿时用文件名或路径限定记录，别按屏幕顺序选稿。
