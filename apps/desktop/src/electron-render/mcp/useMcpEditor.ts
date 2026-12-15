import { useEffectEvent, useLayoutEffect, useRef } from 'react';
import type {
  EditorRequest,
  EditorResponse,
} from '../../electron-preload/editor';
import { projectPath, type WorkspaceState } from '../workspace';
import { measureLayout } from './layout';

export function useMcpEditor(
  windowId: string,
  workspace: WorkspaceState,
  ready: boolean,
  runningTasks: ReadonlyMap<
    string,
    { binding: { taskId: string }; agent: boolean }
  >,
) {
  const lastSync = useRef('');
  useLayoutEffect(() => {
    if (ready)
      return window.designAi?.onRender?.({
        layout: measureLayout,
        async screenshot(input) {
          const { renderScreenshot } = await import('../layer-export');
          return renderScreenshot(input);
        },
      });
  }, [ready]);
  const receive = useEffectEvent((request: EditorRequest): EditorResponse => {
    const { command, payload } = request;
    const project = workspace.projects.find(
      (tab) => tab.id === payload.documentId,
    );
    const session = project?.state.session;
    if (
      command !== 'read-session' ||
      windowId !== payload.windowId ||
      !project ||
      !session ||
      project.state.sessionId !== payload.sessionId ||
      (payload.taskId === undefined
        ? projectPath(project) !== payload.filePath
        : runningTasks.get(project.id)?.binding.taskId !== payload.taskId)
    )
      return { ...request, error: 'SESSION_INACTIVE' };
    const { document, revision, selectedElementIds } = session.getSnapshot();
    return {
      ...request,
      result: {
        document,
        revision,
        selection: payload.taskId ? [] : selectedElementIds,
        isActive: project.id === workspace.activeTabId,
        task: { status: session.canWrite() ? 'idle' : 'running' },
      },
    };
  });
  useLayoutEffect(() => {
    if (ready)
      return window.designAi?.onEditorRequest?.((request) => receive(request));
  }, [ready]);
  useLayoutEffect(() => {
    const api = window.designAi;
    if (!ready || !api?.syncEditor) return;
    const tabs = workspace.projects.map((tab) => {
      const running = runningTasks.get(tab.id);
      return {
        filePath: projectPath(tab) ?? '',
        documentId: tab.id,
        sessionId: tab.state.sessionId,
        linkIdentity: tab.state.linkIdentity,
        taskId: running?.binding.taskId,
        agent: running?.agent,
      };
    });
    const sync = { windowId, tabs, activeTabId: workspace.activeTabId };
    const key = JSON.stringify(sync);
    if (key !== lastSync.current) {
      api.syncEditor(sync);
      lastSync.current = key;
    }
  }, [
    ready,
    windowId,
    workspace.projects,
    workspace.activeTabId,
    runningTasks,
  ]);
}
