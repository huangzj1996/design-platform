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
  runningTasks: ReadonlyMap<string, { binding: { taskId: string } }>,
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
      projectPath(project) !== payload.filePath
    )
      return { ...request, error: 'SESSION_INACTIVE' };
    const { document, revision, selectedElementIds } = session.getSnapshot();
    return {
      ...request,
      result: {
        document,
        revision,
        selection: selectedElementIds,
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
    const tabs = workspace.projects.flatMap((tab) => {
      const filePath = projectPath(tab);
      return filePath
        ? [
            {
              filePath,
              documentId: tab.id,
              sessionId: tab.state.sessionId,
              taskId: runningTasks.get(tab.id)?.binding.taskId,
            },
          ]
        : [];
    });
    const key = JSON.stringify(tabs);
    if (key !== lastSync.current) {
      api.syncEditor({ windowId, tabs });
      lastSync.current = key;
    }
  }, [ready, windowId, workspace.projects, runningTasks]);
}
