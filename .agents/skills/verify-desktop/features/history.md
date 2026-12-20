# 撤销与重做

设计者可以撤销上一次已提交的编辑，再重做恢复它。一次写入任务包含多批编辑时，整轮应一次撤销。其他稿的历史不应受影响。

## Sub-features

- `history-keys` 快捷键逐步撤销与重做。
- `history-menu` 从「更多操作」执行同一组操作。
- `history-task` 整轮撤销、持锁期间的限制和空任务结束后的重做。
- `history-tabs` 多份设计稿的历史互相独立。

## How to get to it (user POV)

- 完成一次编辑，离开输入框。按 Ctrl+Z 撤销，用 Ctrl+Shift+Z 或 Ctrl+Y 重做。
- 也可在展开左侧面板后，点左上角「更多操作」中的「撤销」或「重做」。外部客户端编辑完后，切到被编辑的设计稿操作。

## Driving it with Playwright

Preconditions:

- `node .agents/skills/verify-desktop/scripts/run.mjs` 从空白稿创建一个画框并把宽度由 200 改到 240。高度始终为 140。以下手动补测均从相同编辑状态开始。

- **快捷键。** 点击 `sidebar-tab-layers` 把焦点移出属性输入框。执行 `await page.keyboard.press('Control+z')`，`property-width` 应恢复 200，画框仍在。执行 `await page.keyboard.press('Control+Shift+z')`，宽度应回到 240。再撤销一次并用 `await page.keyboard.press('Control+y')` 恢复。
- **菜单。** 每次都先 `await page.getByTestId('file-actions-toggle').click()`，再点 `page.getByRole('button', { name: '撤销', exact: true })` 或同名「重做」按钮。分别复核 200、240。核对 `03-edit`、`04-undo`、`05-saved`，重开后原 ID 和 240 × 140 均保留。
- **整轮任务。** `node .agents/skills/verify-desktop/scripts/run.mjs mcp-login.e2e.spec.ts`。外部客户端分批创建登录卡片并结束任务后，撤销一次应出现「空白设计稿」，客户端也读到空列表。重做一次应恢复原标题和按钮，填充为 `#185ADB`，圆角为 12。
- **空任务。** `node .agents/skills/verify-desktop/scripts/run.mjs mcp-tasks.e2e.spec.ts -g '空任务保留重做栈'`。任务进行中撤销不改变版本。结束后撤销，不透明度从 60 回到 100。再开始并结束一次无修改的任务，重做应恢复 60。
- **补测跨稿。** 在第一稿新建画框后点 `tab-create`，在第二稿也画一个不同尺寸的画框。按 Ctrl+Z 检查第二稿为空，切回第一稿确认尺寸未变，再回第二稿重做。组件层用 `pnpm exec vitest run apps/desktop/test/undo-redo.test.tsx apps/desktop/test/tab-bar.test.tsx` 核对独立历史、拖动和标签操作。

## Gotchas

- 编辑文字、图层名或属性时快捷键可能作用于输入内容。先提交，确认焦点已离开输入框。
- 同时检查撤销后的中间值和重做后的终值，两个按键都没生效也会留下相同终值。
- 写入任务未结束时，画框工具和属性输入可能禁用。先区分本稿持锁与其他稿正在编辑，另查[互斥和停止](mcp-agent.md)。
