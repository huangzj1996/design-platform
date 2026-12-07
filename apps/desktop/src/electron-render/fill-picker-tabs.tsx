import type { FillLayer } from '@design-ai/editor-core';
import { Droplet, Image } from 'lucide-react';
import { Separator } from '@/components/ui/separator';
import {
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from '@/components/ui/tooltip';
import { cn } from '@/lib/utils';

export function FillTypeIcon({ type }: { type: FillLayer['type'] }) {
  if (type === 'color') {
    return <span className="size-3.5 rounded-[3px] bg-current" />;
  }
  if (type === 'image') return <Image size={15} aria-hidden="true" />;
  return (
    <svg
      aria-hidden="true"
      width="15"
      height="15"
      viewBox="0 0 16 16"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.3"
      strokeLinecap="round"
      strokeLinejoin="round"
    >
      <rect x="2" y="2" width="12" height="12" rx="2" />
      <path
        d={
          type === 'gradient'
            ? 'M3 13 13 3M3 9l6-6m-2 10 6-6'
            : 'm3.5 11 3-3.5L9 10l3.5-4.5'
        }
      />
    </svg>
  );
}

const FILL_TYPES = [
  ['color', '纯色'],
  ['gradient', '渐变'],
  ['image', '图片'],
  ['shader', '着色器'],
] as const;

export function FillPickerTabs({
  activeType,
  onTypeChange,
}: {
  activeType: FillLayer['type'];
  onTypeChange: (type: FillLayer['type']) => void;
}) {
  return (
    <>
      <div className="flex items-center gap-2.5 px-4 pt-4 pb-2.5">
        <div
          role="group"
          aria-label="填充类型"
          className="flex h-[30px] min-w-0 flex-1 gap-[3px] rounded-lg bg-[#F1F1F2] p-[3px]"
        >
          {FILL_TYPES.map(([type, label]) => {
            const tab = (
              <button
                key={type}
                type="button"
                aria-label={label}
                aria-pressed={type === activeType}
                onClick={() => {
                  if (type !== activeType) onTypeChange(type);
                }}
                className="flex min-w-0 flex-1 cursor-pointer items-center justify-center rounded-md text-[#75757C] aria-pressed:bg-white aria-pressed:text-[#1C1C1F] aria-pressed:shadow-[inset_0_0_0_1px_#E7E7EA]"
              >
                <FillTypeIcon type={type} />
              </button>
            );
            return type === activeType ? (
              <Tooltip key={type}>
                <TooltipTrigger asChild>{tab}</TooltipTrigger>
                <TooltipContent
                  side="top"
                  sideOffset={25}
                  className={cn(
                    'relative grid h-7 place-items-center overflow-visible bg-[#1C1C1F] p-0 text-[11.5px] text-white after:absolute after:top-full after:left-1/2 after:-translate-x-1/2 after:border-x-4 after:border-x-transparent after:border-t-[6px] after:border-t-[#1C1C1F] data-[side=bottom]:after:top-auto data-[side=bottom]:after:bottom-full data-[side=bottom]:after:rotate-180',
                    type === 'shader' ? 'w-[70px]' : 'w-[58px]',
                  )}
                >
                  {type === 'color' ? '颜色' : label}
                </TooltipContent>
              </Tooltip>
            ) : (
              tab
            );
          })}
        </div>
        <button
          type="button"
          aria-label="混合模式"
          disabled
          className="shrink-0 text-[#75757C]"
        >
          <Droplet size={16} />
        </button>
      </div>
      <Separator className="bg-[#EFEFF1]" />
    </>
  );
}
