import { toIconKey } from '@design-ai/editor-core/leafer';
import { ChevronDown } from 'lucide-react';
import { DynamicIcon, iconNames, type IconName } from 'lucide-react/dynamic';
import { useId, useState } from 'react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import {
  Popover,
  PopoverContent,
  PopoverTrigger,
} from '@/components/ui/popover';
import { cn } from '@/lib/utils';
import { COMPACT_FIELD_CLASS } from './inspector-styles';

const PREVIEW_BATCH_SIZE = 48;
const iconCountFormat = new Intl.NumberFormat('zh-CN');
const ICON_TOTAL = iconCountFormat.format(iconNames.length);

function IconPreviews({
  icons,
  selected,
  onSelect,
}: {
  icons: readonly IconName[];
  selected: string;
  onSelect: (icon: IconName) => void;
}) {
  const [limit, setLimit] = useState(PREVIEW_BATCH_SIZE);

  if (icons.length === 0) {
    return (
      <p className="px-2 py-3 text-center text-xs text-muted-foreground">
        没有匹配的图标
      </p>
    );
  }

  return (
    <div
      role="group"
      aria-label="图标预览"
      className="min-h-0 max-h-64 overflow-y-auto overscroll-contain"
      onScroll={({ currentTarget }) => {
        const remaining =
          currentTarget.scrollHeight -
          currentTarget.scrollTop -
          currentTarget.clientHeight;
        if (limit < icons.length && remaining < 72) {
          setLimit((current) =>
            Math.min(current + PREVIEW_BATCH_SIZE, icons.length),
          );
        }
      }}
    >
      <div className="grid grid-cols-6 gap-1">
        {icons.slice(0, limit).map((icon) => (
          <Button
            key={icon}
            type="button"
            variant="ghost"
            size="icon"
            aria-label={icon}
            aria-pressed={icon === selected}
            title={icon}
            onClick={() => onSelect(icon)}
            className="w-full cursor-pointer focus-visible:ring-inset aria-pressed:bg-layer-selected aria-pressed:text-layer-selected-foreground aria-pressed:hover:bg-layer-selected/75"
          >
            <DynamicIcon
              name={icon}
              className="size-[18px]"
              aria-hidden="true"
            />
          </Button>
        ))}
      </div>
    </div>
  );
}

function IconPickerPanel({
  selected,
  onSelect,
}: {
  selected: string;
  onSelect: (icon: IconName) => void;
}) {
  const [search, setSearch] = useState('');
  const query = search
    .trim()
    .toLowerCase()
    .replace(/[\s_]+/g, '-');
  const matches = query
    ? iconNames.filter((icon) => icon.includes(query))
    : iconNames;
  const current = matches.find((icon) => icon === selected);
  const icons =
    current === undefined
      ? matches
      : [current, ...matches.filter((icon) => icon !== current)];

  return (
    <>
      <div className="flex shrink-0 items-center gap-2">
        <Input
          type="search"
          aria-label="按名称筛选图标"
          placeholder="按名称筛选"
          value={search}
          onChange={(event) => setSearch(event.currentTarget.value)}
          className="h-8 flex-1 px-2 text-xs md:text-xs"
        />
        <span
          role="status"
          className="shrink-0 text-xs text-muted-foreground tabular-nums"
        >
          {query
            ? `${iconCountFormat.format(matches.length)} / ${ICON_TOTAL} 个`
            : `共 ${ICON_TOTAL} 个`}
        </span>
      </div>
      <IconPreviews
        key={query}
        icons={icons}
        selected={selected}
        onSelect={onSelect}
      />
    </>
  );
}

export function IconPicker({
  value,
  disabled,
  onSelect,
}: {
  value: string;
  disabled: boolean;
  onSelect: (icon: IconName) => void;
}) {
  const [open, setOpen] = useState(false);
  const valueId = useId();
  const selected = toIconKey(value);

  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <button
          type="button"
          aria-label="图标名称"
          aria-describedby={valueId}
          disabled={disabled}
          className={cn(
            COMPACT_FIELD_CLASS,
            'w-full justify-between gap-2 px-2.5 enabled:cursor-pointer',
          )}
        >
          <span id={valueId} className="truncate">
            {value}
          </span>
          <ChevronDown
            className="size-3.5 shrink-0 text-[#9A9AA0]"
            aria-hidden="true"
          />
        </button>
      </PopoverTrigger>
      <PopoverContent
        side="left"
        align="start"
        aria-label="选择图标"
        className="flex max-h-(--radix-popper-available-height) w-72 max-w-(--radix-popper-available-width) flex-col gap-2 border-0 p-2"
      >
        <IconPickerPanel
          selected={selected}
          onSelect={(icon) => {
            setOpen(false);
            if (icon !== selected) {
              onSelect(icon);
            }
          }}
        />
      </PopoverContent>
    </Popover>
  );
}
