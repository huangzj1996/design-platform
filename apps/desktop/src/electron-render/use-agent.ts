import { useLayoutEffect, useRef, useState } from 'react';
import type { AgentResult } from '../electron-preload/contract';
import type {
  HistoryCommand,
  HistoryPage,
  Turn,
  TurnEvent,
} from '../electron-preload/conversations';
import type { useMcpTasks } from './mcp/useMcpTasks';
import { activeProjectOf, type WorkspaceState } from './workspace';

const empty: HistoryPage = {
  current: { id: '', title: '新对话', draft: '' },
  conversations: [],
  moreConversations: false,
  turns: [],
  moreTurns: false,
};

type Session = {
  page: HistoryPage;
  latest?: { id: string; turn: Turn; stop?: () => void };
  loading?: boolean;
  sending?: string;
  error?: string;
};

function withTurn(page: HistoryPage, id: string, turn: Turn) {
  if (page.current.id !== id) return page;
  const turns = page.turns.slice();
  const index = turns.findIndex((item) => item.taskId === turn.taskId);
  if (index === -1) turns.push(turn);
  else turns[index] = turn;
  return { ...page, turns };
}

export function useAgent(
  workspace: WorkspaceState,
  begin: ReturnType<typeof useMcpTasks>['beginAgent'],
  ready = true,
) {
  const [sessions, setSessions] = useState(new Map<string, Session>());
  const open = useRef(new Set<string>());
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

  function request(command: HistoryCommand) {
    const key = command.sessionId;
    const id = command.type === 'select' ? command.id : current.id;
    const api = window.designAi;
    if (!api?.history) return;
    update(key, (prev) => ({ ...prev, loading: true, error: undefined }));
    void api
      .history({
        turnLimit: limits.current.get(id),
        conversationLimit: Math.max(20, page.conversations.length),
        ...command,
      })
      .then(
        (next) => {
          update(key, (prev) => {
            const latest =
              command.type === 'delete' && command.id === prev.latest?.id
                ? undefined
                : prev.latest;
            const data = latest ? withTurn(next, latest.id, latest.turn) : next;
            const current =
              data.current.id === prev.page.current.id
                ? { ...data.current, draft: prev.page.current.draft }
                : data.current;
            return {
              ...prev,
              latest,
              loading: false,
              page: { ...data, current },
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
    const active = new Set<string>();
    for (const {
      state: { sessionId: key, filePath },
    } of workspace.projects) {
      if (!key) continue;
      active.add(key);
      if (open.current.has(key)) continue;
      const persistent = !!(filePath && window.designAi?.history);
      const page = persistent
        ? empty
        : { ...empty, current: { ...empty.current, id: key } };
      setSessions((prev) => new Map(prev).set(key, { page }));
      if (persistent) request({ type: 'open', sessionId: key, filePath });
    }
    for (const key of open.current) {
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

  function setDraft(text: string) {
    if (!current.id) return;
    update(sessionId, (prev) => ({
      ...prev,
      error: undefined,
      page: {
        ...prev.page,
        current: { ...prev.page.current, draft: text },
        conversations: prev.page.conversations.map((item) =>
          item.id === current.id ? { ...item, draft: text } : item,
        ),
      },
    }));
    window.designAi?.writeHistory?.({
      type: 'draft',
      sessionId,
      id: current.id,
      text,
    });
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
    const message = api.publicPrompt?.(prompt) ?? prompt;
    const title =
      !page.turns.length && current.title === '新对话'
        ? Array.from(message).slice(0, 20).join('')
        : current.title;
    let accepted = false;
    update(sessionId, (prev) => ({ ...prev, sending: id, error: undefined }));
    function accept() {
      accepted = true;
      update(sessionId, (prev) => {
        const active = prev.page.current;
        const draft =
          active.id === id && active.draft !== prompt ? active.draft : '';
        const sent = { ...current, title, draft };
        return {
          ...prev,
          sending: undefined,
          page: {
            ...prev.page,
            current: active.id === id ? sent : active,
            conversations: [
              sent,
              ...prev.page.conversations.filter((item) => item.id !== id),
            ],
          },
        };
      });
      onAccepted();
    }
    let events: TurnEvent[] = [];
    const publish = (turn: Turn) =>
      update(sessionId, (prev) => ({
        ...prev,
        latest: {
          id,
          turn,
          stop: turn.status === 'running' ? task.stop : undefined,
        },
        page: withTurn(prev.page, id, turn),
      }));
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
        publish({ ...base(), ...outcome, changed: task.changed });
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
  return {
    ...page,
    runningCount: Array.from(sessions.values()).filter(
      (item) => item.latest?.turn.status === 'running',
    ).length,
    runningId: running?.id ?? state?.sending,
    stop: running?.id === current.id ? running.stop : undefined,
    error: state?.error,
    send,
    setDraft,
    create: () => request({ type: 'new', sessionId }),
    select: (id: string) => request({ type: 'select', sessionId, id }),
    rename: (id: string, title: string) =>
      request({ type: 'rename', sessionId, id, title }),
    remove: (id: string) => request({ type: 'delete', sessionId, id }),
    loadTurns: () => {
      const turnLimit = page.turns.length + 20;
      limits.current.set(current.id, turnLimit);
      request({ type: 'read', sessionId, turnLimit });
    },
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
