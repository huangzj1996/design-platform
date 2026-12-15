import type { ComponentProps } from 'react';
import { ChevronRight } from 'lucide-react';
import { cn } from '@/lib/utils';
import {
  Collapsible,
  CollapsibleContent,
  CollapsibleTrigger,
} from './collapsible';

export function Trace({ className, ...props }: ComponentProps<'div'>) {
  return (
    <div
      data-slot="trace"
      className={cn(
        'flex w-full min-w-0 flex-col gap-1 text-[11px]',
        className,
      )}
      {...props}
    />
  );
}

export function TraceLine({
  className,
  status,
  ...props
}: ComponentProps<'span'> & { status?: 'running' | 'error' | 'pending' }) {
  return (
    <span
      data-slot="trace-line"
      data-status={status}
      className={cn(
        'flex min-w-0 flex-1 items-center gap-1.5 text-muted-foreground transition-colors data-[status=error]:text-destructive',
        className,
      )}
      {...props}
    />
  );
}

export function TraceCollapsible(props: ComponentProps<typeof Collapsible>) {
  return (
    <Collapsible
      data-slot="trace-collapsible"
      className="flex w-full min-w-0 flex-col rounded-lg bg-muted"
      {...props}
    />
  );
}

export function TraceCollapsibleTrigger({
  children,
  ...props
}: ComponentProps<typeof CollapsibleTrigger>) {
  return (
    <CollapsibleTrigger
      data-slot="trace-collapsible-trigger"
      className="group/trace flex w-full cursor-pointer items-center gap-1.5 rounded-lg px-2 py-1.5 text-left hover:bg-secondary"
      {...props}
    >
      {children}
      <ChevronRight
        className="size-3 shrink-0 transition-transform group-data-[state=open]/trace:rotate-90"
        aria-hidden
      />
    </CollapsibleTrigger>
  );
}

export function TraceCollapsibleContent(
  props: ComponentProps<typeof CollapsibleContent>,
) {
  return (
    <CollapsibleContent
      data-slot="trace-collapsible-content"
      className="min-w-0 text-muted-foreground"
      {...props}
    />
  );
}
