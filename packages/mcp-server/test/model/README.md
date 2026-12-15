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

模型只跟踪一份设计稿、一个待修复问题和一次接手。证据是否完整、操作是否越界由输入表示。模型不验证几何计算、身份解析、文件别名或实际 IPC 时延，也不假设 Agent 必然自行结束。上面的源码测试补查真实请求、批次校验和撤权时序。
