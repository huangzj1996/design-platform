import {
  Check,
  ChevronDown,
  LoaderCircle,
  Pencil,
  Plus,
  Trash2,
} from 'lucide-react';
import { useState } from 'react';
import { Button } from '@/components/ui/button';
import {
  Popover,
  PopoverContent,
  PopoverTrigger,
} from '@/components/ui/popover';
import type { Conversation } from '../electron-preload/conversations';
import type { AgentControls } from './use-agent';

type Action =
  | { type: 'rename'; id: string; title: string }
  | { type: 'delete'; id: string };

export function ConversationMenu({ agent }: { agent: AgentControls }) {
  const { current, runningId } = agent;
  const [open, setOpen] = useState(false);
  const [action, setAction] = useState<Action>();
  function show(value: boolean) {
    setOpen(value);
    setAction(undefined);
  }

  function row({ id, title, draft }: Conversation) {
    const running = id === runningId;
    if (id === action?.id && action.type === 'rename') {
      const name = action.title.trim();
      return (
        <form
          className="space-y-2 p-1"
          onSubmit={(event) => {
            event.preventDefault();
            if (name) {
              agent.rename(id, name);
              show(false);
            }
          }}
        >
          <input
            aria-label="对话名称"
            autoFocus
            className="w-full rounded-md border border-input p-1.5 focus:outline-ring"
            value={action.title}
            onFocus={(event) => event.target.select()}
            onChange={(event) =>
              setAction({ ...action, title: event.target.value })
            }
          />
          <div className="flex justify-end gap-1">
            <Button
              type="button"
              size="xs"
              variant="ghost"
              onClick={() => setAction(undefined)}
            >
              取消
            </Button>
            <Button type="submit" size="xs" disabled={!name}>
              保存
            </Button>
          </div>
        </form>
      );
    }
    if (id === action?.id && action.type === 'delete') {
      return (
        <div className="space-y-2 p-1">
          <p className="wrap-anywhere">
            永久删除「{title}」的记录和草稿？设计稿不受影响。
          </p>
          <div className="flex justify-end gap-1">
            <Button
              type="button"
              size="xs"
              variant="ghost"
              onClick={() => setAction(undefined)}
            >
              取消
            </Button>
            <Button
              type="button"
              size="xs"
              variant="destructive"
              disabled={running}
              onClick={() => {
                agent.remove(id);
                show(false);
              }}
            >
              确认删除
            </Button>
          </div>
        </div>
      );
    }
    return (
      <div className="flex items-center gap-1 rounded-lg px-1 hover:bg-muted has-aria-current:bg-muted">
        <button
          type="button"
          aria-current={id === current.id ? 'true' : undefined}
          aria-label={title}
          className="flex min-w-0 flex-1 cursor-pointer items-center gap-1.5 rounded-md px-1 py-2 text-left"
          onClick={() => {
            agent.select(id);
            show(false);
          }}
        >
          <span className="truncate" title={title}>
            {title}
          </span>
          {running ? (
            <LoaderCircle className="size-3 shrink-0 animate-spin" />
          ) : (id === current.id ? current.draft : draft) ? (
            <span className="shrink-0 text-[11px] text-muted-foreground">
              草稿
            </span>
          ) : null}
          {id === current.id && <Check className="ml-auto size-3.5 shrink-0" />}
        </button>
        <Button
          type="button"
          variant="ghost"
          size="icon-xs"
          aria-label={'重命名 ' + title}
          title="重命名"
          className="cursor-pointer text-muted-foreground"
          onClick={() => setAction({ type: 'rename', id, title })}
        >
          <Pencil className="size-3.5" />
        </Button>
        <Button
          type="button"
          variant="ghost"
          size="icon-xs"
          aria-label={'删除 ' + title}
          title={running ? '运行中的对话无法删除' : '删除'}
          className="cursor-pointer text-muted-foreground hover:text-destructive"
          disabled={running}
          onClick={() => setAction({ type: 'delete', id })}
        >
          <Trash2 className="size-3.5" />
        </Button>
      </div>
    );
  }

  return (
    <div className="flex h-9 shrink-0 items-center justify-between gap-1 border-b border-border px-0.5 pb-1.5">
      <Popover open={open} onOpenChange={show}>
        <PopoverTrigger asChild>
          <button
            type="button"
            data-testid="agent-title"
            title={current.title}
            className="flex min-w-0 cursor-pointer items-center gap-1.5 rounded-lg px-1.5 py-1.5 text-[13px] font-medium hover:bg-accent"
            disabled={!current.id}
          >
            <span className="truncate">{current.title}</span>
            <ChevronDown
              size={14}
              aria-hidden
              className="shrink-0 text-muted-foreground"
            />
          </button>
        </PopoverTrigger>
        <PopoverContent
          aria-label="对话历史"
          align="start"
          className="max-h-[min(22rem,var(--radix-popover-content-available-height))] w-64 space-y-1 overflow-y-auto rounded-xl border-border p-2 text-xs"
          onKeyDown={(event) => event.stopPropagation()}
        >
          <h2 className="px-2 py-1 font-medium text-muted-foreground">
            对话历史
          </h2>
          <ul className="space-y-1">
            {agent.conversations.map((item) => (
              <li key={item.id}>{row(item)}</li>
            ))}
          </ul>
          {agent.moreConversations && (
            <Button
              type="button"
              size="xs"
              variant="ghost"
              className="w-full"
              onClick={agent.loadConversations}
            >
              加载更多对话
            </Button>
          )}
        </PopoverContent>
      </Popover>
      <Button
        type="button"
        size="icon-xs"
        variant="ghost"
        title="新建对话"
        aria-label="新建对话"
        className="cursor-pointer"
        disabled={!current.id}
        onClick={agent.create}
      >
        <Plus />
      </Button>
    </div>
  );
}
