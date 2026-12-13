# 桌面编辑器测试

运行 `pnpm start` 时默认不弹出开发者工具。需要启动时自动打开，可在开发环境设置 `DESIGN_AI_OPEN_DEVTOOLS=1`。加载本地构建的窗口会忽略此设置。

在仓库根目录安装依赖后，按改动范围选择命令。Playwright 使用项目依赖中的 Electron，需要可用的桌面会话，无需下载额外的浏览器。属性测试和组件测试可在无桌面的环境中运行。

| 命令                                                      | 验证范围                                                      |
| --------------------------------------------------------- | ------------------------------------------------------------- |
| `pnpm exec vitest run apps/desktop/test/tab-bar.test.tsx` | React 标签栏的悬停、按键、切换和关闭                          |
| `pnpm test:property`                                      | 设计稿显隐与布局、元素移动与历史、批量操作                    |
| `pnpm test:e2e`                                           | 在真实窗口新建设计稿、拖出画框，核对图层选区和自动保存的 JSON |
| `pnpm test:visual`                                        | 打开固定设计稿，对比画布截图                                  |
| `pnpm test:desktop`                                       | 一次构建后运行以上两组 Playwright 测试                        |

## 属性测试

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
