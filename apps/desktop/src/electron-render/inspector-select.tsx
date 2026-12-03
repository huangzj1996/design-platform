import { ChevronDown } from 'lucide-react';
import type { ReactNode } from 'react';
import { cn } from '@/lib/utils';
import { COMPACT_FIELD_CLASS } from './inspector-styles';

export function InspectorSelect({
  label,
  testId,
  value,
  onChange,
  disabled,
  className,
  children,
}: {
  label: string;
  testId?: string;
  value: string | undefined;
  onChange: (value: string) => void;
  disabled?: boolean;
  className?: string;
  children: ReactNode;
}) {
  return (
    <div className={cn(COMPACT_FIELD_CLASS, 'relative', className)}>
      <select
        aria-label={label}
        data-testid={testId}
        value={value ?? 'mixed'}
        onChange={(event) => onChange(event.currentTarget.value)}
        disabled={disabled}
        className="size-full min-w-0 appearance-none truncate rounded-lg bg-transparent pr-8 pl-2.5 enabled:cursor-pointer"
      >
        {value === undefined ? (
          <option value="mixed" disabled>
            混合
          </option>
        ) : null}
        {children}
      </select>
      <ChevronDown
        aria-hidden="true"
        size={14}
        className="pointer-events-none absolute right-2.5 text-[#9A9AA0]"
      />
    </div>
  );
}
