import type { ComponentProps } from 'react';
import { cn } from '@/lib/utils';

export function Message({
  className,
  align = 'start',
  ...props
}: ComponentProps<'div'> & { align?: 'start' | 'end' }) {
  return (
    <div
      data-slot="message"
      data-align={align}
      className={cn(
        'group/message relative flex w-full min-w-0 items-start gap-1 data-[align=end]:flex-row-reverse',
        className,
      )}
      {...props}
    />
  );
}
