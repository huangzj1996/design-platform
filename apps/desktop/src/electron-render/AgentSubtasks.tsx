import { ListChecks } from 'lucide-react';
import {
  TraceCollapsible,
  TraceCollapsibleContent,
  TraceCollapsibleTrigger,
} from '@/components/ui/trace';
import type { Turn } from '../electron-preload/conversations';
import { subtasksOf, type Attempt as Execution } from './subtasks';
import { AgentTool } from './AgentTool';
import type { AgentControls } from './use-agent';

const statuses = {
  queued: '排队中',
  paused: '已暂停',
  retrying: '待重试',
  running: '执行中',
  completed: '已完成',
  stopped: '已停止',
  failed: '执行失败',
  interrupted: '已中断',
};

type Props = { turn: Turn; detail: AgentControls['detail'] };

function Attempt({
  attempt,
  index,
  retry,
  detail,
}: {
  attempt: Execution;
  index: number;
  retry: boolean;
  detail: Props['detail'];
}) {
  const { events, workerNumber, status, durationMs, reply, error } = attempt;
  const last = events.findLast((event) => event.type === 'message');
  return (
    <section
      data-testid="agent-attempt"
      className="flex min-w-0 flex-col gap-1 border-l border-border pl-2 text-[11px]"
    >
      <div className="flex flex-wrap items-center justify-between gap-x-2">
        <span className="font-medium text-foreground">
          第 {index + 1} 次{retry ? '执行（重试）' : '执行'} · 协作者{' '}
          {workerNumber}
        </span>
        <span>{statuses[status]}</span>
      </div>
      {durationMs !== undefined && <span>耗时 {durationMs} ms</span>}
      {events.map((event, i) =>
        event.type === 'tool' ? (
          <AgentTool key={event.id} event={event} load={detail} />
        ) : (
          <p key={i} className="whitespace-pre-wrap">
            {event.text}
          </p>
        ),
      )}
      {reply && reply !== last?.text && (
        <p className="whitespace-pre-wrap text-foreground">{reply}</p>
      )}
      {error && <p className="text-destructive">{error}</p>}
    </section>
  );
}

export function AgentSubtasks({ turn, detail }: Props) {
  const jobs = subtasksOf(turn);
  if (!jobs.length) return null;
  const done = jobs.filter((job) => job.status === 'completed').length;
  return (
    <TraceCollapsible>
      <TraceCollapsibleTrigger data-testid="agent-subtasks">
        <ListChecks size={14} aria-hidden />
        <span className="flex-1 font-medium">子任务</span>
        <span className="tabular-nums">
          已完成 {done}/{jobs.length}
        </span>
      </TraceCollapsibleTrigger>
      <TraceCollapsibleContent>
        {jobs.map((job) => (
          <TraceCollapsible key={job.subtaskId}>
            <TraceCollapsibleTrigger data-testid="agent-subtask">
              <span className="min-w-0 flex-1 text-foreground">{job.text}</span>
              <span className="shrink-0 text-[11px]">
                {statuses[job.status]}
              </span>
            </TraceCollapsibleTrigger>
            <TraceCollapsibleContent>
              <div className="flex flex-col gap-3 px-2 pb-2">
                {!job.attempts.length && <span>尚未开始执行</span>}
                {job.attempts.map((attempt, i) => (
                  <Attempt
                    key={attempt.assignmentId}
                    attempt={attempt}
                    index={i}
                    retry={job.attempts[i - 1]?.status === 'failed'}
                    detail={detail}
                  />
                ))}
              </div>
            </TraceCollapsibleContent>
          </TraceCollapsible>
        ))}
      </TraceCollapsibleContent>
    </TraceCollapsible>
  );
}
