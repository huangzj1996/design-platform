import { useLayoutEffect, useMemo, useRef, useState } from 'react';
import type { AgentResult } from '../electron-preload/contract';
import type {
  Conversation,
  HistoryCommand,
  HistoryPage,
  Turn,
  TurnEvent,
} from '../electron-preload/conversations';
import type { useMcpTasks } from './mcp/useMcpTasks';
import { subtasksOf } from './subtasks';
import { activeProjectOf, type WorkspaceState } from './workspace';

export const defaultCollaboratorLimit = 5;
const empty: HistoryPage = {
  current: {
    id: '',
    title: '新对话',
    draft: '',
    collaboratorLimit: defaultCollaboratorLimit,
  },
  conversations: [],
  moreConversations: false,
  turns: [],
  moreTurns: false,
};

type Session = {
  page: HistoryPage;
  imported?: { id: string; turns: Turn[] };
  latest?: { id: string; turn: Turn; stop?: () => void };
  loading?: boolean;
  sending?: string;
  error?: string;
};

function withActivity(page: HistoryPage, active: Conversation) {
  return {
    ...page,
    current: page.current.id === active.id ? active : page.current,
    conversations: [
      active,
      ...page.conversations.filter((item) => item.id !== active.id),
    ],
  };
}

function withTurn(previous: Turn[], turn: Turn) {
  const turns = previous.slice();
  const index = turns.findIndex((item) => item.taskId === turn.taskId);
  if (index === -1) turns.push(turn);
  else turns[index] = turn;
  return turns;
}

export function useAgent(
  workspace: WorkspaceState,
  begin: ReturnType<typeof useMcpTasks>['beginAgent'],
  ready = true,
) {
  const [sessions, setSessions] = useState(new Map<string, Session>());
  const open = useRef(new Map<string, boolean>());
  const limits = useRef(new Map<string, number>());
  const sessionId = activeProjectOf(workspace)?.state.sessionId ?? '';
  const state = sessions.get(sessionId);
  const page = state?.page ?? empty;
  const { current } = page;

  function update(key: string, apply: (previous: Session) => Session) {
    setSessions((previous) => {
      const value = previous.get(key);
      if (!value) return previous;
      return new Map(previous).set(key, apply(value));
    });
  }

  useLayoutEffect(() => {
    if (!ready || !window.designAi?.writeHistory) return;
    const unsubscribe = workspace.projects.map(({ state }) => {
      const { sessionId, session } = state;
      if (!sessionId) return;
      return session?.onElementChanges((changes) =>
        window.designAi?.writeHistory?.({
          type: 'elements',
          sessionId,
          changes,
        }),
      );
    });
    return () => unsubscribe.forEach((stop) => stop?.());
  }, [workspace.projects, ready]);

  function request(command: HistoryCommand) {
    const key = command.sessionId;
    const api = window.designAi;
    if (!api?.history) return;
    if (page.turns.length > 20)
      limits.current.set(current.id, page.turns.length);
    let id = current.id;
    if (command.type === 'select') id = command.id;
    if (command.type === 'delete' && command.id === current.id)
      id = page.conversations.find((item) => item.id !== current.id)?.id ?? '';
    update(key, (prev) => ({ ...prev, loading: true, error: undefined }));
    void api
      .history({
        turnLimit: command.type === 'open' ? undefined : limits.current.get(id),
        conversationLimit: Math.max(20, page.conversations.length),
        ...command,
      })
      .then(
        (next) => {
          update(key, (prev) => {
            const deleted = command.type === 'delete' ? command.id : undefined;
            const latest =
              deleted === prev.latest?.id ? undefined : prev.latest;
            const attaching =
              command.type === 'open' && prev.page.current.id === key;
            const turns =
              latest?.id === next.current.id
                ? withTurn(next.turns, latest.turn)
                : next.turns;
            const current =
              attaching || next.current.id === prev.page.current.id
                ? {
                    ...next.current,
                    draft: prev.page.current.draft,
                    collaboratorLimit: prev.page.current.collaboratorLimit,
                  }
                : next.current;
            const imported = attaching
              ? { id: current.id, turns: prev.page.turns }
              : prev.imported;
            return {
              ...prev,
              imported: deleted === imported?.id ? undefined : imported,
              latest,
              loading: false,
              page: { ...next, turns, current },
            };
          });
        },
        () => {
          update(key, (prev) => ({
            ...prev,
            loading: false,
            error: '无法读取或更新对话，请重新打开设计稿',
          }));
        },
      );
  }

  useLayoutEffect(() => {
    if (!ready) return;
    const active = new Map<string, boolean>();
    for (const {
      state: { sessionId: key, filePath, session },
    } of workspace.projects) {
      if (!key) continue;
      const persistent = !!(filePath && window.designAi?.history);
      active.set(key, persistent);
      if (open.current.get(key) === persistent) continue;
      if (!open.current.has(key)) {
        const page = persistent
          ? empty
          : { ...empty, current: { ...empty.current, id: key } };
        setSessions((prev) => new Map(prev).set(key, { page }));
      }
      if (persistent)
        request({
          type: 'open',
          sessionId: key,
          filePath,
          document: session?.getSnapshot().document,
        });
    }
    for (const key of open.current.keys()) {
      if (active.has(key)) continue;
      window.designAi?.writeHistory?.({ type: 'release', sessionId: key });
      setSessions((prev) => {
        const next = new Map(prev);
        next.delete(key);
        return next;
      });
    }
    open.current = active;
  }, [workspace.projects, ready]);

  const previousSessions = useRef(sessions);
  useLayoutEffect(() => {
    for (const [sessionId, { page }] of sessions) {
      const before = previousSessions.current.get(sessionId)?.page.current;
      const { id, draft, collaboratorLimit } = page.current;
      if (!before || !id || id === sessionId) continue;
      if (
        (before.id === sessionId &&
          collaboratorLimit !== defaultCollaboratorLimit) ||
        (before.id === id && before.collaboratorLimit !== collaboratorLimit)
      )
        window.designAi?.writeHistory?.({
          type: 'collaboratorLimit',
          sessionId,
          id,
          limit: collaboratorLimit,
        });
      if (
        (before.id === sessionId && draft) ||
        (before.id === id && before.draft !== draft)
      )
        window.designAi?.writeHistory?.({
          type: 'draft',
          sessionId,
          id,
          text: draft,
        });
    }
    previousSessions.current = sessions;
  }, [sessions]);

  function setDraft(text: string) {
    if (!current.id) return;
    update(sessionId, (prev) => ({
      ...prev,
      error: undefined,
      page: withActivity(prev.page, { ...prev.page.current, draft: text }),
    }));
  }

  function setCollaboratorLimit(collaboratorLimit: number) {
    if (!current.id) return;
    update(sessionId, (prev) => ({
      ...prev,
      page: withActivity(prev.page, {
        ...prev.page.current,
        collaboratorLimit,
      }),
    }));
  }

  function send(prompt: string, onAccepted: () => void) {
    if (!prompt.trim()) return '请输入设计需求';
    const api = window.designAi;
    if (!api) return '无法连接本地 Codex';
    if (!current.id || state?.loading) return '正在加载对话，请稍后再试';
    const started = begin();
    if ('error' in started) return started.error;
    const { binding, task, session } = started;
    const { sessionId, taskId } = binding;
    const id = current.id;
    const { text: message, title: suggestedTitle } = api.publicPrompt(prompt);
    const title =
      !page.turns.length && current.title === '新对话'
        ? suggestedTitle
        : current.title;
    let accepted = false;
    update(sessionId, (prev) => ({ ...prev, sending: id, error: undefined }));
    function accept() {
      accepted = true;
      update(sessionId, (prev) => {
        const active = prev.page.current;
        const target =
          id === sessionId && prev.imported ? active : { ...current, title };
        const draft =
          active.id === target.id && active.draft !== prompt
            ? active.draft
            : '';
        const sent = {
          ...target,
          draft,
          collaboratorLimit:
            active.id === target.id
              ? active.collaboratorLimit
              : target.collaboratorLimit,
        };
        return {
          ...prev,
          sending: undefined,
          page: withActivity(prev.page, sent),
        };
      });
      onAccepted();
    }
    let events: TurnEvent[] = [];
    const publish = (turn: Turn) =>
      update(sessionId, (prev) => {
        const page =
          prev.page.current.id === id
            ? { ...prev.page, turns: withTurn(prev.page.turns, turn) }
            : prev.page;
        const finished =
          turn.status !== 'running' &&
          (page.current.id === id
            ? page.current
            : page.conversations.find((item) => item.id === id));
        return {
          ...prev,
          imported:
            id === sessionId && prev.imported
              ? { ...prev.imported, turns: withTurn(prev.imported.turns, turn) }
              : prev.imported,
          latest: {
            id,
            turn,
            stop: turn.status === 'running' ? task.stop : undefined,
          },
          page: finished ? withActivity(page, finished) : page,
        };
      });
    const base = () => ({ taskId, prompt: message, events });
    const showProgress = (phase?: string) =>
      publish({ ...base(), status: 'running', phase });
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
        if (!accepted && outcome.status === 'failed') {
          const error = outcome.error;
          update(sessionId, (prev) => ({ ...prev, sending: undefined, error }));
          return;
        }
        if (!accepted) accept();
        api.writeHistory?.({
          type: 'finish',
          binding,
          outcome,
          document: task.changed ? session.getSnapshot().document : undefined,
        });
        events = events.map((event) =>
          event.type === 'tool' && event.status === 'running'
            ? { ...event, status: 'interrupted' }
            : event,
        );
        publish({
          ...base(),
          ...outcome,
          changed: task.changed,
          endedAt: Date.now(),
        });
      },
      { once: true },
    );

    const run = async () => {
      try {
        unsubscribe = api.onAgentProgress(({ binding: source, ...event }) => {
          if (
            task.signal.aborted ||
            source.taskId !== taskId ||
            source.sessionId !== sessionId
          )
            return;
          if (!accepted) accept();
          if (event.type === 'phase') return showProgress(event.text);
          const index =
            event.type === 'tool'
              ? events.findIndex(
                  (item) => item.type === 'tool' && item.id === event.id,
                )
              : -1;
          events = index < 0 ? [...events, event] : events.with(index, event);
          showProgress();
        });
        outcome = await api.runAgent({
          binding,
          prompt,
          conversationId: id === sessionId ? '' : id,
          collaboratorLimit: current.collaboratorLimit,
          document: session.getSnapshot().document,
          revision: task.startRevision,
        });
      } catch {
        outcome = { status: 'failed', error: '本地 Codex 调用失败' };
      }
      if (!task.signal.aborted) task.complete();
    };
    void run();
  }
  const running =
    state?.latest?.turn.status === 'running' ? state.latest : undefined;
  const runningCount = useMemo(() => {
    if (!running) return 0;
    const workers = new Set<string>();
    for (const job of subtasksOf(running.turn)) {
      const attempt = job.attempts.at(-1);
      if (job.status === 'running' && attempt?.status === 'running')
        workers.add(attempt.workerId);
    }
    return workers.size;
  }, [running]);
  const owner = running?.id ?? state?.sending;
  const runningId =
    owner === sessionId && state?.imported ? state.imported.id : owner;
  return {
    ...page,
    turns:
      state?.imported?.id === current.id
        ? [...state.imported.turns, ...page.turns]
        : page.turns,
    runningCount,
    runningId,
    stop: runningId === current.id ? running?.stop : undefined,
    error: state?.error,
    send,
    setDraft,
    setCollaboratorLimit,
    create: () =>
      request({
        type: 'new',
        sessionId,
        occupied: state?.imported?.turns.length ? state.imported.id : undefined,
      }),
    select: (id: string) => request({ type: 'select', sessionId, id }),
    rename: (id: string, title: string) =>
      request({ type: 'rename', sessionId, id, title }),
    remove: (id: string) => request({ type: 'delete', sessionId, id }),
    loadTurns: () =>
      request({ type: 'read', sessionId, turnLimit: page.turns.length + 20 }),
    loadConversations: () =>
      request({
        type: 'read',
        sessionId,
        conversationLimit: page.conversations.length + 20,
      }),
    detail: (toolId: string) =>
      window.designAi!.toolDetail(sessionId, current.id, toolId),
  };
}
export type AgentControls = ReturnType<typeof useAgent>;
