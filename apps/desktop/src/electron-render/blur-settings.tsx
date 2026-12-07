import type { DesignDocument, EffectV2 } from '@design-ai/design-schema';
import { ChevronDown, CircleDashed, Droplet } from 'lucide-react';
import { useRef } from 'react';
import { PopoverContent } from '@/components/ui/popover';
import { Separator } from '@/components/ui/separator';
import { useNumberDraft } from './number-draft';
import { resolvedNumber } from './property-context';

type BlurEffect = Extract<EffectV2, { type: 'layer_blur' | 'background_blur' }>;

interface BlurSettingsProps {
  document: DesignDocument;
  effect: BlurEffect;
  label: string;
  restoreFocus: boolean;
  onClose: () => void;
  onPreview: (radius: number) => void;
  onCommit: () => void;
  onCancel: () => void;
}

export function BlurSettings({
  document: design,
  effect,
  label,
  restoreFocus,
  onClose,
  onPreview,
  onCommit,
  onCancel,
}: BlurSettingsProps) {
  const input = useRef<HTMLInputElement>(null);
  const { inputProps } = useNumberDraft({
    label: `${label}半径`,
    testId: 'blur-radius',
    value: resolvedNumber(effect.radius, design.variables),
    min: 0,
    step: 'any',
    observedKey: effect,
    committedKey: design,
    onPreviewValue: (radius) => {
      if (radius === undefined) onCancel();
      else onPreview(radius);
    },
    onCommit,
    onCancel,
  });

  return (
    <PopoverContent
      data-testid="blur-settings"
      aria-label={`${label}设置`}
      side="left"
      align="start"
      sideOffset={30}
      collisionPadding={8}
      onCloseAutoFocus={(event) => {
        if (!restoreFocus) event.preventDefault();
      }}
      onEscapeKeyDown={(event) => {
        if (event.target === input.current) event.preventDefault();
      }}
      onInteractOutside={() => {
        if (document.activeElement === input.current) input.current?.blur();
      }}
      className="flex w-[259px] max-w-[var(--radix-popover-content-available-width)] flex-col gap-2.5 overflow-hidden rounded-[14px] border-0 bg-white p-3.5 shadow-[0_6px_22px_#00000014] inset-ring inset-ring-[#ECECEE]"
    >
      <div className="flex h-[30px] items-center gap-1.5">
        <button
          type="button"
          aria-label={`收起${label}设置`}
          onClick={onClose}
          className="flex h-full min-w-0 flex-1 cursor-pointer items-center gap-1.5 rounded-lg bg-[#F4F4F5] px-[9px] text-left text-[12px] text-[#1C1C1F]"
        >
          <CircleDashed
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
        <span className="flex size-[30px] shrink-0 items-center justify-center text-[#9A9AA0]">
          <Droplet size={15} aria-hidden="true" />
        </span>
      </div>

      <Separator className="bg-[#EFEFF1]" />

      <label className="flex h-[30px] items-center gap-1.5">
        <span className="shrink-0 text-[11.5px] text-[#8C8C91]">半径</span>
        <span className="flex h-full min-w-0 flex-1 items-center gap-1.5 rounded-lg bg-[#F4F4F5] px-2">
          <CircleDashed
            size={12}
            className="shrink-0 text-[#A5A5AB]"
            aria-hidden="true"
          />
          <input
            {...inputProps}
            ref={input}
            className="w-full min-w-0 appearance-none bg-transparent text-[11.5px] text-[#1C1C1F] outline-offset-2 focus-visible:outline-1 focus-visible:outline-ring [&::-webkit-inner-spin-button]:appearance-none [&::-webkit-outer-spin-button]:appearance-none"
          />
        </span>
      </label>
    </PopoverContent>
  );
}
