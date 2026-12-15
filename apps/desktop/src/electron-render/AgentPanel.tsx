import { ArrowDown, LoaderCircle } from 'lucide-react';
import { useLayoutEffect, useRef, useState } from 'react';
import { Button } from '@/components/ui/button';
import type { Turn } from '../electron-preload/conversations';
import { AgentMessage } from './AgentMessage';
import { AgentTool } from './AgentTool';
import { ConversationMenu } from './ConversationMenu';
import { ScrollArea } from './ScrollArea';
import type { AgentControls } from './use-agent';

const statuses = {
  running: '执行中',
  completed: '已结束',
  stopped: '已停止',
  failed: '执行失败',
  timeout: '已超时',
  interrupted: '已中断',
};

function AgentTurn({
  turn,
  latest,
  detail,
}: {
  turn: Turn;
  latest: boolean;
  detail: AgentControls['detail'];
}) {
  const lastMessage = turn.events.findLastIndex(
    (event) => event.type === 'message',
  );
  const showReply =
    turn.status === 'completed' &&
    turn.events[lastMessage]?.text !== turn.reply;
  return (
    <article
      data-testid="agent-turn"
      data-task={turn.taskId}
      className="flex min-w-0 flex-col gap-2"
    >
      <AgentMessage text={turn.prompt} user />
      <div className="flex items-center justify-between gap-2">
        <span className="font-semibold">Codex</span>
        <span
          role={latest ? 'status' : undefined}
          className="flex items-center gap-1.5 text-[11px] text-muted-foreground"
        >
          {turn.status === 'running' && (
            <LoaderCircle
              size={12}
              className="shrink-0 animate-spin"
              aria-hidden
            />
          )}
          {turn.status === 'running' && turn.phase
            ? turn.phase
            : statuses[turn.status]}
        </span>
      </div>
      {turn.events.map((event, index) => {
        if (event.type === 'tool')
          return <AgentTool key={event.id} event={event} load={detail} />;
        if (event.type === 'error')
          return (
            <p key={index} role="alert" className="text-destructive">
              {event.text}
            </p>
          );
        return <AgentMessage key={index} text={event.text} />;
      })}
      {showReply && <AgentMessage text={turn.reply} />}
      {'error' in turn && (
        <p role="alert" className="text-destructive">
          {turn.error}
        </p>
      )}
      {turn.status !== 'running' && (
        <p className="border-t border-border pt-2 text-[11px] text-muted-foreground">
          {turn.status === 'interrupted'
            ? '请核对已保存的设计稿'
            : !turn.changed
              ? '设计稿无变化'
              : turn.status === 'completed'
                ? '设计稿已修改'
                : '已保留本轮已提交的修改'}
        </p>
      )}
    </article>
  );
}

export type ReadingPositions = Map<
  string,
  { top: number; first: string; offset: number; latest: string }
>;

export function AgentPanel({
  agent,
  positions,
}: {
  agent: AgentControls;
  positions: ReadingPositions;
}) {
  const {
    current: { id },
    turns,
    runningId,
  } = agent;
  const viewport = useRef<HTMLDivElement>(null);
  const first = turns[0]?.taskId;
  const last = turns.at(-1);
  const latest = [last?.taskId, last?.events.length, last?.status].join('/');
  const [unread, setUnread] = useState(false);

  function follow() {
    const node = viewport.current;
    positions.delete(id);
    setUnread(false);
    if (node) node.scrollTop = node.scrollHeight;
  }

  function remember(node: HTMLDivElement) {
    if (!first || !node.clientHeight) return;
    if (node.scrollHeight - node.clientHeight - node.scrollTop < 2) {
      positions.delete(id);
      setUnread(false);
      return;
    }
    const offset = node.querySelector('article')?.offsetTop ?? 0;
    positions.set(id, {
      top: node.scrollTop,
      first,
      offset,
      latest: positions.get(id)?.latest ?? latest,
    });
  }

  useLayoutEffect(() => {
    const node = viewport.current;
    if (!node || !first) return;
    const saved = positions.get(id);
    if (!saved) {
      node.scrollTop = node.scrollHeight;
      return;
    }
    if (saved.first !== first) {
      const anchor = Array.from(node.querySelectorAll('article')).find(
        (row) => row.dataset.task === saved.first,
      );
      if (anchor) saved.top += anchor.offsetTop - saved.offset;
      saved.first = first;
      saved.offset = node.querySelector('article')?.offsetTop ?? 0;
    }
    node.scrollTop = saved.top;
    setUnread(saved.latest !== latest);
  }, [first, id, latest, positions]);

  useLayoutEffect(() => {
    const node = viewport.current;
    if (!node || typeof ResizeObserver === 'undefined') return;
    const observer = new ResizeObserver(() => {
      if (node.clientHeight)
        node.scrollTop = positions.get(id)?.top ?? node.scrollHeight;
    });
    observer.observe(node);
    return () => observer.disconnect();
  }, [id, positions]);

  return (
    <div className="relative flex h-full min-h-0 flex-col">
      <ConversationMenu agent={agent} />
      {runningId && runningId !== id && (
        <Button
          type="button"
          size="xs"
          variant="secondary"
          className="mt-2 cursor-pointer"
          onClick={() => agent.select(runningId)}
        >
          <LoaderCircle className="size-3 animate-spin" aria-hidden />
          返回运行中的对话
        </Button>
      )}
      <ScrollArea
        label="Codex 运行记录"
        viewportRef={viewport}
        onScroll={remember}
      >
        <div className="flex flex-col gap-5 px-2 py-2.5 text-xs leading-5 wrap-anywhere text-[#23272F] [overflow-anchor:none]">
          {agent.moreTurns && (
            <Button
              type="button"
              variant="ghost"
              size="xs"
              onClick={agent.loadTurns}
            >
              加载更早的消息
            </Button>
          )}
          {turns.length === 0 && (
            <p className="py-2 text-muted-foreground">
              输入需求，Codex 会直接编辑当前设计稿。每轮修改可一次撤销。
            </p>
          )}
          {turns.map((turn) => (
            <AgentTurn
              key={turn.taskId}
              turn={turn}
              latest={turn === last}
              detail={agent.detail}
            />
          ))}
        </div>
      </ScrollArea>
      {unread && (
        <Button
          type="button"
          size="xs"
          className="absolute bottom-1 left-1/2 -translate-x-1/2 cursor-pointer rounded-full shadow"
          onClick={follow}
        >
          <ArrowDown className="size-3" /> 回到最新
        </Button>
      )}
    </div>
  );
}
