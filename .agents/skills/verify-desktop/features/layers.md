# 图层树与属性检查器

设计者可以从图层树或画布选中同一元素，修改名称、显隐和属性。预览中的草稿可以取消，提交的修改应能保存并重开。

## Sub-features

- `layer-select` 图层树、画布选区与属性检查器同步。
- `layer-name` 行内改名、取消和提交。
- `layer-visible` 从图层行或检查器切换显隐。
- `inspector-width` 编辑宽度，区分草稿、提交和持锁状态。

## How to get to it (user POV)

- 左侧切到「图层」，在图层行点击元素名称。也可在画布上点选元素。右侧出现属性面板，若面板已折叠，点展开按钮。
- 双击图层名称改名。悬停图层行点眼睛图标，或在属性检查器「外观」中点「隐藏元素」。
- 在「布局」中修改宽度。按 Enter 或移开焦点提交，按 Escape 取消。

## Driving it with Playwright

Preconditions:

- 用[画布流程](canvas.md)创建一个 200 × 140 画框，记录 `data-layer-id`。无参数流程 `node .agents/skills/verify-desktop/scripts/run.mjs` 已包含清空、重选、改宽和重开。

- **重选。** 清空选区后点击 `page.locator('[data-layer-container="true"] button[aria-pressed]')`。图层 `data-selected` 回到 `true`，`property-panel` 显示，`property-width` 为 200，`property-height` 为 140。从画布点选时核对同一 ID。
- **改宽。** 对 `page.getByTestId('property-width')` 执行 `fill('240')` 和 `press('Enter')`。点 `sidebar-tab-layers` 移开焦点，检查 `03-edit`、`05-saved.json` 和 `07-reopened` 里的宽度，确认高度仍为 140。补测输入 320 后按 Escape，值应恢复为提交前的宽度。
- **补测改名。** 在 `layer-tree` 中双击对应的名称文字，如 `await page.getByTestId('layer-tree').getByText('frame-1', { exact: true }).dblclick()`。对 `layer-name-input` 执行 `fill('登录卡片')` 和 `press('Enter')`。同一行 ID 不变，保存的 `name` 更新。再改一次按 Escape，名称应保留「登录卡片」。
- **补测显隐。** 悬停已改名的行，点击 `page.getByRole('button', { name: '隐藏 登录卡片', exact: true })`。画布上元素消失，图层仍存在。保存并重开核对 `enabled: false`。选中隐藏行，点 `property-enabled` 恢复显示，核对同一元素重新出现。反向从检查器隐藏并从图层行显示也要检验。
- **读取草稿和持锁状态。** `node .agents/skills/verify-desktop/scripts/run.mjs mcp-search.e2e.spec.ts mcp-tasks.e2e.spec.ts -g '输入草稿|局部写入锁定'`。未提交的宽度 320 不替换客户端读到的 200。非法不透明度 120 阻止加锁，合法值 60 提交后可加锁，此时字段禁用。

## Gotchas

- 图层名称按钮和显隐按钮同在一行，`pressed: false` 可能同时命中两个按钮。用 `button[aria-pressed]` 或精确名称。嵌套元素先展开祖先并按 ID 限定目标行。
- 祖先已隐藏时子元素没有独立的显隐按钮。隐藏元素在原生设计稿中保留，在导出的页面描述文件中省略。
- 控件边界用 `pnpm exec vitest run apps/desktop/test/layer-rename.test.tsx apps/desktop/test/property-inspector.test.tsx apps/desktop/test/multi-property-inspector.test.tsx apps/desktop/test/v2-selection-sync.test.tsx` 补查。组件结果不能证明真实画布渲染。
