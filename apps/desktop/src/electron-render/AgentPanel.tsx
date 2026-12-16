import { ArrowDown, LoaderCircle } from 'lucide-react';
import { useLayoutEffect, useRef, useState } from 'react';
import { Button } from '@/components/ui/button';
import { Trace } from '@/components/ui/trace';
import type {
  Turn,
  ToolEvent,
  MessageEvent,
} from '../electron-preload/conversations';
import { AgentMessage } from './AgentMessage';
import { AgentSubtasks } from './AgentSubtasks';
import { AgentTool } from './AgentTool';
import { ConversationMenu } from './ConversationMenu';
import { MessageScroller } from '@shadcn/react/message-scroller';
import type { AgentControls } from './use-agent';

const statuses = {
  running: '执行中',
  completed: '已结束',
  stopped: '已停止',
  failed: '执行失败',
  timeout: '已超时',
  interrupted: '已中断',
};

function groupTools(events: Turn['events']) {
  const groups: (ToolEvent[] | MessageEvent)[] = [];
  for (const event of events) {
    if (
      event.type === 'attempt' ||
      event.type === 'subtask' ||
      event.assignmentId
    )
      continue;
    const previous = groups.at(-1);
    if (event.type !== 'tool') groups.push(event);
    else if (Array.isArray(previous)) previous.push(event);
    else groups.push([event]);
  }
  return groups;
}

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
    (event) => event.type === 'message' && !event.assignmentId,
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
      {groupTools(turn.events).map((event, index) => {
        if (Array.isArray(event))
          return (
            <Trace key={event[0].id}>
              {event.map((tool) => (
                <AgentTool key={tool.id} event={tool} load={detail} />
              ))}
            </Trace>
          );
        if (event.type === 'review')
          return (
            <p
              key={index}
              role="note"
              aria-label="视觉检查"
              className="border-l-2 border-border pl-2 text-xs leading-relaxed whitespace-pre-wrap wrap-anywhere"
            >
              {event.text}
            </p>
          );
        if (event.type === 'error')
          return (
            <p key={index} role="alert" className="text-destructive">
              {event.text}
            </p>
          );
        return <AgentMessage key={index} text={event.text} />;
      })}
      <AgentSubtasks turn={turn} detail={detail} />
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

export type ReadingPositions = Map<string, number>;

type PanelProps = {
  agent: AgentControls;
  positions: ReadingPositions;
};

function Transcript({ agent, positions }: PanelProps) {
  const {
    current: { id },
    turns,
  } = agent;
  const viewport = useRef<HTMLDivElement>(null);
  const [initialTop] = useState(() => positions.get(id));

  useLayoutEffect(() => {
    if (viewport.current && initialTop !== undefined)
      viewport.current.scrollTop = initialTop;
  }, [initialTop]);

  function remember(node: HTMLDivElement) {
    if (!node.clientHeight) return;
    if (node.scrollHeight - node.clientHeight - node.scrollTop < 2)
      positions.delete(id);
    else positions.set(id, node.scrollTop);
  }

  return (
    <MessageScroller.Provider
      autoScroll
      defaultScrollPosition={initialTop === undefined ? 'end' : 'start'}
      scrollEdgeThreshold={1}
    >
      <MessageScroller.Root className="relative min-h-0 flex-1">
        <MessageScroller.Viewport
          aria-label="Codex 运行记录"
          ref={viewport}
          onScroll={(event) => remember(event.currentTarget)}
          className="h-full overflow-x-hidden overflow-y-auto overscroll-contain [overflow-anchor:none] [scrollbar-width:thin]"
        >
          {agent.moreTurns && (
            <Button
              type="button"
              variant="ghost"
              size="xs"
              className="w-full"
              onClick={agent.loadTurns}
            >
              加载更早的消息
            </Button>
          )}
          <MessageScroller.Content className="flex min-w-0 flex-col gap-5 px-2 py-2.5 text-xs leading-5 wrap-anywhere text-foreground">
            {turns.length === 0 && (
              <MessageScroller.Item className="py-2 text-muted-foreground">
                输入需求，Codex 会直接编辑当前设计稿。每轮修改可一次撤销。
              </MessageScroller.Item>
            )}
            {turns.map((turn) => (
              <MessageScroller.Item key={turn.taskId} messageId={turn.taskId}>
                <AgentTurn
                  turn={turn}
                  latest={turn === turns.at(-1)}
                  detail={agent.detail}
                />
              </MessageScroller.Item>
            ))}
          </MessageScroller.Content>
        </MessageScroller.Viewport>
        <MessageScroller.Button
          behavior="auto"
          render={(props, { active }) =>
            active ? (
              <Button
                {...props}
                size="xs"
                className="absolute bottom-1 left-1/2 -translate-x-1/2 cursor-pointer rounded-full shadow"
              />
            ) : null
          }
        >
          <ArrowDown data-icon="inline-start" /> 回到最新
        </MessageScroller.Button>
      </MessageScroller.Root>
    </MessageScroller.Provider>
  );
}

export function AgentPanel({ agent, positions }: PanelProps) {
  const {
    current: { id },
    runningId,
  } = agent;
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
      <Transcript key={id} agent={agent} positions={positions} />
    </div>
  );
}
