# 内置 Agent 使用 Codex 原生 Skill，保持 Shell 禁用

按 [ADR 0004](./0004-scope-internal-agent-access-to-one-task.md)，内置 Agent 每轮只能访问指定的设计稿。为读取设计指南而开放 Shell 会让模型有机会绕过设计工具对文件访问的限制。

M5 采用 Codex 原生 Skill，将核心设计指南写在 `SKILL.md` 正文中，保持 Shell 禁用。这样可以沿用现有设计工具，省去单独的指南读取接口。代价是指南加载依赖本地 Codex CLI 的行为，验证时需要区分模型看到技能名称和收到完整正文这两种情况。
