import { Check, ChevronDown } from 'lucide-react';
import {
  Collapsible,
  CollapsibleContent,
  CollapsibleTrigger,
} from '@/components/ui/collapsible';
import { ScrollArea } from './ScrollArea';
import type { ElementSuggestionRun } from './use-element-suggestions';

export function AgentPanel({
  run,
  onCancel,
}: {
  run?: ElementSuggestionRun;
  onCancel?: () => void;
}) {
  const status =
    run === undefined
      ? '尚未执行'
      : run.status === 'running'
        ? '执行中'
        : run.status === 'cancelling'
          ? '正在取消'
          : run.status === 'cancelled'
            ? '已取消'
            : run.status === 'succeeded'
              ? '已成功'
              : '执行失败';
  return (
    <div className="flex h-full min-h-0 flex-col">
      <div className="flex h-9 shrink-0 items-center justify-between gap-2 rounded-xl px-2.5 text-xs">
        <span role="status" aria-live="polite" className="text-[#828282]">
          {status}
        </span>
        <div className="flex items-center gap-2">
          <span className="text-[#5F6068]">Codex</span>
          {run?.status === 'running' || run?.status === 'cancelling' ? (
            <button
              type="button"
              aria-label="取消任务"
              disabled={run.status === 'cancelling'}
              onClick={onCancel}
              className="rounded-md px-2 py-1 text-[#596273] hover:bg-[#F8F9FB] disabled:cursor-wait disabled:opacity-50"
            >
              {run.status === 'cancelling' ? '正在取消' : '取消'}
            </button>
          ) : null}
        </div>
      </div>
      <ScrollArea key={run?.runId} label="Codex 运行记录">
        <div className="flex flex-col gap-2.5 px-2.5 pb-2 text-xs">
          {run === undefined ? (
            <p className="py-2 leading-relaxed text-[#828282]">
              选中一个元素并输入需求，查看修改建议。
            </p>
          ) : (
            <>
              <p className="self-end rounded-xl bg-[#23272F] px-3 py-1.5 wrap-anywhere whitespace-pre-wrap text-white">
                {run.requirement}
              </p>
              <p className="wrap-anywhere text-[#596273]">
                选中元素：{run.elementId}
              </p>
              {run.status === 'running' || run.status === 'cancelling' ? (
                <p className="text-[#596273]">{run.message}</p>
              ) : null}
              {run.status === 'cancelled' ? (
                <p className="text-[#596273]">
                  本次执行已取消，可以重新发送需求。
                </p>
              ) : null}
              {run.status === 'failed' ? (
                <p
                  role="alert"
                  className="wrap-anywhere whitespace-pre-wrap text-red-600"
                >
                  {run.message}
                </p>
              ) : null}
              {run.status === 'succeeded' ? (
                <>
                  <p className="text-[#596273]">
                    以下为修改建议，画布保持原状。
                  </p>
                  {run.suggestions.map((suggestion) => (
                    <Collapsible
                      key={JSON.stringify([
                        suggestion.targetElementId,
                        suggestion.property,
                      ])}
                      defaultOpen
                      className="rounded-xl border border-[#E8EAEE] bg-white shadow-[0_1px_2px_#00000008]"
                    >
                      <CollapsibleTrigger
                        type="button"
                        className="group flex min-h-[26px] w-full cursor-pointer items-center justify-between gap-2 rounded-[11px] px-2 text-left text-xs text-[#1F2937] hover:bg-[#F8F9FB] focus-visible:outline-2 focus-visible:outline-ring"
                      >
                        <span className="flex min-w-0 items-center gap-1.5">
                          <Check
                            size={12}
                            className="shrink-0 text-[#12B76A]"
                            aria-hidden="true"
                          />
                          <span className="wrap-anywhere">
                            {suggestion.targetElementId} · {suggestion.property}
                          </span>
                        </span>
                        <ChevronDown
                          size={13}
                          aria-hidden="true"
                          className="shrink-0 text-[#9CA3AF] group-data-[state=open]:rotate-180"
                        />
                      </CollapsibleTrigger>
                      <CollapsibleContent>
                        <dl className="flex flex-col gap-2 border-t border-[#E8EAEE] px-2 pt-2 pb-2.5">
                          <div>
                            <dt className="text-[11px] font-medium text-[#596273]">
                              目标元素 ID
                            </dt>
                            <dd className="mt-1 wrap-anywhere text-[#202328]">
                              {suggestion.targetElementId}
                            </dd>
                          </div>
                          <div>
                            <dt className="text-[11px] font-medium text-[#596273]">
                              建议新值
                            </dt>
                            <dd className="mt-1 rounded-md bg-[#F6F7F9] px-2 py-1.5 font-mono text-[11px] leading-relaxed wrap-anywhere whitespace-pre-wrap text-[#202328]">
                              {JSON.stringify(suggestion.value, null, 2)}
                            </dd>
                          </div>
                          <div>
                            <dt className="text-[11px] font-medium text-[#596273]">
                              原因
                            </dt>
                            <dd className="mt-1 leading-relaxed wrap-anywhere text-[#202328]">
                              {suggestion.reason}
                            </dd>
                          </div>
                        </dl>
                      </CollapsibleContent>
                    </Collapsible>
                  ))}
                </>
              ) : null}
            </>
          )}
        </div>
      </ScrollArea>
    </div>
  );
}
