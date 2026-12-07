import type { EffectV2 } from '@design-ai/design-schema';
import {
  Activity,
  Blend,
  ChevronDown,
  CircleDashed,
  Copy,
  SquareDot,
  type LucideIcon,
} from 'lucide-react';
import { useState } from 'react';
import {
  Popover,
  PopoverContent,
  PopoverTrigger,
} from '@/components/ui/popover';

export const EFFECT_TYPES = {
  drop_shadow: { label: '外阴影', icon: Copy },
  inner_shadow: { label: '内阴影', icon: SquareDot },
  layer_blur: { label: '图层模糊', icon: CircleDashed },
  background_blur: { label: '背景模糊', icon: Blend },
  shader: { label: '着色器', icon: Activity },
} as const;

const TYPE_OPTIONS = [
  'drop_shadow',
  'inner_shadow',
  'layer_blur',
  'background_blur',
  'shader',
] as const;

export const EFFECT_MENU_CLASS =
  'flex w-[148px] flex-col gap-0.5 rounded-xl border-0 bg-white p-1.5 shadow-[0_8px_24px_#0000001A] inset-ring inset-ring-[#ECECEE]';

interface OptionsProps {
  currentType?: EffectV2['type'];
  canChoose: (type: EffectV2['type']) => boolean;
  onChoose: (type: EffectV2['type']) => void;
}

export function EffectTypeOptions({
  currentType,
  canChoose,
  onChoose,
}: OptionsProps) {
  return TYPE_OPTIONS.map((type) => {
    const { label, icon: Icon } = EFFECT_TYPES[type];
    return (
      <button
        key={type}
        type="button"
        disabled={type === 'shader' || type === currentType || !canChoose(type)}
        aria-pressed={
          currentType === undefined ? undefined : type === currentType
        }
        onClick={() => {
          if (type !== 'shader') onChoose(type);
        }}
        className="flex h-[30px] items-center gap-2 rounded-md px-2 text-left text-[12px] text-[#1C1C1F] enabled:cursor-pointer disabled:cursor-not-allowed disabled:text-[#8C8C91] focus-visible:outline-1 focus-visible:outline-ring"
      >
        <Icon size={14} className="text-[#54545A]" aria-hidden="true" />
        {label}
      </button>
    );
  });
}

export function EffectTypePicker({
  currentType,
  icon: Icon,
  canChoose,
  onChoose,
}: OptionsProps & {
  currentType: EffectV2['type'];
  icon: LucideIcon;
}) {
  const [open, setOpen] = useState(false);
  const { label } = EFFECT_TYPES[currentType];

  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <button
          type="button"
          aria-label={`切换${label}类型`}
          className="flex h-full min-w-0 flex-1 cursor-pointer items-center gap-1.5 rounded-lg bg-[#F4F4F5] px-[9px] text-left text-[12px] text-[#1C1C1F]"
        >
          <Icon
            size={13}
            className="shrink-0 text-[#54545A]"
            aria-hidden="true"
          />
          <span className="flex-1 truncate">{label}</span>
          <ChevronDown
            size={13}
            className="shrink-0 text-[#9A9AA0]"
            aria-hidden="true"
          />
        </button>
      </PopoverTrigger>
      <PopoverContent
        aria-label="切换效果类型"
        align="start"
        className={EFFECT_MENU_CLASS}
      >
        <EffectTypeOptions
          currentType={currentType}
          canChoose={canChoose}
          onChoose={(type) => {
            setOpen(false);
            onChoose(type);
          }}
        />
      </PopoverContent>
    </Popover>
  );
}
