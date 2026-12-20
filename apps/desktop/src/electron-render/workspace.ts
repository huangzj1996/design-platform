import type { Diagnostic } from '@design-ai/design-schema';
import type {
  AppSession,
  CreateDesignFileResult,
  DeleteDesignFileResult,
  OpenDesignFileResult,
  SaveDesignFileResult,
  SessionProject,
  RenameDesignFileResult,
} from '../electron-preload/contract';
import {
  applyCreateError,
  applyCreateResult,
  applyOpenError,
  applyOpenResult,
  applySaveResult,
  CREATE_FAILURE_TITLE,
  discardUnsavedChanges,
  documentName,
  initialEditorState,
  OPEN_FAILURE_TITLE,
  setPendingAction,
  type EditorState,
  type PendingAction,
} from './editor-state';

/** Id of the home tab; the persisted session stores the same marker. */
export const HOME_TAB_ID = 'home';
const NEW_CHAT_TAB_LABEL = '新建聊天';
/** Matches the session store's cap so both keep the same list size. */
const MAX_RECENT_PROJECTS = 20;

/** One open design document and its tab in the top bar. */
export interface ProjectTab {
  id: string;
  /** Created designs start as 新建聊天 until reopened under their file name. */
  label: string;
  /** ISO time this project was last opened or selected. */
  openedAt: string;
  state: EditorState;
}

export interface WorkspaceState {
  /** `home` or the id of the active project tab. */
  activeTabId: string;
  projects: ProjectTab[];
  nextProjectNumber: number;
  /** Designs opened by the user, most recent first, for the home page. */
  recent: SessionProject[];
  /** Failures shown on the home page, where no project state exists. */
  homeDiagnostics: Diagnostic[];
  homeDiagnosticsTitle: string;
}

export const initialWorkspaceState: WorkspaceState = {
  activeTabId: HOME_TAB_ID,
  projects: [],
  nextProjectNumber: 1,
  recent: [],
  homeDiagnostics: [],
  homeDiagnosticsTitle: OPEN_FAILURE_TITLE,
};

export const emptySession: AppSession = {
  activeTab: HOME_TAB_ID,
  projects: [],
  recent: [],
};

export function hasSessionContent(session: AppSession): boolean {
  return session.projects.length > 0 || session.recent.length > 0;
}

function openedNow(): string {
  return new Date().toISOString();
}

/** Moves a design to the front of the recent list with its new open time. */
export function recordRecent(
  recent: SessionProject[],
  filePath: string,
  openedAt: string,
): SessionProject[] {
  return [
    { filePath, openedAt },
    ...recent.filter((record) => record.filePath !== filePath),
  ].slice(0, MAX_RECENT_PROJECTS);
}

/** Rebuilds the project tabs and recent list persisted by the previous run. */
export function restoreWorkspace(session: AppSession): WorkspaceState {
  const projects = session.projects.map((record, index): ProjectTab => {
    return {
      id: `project-${index + 1}`,
      label: documentName(record.filePath),
      openedAt: record.openedAt,
      // The document stays unloaded until the user selects the tab.
      state: { ...initialEditorState, filePath: record.filePath },
    };
  });
  const active = projects.find(
    (project) => project.state.filePath === session.activeTab,
  );

  return {
    activeTabId: active?.id ?? HOME_TAB_ID,
    projects,
    nextProjectNumber: projects.length + 1,
    recent: mergeRecent(session),
    homeDiagnostics: [],
    homeDiagnosticsTitle: OPEN_FAILURE_TITLE,
  };
}

/** Appends any candidate whose file path is not in `records` yet. */
function appendMissingRecords(
  records: readonly SessionProject[],
  candidates: readonly SessionProject[],
): SessionProject[] {
  const merged = [...records];
  for (const candidate of candidates) {
    if (!merged.some((record) => record.filePath === candidate.filePath)) {
      merged.push(candidate);
    }
  }
  return merged;
}

function mergeRecent(session: AppSession): SessionProject[] {
  return appendMissingRecords(session.recent, session.projects)
    .sort(
      (left, right) => Date.parse(right.openedAt) - Date.parse(left.openedAt),
    )
    .slice(0, MAX_RECENT_PROJECTS);
}

/** Session records for open tabs that have a file to reopen. */
function projectRecords(projects: readonly ProjectTab[]): SessionProject[] {
  return projects.flatMap((project) => {
    const filePath = projectPath(project);
    return filePath === null ? [] : [{ filePath, openedAt: project.openedAt }];
  });
}

/** The session snapshot written on close and after workspace changes. */
export function workspaceToSession(workspace: WorkspaceState): AppSession {
  const active = activeProjectOf(workspace);
  return {
    activeTab:
      active === null ? HOME_TAB_ID : (projectPath(active) ?? HOME_TAB_ID),
    projects: projectRecords(workspace.projects),
    recent: workspace.recent,
  };
}

export function activeProjectOf(workspace: WorkspaceState): ProjectTab | null {
  return (
    workspace.projects.find(
      (project) => project.id === workspace.activeTabId,
    ) ?? null
  );
}

/** File that identifies the project, whether native or imported. */
export function projectPath(project: ProjectTab): string | null {
  return project.state.filePath ?? project.state.sourcePath;
}

export function projectFileName(project: ProjectTab): string | null {
  const filePath = projectPath(project);
  return filePath === null ? null : documentName(filePath);
}

/**
 * Every design the home page can reopen: the recent-use records plus any open
 * tab the capped recent list no longer holds.
 */
export function homeRecords(workspace: WorkspaceState): SessionProject[] {
  return appendMissingRecords(
    workspace.recent,
    projectRecords(workspace.projects),
  );
}

/** Points a renamed design's record at its new save target. */
function renameRecentPath(
  recent: readonly SessionProject[],
  fromPath: string,
  toPath: string,
): SessionProject[] {
  const seen = new Set<string>();
  return recent.flatMap((record) => {
    const filePath = record.filePath === fromPath ? toPath : record.filePath;
    if (seen.has(filePath)) {
      return [];
    }
    seen.add(filePath);
    return [{ filePath, openedAt: record.openedAt }];
  });
}

function replaceProject(
  workspace: WorkspaceState,
  projectId: string,
  update: (project: ProjectTab) => ProjectTab,
): WorkspaceState {
  return {
    ...workspace,
    projects: workspace.projects.map((project) =>
      project.id === projectId ? update(project) : project,
    ),
  };
}

/** Appends a project tab, selects it and clears any home diagnostics. */
function addProject(
  workspace: WorkspaceState,
  label: string,
  state: EditorState,
  openedAt = openedNow(),
): WorkspaceState {
  const id = `project-${workspace.nextProjectNumber}`;
  const filePath = state.filePath ?? state.sourcePath;
  return {
    ...workspace,
    activeTabId: id,
    nextProjectNumber: workspace.nextProjectNumber + 1,
    recent:
      filePath === null
        ? workspace.recent
        : recordRecent(workspace.recent, filePath, openedAt),
    homeDiagnostics: [],
    projects: [...workspace.projects, { id, label, openedAt, state }],
  };
}

export function updateProjectState(
  workspace: WorkspaceState,
  projectId: string,
  update: (state: EditorState) => EditorState,
): WorkspaceState {
  return replaceProject(workspace, projectId, (project) => ({
    ...project,
    state: update(project.state),
  }));
}

export function setPendingActionForActive(
  workspace: WorkspaceState,
  action: PendingAction | null,
): WorkspaceState {
  return updateProjectState(workspace, workspace.activeTabId, (state) =>
    setPendingAction(state, action),
  );
}

/** Drops the active tab's unsaved changes before closing without saving. */
export function discardActiveChanges(
  workspace: WorkspaceState,
): WorkspaceState {
  return updateProjectState(workspace, workspace.activeTabId, (state) =>
    discardUnsavedChanges(state),
  );
}

/** Shows diagnostics on the home page or on the active design. */
function withDiagnostics(
  workspace: WorkspaceState,
  diagnostics: Diagnostic[],
  title: string,
): WorkspaceState {
  if (workspace.activeTabId === HOME_TAB_ID) {
    return {
      ...workspace,
      homeDiagnostics: diagnostics,
      homeDiagnosticsTitle: title,
    };
  }
  return updateProjectState(workspace, workspace.activeTabId, (state) => ({
    ...state,
    diagnostics,
    diagnosticsTitle: title,
  }));
}

export function applyOpenErrorToWorkspace(
  workspace: WorkspaceState,
  error: unknown,
): WorkspaceState {
  const failed = applyOpenError(initialEditorState, error);
  return withDiagnostics(
    workspace,
    failed.diagnostics,
    failed.diagnosticsTitle,
  );
}

export function applyCreateErrorToWorkspace(
  workspace: WorkspaceState,
  error: unknown,
): WorkspaceState {
  const failed = applyCreateError(initialEditorState, error);
  return withDiagnostics(
    workspace,
    failed.diagnostics,
    failed.diagnosticsTitle,
  );
}

/** Loads a document into an existing tab and makes it the active one. */
function applyOpenToTab(
  workspace: WorkspaceState,
  projectId: string,
  result: Extract<OpenDesignFileResult, { status: 'opened' | 'imported' }>,
  filePath: string,
): WorkspaceState {
  const openedAt = openedNow();
  const identity = result.status === 'opened' && result.linkIdentity;
  const owner =
    identity &&
    workspace.projects.find(
      ({ state }) => state.linkIdentity === identity && state.writeSignal,
    );
  return {
    ...replaceProject(workspace, projectId, (project) => {
      const state = applyOpenResult(project.state, result);
      if (owner && owner.state.writeSignal)
        state.session?.blockWritesUntil(owner.state.writeSignal);
      return { ...project, label: documentName(filePath), openedAt, state };
    }),
    activeTabId: projectId,
    recent: recordRecent(workspace.recent, filePath, openedAt),
    homeDiagnostics: [],
  };
}

/**
 * Only reload a live session when explicitly reopening the clean, idle
 * active file. Background sessions may have published since the disk read.
 */
export function applyOpenToWorkspace(
  workspace: WorkspaceState,
  result: OpenDesignFileResult,
  mode: 'activate' | 'write-path' = 'activate',
): WorkspaceState {
  if (result.status === 'cancelled') {
    return workspace;
  }
  if (result.status === 'failed') {
    return withDiagnostics(workspace, result.errors, OPEN_FAILURE_TITLE);
  }

  const filePath =
    result.status === 'opened' ? result.filePath : result.sourcePath;
  // Once an import has a native file, its source opens a new draft.
  const existing = workspace.projects.find(
    (project) => projectPath(project) === filePath,
  );

  if (existing !== undefined) {
    const { session, dirty } = existing.state;
    if (
      session !== null &&
      (existing.id !== workspace.activeTabId || dirty || !session.canWrite())
    ) {
      return activateProjectTab(workspace, existing.id, {
        preferFileName: true,
      });
    }
    return applyOpenToTab(workspace, existing.id, result, filePath);
  }

  if (
    mode === 'activate' &&
    result.status === 'opened' &&
    result.linkIdentity
  ) {
    const same = workspace.projects.find(
      (tab) => tab.state.linkIdentity === result.linkIdentity,
    );
    if (same) return activateProjectTab(workspace, same.id);
  }

  return addProject(
    workspace,
    documentName(filePath),
    applyOpenResult(initialEditorState, result),
  );
}

/** Applies a create result; a new design always gets its own 新建聊天 tab. */
export function applyCreateToWorkspace(
  workspace: WorkspaceState,
  result: CreateDesignFileResult,
): WorkspaceState {
  if (result.status === 'failed') {
    return withDiagnostics(workspace, result.errors, CREATE_FAILURE_TITLE);
  }

  return addProject(
    workspace,
    NEW_CHAT_TAB_LABEL,
    applyCreateResult(initialEditorState, result),
  );
}

/**
 * Applies a successful save to its original project. Saving an imported draft
 * moves its tab label and home record from the Pencil source to the assigned
 * design file.
 */
export function applySaveToProject(
  workspace: WorkspaceState,
  projectId: string,
  result: Extract<SaveDesignFileResult, { status: 'saved' | 'skipped' }>,
  savedVersion: number,
): WorkspaceState {
  const project = workspace.projects.find((tab) => tab.id === projectId);
  if (!project) {
    return workspace;
  }
  const previousPath = projectPath(project);
  const saved = replaceProject(workspace, project.id, (active) => ({
    ...active,
    label:
      active.state.filePath === null
        ? documentName(result.filePath)
        : active.label,
    state: applySaveResult(active.state, result, savedVersion),
  }));
  if (previousPath === null || previousPath === result.filePath) {
    return saved;
  }
  return {
    ...saved,
    recent: renameRecentPath(saved.recent, previousPath, result.filePath),
  };
}

/** Selects a tab; from home, a created design adopts its actual file name. */
export function activateProjectTab(
  workspace: WorkspaceState,
  projectId: string,
  options: { preferFileName?: boolean } = {},
): WorkspaceState {
  const project = workspace.projects.find(
    (candidate) => candidate.id === projectId,
  );
  if (project === undefined) {
    return workspace;
  }
  const fileName = options.preferFileName ? projectFileName(project) : null;
  const filePath = projectPath(project);
  const openedAt = openedNow();
  return {
    ...replaceProject(workspace, project.id, (candidate) => ({
      ...candidate,
      label: fileName ?? candidate.label,
      openedAt,
    })),
    activeTabId: project.id,
    recent:
      filePath === null
        ? workspace.recent
        : recordRecent(workspace.recent, filePath, openedAt),
    homeDiagnostics: [],
  };
}

export function showHome(workspace: WorkspaceState): WorkspaceState {
  return { ...workspace, activeTabId: HOME_TAB_ID, homeDiagnostics: [] };
}

/** Closing a tab keeps its recent record so it can be reopened from home. */
export function closeProjectTab(
  workspace: WorkspaceState,
  projectId: string,
): WorkspaceState {
  const index = workspace.projects.findIndex(
    (project) => project.id === projectId,
  );
  if (index === -1) {
    return workspace;
  }
  const projects = workspace.projects.filter(
    (project) => project.id !== projectId,
  );
  return {
    ...workspace,
    projects,
    activeTabId:
      workspace.activeTabId === projectId
        ? (projects[index]?.id ?? projects[index - 1]?.id ?? HOME_TAB_ID)
        : workspace.activeTabId,
  };
}

/** A renamed file keeps its editor session, history and recent-use time. */
export function renameWorkspaceFile(
  workspace: WorkspaceState,
  previousPath: string,
  filePath: string,
): WorkspaceState {
  return {
    ...workspace,
    homeDiagnostics: [],
    recent: renameRecentPath(workspace.recent, previousPath, filePath),
    projects: workspace.projects.map((project) => {
      if (projectPath(project) !== previousPath) return project;
      const result =
        project.state.filePath === previousPath
          ? project.state.session?.dispatch({
              type: 'set-document-path',
              filePath,
            })
          : undefined;
      return {
        ...project,
        label: documentName(filePath),
        state: {
          ...project.state,
          snapshot: result?.ok ? result.snapshot : project.state.snapshot,
          filePath:
            project.state.filePath === previousPath
              ? filePath
              : project.state.filePath,
          sourcePath:
            project.state.sourcePath === previousPath
              ? filePath
              : project.state.sourcePath,
        },
      };
    }),
  };
}

/** Applies one rename result while preserving the open editor session. */
export function applyRenameDesignFileResult(
  workspace: WorkspaceState,
  result: RenameDesignFileResult,
): WorkspaceState {
  if (result.status === 'renamed') {
    return renameWorkspaceFile(workspace, result.previousPath, result.filePath);
  }
  if (result.status === 'failed') {
    return showHomeWithDiagnostics(
      workspace,
      result.errors,
      '无法重命名设计稿',
    );
  }
  return workspace;
}

/** Remove the old path from both sources of home records without saving. */
export function removeWorkspaceFile(
  workspace: WorkspaceState,
  filePath: string,
): WorkspaceState {
  let next = workspace;
  for (const project of workspace.projects) {
    if (projectPath(project) === filePath) {
      next = closeProjectTab(next, project.id);
    }
  }
  return {
    ...next,
    recent: next.recent.filter((record) => record.filePath !== filePath),
    homeDiagnostics: [],
  };
}

/**
 * A missing file and a trashed file both discard the matching tabs and their
 * unsaved edits. Cancel and failure keep every open project intact.
 */
export function applyDeleteDesignFileResult(
  workspace: WorkspaceState,
  result: DeleteDesignFileResult,
): WorkspaceState {
  if (result.status === 'deleted' || result.status === 'missing') {
    return removeWorkspaceFile(workspace, result.filePath);
  }
  if (result.status === 'failed') {
    return showHomeWithDiagnostics(workspace, result.errors, '无法删除设计稿');
  }
  return workspace;
}

/** Shows restore failures on the home page, where the user can retry a file. */
export function showHomeWithDiagnostics(
  workspace: WorkspaceState,
  diagnostics: Diagnostic[],
  title: string,
): WorkspaceState {
  return {
    ...workspace,
    activeTabId: HOME_TAB_ID,
    homeDiagnostics: diagnostics,
    homeDiagnosticsTitle: title,
  };
}

export function showHomeOpenError(
  workspace: WorkspaceState,
  error: unknown,
): WorkspaceState {
  const failed = applyOpenError(initialEditorState, error);
  return showHomeWithDiagnostics(
    workspace,
    failed.diagnostics,
    failed.diagnosticsTitle,
  );
}

/**
 * Loads a restored project into its own tab. A missing or invalid target
 * returns to home so the reason is visible there.
 */
export function applyOpenToProject(
  workspace: WorkspaceState,
  projectId: string,
  result: OpenDesignFileResult,
): WorkspaceState {
  if (result.status === 'cancelled') {
    return workspace;
  }
  const project = workspace.projects.find(
    (candidate) => candidate.id === projectId,
  );
  const filePath =
    result.status === 'imported' ? result.sourcePath : result.filePath;
  if (!project || projectPath(project) !== filePath) return workspace;
  // MCP may have loaded and edited the restored tab during the disk read.
  if (project.state.session) return activateProjectTab(workspace, projectId);
  if (result.status === 'failed') {
    return showHomeWithDiagnostics(
      workspace,
      result.errors,
      OPEN_FAILURE_TITLE,
    );
  }
  return applyOpenToTab(workspace, projectId, result, filePath);
}
