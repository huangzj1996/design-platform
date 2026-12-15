import type { ComponentProps } from 'react';
import { cn } from '@/lib/utils';

export function Bubble({
  variant = 'default',
  className,
  ...props
}: ComponentProps<'div'> & { variant?: 'default' | 'ghost' }) {
  return (
    <div
      data-slot="bubble"
      data-variant={variant}
      className={cn(
        'group/bubble flex min-w-0 flex-col gap-1',
        variant === 'ghost' ? 'flex-1' : 'max-w-[85%]',
        className,
      )}
      {...props}
    />
  );
}

export function BubbleContent({ className, ...props }: ComponentProps<'div'>) {
  return (
    <div
      data-slot="bubble-content"
      className={cn(
        'min-w-0 rounded-xl bg-primary px-3 py-1.5 whitespace-pre-wrap text-primary-foreground group-data-[variant=ghost]/bubble:bg-transparent group-data-[variant=ghost]/bubble:p-0 group-data-[variant=ghost]/bubble:whitespace-normal group-data-[variant=ghost]/bubble:text-foreground',
        className,
      )}
      {...props}
    />
  );
}
