import { CodeXml, LoaderCircle } from 'lucide-react';
import { ScrollArea } from './ScrollArea';
import type { AgentRun } from './use-agent';

const statuses = {
  running: '执行中',
  completed: '已结束',
  stopped: '已停止',
  failed: '执行失败',
  timeout: '已超时',
};

export function AgentPanel({ run }: { run?: AgentRun }) {
  return (
    <div className="flex h-full min-h-0 flex-col">
      <div className="flex h-9 shrink-0 items-center justify-between gap-2 px-2.5 text-xs text-[#5F6068]">
        <span role="status" className="flex items-center gap-1.5">
          {run?.status === 'running' && (
            <LoaderCircle
              size={13}
              className="animate-spin"
              aria-hidden="true"
            />
          )}
          {run?.status === 'running' && run.phase
            ? run.phase
            : run
              ? statuses[run.status]
              : '尚未执行'}
        </span>
        <span>Codex</span>
      </div>
      <ScrollArea key={run?.taskId} label="Codex 运行记录" followLatest>
        <div className="flex flex-col gap-2.5 px-2.5 pb-2 text-xs leading-relaxed wrap-anywhere whitespace-pre-wrap text-[#23272F]">
          {!run ? (
            <p className="py-2 text-[#828282]">
              输入需求，Codex 会直接编辑当前设计稿。每轮修改可一次撤销。
            </p>
          ) : (
            <>
              <p className="self-end rounded-xl bg-[#23272F] px-3 py-1.5 text-white">
                {run.prompt}
              </p>
              {run.events.map(({ type, text }, index) => {
                if (type === 'tool')
                  return (
                    <div
                      key={index}
                      className="flex items-center gap-1.5 rounded-lg bg-[#F6F7F9] px-2 py-1 font-mono text-[11px] text-[#596273]"
                    >
                      <CodeXml
                        size={13}
                        className="shrink-0"
                        aria-hidden="true"
                      />
                      {text}
                    </div>
                  );
                if (type === 'error')
                  return (
                    <p key={index} role="alert" className="text-red-600">
                      {text}
                    </p>
                  );
                if (run.status === 'completed' && text === run.reply)
                  return null;
                return <p key={index}>{text}</p>;
              })}
              {run.status === 'completed' && <p>{run.reply}</p>}
              {'error' in run && (
                <p role="alert" className="text-red-600">
                  {run.error}
                </p>
              )}
              {run.status !== 'running' && (
                <p className="border-t border-[#ECECEE] pt-2 text-[#596273]">
                  {!run.changed
                    ? '设计稿无变化'
                    : run.status === 'completed'
                      ? '设计稿已修改'
                      : '已保留本轮已提交的修改'}
                </p>
              )}
            </>
          )}
        </div>
      </ScrollArea>
    </div>
  );
}
