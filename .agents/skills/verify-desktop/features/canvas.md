# 画布编辑、元素创建与选区

设计者在画布上绘制画框、形状或文字，并从画布选择要编辑的元素。选中的元素应与图层树、属性检查器及保存结果一致。

## Sub-features

- `canvas-frame` 拖出画框，核对边界、选区和自动保存。
- `canvas-create` 从工具栏或形状菜单绘制形状，提交或取消文字。
- `canvas-select` 点选、清空、追加与框选。
- `canvas-render` 检查画布像素及 MCP 截图。

## How to get to it (user POV)

- 新建后展开「图层」。点「画框」，在空白画布上拖动。绘制形状可点当前形状工具，也可从「形状菜单」切换矩形、椭圆、多边形或图标。
- 选「文字工具」拖出文字输入区。编辑已有文字时，选中后双击文字。
- 点「选择工具」后点击元素或画布空白处，从空白处拖出框选区域。按住 Shift、Ctrl 或 Meta 可调整多选。另一入口见[图层树](layers.md)。

## Driving it with Playwright

Preconditions:

- 使用默认 1200 × 720 内容窗口、100% 缩放、空白稿。确保画布可见，未持有编辑锁。各创建分支从空白稿分别开始。

- **画框。** `node .agents/skills/verify-desktop/scripts/run.mjs frame.e2e.spec.ts`。从 `home-create` 进入，点 `sidebar-tab-layers` 和名称精确为「画框」的按钮。等 `canvas-stage` 下首个 canvas 可见，再按住鼠标从 (500, 280) 拖至 (700, 420)。`[data-layer-container="true"]` 选中，`data-layer-id` 与磁盘唯一画框相同，宽高为 200 × 140。用无参数流程查看 `02-auto.png` 和 `02-auto.json`。
- **清空与重选。** 无参数流程执行 `await page.mouse.click(440, 220)`，图层的 `data-selected` 变为 `false`，属性面板隐藏。确认 `tool-pointer` 已按下，再点击画框内部 (600, 350)，核对同一行选中且宽度为 200。
- **补测形状与框选。** 点击 `tool-rectangle`，从 (450, 240) 拖到 (530, 300)。再点 `tool-expand`、`shape-ellipse`，从 (650, 330) 拖到 (730, 390)。用 `page.mouse.move`、`down`、带 `{ steps: 10 }` 的 `move` 和 `up` 从 (420, 210) 框到 (760, 420)。应有两行 `[data-layer-id][data-selected="true"]`。按 Shift 点击其中一项，确认另一项仍选中。改用 `shape-polygon` 或 `shape-icon` 时对照保存的元素类型。
- **补测文字。** 点 `tool-text` 后从 (500, 280) 拖至 (700, 330)。对 `page.getByTestId('canvas-text-input')` 执行 `fill('登录商城')`、`press('Control+Enter')`，核对图层与保存的 `textStyle.content`。用新文字草稿按 Escape，确认没有额外图层。`node .agents/skills/verify-desktop/scripts/run.mjs mcp-login.e2e.spec.ts` 复测双击已有标题、提交并重开。
- **截图。** `node .agents/skills/verify-desktop/scripts/run.mjs shapes.visual.spec.ts mcp-screenshot.visual.spec.ts`。第一项打开 `fixtures/shapes.json`，将画布中心 480 × 320 区域与基准对比。其余项检查整稿和子树 PNG、透明间隙、资源缺失或损坏时的警告。操作前后也要核对选区和视口。

## Gotchas

- 上述绝对坐标只用于该窗口和初始视口。electron-driver 打开后的尺寸可能不同，先检查视口和命中区域。拖动应返回 `pointer-capture`。刚创建的画框会收纳符合条件的同级元素，核对层级时不要预先留下其他图形。
- 文字工具要拖出输入区，单击不会创建文字。只输入空白或取消时不应新增元素。
- 仓库现有基准按平台区分，当前为 Windows。缺失、像素差异和资源未加载应分开报告。检查 `results/` 内的实际图和差异图，验收时保持基准不变。
