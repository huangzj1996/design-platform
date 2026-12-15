import { useEffect, useState } from 'react';
import type { AgentProgress, AgentResult } from '../electron-preload/contract';
import type { useMcpTasks } from './mcp/useMcpTasks';
import { activeProjectOf, type WorkspaceState } from './workspace';

export type AgentRun = {
  taskId: string;
  prompt: string;
  events: Pick<AgentProgress, 'type' | 'text'>[];
} & (
  | { status: 'running'; phase?: string; stop(): void }
  | (AgentResult & { changed: boolean })
);

export function useAgent(
  workspace: WorkspaceState,
  begin: ReturnType<typeof useMcpTasks>['beginAgent'],
) {
  const [runs, setRuns] = useState(new Map<string, AgentRun>());
  const sessionId = activeProjectOf(workspace)?.state.sessionId;

  useEffect(() => {
    const open = new Set(workspace.projects.map((tab) => tab.state.sessionId));
    setRuns((previous) => {
      const remaining = Array.from(previous).filter(([id]) => open.has(id));
      return remaining.length === previous.size ? previous : new Map(remaining);
    });
  }, [workspace.projects]);

  function send(prompt: string) {
    if (!prompt.trim()) return '请输入设计需求';
    const api = window.designAi;
    if (!api) return '无法连接本地 Codex';
    const started = begin();
    if ('error' in started) return started.error;
    const { binding, task, selection } = started;
    const { sessionId, taskId } = binding;
    const publish = (run: AgentRun) =>
      setRuns((previous) => new Map(previous).set(sessionId, run));
    let events: AgentRun['events'] = [];
    const showProgress = (phase?: string) =>
      publish({
        taskId,
        prompt,
        events,
        status: 'running',
        phase,
        stop: task.stop,
      });
    let outcome: AgentResult | undefined;
    let unsubscribe: (() => void) | undefined;

    task.signal.addEventListener(
      'abort',
      () => {
        unsubscribe?.();
        if (!outcome) {
          void api.stopAgent(binding).catch(() => {});
          outcome = { status: 'stopped' };
        }
        publish({ taskId, prompt, events, ...outcome, changed: task.changed });
      },
      { once: true },
    );

    const run = async () => {
      try {
        unsubscribe = api.onAgentProgress(({ binding: source, type, text }) => {
          if (
            task.signal.aborted ||
            source.taskId !== taskId ||
            source.sessionId !== sessionId
          )
            return;
          if (type === 'phase') return showProgress(text);
          events = [...events, { type, text }];
          showProgress();
        });
        outcome = await api.runAgent({
          binding,
          prompt,
          selection,
          revision: task.startRevision,
        });
      } catch {
        outcome = { status: 'failed', error: '本地 Codex 调用失败' };
      }
      if (!task.signal.aborted) task.complete();
    };

    showProgress('正在启动本地 Codex');
    void run();
  }
  return { run: sessionId ? runs.get(sessionId) : undefined, send };
}

export type AgentControls = ReturnType<typeof useAgent>;
