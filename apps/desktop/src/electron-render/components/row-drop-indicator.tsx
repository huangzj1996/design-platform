import { cn } from '@/lib/utils';

export type RowDropPosition = 'before' | 'after';

export function RowDropIndicator({
  position,
  testId,
}: {
  position: RowDropPosition;
  testId: string;
}) {
  return (
    <span
      aria-hidden="true"
      data-testid={testId}
      className={cn(
        'pointer-events-none absolute right-2 left-2 z-10 h-0.5 rounded-full bg-[#4592FF]',
        position === 'before' ? '-top-px' : '-bottom-px',
      )}
    />
  );
}
