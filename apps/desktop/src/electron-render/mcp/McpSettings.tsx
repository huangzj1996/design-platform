import { Copy, X } from 'lucide-react';
import { useEffect, useState } from 'react';
import { Button } from '@/components/ui/button';
import {
  Popover,
  PopoverContent,
  PopoverTrigger,
} from '@/components/ui/popover';
import type { McpStatus } from '../../electron-preload/contract';
import { AccessSettings } from './McpAccessSettings';
import { CallHistory } from './McpCallHistory';

export function McpSettings() {
  const [status, setStatus] = useState<McpStatus>();
  const [open, setOpen] = useState(false);
  const [dismissed, setDismissed] = useState(false);
  const [notice, setNotice] = useState('');
  useEffect(() => {
    window.designAi
      ?.getMcpStatus?.()
      .then(setStatus, () => setStatus({ status: 'failed' }));
  }, []);
  return (
    <>
      {status?.status === 'running' &&
        !dismissed &&
        !open &&
        Number(new URL(status.address).port) !== status.preferredPort && (
          <div
            role="alert"
            className="fixed top-16 left-1/2 z-50 flex w-max max-w-[90vw] -translate-x-1/2 items-center gap-3 rounded-lg border border-amber-300 bg-amber-50 px-4 py-3 text-sm text-amber-950 shadow"
          >
            <p>
              MCP 端口 {status.preferredPort} 已被占用。请更新客户端地址为{' '}
              {status.address}，避免向旧地址发送令牌。
            </p>
            <Button
              variant="ghost"
              size="icon-xs"
              aria-label="关闭提示"
              onClick={() => setDismissed(true)}
            >
              <X />
            </Button>
          </div>
        )}
      <Popover
        modal
        open={open}
        onOpenChange={(value) => {
          setOpen(value);
          setNotice('');
        }}
      >
        <PopoverTrigger asChild>
          <Button
            aria-label="MCP 设置"
            variant="ghost"
            size="xs"
            className="rounded-full text-zinc-500"
          >
            MCP
          </Button>
        </PopoverTrigger>
        <PopoverContent
          aria-label="MCP 设置"
          align="end"
          sideOffset={12}
          className="max-h-[80vh] w-[min(480px,92vw)] space-y-4 overflow-y-auto rounded-xl p-5 text-sm"
        >
          <header className="flex items-center justify-between">
            <h2 className="text-base font-semibold">MCP 设置</h2>
            <Button
              variant="ghost"
              size="icon-xs"
              aria-label="关闭设置"
              onClick={() => setOpen(false)}
            >
              <X />
            </Button>
          </header>
          {status?.status === 'running' ? (
            <>
              <div className="flex items-center gap-2">
                <span className="size-2 rounded-full bg-emerald-500" />
                本机服务运行中
              </div>
              <div className="flex items-center justify-between gap-2 rounded-lg bg-zinc-50 p-2">
                <code className="break-all text-xs">{status.address}</code>
                <Button
                  size="xs"
                  variant="outline"
                  onClick={async () => {
                    try {
                      await navigator.clipboard.writeText(status.address);
                      setNotice('已复制地址');
                    } catch {
                      setNotice('复制失败，请手动复制地址');
                    }
                  }}
                >
                  <Copy />
                  复制地址
                </Button>
              </div>
              {notice && (
                <p role="status" className="text-xs text-zinc-500">
                  {notice}
                </p>
              )}
              {open && (
                <AccessSettings
                  address={status.address}
                  settings={status.settings}
                  onChange={(settings) => setStatus({ ...status, settings })}
                />
              )}
              {open && <CallHistory />}
            </>
          ) : (
            <p>{status ? '本机服务启动失败' : '正在启动本机服务…'}</p>
          )}
        </PopoverContent>
      </Popover>
    </>
  );
}
