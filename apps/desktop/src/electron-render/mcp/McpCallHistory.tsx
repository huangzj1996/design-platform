import type { McpCall } from '@design-ai/mcp-server';
import { RefreshCw } from 'lucide-react';
import { useEffect, useState } from 'react';
import { Button } from '@/components/ui/button';

const dateFormat = new Intl.DateTimeFormat('zh-CN', {
  dateStyle: 'short',
  timeStyle: 'medium',
  hour12: false,
});

export function CallHistory() {
  const [calls, setCalls] = useState<McpCall[] | null>();
  const [refresh, setRefresh] = useState(0);

  useEffect(() => {
    let active = true;
    window.designAi?.getMcpCalls?.().then(
      (data) => {
        if (active) setCalls(data);
      },
      () => {
        if (active) setCalls(null);
      },
    );
    return () => {
      active = false;
    };
  }, [refresh]);

  return (
    <section aria-label="调用记录" className="space-y-2 border-t pt-3">
      <div className="flex items-center justify-between">
        <h3 className="font-medium">调用记录</h3>
        <span className="ml-auto text-xs text-zinc-500">
          最近 200 条，退出后清空
        </span>
        <Button
          size="icon-xs"
          variant="ghost"
          aria-label="刷新调用记录"
          onClick={() => setRefresh((n) => n + 1)}
        >
          <RefreshCw />
        </Button>
      </div>
      {calls === null && <p role="alert">无法读取调用记录，请刷新重试</p>}
      {calls?.length === 0 && (
        <p className="text-xs text-zinc-500">暂无调用记录</p>
      )}
      {calls && calls.length > 0 && (
        <ol className="divide-y text-xs">
          {calls.map((call, index) => (
            <li key={`${call.timestamp}-${index}`} className="space-y-1 py-2">
              <div className="flex items-baseline justify-between gap-2 text-zinc-500">
                <time dateTime={new Date(call.timestamp).toISOString()}>
                  {dateFormat.format(call.timestamp)}
                </time>
                <span>{call.durationMs} ms</span>
              </div>
              <div className="flex items-baseline justify-between gap-2">
                <span className="font-mono">{call.tool}</span>
                <span className="break-all">{call.client}</span>
              </div>
              {call.documentName && (
                <p className="break-all text-zinc-600">{call.documentName}</p>
              )}
              {call.result === 'failure' ? (
                <details className="text-red-700">
                  <summary className="cursor-pointer">失败</summary>
                  <p className="mt-1">{call.error}</p>
                </details>
              ) : (
                <span className="text-emerald-700">成功</span>
              )}
            </li>
          ))}
        </ol>
      )}
    </section>
  );
}
