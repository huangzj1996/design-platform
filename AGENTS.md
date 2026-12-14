# 仓库指南

## 项目结构

- `apps/desktop` ：基于 Electron Forge 和 Vite 的桌面应用。
- `packages/design-schema` ：
- `packages/editor-core` ：

## Agent skills

### Issue tracker

读取、创建或更新工单前，参阅 `docs/agents/issue-tracker.md`。工单使用 GitHub Issues。

### Triage labels

评估工单或更新分诊状态时，参阅 `docs/agents/triage-labels.md`。

### Domain docs

探索代码或讨论领域概念前，参阅 `docs/agents/domain.md`。本仓库采用单上下文布局。

## 测试

实施之前删除原来功能的旧测试。

- 使用 Playwright 在真实 Electron 窗口中进行端到端测试和画布截图回归测试。
- 使用 electron-driver 探查桌面交互时，先运行 `pnpm build:driver`，再调用 `start_app`，验证结束后调用 `stop_app`。
- 使用 React Testing Library 测试 React 组件的交互行为。
- 使用 fast-check 生成随机输入，验证编辑操作始终满足预期规则。
