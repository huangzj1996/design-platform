import type { ReactElement } from 'react';
import {
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from '@/components/ui/tooltip';
import { cn } from '@/lib/utils';

interface ControlTooltipProps {
  children: ReactElement<{ disabled?: boolean }>;
  content: string | undefined;
  disabledClassName?: string;
}

export function ControlTooltip({
  children,
  content,
  disabledClassName,
}: ControlTooltipProps) {
  return (
    <Tooltip>
      <TooltipTrigger
        asChild
        {...(content === undefined ? { 'aria-describedby': undefined } : {})}
      >
        {content !== undefined && children.props.disabled ? (
          <span
            tabIndex={0}
            aria-disabled="true"
            className={cn(
              'inline-grid min-w-0 cursor-not-allowed [&>*]:pointer-events-none',
              disabledClassName,
            )}
          >
            {children}
          </span>
        ) : (
          children
        )}
      </TooltipTrigger>
      {content === undefined ? null : (
        <TooltipContent className="max-w-xs [overflow-wrap:anywhere]">
          {content}
        </TooltipContent>
      )}
    </Tooltip>
  );
}
