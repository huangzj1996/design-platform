import { ChevronRight, CodeXml, Maximize2, X } from 'lucide-react';
import { useEffect, useEffectEvent, useRef, useState } from 'react';
import { Button } from '@/components/ui/button';
import { cn } from '@/lib/utils';
import type { ToolDetail, ToolEvent } from '../electron-preload/conversations';
import type { AgentControls } from './use-agent';

const status = {
  running: '调用中',
  completed: '成功',
  failed: '失败',
  interrupted: '已中断',
};

function Json({ label, value }: { label: string; value: unknown }) {
  return (
    <div>
      <p className="mb-1 text-muted-foreground">{label}</p>
      <pre className="max-h-44 overflow-auto overscroll-contain rounded-md bg-white p-2 text-[11px] leading-4">
        {JSON.stringify(value, null, 2)}
      </pre>
    </div>
  );
}

function Capture({ image }: { image: NonNullable<ToolDetail['screenshot']> }) {
  const dialog = useRef<HTMLDialogElement>(null);
  return (
    <div className="space-y-1.5">
      <p>
        截图 {image.width} × {image.height} · {image.scale}x
      </p>
      {image.dataUrl ? (
        <>
          <button
            type="button"
            className="group relative block w-full cursor-zoom-in overflow-hidden rounded-md bg-white"
            aria-label="放大截图"
            onClick={() => dialog.current?.showModal()}
          >
            <img
              src={image.dataUrl}
              alt="工具截图"
              className="max-h-40 w-full object-contain"
            />
            <Maximize2 className="absolute right-1 bottom-1 size-5 rounded bg-black/50 p-1 text-white group-hover:bg-black/80" />
          </button>
          <dialog
            aria-label="截图预览"
            ref={dialog}
            className="m-auto max-h-[90vh] max-w-[90vw] overflow-auto rounded-xl bg-white p-3 shadow-xl backdrop:bg-black/50"
            onKeyDown={(event) => event.stopPropagation()}
          >
            <div className="mb-2 flex items-center justify-between gap-3 text-xs">
              截图 {image.width} × {image.height}
              <Button
                type="button"
                aria-label="关闭预览"
                variant="ghost"
                size="icon-xs"
                onClick={() => dialog.current?.close()}
              >
                <X />
              </Button>
            </div>
            <img
              src={image.dataUrl}
              alt="工具截图原图"
              className="max-h-[78vh] w-[min(80vw,1080px)] object-contain"
            />
          </dialog>
        </>
      ) : (
        <p className="text-muted-foreground">截图未保留</p>
      )}
      {image.warnings.length > 0 && (
        <Json label="资源警告" value={image.warnings} />
      )}
    </div>
  );
}

type ToolProps = { event: ToolEvent; load: AgentControls['detail'] };

function Details({ event, load }: ToolProps) {
  const [detail, setDetail] = useState<ToolDetail | null>();
  const fetchDetail = useEffectEvent((id: string) => load(id));
  useEffect(() => {
    let current = true;
    fetchDetail(event.id).then(
      (data) => {
        if (current) setDetail(data ?? null);
      },
      () => {
        if (current) setDetail(null);
      },
    );
    return () => {
      current = false;
    };
  }, [event.id, event.status]);
  if (detail === undefined)
    return <p className="p-2 text-muted-foreground">加载中…</p>;
  if (!detail)
    return (
      <p className="p-2 text-destructive" role="alert">
        无法读取工具记录，请收起后重试。
      </p>
    );
  return (
    <div data-testid="agent-tool-detail" className="space-y-2 p-2 pt-0">
      {detail.durationMs !== undefined && (
        <p className="text-muted-foreground">耗时 {detail.durationMs} ms</p>
      )}
      {detail.screenshot && event.status === 'completed' && (
        <Capture image={detail.screenshot} />
      )}
      <Json label="参数" value={detail.args} />
      {detail.result !== undefined && (
        <Json label="结果" value={detail.result} />
      )}
      {detail.error && <p className="text-destructive">{detail.error}</p>}
    </div>
  );
}

export function AgentTool({ event, load }: ToolProps) {
  const [open, setOpen] = useState(false);
  return (
    <div className="min-w-0 rounded-lg bg-[#F6F7F9] text-[11px] text-[#596273]">
      <button
        type="button"
        data-testid="agent-tool"
        aria-expanded={open}
        className="flex w-full cursor-pointer items-center gap-1.5 rounded-lg px-2 py-1.5 text-left hover:bg-secondary"
        onClick={() => setOpen(!open)}
      >
        <CodeXml size={13} className="shrink-0" aria-hidden />
        <span className="flex-1 font-mono">{event.text}</span>
        <span
          className={cn(
            'shrink-0',
            event.status === 'failed' && 'text-destructive',
          )}
        >
          {status[event.status]}
        </span>
        <ChevronRight
          size={12}
          className={cn('shrink-0', open && 'rotate-90')}
          aria-hidden
        />
      </button>
      {open && <Details event={event} load={load} />}
    </div>
  );
}
