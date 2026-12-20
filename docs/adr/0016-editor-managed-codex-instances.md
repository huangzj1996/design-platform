# 编辑器管理独立的 Codex 实例，主智能体决定分工

主智能体需要决定谁接手一项工作、谁收到协作消息，编辑器则需要在改派和停止时收回权限，并将每次工具调用归入对应的子任务。M7 由编辑器分别运行主智能体和协作者的本地 Codex 实例，向主智能体提供分派、接收汇报和转发消息的工具。

将子智能体的创建和管理交给 Codex 可以减少编辑器的调度工作。选择由编辑器管理，代价是需要维护多个实例的运行状态和通信，但能直接执行[消息转发规则](./0014-coordinator-routes-collaboration-messages.md)和[子任务编辑范围校验](./0015-enforce-subtask-edit-scope.md)。同一轮的实例共用[一个写入任务](./0013-parallel-design-within-one-write-task.md)，停止整轮时按 [ADR 0004](./0004-scope-internal-agent-access-to-one-task.md) 先撤销权限再清理进程。
