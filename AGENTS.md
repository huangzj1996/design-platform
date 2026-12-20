# 仓库指南

## 项目结构

- `apps/desktop` ：基于 Electron Forge 和 Vite 的桌面应用。
- `packages/design-schema` ：
- `packages/editor-core` ：

## 工作树初始化

手动创建工作树后，在新工作树根目录运行 `node --run setup:worktree`。使用 Node 直接启动可避免 pnpm 在脚本执行前额外安装一次依赖。如果 Codex 本地环境已成功运行该命令，跳过重复初始化。普通切换分支无需执行。

该命令显示 Node.js 和 pnpm 版本，按锁文件安装依赖，成功后构建工作区包。Windows 上存在 `D:\.pnpm-store` 时使用该缓存离线安装，其他环境优先使用默认缓存并允许下载。初始化失败时先排查错误，再重新运行。

## Agent skills

### Issue tracker

读取、创建或更新工单前，参阅 `docs/agents/issue-tracker.md`。工单使用 GitHub Issues。

### Triage labels

评估工单或更新分诊状态时，参阅 `docs/agents/triage-labels.md`。

### Domain docs

探索代码或讨论领域概念前，参阅 `docs/agents/domain.md`。本仓库采用单上下文布局。

## 测试

- 使用 Playwright 在真实 Electron 窗口中进行端到端测试和画布截图回归测试。
- 使用 electron-driver 探查桌面交互时，先运行 `pnpm build:driver`，再调用 `start_app`，验证结束后调用 `stop_app`。
- 使用 React Testing Library 测试 React 组件的交互行为。
- 使用 fast-check 生成随机输入，验证编辑操作始终满足预期规则。

## 自动化验证

- 涉及用户可见功能变更时，使用 `$verify-desktop`
  验证受影响的用户操作路径。
- 涉及编辑锁、写入任务生命周期变更时，检查相关不变量。
- 新增功能或改变交互路径时，同步更新验证功能地图。
- 形式化验证覆盖的代码发生变化时，检查模型与实际实现
  是否仍然一致。
- 交付时说明验证结果、证据位置及未覆盖风险。
- 验证失败时，不得通过放宽断言使其通过。
