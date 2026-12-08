import { useEffect, useRef, useState } from 'react';
import type { DesignDocument } from '@design-ai/design-schema';
import type {
  ElementSuggestionInput,
  ElementSuggestionResult,
} from '../electron-preload/contract';
import { errorMessage } from './error-message';

type RunIdentity = Pick<
  ElementSuggestionInput,
  'projectId' | 'runId' | 'elementId' | 'requirement'
>;
export type ElementSuggestionRun = RunIdentity &
  (
    | { status: 'running' | 'cancelling'; message: string }
    | ElementSuggestionResult
  );

export interface ElementSuggestionControls {
  run: ElementSuggestionRun | undefined;
  notice: string | undefined;
  send: (requirement: string) => void;
  cancel: () => void;
}

/** Runs stay attached to the submission's session and snapshot, never the later selection. */
export function useElementSuggestions({
  projectId,
  openProjectIds,
  document,
  selectionIds,
}: {
  projectId: string;
  openProjectIds: readonly string[];
  document: DesignDocument | null;
  selectionIds: readonly string[];
}): ElementSuggestionControls {
  const [runs, setRuns] = useState<Record<string, ElementSuggestionRun>>({});
  const [notices, setNotices] = useState<Record<string, string | undefined>>(
    {},
  );
  const currentRuns = useRef(new Map<string, ElementSuggestionRun>());
  const subscriptions = useRef(new Map<string, () => void>());
  const mounted = useRef(false);

  function unsubscribe(projectId: string) {
    subscriptions.current.get(projectId)?.();
    subscriptions.current.delete(projectId);
  }

  function release(run: ElementSuggestionRun) {
    currentRuns.current.delete(run.projectId);
    unsubscribe(run.projectId);
    if (run.status === 'running' || run.status === 'cancelling') {
      void window.designAi
        ?.cancelElementSuggestions({
          projectId: run.projectId,
          runId: run.runId,
        })
        .catch((error: unknown) => {
          console.error('无法停止已关闭设计稿的 Codex 任务', {
            projectId: run.projectId,
            runId: run.runId,
            error,
          });
        });
    }
  }

  function publish(run: ElementSuggestionRun) {
    currentRuns.current.set(run.projectId, run);
    if (mounted.current)
      setRuns((previous) => ({ ...previous, [run.projectId]: run }));
  }

  function finish(identity: RunIdentity, result: ElementSuggestionResult) {
    const current = currentRuns.current.get(identity.projectId);
    if (
      current?.runId === identity.runId &&
      (current.status === 'running' || current.status === 'cancelling')
    ) {
      unsubscribe(identity.projectId);
      publish({ ...identity, ...result });
    }
  }

  async function cancel() {
    const current = currentRuns.current.get(projectId);
    if (current?.status !== 'running') return;
    publish({
      ...current,
      status: 'cancelling',
      message: '正在取消，等待本地 Codex 结束及清理资源',
    });
    setNotices((previous) => ({ ...previous, [projectId]: undefined }));
    try {
      if (window.designAi === undefined)
        throw new Error('本地 Codex 调用桥接不可用');
      await window.designAi.cancelElementSuggestions({
        projectId: current.projectId,
        runId: current.runId,
      });
    } catch (error) {
      const latest = currentRuns.current.get(projectId);
      if (latest?.runId !== current.runId || latest.status !== 'cancelling')
        return;
      publish({
        ...latest,
        status: 'running',
        message: `取消任务失败：${errorMessage(error)}。任务仍在执行，可重试取消`,
      });
    }
  }

  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
      for (const run of currentRuns.current.values()) release(run);
    };
  }, []);

  // Only an actually removed tab releases its task. Switching, saving and renaming retain the session id.
  useEffect(() => {
    const open = new Set(openProjectIds);
    let removed = false;
    for (const run of currentRuns.current.values()) {
      if (!open.has(run.projectId)) {
        release(run);
        removed = true;
      }
    }
    if (removed) {
      setRuns((previous) =>
        Object.fromEntries(
          Object.entries(previous).filter(([id]) => open.has(id)),
        ),
      );
    }
    setNotices((previous) => {
      const remaining = Object.entries(previous).filter(([id]) => open.has(id));
      return remaining.length === Object.keys(previous).length
        ? previous
        : Object.fromEntries(remaining);
    });
  }, [openProjectIds]);

  async function send(requirement: string) {
    const notice = (message: string) =>
      setNotices((previous) => ({ ...previous, [projectId]: message }));
    const current = currentRuns.current.get(projectId);
    if (current?.status === 'running' || current?.status === 'cancelling') {
      notice('当前设计稿已有任务正在执行，请等待完成');
      return;
    }
    if (document === null || selectionIds.length === 0) {
      notice('请先选中一个元素');
      return;
    }
    if (selectionIds.length !== 1) {
      notice('请只选中一个元素后再发送');
      return;
    }
    if (requirement.trim() === '') {
      notice('请输入修改需求');
      return;
    }
    const identity: RunIdentity = {
      projectId,
      runId: crypto.randomUUID(),
      elementId: selectionIds[0],
      requirement: requirement.trim(),
    };
    const snapshot = structuredClone(document);
    setNotices((previous) => ({ ...previous, [projectId]: undefined }));
    publish({ ...identity, status: 'running', message: '正在启动本地 Codex' });
    try {
      if (window.designAi === undefined)
        throw new Error('本地 Codex 调用桥接不可用');
      const stop = window.designAi.onElementSuggestionProgress((progress) => {
        if (
          progress.projectId !== identity.projectId ||
          progress.runId !== identity.runId
        )
          return;
        const current = currentRuns.current.get(identity.projectId);
        if (current?.runId === identity.runId && current.status === 'running')
          publish({ ...current, message: progress.message });
      });
      subscriptions.current.set(projectId, stop);
      const result = await window.designAi.requestElementSuggestions({
        ...identity,
        document: snapshot,
      });
      finish(identity, result);
    } catch (error) {
      finish(identity, { status: 'failed', message: errorMessage(error) });
    }
  }

  return { run: runs[projectId], notice: notices[projectId], send, cancel };
}
