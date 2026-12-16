# 检查一个对话轮次的写入权限

[ReviewTurn.tla](./ReviewTurn.tla) 从内置 Agent 取得编辑锁开始，覆盖正常设计、首次检查、最多三轮修复、只读复查和任务终止。检查结束后，任务仍持有编辑锁，直到编辑器释放它。

## 运行

在仓库根目录运行以下命令。需要 Java 和 `tla2tools.jar` 1.7.4。将 `TLA2TOOLS` 设为该文件的绝对路径。

```powershell
Push-Location packages/mcp-server/test/model
java -Xmx512m -XX:+UseParallelGC -cp $env:TLA2TOOLS tlc2.TLC -workers 1 -fp 0 -seed 1 -config ReviewTurn.cfg ReviewTurn
Pop-Location
node node_modules/vitest/vitest.mjs run packages/mcp-server/test/review.test.ts packages/design-tools/test/repair.property.test.ts apps/desktop/test/agent.test.tsx
```

TLC 应报告 `No error has been found`。要复现旧许可导致的迟到写入，在临时副本中将配置的 `ConfirmBeforePublish` 改为 `FALSE`。TLC 应报告 `AuthorizedWrites` 失败。反例中主进程撤权后，渲染进程收到此前的允许答复，在释放编辑锁之前提交了修改。

## 模型与实现

| 检查项     | 实现和假设                                                                                                                                                                                                                                                          |
| ---------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 阶段与轮次 | [TaskReview](../../src/review/task.ts) 串行处理写入和阶段切换。模型只存队首请求，允许在等待回应时终止。修复许可绑定轮次，复查清空许可与证据。仅检查的需求全程只读。                                                                                                 |
| 重试与范围 | [TaskBatches](../../src/tasks/batches.ts) 为同一批次复用结果。模型跟踪任意一个批次 ID 的生效次数，其余批次使用新 ID。`mixed` 表示混入未获准操作的批次。拒绝、重试及复用结果不改变稿件。                                                                             |
| 终止与接手 | [useMcpTasks](../../../../apps/desktop/src/electron-render/mcp/useMcpTasks.ts) 在异步许可送达后同步复核。模型把这次复核与提交视为同一步。主进程撤权后，假设持续可执行的解锁最终得到调度。设计者本地停止直接释放。接手者取得同一把锁并写入，迟到操作不能改稿或解锁。 |
| 历史       | [编辑器会话](../../../editor-core/src/session/editor-session.ts) 在任务结束时按净变化记录撤销。模型以 0 表示任务起点，每次提交在四种内容间循环，可回到起点。释放后检查一次撤销、重做以及无净变化的情况。                                                            |

建框请求 `frame` 与分派和检查共用同一队列。首次绘制分派 `Delegate` 后，即使协作者已结束，也不能再次建框。检查可以直接开始并永久关闭建框，修复许可不含建框。每次建框视作使用新的批次 ID，重试复用结果视作停顿。[建框 HTTP 测试](../page-frames.test.ts)检查重试、并发分派后迟到的请求和隐藏元素的占位。

首次检查用 `drawing` 汇总全部绘制子任务。没有绘制分派时可以直接检查。已有分派时，只有全部成功才能开始。等待包括排队、暂停和待重试。发布绘制批次后，`settling` 表示尚在等编辑器回执，此时即使进程退出也不能检查。`Progress` 合并回执与子任务状态更新。最终失败后仍可停止并撤销已提交内容。在临时副本中将 `Allowed` 对 `start` 的绘制状态限制改为 `drawing # "running"`，TLC 应报告 `PhaseSafety` 失败。真实交接见 `agent-queue.e2e.spec.ts` 中延迟第八项回执的用例。

每次修复获准后，`repairs` 从未分派开始，复用绘制的排队、执行、回执等待和完成状态。只有本次分派全部成功才能 `recheck`。重试留在同一次许可内，提交时核对轮次并拒绝超出分派的 `outsideAssignment` 和超出修复范围的 `mixed`。复查清空本阶段的布局和截图证据。模型中 `confirm` 表示有完整证据的结论，`finish` 表示未核实也可结束。在临时副本中移除 `Allowed` 对 `recheck` 的完成要求应违反 `PhaseChanges`。在 `agent-review.e2e.spec.ts` 中对照一人两项修复及第三轮取证。

模型只跟踪一份设计稿、一个待修复问题和一次接手。证据是否完整、操作是否越界由输入表示。模型不验证几何计算、身份解析、文件别名或实际 IPC 时延，也不假设 Agent 必然自行结束。上面的源码测试补查真实请求、批次校验和撤权时序。

仅修复现有稿件的 `repairOnly` 模式不能建框或分派普通绘制，检查并取得许可后才能分派修复。模型将需求识别作为输入。`Reject` 表示末批被拒或发布前结束，禁止从 `rejected` 直接进入完成。修正后重新提交可以进入等待回执，失败交接则经过等待状态再开始新的尝试。没有提交需求的正常结束仍允许成功。实际需求、接手前读取、分页覆盖和同父图层顺序由 HTTP 回归验证。

## 同一写入任务内收回分派

[AssignmentTurn.tla](./AssignmentTurn.tla) 用两个可并行也可先后生效的分派和同一个批次名，补充 ReviewTurn 对单次授权的检查。在本目录运行以下命令。

```powershell
java -Xmx512m -XX:+UseParallelGC -cp $env:TLA2TOOLS tlc2.TLC -workers 1 -fp 0 -seed 1 -config AssignmentTurn.cfg AssignmentTurn
```

- `Delegate` 和 `Revoke` 对应主进程的 Collaborators 分派与撤权，同轮共用编辑锁，两次分派可以使用同一名协作者。模型允许撤权时仍有旧许可在途，甚至在旧响应到达前交接。实现还会等已提交的结果确定再报告完成。
- `Permit` 表示异步许可，`Publish` 同步确认分派仍有效并提交。把临时配置的 `ConfirmAssignment` 改成 FALSE 应违反 Authorized。渲染进程测试 `agent.test.tsx` 另查旧许可失效后，同一轮仍能继续提交。
- `live` 中的每项授权代表一个独立区域。一个分派结束只移除自己的授权。两个分派可同时存活，`Prepare` 从仍有授权的分派中选择一项，队首始终只有一个批次。停止清空所有授权，按两项成果一起记录一次撤销。
- `Unknown` 表示提交结果无法确认，可在发布前或发布后发生。它和主动停止都在 `Cleanup` 前撤销全部许可，允许迟到的许可或回执到达。`Revoked` 和 `NoReplay` 检查停止后不能继续分派、提交或改变撤销分组。模型合并了撤权和设计者接手，不限制进程何时清理结束。实际 15 秒超时、主智能体提前退出与迟到确认见 `agent-stop.test.ts` 和 `agent-stop.e2e.spec.ts`。
- 每次分派只跟踪一个产生净变化的批次，重发取缓存视为停顿，停止后直接切到手动编辑。净变化抵消及检查轮次由 ReviewTurn 覆盖。此模型不模拟区域树、进程清理、排队策略或文件别名。实际分派冲突与并发顺序见 `agent-parallel.e2e.spec.ts` 和 `assignment.property.test.ts`。

## 轮次人数上限和排队

在本目录运行 `java -Xmx512m -XX:+UseParallelGC -cp $env:TLA2TOOLS tlc2.TLC -workers 1 -fp 0 -seed 1 -config WorkerQueue.cfg WorkerQueue`。模型从三项工作已排队开始，第二项依赖第一项的公开回复，第三项可独立执行。发送时的上限为一人或两人，运行中可以反复切换下一轮设置。将临时副本的 `Dispatch` 名额范围从 `1..limit` 改为 `1..setting` 应违反 `FrozenLimit`。

`Dispatch` 对应 [Collaborators](../../../../apps/desktop/src/electron-main/mcp/collaborators.ts) 在允许的空位启动工作。`Complete` 合并撤权和等待提交结果确定，任务允许长期不结束。`Refill` 在持续可执行的调度最终会运行的假设下，检查可用工作不会与空位无限期并存。停止清空授权和队列。此模型只取成功且范围有效的工作，实际范围失效、重复 ID、临时冲突及多稿隔离另见 `agent-queue.e2e.spec.ts`。

## 跨区域操作期间暂停与恢复

在本目录运行 `java -Xmx512m -XX:+UseParallelGC -cp $env:TLA2TOOLS tlc2.TLC -workers 1 -fp 0 -seed 1 -config PauseTurn.cfg PauseTurn`。 [PauseTurn.tla](./PauseTurn.tla) 从列表执行中开始，上限为 1 或 2，第二名协作者负责独立的导航。仅在临时副本把 `RevokeOnPause` 改为 FALSE，应违反 `Released`。

- `Pause` 对应 [Collaborators](../../../../apps/desktop/src/electron-main/mcp/collaborators.ts) 立即撤权和释放名额。整轮仍持锁，已提交的批次和导航授权保持不变。即使已经取得异步许可，提交时也必须复核当前授权。
- `Dispatch` 对应 [TaskReview](../../src/review/task.ts) 串行派发移动和恢复分派。模型检查两次交接都可以使用释放的名额，恢复后不再持有暂停前或移动时的授权。只在全部绘制完成后进入检查，停止后不能恢复。
- 模型假设主智能体按上述顺序发起一次移动。它将提交与响应合为一步，每次分派只追踪一个批次，暂停期间的等待视作停顿。实际范围、稿件版本、长暂停、重试计数及在途撤权由 `agent-pause.e2e.spec.ts`、`agent-pause.test.ts`、`assignment.property.test.ts` 检查。
